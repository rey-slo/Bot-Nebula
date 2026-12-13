const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    MessageFlags,
} = require('discord.js');
const { deleteCustomEmbed, listCustomEmbeds } = require('../utils/storage');
const { hasCommandPermission } = require('../utils/moderation');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('embed-delete')
        .setDescription('Elimina un Embed personalizado guardado por su nombre.')
        .addStringOption((option) =>
            option
                .setName('nombre')
                .setDescription('Nombre del Embed que deseas eliminar')
                .setMaxLength(40)
                .setAutocomplete(true)
                .setRequired(true)
        )
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focusedValue = interaction.options.getFocused().trim().toLowerCase();
        const savedEmbeds = listCustomEmbeds(interaction.guildId);

        const filtered = savedEmbeds
            .filter((item) => !focusedValue || item.name.toLowerCase().includes(focusedValue))
            .slice(0, 25);

        await interaction.respond(
            filtered.map((item) => ({
                name: item.name.length > 100 ? `${item.name.slice(0, 97)}...` : item.name,
                value: item.name,
            }))
        );
    },

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'embed-delete', PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/embed-delete`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const name = interaction.options.getString('nombre', true).trim();
        const removed = deleteCustomEmbed(interaction.guildId, name);

        if (!removed) {
            return interaction.reply({
                content: `❌ No existe ningún Embed guardado con el nombre \`${name}\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.reply({
            content: `🗑️ El Embed **\`${removed.name}\`** fue eliminado correctamente.`,
            flags: MessageFlags.Ephemeral,
        });
    },
};