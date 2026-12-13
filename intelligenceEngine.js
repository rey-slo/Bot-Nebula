const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { getLogChannel } = require('./storage');
const { getCurrentWeekKey } = require('./xpStorage');
const {
    getLocalDateAndHour,
    getGuildMetricsStore,
    getOrCreateDailyBucket,
    trackUniqueActiveUser,
    markMetricsDirty,
    addTimelineEvent,
    getOrCreateIntelProfile,
    markProfilesDirty,
} = require('./intelligenceStore');

const MEMBER_MILESTONES = [50, 100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];
let isRunningPeriodicCheck = false;

function getPreviousDateKey(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - 1);
    return dt.toISOString().slice(0, 10);
}

function getLastNDaysKeys(timezoneOffset, daysCount) {
    const { dateKey: todayKey } = getLocalDateAndHour(timezoneOffset);
    const [y, m, d] = todayKey.split('-').map(Number);
    const keys = [];

    for (let i = daysCount - 1; i >= 0; i -= 1) {
        const dt = new Date(Date.UTC(y, m - 1, d));
        dt.setUTCDate(dt.getUTCDate() - i);
        keys.push(dt.toISOString().slice(0, 10));
    }

    return keys;
}

function updateUserDailyStreak(guildId, userId, dateKey) {
    const profile = getOrCreateIntelProfile(guildId, userId);

    if (profile.lastActiveDate === dateKey) {
        return profile;
    }

    const yesterdayKey = getPreviousDateKey(dateKey);
    if (profile.lastActiveDate === yesterdayKey) {
        profile.activeDaysStreak = (profile.activeDaysStreak || 0) + 1;
    } else {
        profile.activeDaysStreak = 1;
    }

    profile.lastActiveDate = dateKey;
    if (profile.activeDaysStreak > (profile.bestStreak || 0)) {
        profile.bestStreak = profile.activeDaysStreak;
    }

    markProfilesDirty(false);
    return profile;
}

function recordMessageMetric(guildId, channelId, userId) {
    const store = getGuildMetricsStore(guildId);
    const { dateKey, hour } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guildId, dateKey);

    bucket.messages += 1;
    bucket.hours[hour] = (bucket.hours[hour] || 0) + 1;
    if (channelId) {
        bucket.channels[channelId] = (bucket.channels[channelId] || 0) + 1;
    }

    if (userId) {
        trackUniqueActiveUser(guildId, dateKey, userId);
        updateUserDailyStreak(guildId, userId, dateKey);
    }

    markMetricsDirty(false);
}

function recordVoiceMinuteMetric(guildId, minutesDelta = 1) {
    const store = getGuildMetricsStore(guildId);
    const { dateKey } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guildId, dateKey);

    bucket.voiceMinutes += Math.max(0, Number(minutesDelta) || 0);
    markMetricsDirty(false);
}

function recordVoiceThemeMetric(guildId, theme, minutesDelta = 1) {
    if (!theme) return;
    const store = getGuildMetricsStore(guildId);
    const { dateKey } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guildId, dateKey);

    if (!bucket.voiceThemes || typeof bucket.voiceThemes !== 'object') {
        bucket.voiceThemes = {};
    }

    bucket.voiceThemes[theme] = (bucket.voiceThemes[theme] || 0) + Math.max(0, Number(minutesDelta) || 0);
    markMetricsDirty(false);
}

function getVoiceThemeTelemetry(guildId, days = 30) {
    const store = getGuildMetricsStore(guildId);
    const keys = getLastNDaysKeys(store.config.timezoneOffset, days);
    const totals = {};
    let grandTotal = 0;

    for (const key of keys) {
        const bucket = store.daily[key];
        if (!bucket || !bucket.voiceThemes || typeof bucket.voiceThemes !== 'object') continue;

        for (const [theme, mins] of Object.entries(bucket.voiceThemes)) {
            const val = Number(mins) || 0;
            totals[theme] = (totals[theme] || 0) + val;
            grandTotal += val;
        }
    }

    const items = Object.entries(totals)
        .map(([theme, minutes]) => ({
            theme,
            minutes: Math.round(minutes),
            percent: grandTotal > 0 ? Math.round((minutes / grandTotal) * 100) : 0,
        }))
        .sort((a, b) => b.minutes - a.minutes);

    return {
        days,
        totalMinutes: Math.round(grandTotal),
        items,
    };
}

function recordMemberFlow(guild, type) {
    if (!guild) return;
    const store = getGuildMetricsStore(guild.id);
    const { dateKey } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guild.id, dateKey);

    if (type === 'join') {
        bucket.joins += 1;

        const count = guild.memberCount || 0;
        const reached = MEMBER_MILESTONES.filter((m) => count >= m && m > (store.lastMemberMilestone || 0));
        if (reached.length > 0) {
            const topMilestone = reached[reached.length - 1];
            store.lastMemberMilestone = topMilestone;
            addTimelineEvent(guild.id, {
                date: dateKey,
                category: 'hito_auto',
                title: `Comunidad alcanzó ${topMilestone} miembros`,
                description: `Nébula Eterna superó la marca de ${topMilestone} miembros totales.`,
                autoGenerated: true,
            });
        }
    } else if (type === 'leave') {
        bucket.leaves += 1;
    }

    markMetricsDirty(false);
}

function recordSecurityTrigger(guildId, type = 'automod') {
    const store = getGuildMetricsStore(guildId);
    const { dateKey } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guildId, dateKey);

    if (type === 'raid') {
        bucket.raidTriggers += 1;
    } else {
        bucket.automodTriggers += 1;
    }

    markMetricsDirty(false);
}

function recordTicketMetric(guildId) {
    const store = getGuildMetricsStore(guildId);
    const { dateKey } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guildId, dateKey);

    bucket.ticketsOpened += 1;
    markMetricsDirty(false);
}

function recordSuggestionMetric(guildId) {
    const store = getGuildMetricsStore(guildId);
    const { dateKey } = getLocalDateAndHour(store.config.timezoneOffset);
    const { bucket } = getOrCreateDailyBucket(guildId, dateKey);

    bucket.suggestionsCreated += 1;
    markMetricsDirty(false);
}

function computeMeanAndStd(values) {
    if (!values || values.length === 0) return { mean: 0, stdDev: 0 };
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((acc, v) => acc + ((v - mean) ** 2), 0) / values.length;
    return { mean, stdDev: Math.sqrt(variance) };
}

function computeLinearRegression(values) {
    const n = values.length;
    if (n < 2) {
        return { slope: 0, intercept: values[0] || 0, r2: 0 };
    }

    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;

    for (let i = 0; i < n; i += 1) {
        sumX += i;
        sumY += values[i];
        sumXY += i * values[i];
        sumXX += i * i;
    }

    const denominator = n * sumXX - sumX * sumX;
    if (denominator === 0) {
        return { slope: 0, intercept: sumY / n, r2: 0 };
    }

    const slope = (n * sumXY - sumX * sumY) / denominator;
    const intercept = (sumY - slope * sumX) / n;

    const meanY = sumY / n;
    let ssTot = 0;
    let ssRes = 0;
    for (let i = 0; i < n; i += 1) {
        const predicted = slope * i + intercept;
        ssTot += (values[i] - meanY) ** 2;
        ssRes += (values[i] - predicted) ** 2;
    }

    const r2 = ssTot === 0 ? 0 : Math.max(0, 1 - ssRes / ssTot);
    return { slope, intercept, r2 };
}

function summarizeDays(store, keys) {
    const summary = {
        messages: 0,
        voiceMinutes: 0,
        joins: 0,
        leaves: 0,
        automodTriggers: 0,
        raidTriggers: 0,
        ticketsOpened: 0,
        suggestionsCreated: 0,
        avgUniqueUsers: 0,
        daysWithData: 0,
    };

    let uniqueSum = 0;
    for (const k of keys) {
        const b = store.daily[k];
        if (!b) continue;
        summary.daysWithData += 1;
        summary.messages += b.messages || 0;
        summary.voiceMinutes += b.voiceMinutes || 0;
        summary.joins += b.joins || 0;
        summary.leaves += b.leaves || 0;
        summary.automodTriggers += b.automodTriggers || 0;
        summary.raidTriggers += b.raidTriggers || 0;
        summary.ticketsOpened += b.ticketsOpened || 0;
        summary.suggestionsCreated += b.suggestionsCreated || 0;
        uniqueSum += b.uniqueActiveUsers || 0;
    }

    summary.avgUniqueUsers = summary.daysWithData > 0
        ? Math.round(uniqueSum / summary.daysWithData)
        : 0;

    return summary;
}

function getHourlyHeatmap(guildId, days = 14) {
    const store = getGuildMetricsStore(guildId);
    const keys = getLastNDaysKeys(store.config.timezoneOffset, days);
    const hourTotals = new Array(24).fill(0);

    for (const key of keys) {
        const bucket = store.daily[key];
        if (!bucket || !Array.isArray(bucket.hours)) continue;
        for (let h = 0; h < 24; h += 1) {
            hourTotals[h] += bucket.hours[h] || 0;
        }
    }

    const totalMessages = hourTotals.reduce((a, b) => a + b, 0);
    const maxHourVal = Math.max(1, ...hourTotals);

    const indexed = hourTotals.map((count, hour) => ({ hour, count }));
    const peakHours = [...indexed].sort((a, b) => b.count - a.count).slice(0, 3);
    const quietHours = [...indexed].sort((a, b) => a.count - b.count).slice(0, 3);

    return {
        timezoneOffset: store.config.timezoneOffset,
        hourTotals,
        totalMessages,
        maxHourVal,
        peakHours,
        quietHours,
    };
}

function getChannelHealthAnalysis(guildId) {
    const store = getGuildMetricsStore(guildId);
    const keys28 = getLastNDaysKeys(store.config.timezoneOffset, 28);
    const prev21Keys = keys28.slice(0, 21);
    const last7Keys = keys28.slice(21);

    const channelMap = new Map();

    for (const key of prev21Keys) {
        const b = store.daily[key];
        if (!b || !b.channels) continue;
        for (const [chId, count] of Object.entries(b.channels)) {
            if (!channelMap.has(chId)) {
                channelMap.set(chId, { channelId: chId, prev21: 0, last7: 0 });
            }
            channelMap.get(chId).prev21 += count;
        }
    }

    for (const key of last7Keys) {
        const b = store.daily[key];
        if (!b || !b.channels) continue;
        for (const [chId, count] of Object.entries(b.channels)) {
            if (!channelMap.has(chId)) {
                channelMap.set(chId, { channelId: chId, prev21: 0, last7: 0 });
            }
            channelMap.get(chId).last7 += count;
        }
    }

    const thresholdPercent = Number(store.config.channelDropThresholdPercent) || 50;
    const minBaseline = Number(store.config.minBaselineWeeklyMsgs) || 20;

    const allChannels = Array.from(channelMap.values()).map((c) => {
        const baselineWeekly = c.prev21 / 3;
        let changePercent = 0;
        if (baselineWeekly > 0) {
            changePercent = Math.round(((c.last7 - baselineWeekly) / baselineWeekly) * 100);
        } else if (c.last7 > 0) {
            changePercent = 100;
        }
        return {
            channelId: c.channelId,
            last7: c.last7,
            baselineWeekly: Math.round(baselineWeekly),
            changePercent,
        };
    });

    const topActive = [...allChannels]
        .filter((c) => c.last7 > 0)
        .sort((a, b) => b.last7 - a.last7)
        .slice(0, 10);

    const decliningChannels = allChannels
        .filter((c) => c.baselineWeekly >= minBaseline && c.changePercent <= -thresholdPercent)
        .sort((a, b) => a.changePercent - b.changePercent)
        .slice(0, 8);

    const growingChannels = allChannels
        .filter((c) => c.baselineWeekly >= 10 && c.changePercent >= 35)
        .sort((a, b) => b.changePercent - a.changePercent)
        .slice(0, 5);

    return { topActive, decliningChannels, growingChannels };
}

function getPredictionsReport(guildId) {
    const store = getGuildMetricsStore(guildId);
    const keys21 = getLastNDaysKeys(store.config.timezoneOffset, 21);

    const msgSeries = [];
    const voiceSeries = [];
    const netGrowthSeries = [];
    let daysWithData = 0;

    for (const key of keys21) {
        const b = store.daily[key];
        if (b) {
            daysWithData += 1;
            msgSeries.push(b.messages || 0);
            voiceSeries.push(Math.round(b.voiceMinutes || 0));
            netGrowthSeries.push((b.joins || 0) - (b.leaves || 0));
        } else {
            msgSeries.push(0);
            voiceSeries.push(0);
            netGrowthSeries.push(0);
        }
    }

    const msgReg = computeLinearRegression(msgSeries);
    const voiceReg = computeLinearRegression(voiceSeries);
    const growthReg = computeLinearRegression(netGrowthSeries);

    const recent7Msgs = msgSeries.slice(-7).reduce((a, b) => a + b, 0) / 7;
    const recent7Voice = voiceSeries.slice(-7).reduce((a, b) => a + b, 0) / 7;
    const recent7Net = netGrowthSeries.slice(-7).reduce((a, b) => a + b, 0) / 7;

    const projectTotal = (recentAvg, slope, daysAhead) => {
        const dampedSlope = slope * 0.5;
        let sum = 0;
        for (let d = 1; d <= daysAhead; d += 1) {
            sum += Math.max(0, recentAvg + dampedSlope * d);
        }
        return Math.round(sum);
    };

    const projectNetMembers = (recentNetAvg, slope, daysAhead) => {
        const dampedSlope = slope * 0.35;
        let sum = 0;
        for (let d = 1; d <= daysAhead; d += 1) {
            sum += recentNetAvg + dampedSlope * d;
        }
        return Math.round(sum);
    };

    let confidence = 'Baja (pocos días registrados)';
    if (daysWithData >= 14 && msgReg.r2 >= 0.45) {
        confidence = 'Alta';
    } else if (daysWithData >= 7) {
        confidence = 'Media';
    }

    const describeTrend = (slope, avg) => {
        const threshold = Math.max(1, avg * 0.03);
        if (slope > threshold) return '📈 Tendencia al alza';
        if (slope < -threshold) return '📉 Tendencia a la baja';
        return '➡️ Tendencia estable';
    };

    return {
        daysWithData,
        confidence,
        messages: {
            dailyAvg7d: Math.round(recent7Msgs),
            trend: describeTrend(msgReg.slope, recent7Msgs),
            next7d: projectTotal(recent7Msgs, msgReg.slope, 7),
            next30d: projectTotal(recent7Msgs, msgReg.slope, 30),
        },
        voice: {
            dailyAvgMinutes7d: Math.round(recent7Voice),
            trend: describeTrend(voiceReg.slope, recent7Voice),
            next7dMinutes: projectTotal(recent7Voice, voiceReg.slope, 7),
            next30dMinutes: projectTotal(recent7Voice, voiceReg.slope, 30),
        },
        members: {
            dailyNetAvg7d: Number(recent7Net.toFixed(1)),
            trend: describeTrend(growthReg.slope, Math.abs(recent7Net) + 1),
            next7dNet: projectNetMembers(recent7Net, growthReg.slope, 7),
            next30dNet: projectNetMembers(recent7Net, growthReg.slope, 30),
        },
    };
}

function detectAnomaliesAndRecommendations(guildId) {
    const store = getGuildMetricsStore(guildId);
    const keys15 = getLastNDaysKeys(store.config.timezoneOffset, 15);
    const todayKey = keys15[keys15.length - 1];
    const yesterdayKey = keys15[keys15.length - 2];
    const baselineKeys = keys15.slice(0, 14);

    const todayBucket = store.daily[todayKey] || {};
    const yesterdayBucket = store.daily[yesterdayKey] || {};

    const baselineMsgs = baselineKeys.map((k) => store.daily[k]?.messages || 0);
    const baselineAutomod = baselineKeys.map((k) => store.daily[k]?.automodTriggers || 0);

    const msgStats = computeMeanAndStd(baselineMsgs);
    const autoStats = computeMeanAndStd(baselineAutomod);
    const zThreshold = Number(store.config.anomalyZThreshold) || 2.0;

    const alerts = [];
    const recommendations = [];

    const todayAuto = todayBucket.automodTriggers || 0;
    const todayRaid = todayBucket.raidTriggers || 0;
    if (todayRaid > 0 || (todayAuto >= 8 && todayAuto >= autoStats.mean + zThreshold * autoStats.stdDev)) {
        alerts.push({
            key: 'spam_wave',
            severity: '🔴 Alta',
            title: 'Oleada inusual de Spam / Seguridad detectada',
            detail: `Hoy van \`${todayAuto}\` activaciones de AutoMod y \`${todayRaid}\` alertas Anti-Raid (promedio previo: \`${Math.round(autoStats.mean)}/día\`).`,
        });
        recommendations.push('Revisa `/automod ver` y considera activar temporalmente timeout automático o modo lento en canales generales.');
    }

    const yestMsgs = yesterdayBucket.messages || 0;
    if (msgStats.mean >= 25 && yestMsgs <= Math.max(0, msgStats.mean - 1.5 * msgStats.stdDev)) {
        const dropPct = Math.round(((msgStats.mean - yestMsgs) / msgStats.mean) * 100);
        alerts.push({
            key: 'activity_drop',
            severity: '🟡 Media',
            title: 'Caída brusca de actividad global',
            detail: `Ayer se registraron \`${yestMsgs}\` mensajes (\`-${dropPct}%\` respecto al promedio de \`${Math.round(msgStats.mean)}/día\`).`,
        });
        recommendations.push('Programa un evento, encuesta o `/anuncio` en las horas pico reales de tu comunidad para reactivar el chat.');
    }

    const channelHealth = getChannelHealthAnalysis(guildId);
    if (channelHealth.decliningChannels.length > 0) {
        const topDrops = channelHealth.decliningChannels
            .slice(0, 3)
            .map((c) => `<#${c.channelId}> (\`${c.changePercent}%\`)`)
            .join(', ');

        alerts.push({
            key: 'channel_decay',
            severity: '🟡 Media',
            title: 'Canales perdiendo participación',
            detail: `Descenso significativo en los últimos 7 días: ${topDrops}.`,
        });
        recommendations.push(`Evalúa dinamizar ${channelHealth.decliningChannels.slice(0, 2).map((c) => `<#${c.channelId}>`).join(' y ')} o fusionar canales redundantes.`);
    }

    const last7Summary = summarizeDays(store, keys15.slice(-7));
    if (last7Summary.leaves - last7Summary.joins >= 3) {
        alerts.push({
            key: 'retention_outflow',
            severity: '🟡 Media',
            title: 'Balance negativo de retención semanal',
            detail: `Últimos 7 días: \`+${last7Summary.joins}\` ingresos frente a \`-${last7Summary.leaves}\` salidas.`,
        });
        recommendations.push('Revisa el mensaje de `/bienvenida` y los canales iniciales para mejorar la primera impresión de nuevos miembros.');
    }

    const heatmap = getHourlyHeatmap(guildId, 14);
    if (heatmap.totalMessages >= 20) {
        const bestHours = heatmap.peakHours.map((h) => `\`${String(h.hour).padStart(2, '0')}:00\``).join(', ');
        const tzSign = heatmap.timezoneOffset >= 0 ? `+${heatmap.timezoneOffset}` : `${heatmap.timezoneOffset}`;
        recommendations.push(`Tus horas de mayor vida son ${bestHours} (UTC${tzSign}). Es la mejor franja para publicar anuncios importantes.`);
    }

    return { alerts, recommendations, channelHealth, last7Summary };
}

function buildExecutiveSummaryEmbed(guild) {
    const store = getGuildMetricsStore(guild.id);
    const keys14 = getLastNDaysKeys(store.config.timezoneOffset, 14);
    const prev7 = summarizeDays(store, keys14.slice(0, 7));
    const last7 = summarizeDays(store, keys14.slice(7));

    const pctDiff = (curr, prev) => {
        if (prev === 0) return curr > 0 ? '+100%' : '0%';
        const diff = Math.round(((curr - prev) / prev) * 100);
        return diff >= 0 ? `+${diff}%` : `${diff}%`;
    };

    const heatmap = getHourlyHeatmap(guild.id, 14);
    const tzSign = store.config.timezoneOffset >= 0 ? `+${store.config.timezoneOffset}` : `${store.config.timezoneOffset}`;
    const peakText = heatmap.totalMessages > 0
        ? heatmap.peakHours.map((h) => `\`${String(h.hour).padStart(2, '0')}:00\` (${h.count})`).join(' • ')
        : 'Sin datos suficientes';

    const analysis = detectAnomaliesAndRecommendations(guild.id);
    const recText = analysis.recommendations.length > 0
        ? analysis.recommendations.slice(0, 3).map((r) => `• ${r}`).join('\n')
        : '• Todo estable. Sigue recopilando datos diarios para recomendaciones más precisas.';

    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`🧠 Nébula Intelligence — Informe de ${guild.name}`)
        .setThumbnail(guild.iconURL({ size: 256 }) || null)
        .setDescription('Comparativa de los **últimos 7 días** frente a la semana anterior.')
        .addFields(
            {
                name: '💬 Mensajes (7d)',
                value: `\`${last7.messages}\` (${pctDiff(last7.messages, prev7.messages)})`,
                inline: true,
            },
            {
                name: '🎙️ Voz (7d)',
                value: `\`${Math.round(last7.voiceMinutes)} min\` (${pctDiff(last7.voiceMinutes, prev7.voiceMinutes)})`,
                inline: true,
            },
            {
                name: '👥 Activos/día prom.',
                value: `\`${last7.avgUniqueUsers}\` usuarios`,
                inline: true,
            },
            {
                name: '📈 Flujo de Miembros (7d)',
                value: `Entradas: \`+${last7.joins}\` | Salidas: \`-${last7.leaves}\` | Neto: \`${last7.joins - last7.leaves >= 0 ? '+' : ''}${last7.joins - last7.leaves}\``,
                inline: false,
            },
            {
                name: '🛡️ Seguridad y Soporte (7d)',
                value: `AutoMod: \`${last7.automodTriggers}\` | Tickets: \`${last7.ticketsOpened}\` | Ideas: \`${last7.suggestionsCreated}\``,
                inline: false,
            },
            {
                name: `⏰ Horas Pico (UTC${tzSign})`,
                value: peakText,
                inline: false,
            },
            {
                name: '💡 Recomendaciones Inteligentes',
                value: recText,
                inline: false,
            }
        )
        .setFooter({ text: 'Nébula Intelligence • Análisis privado sin almacenar contenido de mensajes' })
        .setTimestamp();
}

async function runPeriodicIntelligenceCheck(readyClient) {
    if (isRunningPeriodicCheck) return;
    isRunningPeriodicCheck = true;

    const now = Date.now();
    const ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

    try {
        for (const guild of readyClient.guilds.cache.values()) {
            const store = getGuildMetricsStore(guild.id);
            const targetChannelId = store.config.alertChannelId || getLogChannel(guild.id);
            if (!targetChannelId) continue;

            const channel = await guild.channels.fetch(targetChannelId).catch(() => null);
            if (!channel || !channel.isTextBased()) continue;

            const botMember = guild.members.me;
            const perms = channel.permissionsFor(botMember);
            if (
                !perms ||
                !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
            ) {
                continue;
            }

            const { alerts, recommendations } = detectAnomaliesAndRecommendations(guild.id);
            const freshAlerts = alerts.filter((a) => {
                const lastSent = store.alertCooldowns[a.key] || 0;
                return now - lastSent >= ALERT_COOLDOWN_MS;
            });

            if (freshAlerts.length > 0) {
                for (const a of freshAlerts) {
                    store.alertCooldowns[a.key] = now;
                }
                markMetricsDirty(false);

                const alertEmbed = new EmbedBuilder()
                    .setColor(0xf0b232)
                    .setTitle('🚨 Centro de Alertas Inteligentes — Nébula Intelligence')
                    .setTimestamp();

                for (const a of freshAlerts) {
                    alertEmbed.addFields({
                        name: `${a.severity} — ${a.title}`,
                        value: a.detail,
                        inline: false,
                    });
                }

                if (recommendations.length > 0) {
                    alertEmbed.addFields({
                        name: '💡 Recomendaciones sugeridas',
                        value: recommendations.slice(0, 3).map((r) => `• ${r}`).join('\n'),
                        inline: false,
                    });
                }

                await channel.send({ embeds: [alertEmbed] }).catch(() => null);
            }

            if (store.config.weeklyReportEnabled) {
                const weekKey = getCurrentWeekKey();
                if (store.config.lastWeeklyReportKey !== weekKey) {
                    const isFirstInit = store.config.lastWeeklyReportKey === null;
                    store.config.lastWeeklyReportKey = weekKey;
                    markMetricsDirty(true);

                    if (!isFirstInit) {
                        const summaryEmbed = buildExecutiveSummaryEmbed(guild);
                        await channel.send({ embeds: [summaryEmbed] }).catch(() => null);
                    }
                }
            }
        }
    } catch (error) {
        console.error('❌ Error en runPeriodicIntelligenceCheck:', error);
    } finally {
        isRunningPeriodicCheck = false;
    }
}

module.exports = {
    recordMessageMetric,
    recordVoiceMinuteMetric,
    recordVoiceThemeMetric,
    getVoiceThemeTelemetry,
    recordMemberFlow,
    recordSecurityTrigger,
    recordTicketMetric,
    recordSuggestionMetric,
    getHourlyHeatmap,
    getChannelHealthAnalysis,
    getPredictionsReport,
    detectAnomaliesAndRecommendations,
    buildExecutiveSummaryEmbed,
    runPeriodicIntelligenceCheck,
};