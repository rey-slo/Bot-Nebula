const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    addWarning,
    getWarnings,
    getMuteRole,
    upsertActiveMute,
} = require('../utils/storage');
const {
    validateModerationTarget,
    createSimpleSanctionEmbed,
    sendPunishmentDM,
    sendSanctionNotice,
    sendModLog,
    truncateAuditReason,
} = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

function getProgressiveMuteDuration(warnNumber) {
    if (warnNumber === 1) {
        return { ms: 1 * 60 * 60 * 1000, label: '1 hora' };
    }
    if (warnNumber === 2) {
        return { ms: 3 * 60 * 60 * 1000, label: '3 horas' };
    }
    return { ms: 5 * 60 * 60 * 1000, label: '5 horas' };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('warn')
        .setDescription('Advierte a un usuario, guarda su historial y le asigna el rol Muted progresivo.')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario que recibirá la advertencia')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón de la advertencia')
                .setMaxLength(500)
                .setRequired(true)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const targetUser = interaction.options.getUser('usuario', true);
        const reason = interaction.options.getString('razon', true);

        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

        const validation = validateModerationTarget({
            interaction,
            commandName: 'warn',
            targetUser,
            targetMember,
            memberPermission: PermissionFlagsBits.ModerateMembers,
            botPermission: null,
            requireMemberInGuild: true,
            allowBots: false,
        });

        if (!validation.ok) {
            return interaction.reply({ content: validation.message, flags: MessageFlags.Ephemeral });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const currentWarningsCount = getWarnings(interaction.guildId, targetUser.id).length;
        const nextWarnNumber = currentWarningsCount + 1;
        const muteDuration = getProgressiveMuteDuration(nextWarnNumber);
        const muteRoleId = getMuteRole(interaction.guildId);

        let muteRole = null;
        if (muteRoleId) {
            muteRole = await interaction.guild.roles.fetch(muteRoleId).catch(() => null);
        }

        const dmSent = await sendPunishmentDM({
            targetUser,
            guild: interaction.guild,
            sanction: muteRole
                ? `Advertencia #${nextWarnNumber} + Silencio (Rol Muted)`
                : `Advertencia #${nextWarnNumber}`,
            duration: muteRole ? muteDuration.label : null,
            reason,
            color: 0xf1c40f,
        });

        const { warning, totalWarnings } = addWarning(
            interaction.guildId,
            targetUser.id,
            interaction.user.id,
            reason
        );

        let muteStatusText = '⚠️ No hay rol Muted configurado (usa `/setmuterole @Muted`).';

        if (muteRoleId) {
            const botMember = interaction.guild.members.me;

            if (!muteRole) {
                muteStatusText = '❌ El rol Muted configurado ya no existe en el servidor (reconfigúralo con `/setmuterole`).';
            } else if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
                muteStatusText = '❌ No tengo el permiso `Gestionar Roles` para asignar el rol Muted.';
            } else if (muteRole.position >= botMember.roles.highest.position) {
                muteStatusText = `❌ Mi rol debe estar por encima de ${muteRole} para poder asignarlo.`;
            } else {
                try {
                    await targetMember.roles.add(
                        muteRole,
                        truncateAuditReason(
                            interaction.user.tag,
                            `Warn #${totalWarnings} (${muteDuration.label}): ${reason}`
                        )
                    );

                    const expiresAt = Date.now() + muteDuration.ms;
                    const expiresUnix = Math.floor(expiresAt / 1000);

                    upsertActiveMute({
                        guildId: interaction.guildId,
                        userId: targetUser.id,
                        roleId: muteRole.id,
                        expiresAt,
                    });

                    muteStatusText = `🔇 ${muteRole} asignado por **${muteDuration.label}** (Termina <t:${expiresUnix}:R>).`;
                } catch (roleError) {
                    console.error('❌ Error al asignar rol Muted en /warn:', roleError);
                    muteStatusText = '❌ No se pudo asignar el rol Muted por un error de permisos.';
                }
            }
        }

        const dmStatusText = dmSent
            ? '✅ DM enviado correctamente.'
            : '⚠️ No se pudo enviar el DM (el usuario tiene los mensajes directos cerrados).';

        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const warnIcon = getTextEmoji(interaction.guild, 'mod.warn');
        const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');

        const simpleEmbed = createSimpleSanctionEmbed(
            `${okIcon} **${targetUser.username} ha recibido un warn.** | ${reason} (${totalWarnings})`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0xf1c40f)
            .setTitle(`${warnIcon} Usuario Advertido`)
            .setThumbnail(targetUser.displayAvatarURL())
            .addFields(
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                { name: '🆔 ID Advertencia', value: `\`#${warning.id}\` (Total: ${totalWarnings})`, inline: true },
                { name: '🔇 Silencio (Muted)', value: muteStatusText, inline: false },
                { name: `${reasonIcon} Razón`, value: reason, inline: false },
                { name: '📩 Notificación DM', value: dmStatusText, inline: false }
            )
            .setTimestamp();

        // Warn sí va al canal de Sanciones + Logs
        await sendSanctionNotice({ interaction, embed: simpleEmbed });
        await sendModLog({ interaction, embed: logEmbed });

        await interaction.editReply({
            content: `✅ **${targetUser.tag}** recibió su advertencia #${totalWarnings}.\n${muteStatusText}\n${dmStatusText}`,
        });
    },
};