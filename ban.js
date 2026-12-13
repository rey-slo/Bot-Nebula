const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { getAppealUrl, getRejoinInviteUrl } = require('../utils/storage');
const {
    validateModerationTarget,
    createSimpleSanctionEmbed,
    sendPunishmentDM,
    sendSanctionNotice,
    sendModLog,
    truncateAuditReason,
} = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ban')
        .setDescription('Banea permanentemente a un usuario del servidor.')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario que deseas banear')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón del baneo')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addIntegerOption((option) =>
            option
                .setName('dias_mensajes')
                .setDescription('Días de mensajes recientes a eliminar (0 a 7 días)')
                .setMinValue(0)
                .setMaxValue(7)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const targetUser = interaction.options.getUser('usuario', true);
        const reason = interaction.options.getString('razon') || 'Sin razón especificada.';
        const deleteDays = interaction.options.getInteger('dias_mensajes') ?? 0;

        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

        const validation = validateModerationTarget({
            interaction,
            commandName: 'ban',
            targetUser,
            targetMember,
            memberPermission: PermissionFlagsBits.BanMembers,
            botPermission: PermissionFlagsBits.BanMembers,
            requireMemberInGuild: false,
            allowBots: true,
        });

        if (!validation.ok) {
            return interaction.reply({ content: validation.message, flags: MessageFlags.Ephemeral });
        }

        if (targetMember && !targetMember.bannable) {
            return interaction.reply({
                content: '❌ No puedo banear a este usuario. Verifica la jerarquía de mis roles.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const appealUrl = getAppealUrl(interaction.guildId);
        const rejoinInviteUrl = getRejoinInviteUrl(interaction.guildId);

        const dmSent = await sendPunishmentDM({
            targetUser,
            guild: interaction.guild,
            sanction: 'Baneo Permanente',
            reason,
            appealUrl,
            rejoinInviteUrl,
            saveBanRecord: true,
            color: 0xed4245,
        });

        await interaction.guild.bans.create(targetUser.id, {
            deleteMessageSeconds: deleteDays * 86400,
            reason: truncateAuditReason(interaction.user.tag, reason),
        });

        const dmStatusText = dmSent
            ? '✅ DM enviado correctamente.'
            : '⚠️ No se pudo enviar el DM (el usuario tiene los mensajes directos cerrados).';

        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const banIcon = getTextEmoji(interaction.guild, 'mod.ban');
        const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');

        const simpleEmbed = createSimpleSanctionEmbed(
            `${okIcon} ***${targetUser.username} ha sido baneado.*** | ${reason}`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0xed4245)
            .setTitle(`${banIcon} Usuario Baneado`)
            .setThumbnail(targetUser.displayAvatarURL())
            .addFields(
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                { name: '🗑️ Mensajes borrados', value: `${deleteDays} día(s)`, inline: true },
                { name: `${reasonIcon} Razón`, value: reason, inline: false },
                { name: '📩 Notificación DM', value: dmStatusText, inline: false }
            )
            .setTimestamp();

        await sendSanctionNotice({ interaction, embed: simpleEmbed });
        await sendModLog({ interaction, embed: logEmbed });

        await interaction.editReply({
            content: `✅ **${targetUser.tag}** fue baneado.\n${dmStatusText}`,
        });
    },
};