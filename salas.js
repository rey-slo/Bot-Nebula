const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    VOICE_THEMES,
    getGuildVoiceStore,
    saveVoiceRoomsStore,
    buildGeneralVoicePanelPayload,
} = require('../utils/voiceRooms');
const { getVoiceThemeTelemetry } = require('../utils/intelligenceEngine');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('salas')
        .setDescription('Configura las Salas de Voz Temporales ("Join to Create") y consulta su telemetría.')
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('[Admin] Configura el canal creador, categoría, límite y bonus de Sala Llena.')
                .addBooleanOption((opt) =>
                    opt.setName('activo').setDescription('Activar o desactivar las salas temporales').setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal_creador')
                        .setDescription('Canal de voz existente al que entrarán los usuarios para crear su sala')
                        .addChannelTypes(ChannelType.GuildVoice)
                        .setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('categoria')
                        .setDescription('Categoría donde aparecerán las salas temporales')
                        .addChannelTypes(ChannelType.GuildCategory)
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('crear_canal_automatico')
                        .setDescription('Pon True para que el bot cree automáticamente "➕┆Crear Sala"')
                        .setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('limite_defecto')
                        .setDescription('Límite inicial de usuarios por sala (0 = ilimitado, máx 99)')
                        .setMinValue(0)
                        .setMaxValue(99)
                        .setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('usuarios_bonus_xp')
                        .setDescription('Mínimo de usuarios activos para activar el +25% XP (por defecto: 5)')
                        .setMinValue(2)
                        .setMaxValue(20)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('panel')
                .setDescription('[Admin] Envía un panel general fijo para configurar la sala temporal donde estés conectado.')
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde enviar el panel general (por defecto: este canal)')
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement,
                            ChannelType.GuildVoice
                        )
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('ver').setDescription('[Admin] Muestra la configuración y salas temporales activas en este momento.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('tematicas')
                .setDescription('[Admin] Telemetría de Nébula Intelligence sobre qué temáticas retienen más tiempo en voz.')
                .addIntegerOption((opt) =>
                    opt.setName('dias').setDescription('Días a analizar (por defecto: 30)').setMinValue(1).setMaxValue(90).setRequired(false)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'salas', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar `/salas`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const store = getGuildVoiceStore(interaction.guildId);

        if (subcommand === 'configurar') {
            const active = interaction.options.getBoolean('activo');
            const creatorChannel = interaction.options.getChannel('canal_creador');
            const category = interaction.options.getChannel('categoria');
            const autoCreate = interaction.options.getBoolean('crear_canal_automatico') ?? false;
            const defaultLimit = interaction.options.getInteger('limite_defecto');
            const bonusMinUsers = interaction.options.getInteger('usuarios_bonus_xp');

            const botMember = interaction.guild.members.me;
            if (
                !botMember ||
                !botMember.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers])
            ) {
                return interaction.reply({
                    content: '❌ Necesito los permisos `Gestionar Canales` y `Mover Miembros` para gestionar salas temporales.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (category !== null) store.config.categoryId = category.id;
            if (creatorChannel !== null) store.config.creatorChannelId = creatorChannel.id;
            if (defaultLimit !== null) store.config.defaultLimit = defaultLimit;
            if (bonusMinUsers !== null) store.config.fullRoomMinUsers = bonusMinUsers;

            if (autoCreate && !creatorChannel) {
                const created = await interaction.guild.channels
                    .create({
                        name: '➕┆Crear Sala',
                        type: ChannelType.GuildVoice,
                        parent: store.config.categoryId || null,
                        reason: `[Salas Temporales] Canal creador configurado por ${interaction.user.tag}`,
                    })
                    .catch(() => null);

                if (!created) {
                    return interaction.reply({
                        content: '❌ No pude crear el canal `➕┆Crear Sala`. Verifica mis permisos.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                store.config.creatorChannelId = created.id;
                store.config.enabled = active !== null ? active : true;
            } else if (active !== null) {
                store.config.enabled = active;
            } else if (creatorChannel) {
                store.config.enabled = true;
            }

            saveVoiceRoomsStore();

            return interaction.reply({
                content:
                    `✅ Configuración de **Salas Temporales** guardada:\n` +
                    `• **Estado:** ${store.config.enabled ? '🟢 Activado' : '⛔ Desactivado'}\n` +
                    `• **Canal Creador:** ${store.config.creatorChannelId ? `<#${store.config.creatorChannelId}>` : 'Sin configurar'}\n` +
                    `• **Categoría:** ${store.config.categoryId ? `<#${store.config.categoryId}>` : 'Automática'}\n` +
                    `• **Límite por defecto:** \`${store.config.defaultLimit === 0 ? 'Ilimitado' : store.config.defaultLimit}\`\n` +
                    `• **Bonus Sala Llena (+25% XP):** a partir de \`${store.config.fullRoomMinUsers}\` usuarios activos`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'panel') {
            const targetChannel = interaction.options.getChannel('canal') || interaction.channel;

            if (!targetChannel || !targetChannel.isTextBased()) {
                return interaction.reply({
                    content: '❌ El canal seleccionado no admite mensajes de texto.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const botMember = interaction.guild.members.me;
            const perms = botMember ? targetChannel.permissionsFor(botMember) : null;
            if (
                !perms ||
                !perms.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.EmbedLinks,
                ])
            ) {
                return interaction.reply({
                    content: `❌ No tengo permisos suficientes (\`Ver Canal\`, \`Enviar Mensajes\`, \`Insertar Enlaces\`) en <#${targetChannel.id}>.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const payload = buildGeneralVoicePanelPayload(interaction.guild);
            await targetChannel.send(payload);

            store.config.panelChannelId = targetChannel.id;
            saveVoiceRoomsStore();

            return interaction.reply({
                content: `✅ Panel general de configuración de salas enviado a <#${targetChannel.id}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'ver') {
            const activeList = Object.values(store.activeRooms);
            const activeLines = activeList.length > 0
                ? activeList
                    .slice(0, 15)
                    .map((r) => {
                        const theme = VOICE_THEMES[r.theme] || VOICE_THEMES.charla;
                        return `• <#${r.channelId}> — ${theme.emoji} ${theme.label} | Dueño: <@${r.ownerId}>`;
                    })
                    .join('\n')
                : 'Ninguna sala temporal abierta ahora mismo.';

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('🎙️ Salas de Voz Dinámicas — Estado')
                .addFields(
                    { name: '🔌 Estado', value: store.config.enabled ? '🟢 Activado' : '⛔ Desactivado', inline: true },
                    { name: '➕ Canal Creador', value: store.config.creatorChannelId ? `<#${store.config.creatorChannelId}>` : 'Sin definir', inline: true },
                    { name: '🎛️ Panel General', value: store.config.panelChannelId ? `<#${store.config.panelChannelId}>` : 'Sin definir', inline: true },
                    { name: '✨ Bonus +25% XP', value: `\`${store.config.fullRoomMinUsers}+\` activos`, inline: true },
                    { name: `🔊 Salas Activas (${activeList.length})`, value: activeLines, inline: false }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'tematicas') {
            const days = interaction.options.getInteger('dias') || 30;
            const telemetry = getVoiceThemeTelemetry(interaction.guildId, days);

            const embed = new EmbedBuilder()
                .setColor(0x00cec9)
                .setTitle(`📊 Telemetría de Temáticas en Voz (Últimos ${days} días)`)
                .setFooter({ text: 'Nébula Intelligence • Retención por temática de salas temporales' })
                .setTimestamp();

            if (telemetry.items.length === 0) {
                embed.setDescription('Aún no hay minutos registrados en salas de voz temporales.');
            } else {
                const maxMins = Math.max(1, telemetry.items[0].minutes);
                const lines = telemetry.items.map((item, idx) => {
                    const meta = VOICE_THEMES[item.theme] || { label: item.theme, emoji: '🎙️' };
                    const barLen = Math.round((item.minutes / maxMins) * 10);
                    const bar = `${'█'.repeat(barLen)}${'░'.repeat(10 - barLen)}`;
                    const hours = (item.minutes / 60).toFixed(1);
                    return `**${idx + 1}. ${meta.emoji} ${meta.label}**\n${bar} \`${item.minutes} min\` (\`${hours} h\` • ${item.percent}%)`;
                });

                embed.setDescription(
                    `**Total acumulado en salas temporales:** \`${telemetry.totalMinutes} min\` (\`${(telemetry.totalMinutes / 60).toFixed(1)} h\`)\n\n` +
                    lines.join('\n\n')
                );
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};