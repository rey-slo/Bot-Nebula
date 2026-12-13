const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    parseDuration,
    validateModerationTarget,
    createSimpleSanctionEmbed,
    sendPunishmentDM,
    sendCurrentChannelNotice,
    sendModLog,
    truncateAuditReason,
} = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('timeout')
        .setDescription('Aísla temporalmente a un usuario (ej: 10m, 1h, 1d).')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario que deseas aislar')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('duracion')
                .setDescription('Duración del aislamiento (ej: 30s, 10m, 1h, 1d, 7d)')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón del aislamiento')
                .setMaxLength(500)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const targetUser = interaction.options.getUser('usuario', true);
        const durationInput = interaction.options.getString('duracion', true);
        const reason = interaction.options.getString('razon') || 'Sin razón especificada.';

        const parsed = parseDuration(durationInput);

        if (!parsed) {
            return interaction.reply({
                content: '❌ Formato de duración inválido. Usa formatos como `30s`, `10m`, `1h`, `1d` o `1w`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (parsed.error) {
            return interaction.reply({
                content: `❌ ${parsed.error}`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

        const validation = validateModerationTarget({
            interaction,
            commandName: 'timeout',
            targetUser,
            targetMember,
            memberPermission: PermissionFlagsBits.ModerateMembers,
            botPermission: PermissionFlagsBits.ModerateMembers,
            requireMemberInGuild: true,
            allowBots: false,
        });

        if (!validation.ok) {
            return interaction.reply({ content: validation.message, flags: MessageFlags.Ephemeral });
        }

        if (targetMember.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Discord no permite aplicar aislamiento (timeout) a usuarios con permiso de Administrador.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!targetMember.moderatable) {
            return interaction.reply({
                content: '❌ No puedo aislar a este usuario. Verifica la jerarquía de mis roles.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const dmSent = await sendPunishmentDM({
            targetUser,
            guild: interaction.guild,
            sanction: 'Aislamiento Temporal (Timeout)',
            duration: parsed.label,
            reason,
            color: 0xe67e22,
        });

        await targetMember.timeout(parsed.ms, truncateAuditReason(interaction.user.tag, reason));

        const expiresAtUnix = Math.floor((Date.now() + parsed.ms) / 1000);
        const dmStatusText = dmSent
            ? '✅ DM enviado correctamente.'
            : '⚠️ No se pudo enviar el DM (el usuario tiene los mensajes directos cerrados).';

        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const timeoutIcon = getTextEmoji(interaction.guild, 'mod.timeout');
        const durationIcon = getTextEmoji(interaction.guild, 'mod.duration');
        const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');

        const simpleEmbed = createSimpleSanctionEmbed(
            `${okIcon} ***${targetUser.username} ha sido aislado (${parsed.label}).*** | ${reason}`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0xe67e22)
            .setTitle(`${timeoutIcon} Usuario Aislado (Timeout)`)
            .setThumbnail(targetUser.displayAvatarURL())
            .addFields(
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                { name: `${durationIcon} Duración`, value: `${parsed.label} (Termina <t:${expiresAtUnix}:R>)`, inline: true },
                { name: `${reasonIcon} Razón`, value: reason, inline: false },
                { name: '📩 Notificación DM', value: dmStatusText, inline: false }
            )
            .setTimestamp();

        // Se muestra en el mismo canal donde se usó el comando (NO en Sanciones)
        await sendCurrentChannelNotice({ interaction, embed: simpleEmbed });
        await sendModLog({ interaction, embed: logEmbed, skipIfSameChannel: true });

        await interaction.editReply({
            content: `✅ **${targetUser.tag}** fue aislado por **${parsed.label}**.\n${dmStatusText}`,
        });
    },
};