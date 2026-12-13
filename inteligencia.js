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
    getGuildMetricsStore,
    markMetricsDirty,
} = require('../utils/intelligenceStore');
const {
    getHourlyHeatmap,
    getChannelHealthAnalysis,
    getPredictionsReport,
    detectAnomaliesAndRecommendations,
    buildExecutiveSummaryEmbed,
} = require('../utils/intelligenceEngine');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('inteligencia')
        .setDescription('[Admin] Centro de Nébula Intelligence: análisis, alertas, horarios y predicciones.')
        .addSubcommand((sub) =>
            sub
                .setName('resumen')
                .setDescription('Muestra el informe ejecutivo de actividad, tendencias y recomendaciones.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('canales')
                .setDescription('Analiza qué canales están creciendo y cuáles están perdiendo participación.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('horarios')
                .setDescription('Muestra el mapa térmico de las 24 horas de mayor y menor actividad.')
                .addIntegerOption((opt) =>
                    opt
                        .setName('dias')
                        .setDescription('Ventana de días a analizar (por defecto: 14 días)')
                        .setMinValue(1)
                        .setMaxValue(90)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('predicciones')
                .setDescription('Muestra proyecciones estadísticas de crecimiento y actividad para 7 y 30 días.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('alertas')
                .setDescription('Muestra anomalías detectadas y recomendaciones administrativas actuales.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('Configura zona horaria, canal de alertas automáticas e informes semanales.')
                .addIntegerOption((opt) =>
                    opt
                        .setName('zona_horaria')
                        .setDescription('Diferencia horaria UTC (ej: -5 para Colombia/Perú/México CDMX, -3 Arg, +1 Esp)')
                        .setMinValue(-12)
                        .setMaxValue(14)
                        .setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal_alertas')
                        .setDescription('Canal privado de Staff donde enviar alertas e informes automáticos')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('informe_semanal')
                        .setDescription('¿Enviar automáticamente un informe semanal al canal de alertas?')
                        .setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('umbral_caida')
                        .setDescription('Porcentaje de caída para alertar sobre un canal (ej: 50 para -50%)')
                        .setMinValue(20)
                        .setMaxValue(90)
                        .setRequired(false)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'inteligencia', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar `/inteligencia`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();

        if (subcommand === 'resumen') {
            const embed = buildExecutiveSummaryEmbed(interaction.guild);
            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'canales') {
            const health = getChannelHealthAnalysis(interaction.guildId);

            const topText = health.topActive.length > 0
                ? health.topActive
                    .slice(0, 8)
                    .map((c, i) => `**${i + 1}.** <#${c.channelId}> — \`${c.last7} msgs\` (7d) • \`${c.changePercent >= 0 ? '+' : ''}${c.changePercent}%\``)
                    .join('\n')
                : 'Aún no hay suficientes mensajes registrados en canales.';

            const decliningText = health.decliningChannels.length > 0
                ? health.decliningChannels
                    .map((c) => `📉 <#${c.channelId}> — \`${c.changePercent}%\` (\`${c.last7}\` vs promedio \`${c.baselineWeekly}/sem\`)`)
                    .join('\n')
                : '✅ Ningún canal presenta caídas críticas en los últimos 7 días.';

            const growingText = health.growingChannels.length > 0
                ? health.growingChannels
                    .map((c) => `📈 <#${c.channelId}> — \`+${c.changePercent}%\` (\`${c.last7}\` msgs esta semana)`)
                    .join('\n')
                : 'Sin canales con repunte fuerte todavía.';

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('📡 Inteligencia de Canales — Nébula Eterna')
                .addFields(
                    { name: '🔥 Canales más activos (últimos 7 días)', value: topText, inline: false },
                    { name: '⚠️ Canales perdiendo participación', value: decliningText, inline: false },
                    { name: '🚀 Canales en crecimiento', value: growingText, inline: false }
                )
                .setFooter({ text: 'Comparativa automática frente al promedio semanal previo' })
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'horarios') {
            const days = interaction.options.getInteger('dias') || 14;
            const heatmap = getHourlyHeatmap(interaction.guildId, days);
            const tzSign = heatmap.timezoneOffset >= 0 ? `+${heatmap.timezoneOffset}` : `${heatmap.timezoneOffset}`;

            const rows = [];
            for (let h = 0; h < 24; h += 1) {
                const val = heatmap.hourTotals[h];
                const barCount = Math.round((val / heatmap.maxHourVal) * 10);
                const bar = `${'█'.repeat(barCount)}${'░'.repeat(10 - barCount)}`;
                rows.push(`\`${String(h).padStart(2, '0')}:00\` ${bar} \`${val}\``);
            }

            const peakText = heatmap.totalMessages > 0
                ? heatmap.peakHours.map((p) => `\`${String(p.hour).padStart(2, '0')}:00\` (${p.count} msgs)`).join(' • ')
                : 'Sin actividad aún';

            const quietText = heatmap.totalMessages > 0
                ? heatmap.quietHours.map((q) => `\`${String(q.hour).padStart(2, '0')}:00\` (${q.count} msgs)`).join(' • ')
                : 'Sin actividad aún';

            const embed = new EmbedBuilder()
                .setColor(0x00cec9)
                .setTitle(`⏰ Mapa Térmico de Actividad (Últimos ${days} días • UTC${tzSign})`)
                .setDescription(
                    `**Total analizado:** \`${heatmap.totalMessages}\` mensajes\n` +
                    `**🔥 Horas pico:** ${peakText}\n` +
                    `**🌙 Horas más tranquilas:** ${quietText}\n\n` +
                    `${rows.slice(0, 12).join('\n')}`
                )
                .addFields({
                    name: 'Segunda mitad del día (12:00 – 23:00)',
                    value: rows.slice(12).join('\n'),
                    inline: false,
                })
                .setFooter({ text: `Zona horaria configurada: UTC${tzSign} (cámbiala con /inteligencia configurar)` })
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'predicciones') {
            const pred = getPredictionsReport(interaction.guildId);

            const embed = new EmbedBuilder()
                .setColor(0x9b59b6)
                .setTitle('🔮 Proyecciones Estadísticas — Nébula Eterna')
                .setDescription(
                    `**Días reales analizados:** \`${pred.daysWithData} día(s)\`\n` +
                    `**Nivel de confianza:** \`${pred.confidence}\`\n\n` +
                    '*Nota: Estas cifras son estimaciones matemáticas basadas en regresión lineal y promedio móvil reciente, nunca certezas absolutas.*'
                )
                .addFields(
                    {
                        name: '💬 Actividad de Mensajes',
                        value:
                            `${pred.messages.trend}\n` +
                            `Media diaria actual: \`${pred.messages.dailyAvg7d} msgs/día\`\n` +
                            `Estimado próximos 7 días: \`~${pred.messages.next7d} msgs\`\n` +
                            `Estimado próximos 30 días: \`~${pred.messages.next30d} msgs\``,
                        inline: false,
                    },
                    {
                        name: '🎙️ Actividad en Voz',
                        value:
                            `${pred.voice.trend}\n` +
                            `Media diaria actual: \`${pred.voice.dailyAvgMinutes7d} min/día\`\n` +
                            `Estimado próximos 7 días: \`~${pred.voice.next7dMinutes} min\`\n` +
                            `Estimado próximos 30 días: \`~${pred.voice.next30dMinutes} min\``,
                        inline: false,
                    },
                    {
                        name: '👥 Crecimiento Neto de Miembros (Entradas - Salidas)',
                        value:
                            `${pred.members.trend}\n` +
                            `Media neta diaria: \`${pred.members.dailyNetAvg7d >= 0 ? '+' : ''}${pred.members.dailyNetAvg7d}/día\`\n` +
                            `Proyección 7 días: \`${pred.members.next7dNet >= 0 ? '+' : ''}${pred.members.next7dNet} miembros\`\n` +
                            `Proyección 30 días: \`${pred.members.next30dNet >= 0 ? '+' : ''}${pred.members.next30dNet} miembros\``,
                        inline: false,
                    }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'alertas') {
            const { alerts, recommendations } = detectAnomaliesAndRecommendations(interaction.guildId);

            const embed = new EmbedBuilder()
                .setColor(alerts.length > 0 ? 0xf0b232 : 0x57f287)
                .setTitle('🚨 Centro de Alertas y Recomendaciones — Nébula Intelligence')
                .setTimestamp();

            if (alerts.length === 0) {
                embed.setDescription('✅ No se detectan anomalías críticas ni caídas bruscas en este momento.');
            } else {
                for (const a of alerts) {
                    embed.addFields({
                        name: `${a.severity} — ${a.title}`,
                        value: a.detail,
                        inline: false,
                    });
                }
            }

            if (recommendations.length > 0) {
                embed.addFields({
                    name: '💡 Recomendaciones para el Equipo Administrativo',
                    value: recommendations.map((r) => `• ${r}`).join('\n'),
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'configurar') {
            const store = getGuildMetricsStore(interaction.guildId);
            const tz = interaction.options.getInteger('zona_horaria');
            const alertChannel = interaction.options.getChannel('canal_alertas');
            const weeklyReport = interaction.options.getBoolean('informe_semanal');
            const dropThreshold = interaction.options.getInteger('umbral_caida');

            if (tz !== null) store.config.timezoneOffset = tz;
            if (alertChannel !== null) store.config.alertChannelId = alertChannel.id;
            if (weeklyReport !== null) store.config.weeklyReportEnabled = weeklyReport;
            if (dropThreshold !== null) store.config.channelDropThresholdPercent = dropThreshold;

            markMetricsDirty(true);

            const tzSign = store.config.timezoneOffset >= 0 ? `+${store.config.timezoneOffset}` : `${store.config.timezoneOffset}`;

            return interaction.reply({
                content:
                    `✅ Configuración de **Nébula Intelligence** actualizada:\n` +
                    `• **Zona horaria:** \`UTC${tzSign}\`\n` +
                    `• **Canal de alertas/informes:** ${store.config.alertChannelId ? `<#${store.config.alertChannelId}>` : 'Usa `/setlogs`'}\n` +
                    `• **Informe semanal automático:** \`${store.config.weeklyReportEnabled ? 'Activado' : 'Desactivado'}\`\n` +
                    `• **Umbral de caída de canales:** \`-${store.config.channelDropThresholdPercent}%\``,
                flags: MessageFlags.Ephemeral,
            });
        }
    },
};