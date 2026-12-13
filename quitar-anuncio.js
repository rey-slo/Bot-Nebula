const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const { listAnnouncements, deleteAnnouncement } = require('../utils/announcements');

function buildPanelPayload(guildId, pending = null, disabled = false) {
    const items = listAnnouncements(guildId);

    if (items.length === 0) {
        const emptyEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('📢 Anuncios Programados')
            .setDescription('✅ No quedan anuncios programados en este servidor.')
            .setTimestamp();

        return { embeds: [emptyEmbed], components: [] };
    }

    if (pending) {
        const confirmEmbed = new EmbedBuilder()
            .setColor(0xfee75c)
            .setTitle('⚠️ Confirmar Eliminación de Anuncios')
            .setDescription(pending.summary)
            .setTimestamp();

        const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('qa_confirm')
                .setLabel('Confirmar Eliminación')
                .setEmoji('🗑️')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(disabled),
            new ButtonBuilder()
                .setCustomId('qa_cancel')
                .setLabel('Cancelar')
                .setEmoji('❌')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled)
        );

        return { embeds: [confirmEmbed], components: [confirmRow] };
    }

    const lines = items.slice(0, 25).map((item, idx) => {
        const icon = item.enabled ? '🟢' : '⏸️';
        return `**${idx + 1}.** ${icon} \`${item.name}\` — <#${item.channelId}> (cada \`${item.intervalLabel}\`)`;
    });

    const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle('🗑️ Quitar Anuncios Programados')
        .setDescription(
            'Selecciona en el menú los anuncios que deseas eliminar (puedes elegir varios a la vez) o usa el botón para borrar todos:\n\n' +
            lines.join('\n')
        )
        .setTimestamp();

    const menuItems = items.slice(0, 25);
    const selectMenu = new StringSelectMenuBuilder()
        .setCustomId('qa_pick')
        .setPlaceholder('Elige uno o varios anuncios para eliminar...')
        .setMinValues(1)
        .setMaxValues(menuItems.length)
        .setDisabled(disabled)
        .addOptions(
            menuItems.map((item) => ({
                label: item.name.slice(0, 100),
                value: item.name,
                description: `Cada ${item.intervalLabel} • ${item.enabled ? 'Activo' : 'Pausado'}`.slice(0, 100),
                emoji: item.enabled ? '🟢' : '⏸️',
            }))
        );

    const buttonRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('qa_delete_all')
            .setLabel('Eliminar Todos')
            .setEmoji('🗑️')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled)
    );

    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(selectMenu),
            buttonRow,
        ],
    };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('quitar-anuncio')
        .setDescription('Elimina fácilmente uno, varios o todos los anuncios programados.')
        .addStringOption((opt) =>
            opt
                .setName('nombre')
                .setDescription('Opcional: nombre directo del anuncio a borrar (si lo dejas vacío abre el menú visual)')
                .setMaxLength(40)
                .setAutocomplete(true)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().trim().toLowerCase();
        const items = listAnnouncements(interaction.guildId);

        const filtered = items
            .filter((item) => !focused || item.name.toLowerCase().includes(focused))
            .slice(0, 25);

        await interaction.respond(
            filtered.map((item) => ({
                name: `${item.enabled ? '🟢' : '⏸️'} ${item.name} (cada ${item.intervalLabel})`.slice(0, 100),
                value: item.name,
            }))
        );
    },

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'anuncio', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para quitar anuncios programados.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const directName = interaction.options.getString('nombre')?.trim();

        if (directName) {
            const removed = deleteAnnouncement(interaction.guildId, directName);
            if (!removed) {
                return interaction.reply({
                    content: `❌ No existe ningún anuncio programado llamado \`${directName}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return interaction.reply({
                content: `🗑️ Anuncio programado **\`${removed.name}\`** eliminado correctamente.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const items = listAnnouncements(interaction.guildId);
        if (items.length === 0) {
            return interaction.reply({
                content: 'ℹ️ No hay ningún anuncio programado para eliminar en este servidor.',
                flags: MessageFlags.Ephemeral,
            });
        }

        let pending = null;
        const initial = buildPanelPayload(interaction.guildId, null);

        const reply = await interaction.reply({
            embeds: initial.embeds,
            components: initial.components,
            flags: MessageFlags.Ephemeral,
        });

        const collector = reply.createMessageComponentCollector({ time: 120_000 });

        collector.on('collect', async (comp) => {
            if (comp.user.id !== interaction.user.id) {
                return comp.reply({
                    content: '❌ Solo quien abrió este menú puede usarlo.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (comp.customId === 'qa_pick') {
                const selectedNames = comp.values;
                pending = {
                    names: selectedNames,
                    summary:
                        `¿Seguro que deseas eliminar **${selectedNames.length}** anuncio(s)?\n\n` +
                        selectedNames.map((n) => `• \`${n}\``).join('\n'),
                };
                const confirmPayload = buildPanelPayload(interaction.guildId, pending);
                return comp.update(confirmPayload);
            }

            if (comp.customId === 'qa_delete_all') {
                const current = listAnnouncements(interaction.guildId);
                pending = {
                    names: current.map((i) => i.name),
                    summary: `¿Seguro que deseas eliminar **TODOS los ${current.length} anuncios programados** del servidor?`,
                };
                const confirmPayload = buildPanelPayload(interaction.guildId, pending);
                return comp.update(confirmPayload);
            }

            if (comp.customId === 'qa_cancel') {
                pending = null;
                const resetPayload = buildPanelPayload(interaction.guildId, null);
                return comp.update(resetPayload);
            }

            if (comp.customId === 'qa_confirm' && pending) {
                let removedCount = 0;
                for (const name of pending.names) {
                    if (deleteAnnouncement(interaction.guildId, name)) {
                        removedCount += 1;
                    }
                }
                pending = null;

                const afterPayload = buildPanelPayload(interaction.guildId, null);
                await comp.update(afterPayload);

                return comp.followUp({
                    content: `✅ Se eliminaron **${removedCount}** anuncio(s) programado(s).`,
                    flags: MessageFlags.Ephemeral,
                });
            }
        });

        collector.on('end', async () => {
            try {
                const disabledState = buildPanelPayload(interaction.guildId, pending, true);
                await interaction.editReply(disabledState);
            } catch {
                // La interacción efímera pudo expirar
            }
        });
    },
};