const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { getWarnings } = require('../utils/storage');
const { hasCommandPermission } = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('warnings')
        .setDescription('Consulta el historial de advertencias de un usuario.')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario del que deseas consultar el historial')
                .setRequired(true)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'warnings', PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/warnings`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetUser = interaction.options.getUser('usuario', true);
        const userWarnings = getWarnings(interaction.guildId, targetUser.id);
        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const warnIcon = getTextEmoji(interaction.guild, 'mod.warn');

        if (userWarnings.length === 0) {
            const cleanEmbed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle(`📋 Historial de ${targetUser.tag}`)
                .setThumbnail(targetUser.displayAvatarURL())
                .setDescription(`${okIcon} Este usuario no tiene advertencias registradas en este servidor.`)
                .setTimestamp();

            return interaction.reply({ embeds: [cleanEmbed] });
        }

        const recentWarnings = userWarnings.slice(-15).reverse();

        const historyEmbed = new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle(`${warnIcon} Historial de Advertencias — ${targetUser.tag}`)
            .setThumbnail(targetUser.displayAvatarURL())
            .setDescription(`Total de advertencias activas: **${userWarnings.length}**`)
            .setFooter({ text: 'Usa /unwarn para eliminar una advertencia por su ID.' })
            .setTimestamp();

        for (const warn of recentWarnings) {
            const timestamp = Math.floor(warn.createdAt / 1000);
            historyEmbed.addFields({
                name: `🆔 Advertencia #${warn.id} — <t:${timestamp}:f>`,
                value: `**Razón:** ${warn.reason}\n**Moderador:** <@${warn.moderatorId}>`,
                inline: false,
            });
        }

        if (userWarnings.length > 15) {
            historyEmbed.addFields({
                name: 'ℹ️ Nota',
                value: `Mostrando las 15 advertencias más recientes de un total de ${userWarnings.length}.`,
                inline: false,
            });
        }

        await interaction.reply({ embeds: [historyEmbed] });
    },
};