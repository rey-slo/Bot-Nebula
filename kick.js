const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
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
        .setName('kick')
        .setDescription('Expulsa a un usuario del servidor.')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario que deseas expulsar')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón de la expulsión')
                .setMaxLength(500)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const targetUser = interaction.options.getUser('usuario', true);
        const reason = interaction.options.getString('razon') || 'Sin razón especificada.';

        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

        const validation = validateModerationTarget({
            interaction,
            commandName: 'kick',
            targetUser,
            targetMember,
            memberPermission: PermissionFlagsBits.KickMembers,
            botPermission: PermissionFlagsBits.KickMembers,
            requireMemberInGuild: true,
            allowBots: true,
        });

        if (!validation.ok) {
            return interaction.reply({ content: validation.message, flags: MessageFlags.Ephemeral });
        }

        if (!targetMember.kickable) {
            return interaction.reply({
                content: '❌ No puedo expulsar a este usuario. Verifica la jerarquía de mis roles.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const dmSent = await sendPunishmentDM({
            targetUser,
            guild: interaction.guild,
            sanction: 'Expulsión (Kick)',
            reason,
            color: 0xfee75c,
        });

        await targetMember.kick(truncateAuditReason(interaction.user.tag, reason));

        const dmStatusText = dmSent
            ? '✅ DM enviado correctamente.'
            : '⚠️ No se pudo enviar el DM (el usuario tiene los mensajes directos cerrados).';

        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const kickIcon = getTextEmoji(interaction.guild, 'mod.kick');
        const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');

        const simpleEmbed = createSimpleSanctionEmbed(
            `${okIcon} ***${targetUser.username} ha sido expulsado.*** | ${reason}`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0xfee75c)
            .setTitle(`${kickIcon} Usuario Expulsado`)
            .setThumbnail(targetUser.displayAvatarURL())
            .addFields(
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                { name: `${reasonIcon} Razón`, value: reason, inline: false },
                { name: '📩 Notificación DM', value: dmStatusText, inline: false }
            )
            .setTimestamp();

        // Kick sí va al canal de Sanciones + Logs
        await sendSanctionNotice({ interaction, embed: simpleEmbed });
        await sendModLog({ interaction, embed: logEmbed });

        await interaction.editReply({
            content: `✅ **${targetUser.tag}** fue expulsado.\n${dmStatusText}`,
        });
    },
};