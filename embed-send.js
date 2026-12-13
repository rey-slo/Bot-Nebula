const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { getCustomEmbed, listCustomEmbeds } = require('../utils/storage');
const { hasCommandPermission } = require('../utils/moderation');
const { buildDiscordEmbed, buildDiscordComponents } = require('../utils/embeds');

function buildAvailableEmbedsList(embeds) {
    const listEmbed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('📋 Embeds Disponibles')
        .setFooter({ text: 'Usa /embed-send nombre:<nombre> para enviar uno al canal.' })
        .setTimestamp();

    if (embeds.length === 0) {
        listEmbed.setDescription('Aún no hay ningún Embed guardado en este servidor.\nCrea el primero usando `/embed-create`.');
        return listEmbed;
    }

    const lines = embeds.slice(0, 25).map((item, idx) => {
        const titlePreview = item.title ? ` — *${item.title.slice(0, 50)}*` : '';
        return `**${idx + 1}.** \`${item.name}\`${titlePreview}`;
    });

    listEmbed.setDescription(
        `Total guardados: **${embeds.length}**\n\n${lines.join('\n')}`
    );

    return listEmbed;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('embed-send')
        .setDescription('Envía un Embed guardado al canal actual o muestra la lista de Embeds disponibles.')
        .addStringOption((option) =>
            option
                .setName('nombre')
                .setDescription('Nombre del Embed guardado (déjalo vacío para ver la lista disponible)')
                .setMaxLength(40)
                .setAutocomplete(true)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focusedValue = interaction.options.getFocused().trim().toLowerCase();
        const savedEmbeds = listCustomEmbeds(interaction.guildId);

        const filtered = savedEmbeds
            .filter((item) => {
                const nameMatch = item.name.toLowerCase().includes(focusedValue);
                const titleMatch = item.title && item.title.toLowerCase().includes(focusedValue);
                return !focusedValue || nameMatch || titleMatch;
            })
            .slice(0, 25);

        await interaction.respond(
            filtered.map((item) => {
                const label = item.title ? `${item.name} — ${item.title}` : item.name;
                return {
                    name: label.length > 100 ? `${label.slice(0, 97)}...` : label,
                    value: item.name,
                };
            })
        );
    },

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'embed-send', PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/embed-send`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const name = interaction.options.getString('nombre');
        const allEmbeds = listCustomEmbeds(interaction.guildId);

        if (!name) {
            const listEmbed = buildAvailableEmbedsList(allEmbeds);
            return interaction.reply({
                embeds: [listEmbed],
                flags: MessageFlags.Ephemeral,
            });
        }

        const savedEmbed = getCustomEmbed(interaction.guildId, name);

        if (!savedEmbed) {
            const listEmbed = buildAvailableEmbedsList(allEmbeds);
            return interaction.reply({
                content: `❌ No se encontró ningún Embed llamado \`${name}\`. Aquí tienes la lista de los disponibles:`,
                embeds: [listEmbed],
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = interaction.guild.members.me;
        const permissions = interaction.channel.permissionsFor(botMember);

        if (
            !permissions ||
            !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
        ) {
            return interaction.reply({
                content: '❌ No tengo permisos suficientes (`Ver Canal`, `Enviar Mensajes`, `Insertar Enlaces`) en este canal.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const builtEmbed = buildDiscordEmbed(savedEmbed);
        const builtComponents = buildDiscordComponents(savedEmbed.buttons);
        await interaction.channel.send({ embeds: [builtEmbed], components: builtComponents });

        await interaction.editReply({
            content: `✅ Embed **\`${savedEmbed.name}\`** enviado correctamente en ${interaction.channel}.`,
        });
    },
};