const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    setAppealUrl,
    getAppealUrl,
    setRejoinInviteUrl,
    getRejoinInviteUrl,
} = require('../utils/storage');

function isValidHttpUrl(value) {
    try {
        const parsed = new URL(value);
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && value.length <= 512;
    } catch {
        return false;
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('setapelacion')
        .setDescription('Configura el link del formulario de apelación y el enlace de invitación del servidor.')
        .addStringOption((option) =>
            option
                .setName('url')
                .setDescription('Link del formulario web (pon "quitar" para desactivar el formulario)')
                .setMaxLength(512)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('invitacion')
                .setDescription('Link de invitación del servidor (ej: https://discord.gg/... o "quitar")')
                .setMaxLength(512)
                .setRequired(false)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Solo un Administrador puede configurar las apelaciones e invitación.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const rawUrl = interaction.options.getString('url');
        const rawInvite = interaction.options.getString('invitacion');

        if (rawUrl !== null) {
            const cleanedUrl = rawUrl.trim();
            if (cleanedUrl.toLowerCase() === 'quitar' || cleanedUrl.toLowerCase() === 'desactivar') {
                setAppealUrl(interaction.guildId, null);
            } else {
                if (!isValidHttpUrl(cleanedUrl)) {
                    return interaction.reply({
                        content: '❌ El enlace de `url` debe empezar por `https://` o `http://` (máximo 512 caracteres).',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                setAppealUrl(interaction.guildId, cleanedUrl);
            }
        }

        if (rawInvite !== null) {
            const cleanedInvite = rawInvite.trim();
            if (cleanedInvite.toLowerCase() === 'quitar' || cleanedInvite.toLowerCase() === 'desactivar') {
                setRejoinInviteUrl(interaction.guildId, null);
            } else {
                if (!isValidHttpUrl(cleanedInvite)) {
                    return interaction.reply({
                        content: '❌ El enlace de `invitacion` debe empezar por `https://` o `http://` (ej: `https://discord.gg/...`).',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                setRejoinInviteUrl(interaction.guildId, cleanedInvite);
            }
        }

        const currentAppealUrl = getAppealUrl(interaction.guildId);
        const currentInviteUrl = getRejoinInviteUrl(interaction.guildId);

        const isViewingOnly = rawUrl === null && rawInvite === null;

        const embed = new EmbedBuilder()
            .setColor(isViewingOnly ? 0x5865f2 : 0x57f287)
            .setTitle(isViewingOnly ? '⚙️ Configuración Actual de Apelaciones' : '✅ Configuración de Apelaciones Actualizada')
            .addFields(
                {
                    name: '📝 Formulario de Apelación',
                    value: currentAppealUrl ? currentAppealUrl : 'Desactivado',
                    inline: false,
                },
                {
                    name: '🔗 Invitación de Regreso al Servidor',
                    value: currentInviteUrl ? currentInviteUrl : 'Desactivada',
                    inline: false,
                }
            )
            .setFooter({ text: 'Usa /setapelacion url:... invitacion:... para modificarlos cuando quieras.' })
            .setTimestamp();

        await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
};