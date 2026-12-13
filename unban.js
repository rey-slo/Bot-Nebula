const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    hasCommandPermission,
    createSimpleSanctionEmbed,
    notifyUserUnbanned,
    sendCurrentChannelNotice,
    sendModLog,
    truncateAuditReason,
} = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unban')
        .setDescription('Levanta el baneo de un usuario por su ID o nombre de usuario.')
        .addStringOption((option) =>
            option
                .setName('usuario')
                .setDescription('ID del usuario baneado (ej: 123456789012345678) o su nombre de usuario')
                .setMaxLength(100)
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón del desbaneo')
                .setMaxLength(500)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'unban', PermissionFlagsBits.BanMembers)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/unban`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = interaction.guild.members.me;
        if (!botMember || !botMember.permissions.has(PermissionFlagsBits.BanMembers)) {
            return interaction.reply({
                content: '❌ No tengo el permiso `Banear Miembros` para desbanear usuarios.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const rawInput = interaction.options.getString('usuario', true).trim();
        const reason = interaction.options.getString('razon') || 'Apelación aprobada / Baneo levantado.';

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const mentionOrIdMatch = rawInput.match(/^<@!?(\d{17,20})>$|^(\d{17,20})$/);
        let targetBan = null;

        if (mentionOrIdMatch) {
            const targetId = mentionOrIdMatch[1] || mentionOrIdMatch[2];
            targetBan = await interaction.guild.bans.fetch(targetId).catch(() => null);
        } else {
            const allBans = await interaction.guild.bans.fetch().catch(() => null);
            if (allBans) {
                const lower = rawInput.toLowerCase();
                targetBan = allBans.find(
                    (ban) =>
                        ban.user.username.toLowerCase() === lower ||
                        ban.user.tag.toLowerCase() === lower
                ) || null;
            }
        }

        if (!targetBan) {
            return interaction.editReply({
                content: `❌ No se encontró ningún baneo activo para \`${rawInput}\`. Asegúrate de escribir la ID exacta o el nombre de usuario correcto.`,
            });
        }

        const bannedUser = targetBan.user;

        await interaction.guild.bans.remove(
            bannedUser.id,
            truncateAuditReason(interaction.user.tag, reason)
        );

        const notifyResult = await notifyUserUnbanned(
            interaction.client,
            interaction.guild,
            bannedUser,
            reason
        );

        const notifyDetails = [];
        if (notifyResult.editedOriginal) notifyDetails.push('✅ DM original de baneo editado a verde');
        if (notifyResult.sentFreshDm) notifyDetails.push('✅ DM nuevo enviado');
        if (notifyDetails.length === 0) {
            notifyDetails.push('⚠️ No se pudo enviar/editar DM (sin servidor en común o DMs cerrados)');
        }

        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const unbanIcon = getTextEmoji(interaction.guild, 'mod.unban');
        const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');

        const simpleEmbed = createSimpleSanctionEmbed(
            `${okIcon} ***${bannedUser.username} ha sido desbaneado.*** | ${reason}`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle(`${unbanIcon} Usuario Desbaneado`)
            .setThumbnail(bannedUser.displayAvatarURL())
            .addFields(
                { name: '👤 Usuario', value: `${bannedUser.tag} (\`${bannedUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                { name: `${reasonIcon} Razón`, value: reason, inline: false },
                { name: '📩 Notificación', value: notifyDetails.join('\n'), inline: false }
            )
            .setTimestamp();

        await sendCurrentChannelNotice({ interaction, embed: simpleEmbed });
        await sendModLog({ interaction, embed: logEmbed, skipIfSameChannel: true });

        await interaction.editReply({
            content: `✅ **${bannedUser.tag}** (\`${bannedUser.id}\`) ha sido desbaneado correctamente.\n${notifyDetails.join('\n')}`,
        });
    },
};