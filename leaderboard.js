const {
    SlashCommandBuilder,
    InteractionContextType,
    ComponentType,
    MessageFlags,
} = require('discord.js');
const { buildLeaderboardPayload } = require('../utils/xpEngine');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('leaderboard')
        .setDescription('Muestra la clasificación interactiva de XP, niveles, semanal y mensual.')
        .addStringOption((option) =>
            option
                .setName('tipo')
                .setDescription('Tipo de clasificación inicial')
                .addChoices(
                    { name: 'Global (XP Total)', value: 'global' },
                    { name: 'Por Niveles', value: 'levels' },
                    { name: 'Semanal', value: 'weekly' },
                    { name: 'Mensual', value: 'monthly' }
                )
                .setRequired(false)
        )
        .addIntegerOption((option) =>
            option
                .setName('pagina')
                .setDescription('Número de página inicial')
                .setMinValue(1)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        let currentType = interaction.options.getString('tipo') || 'global';
        let currentPage = interaction.options.getInteger('pagina') || 1;

        const initial = buildLeaderboardPayload({
            guild: interaction.guild,
            requesterId: interaction.user.id,
            type: currentType,
            page: currentPage,
        });

        currentPage = initial.meta.currentPage;

        const replyResponse = await interaction.reply({
            embeds: initial.embeds,
            components: initial.components,
        });

        const collector = replyResponse.createMessageComponentCollector({
            time: 120_000,
        });

        collector.on('collect', async (componentInteraction) => {
            if (componentInteraction.user.id !== interaction.user.id) {
                return componentInteraction.reply({
                    content: '❌ Solo quien ejecutó el comando puede cambiar de página o categoría. Usa `/leaderboard` para abrir la tuya.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (componentInteraction.componentType === ComponentType.StringSelect) {
                currentType = componentInteraction.values[0];
                currentPage = 1;
            } else if (componentInteraction.customId === 'lb_first') {
                currentPage = 1;
            } else if (componentInteraction.customId === 'lb_prev') {
                currentPage = Math.max(1, currentPage - 1);
            } else if (componentInteraction.customId === 'lb_next') {
                currentPage += 1;
            } else if (componentInteraction.customId === 'lb_last') {
                currentPage = 999999;
            }

            const updated = buildLeaderboardPayload({
                guild: interaction.guild,
                requesterId: interaction.user.id,
                type: currentType,
                page: currentPage,
            });

            currentPage = updated.meta.currentPage;

            await componentInteraction.update({
                embeds: updated.embeds,
                components: updated.components,
            });
        });

        collector.on('end', async () => {
            try {
                const disabledState = buildLeaderboardPayload({
                    guild: interaction.guild,
                    requesterId: interaction.user.id,
                    type: currentType,
                    page: currentPage,
                    disabled: true,
                });

                await interaction.editReply({
                    embeds: disabledState.embeds,
                    components: disabledState.components,
                });
            } catch {
                // El mensaje pudo haber sido eliminado
            }
        });
    },
};