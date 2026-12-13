const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    getGuildSuggestionStore,
    saveSuggestionsStore,
    buildSuggestionPayload,
    resolveSuggestion,
} = require('../utils/suggestions');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('sugerencia')
        .setDescription('Envía sugerencias para Nébula Eterna o gestiona sus votaciones.')
        .addSubcommand((sub) =>
            sub
                .setName('enviar')
                .setDescription('Publica una nueva sugerencia para que la comunidad vote.')
                .addStringOption((opt) =>
                    opt
                        .setName('idea')
                        .setDescription('Describe tu sugerencia claramente')
                        .setMinLength(10)
                        .setMaxLength(1500)
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('responder')
                .setDescription('[Staff] Aprueba, rechaza o marca como implementada una sugerencia.')
                .addIntegerOption((opt) =>
                    opt.setName('id').setDescription('Número ID de la sugerencia').setMinValue(1).setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('estado')
                        .setDescription('Decisión del equipo')
                        .addChoices(
                            { name: '🟢 Aprobada', value: 'approved' },
                            { name: '🔴 Rechazada', value: 'rejected' },
                            { name: '🟣 Implementada', value: 'implemented' }
                        )
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('motivo').setDescription('Explicación o comentario del Staff').setMaxLength(500).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('[Admin] Configura el canal de sugerencias, hilos automáticos y bonus de XP.')
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde se publicarán las sugerencias')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('hilo_automatico').setDescription('¿Crear un hilo de debate automático en cada sugerencia?').setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('xp_aprobada').setDescription('XP de regalo al autor cuando su idea sea aprobada (0 = desactivado)').setMinValue(0).setMaxValue(10000).setRequired(false)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand();
        const store = getGuildSuggestionStore(interaction.guildId);

        if (subcommand === 'configurar') {
            if (!hasCommandPermission(interaction, 'sugerencia-admin', PermissionFlagsBits.Administrator)) {
                return interaction.reply({
                    content: '❌ No tienes autorización para configurar el sistema de sugerencias.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const channel = interaction.options.getChannel('canal');
            const threadEnabled = interaction.options.getBoolean('hilo_automatico');
            const xpReward = interaction.options.getInteger('xp_aprobada');

            if (channel !== null) store.config.channelId = channel.id;
            if (threadEnabled !== null) store.config.threadEnabled = threadEnabled;
            if (xpReward !== null) store.config.xpRewardOnApprove = xpReward;

            saveSuggestionsStore();

            return interaction.reply({
                content:
                    `✅ Configuración de sugerencias actualizada:\n` +
                    `• **Canal:** ${store.config.channelId ? `<#${store.config.channelId}>` : 'Sin definir'}\n` +
                    `• **Hilo de debate:** \`${store.config.threadEnabled ? 'Activado' : 'Desactivado'}\`\n` +
                    `• **Bonus XP al aprobar:** \`${store.config.xpRewardOnApprove} XP\``,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'responder') {
            if (!hasCommandPermission(interaction, 'sugerencia-admin', PermissionFlagsBits.ManageMessages)) {
                return interaction.reply({
                    content: '❌ No tienes autorización para responder sugerencias.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const id = interaction.options.getInteger('id', true);
            const status = interaction.options.getString('estado', true);
            const reason = interaction.options.getString('motivo');

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const result = await resolveSuggestion(interaction, { id, status, reason });
            if (!result.ok) {
                return interaction.editReply({ content: result.message });
            }

            const bonusText = result.xpGranted > 0 ? ` (+${result.xpGranted} XP al autor)` : '';
            return interaction.editReply({
                content: `✅ Sugerencia \`#${id}\` actualizada correctamente${bonusText}.`,
            });
        }

        if (subcommand === 'enviar') {
            if (!store.config.channelId) {
                return interaction.reply({
                    content: '⚠️ El sistema de sugerencias aún no tiene un canal configurado (un administrador debe usar `/sugerencia configurar`).',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetChannel = await interaction.guild.channels.fetch(store.config.channelId).catch(() => null);
            if (!targetChannel || !targetChannel.isTextBased()) {
                return interaction.reply({
                    content: '❌ El canal configurado para sugerencias ya no existe.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const botMember = interaction.guild.members.me;
            const perms = targetChannel.permissionsFor(botMember);
            if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
                return interaction.reply({
                    content: '❌ No tengo permisos suficientes en el canal de sugerencias.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const ideaText = interaction.options.getString('idea', true).trim();
            const id = store.nextId || 1;
            store.nextId = id + 1;

            const suggestion = {
                id,
                guildId: interaction.guildId,
                channelId: targetChannel.id,
                messageId: null,
                threadId: null,
                authorId: interaction.user.id,
                authorAvatar: interaction.user.displayAvatarURL({ size: 256 }),
                text: ideaText,
                status: 'pending',
                upvoters: [],
                downvoters: [],
                staffReason: null,
                resolvedBy: null,
                xpGranted: false,
                createdAt: Date.now(),
            };

            const payload = buildSuggestionPayload(suggestion, interaction.user);
            const sentMessage = await targetChannel.send(payload);
            suggestion.messageId = sentMessage.id;

            if (store.config.threadEnabled && perms.has(PermissionFlagsBits.CreatePublicThreads)) {
                const thread = await sentMessage
                    .startThread({
                        name: `Debate Sugerencia #${id}`,
                        autoArchiveDuration: 1440,
                    })
                    .catch(() => null);
                if (thread) {
                    suggestion.threadId = thread.id;
                }
            }

            store.items[String(id)] = suggestion;
            saveSuggestionsStore();

            return interaction.editReply({
                content: `✅ Tu sugerencia **#${id}** fue publicada en ${targetChannel}.`,
            });
        }
    },
};