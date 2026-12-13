const { getOrCreateUserXp, getGuildUsersList } = require('./xpStorage');
const { getUserGlobalRankPosition, formatNumber, formatVoiceTime } = require('./xpEngine');
const { getOrCreateIntelProfile, markProfilesDirty } = require('./intelligenceStore');

const evalCooldownMap = new Map();

const ACHIEVEMENTS_CATALOG = [
    {
        id: 'first_signal',
        emoji: '📡',
        name: 'Primera Señal',
        description: 'Envía tu primer mensaje válido en el sistema de experiencia.',
        rewardText: 'Inicio del expediente cósmico',
    },
    {
        id: 'chatter_100',
        emoji: '💬',
        name: 'Cronista Estelar',
        description: 'Alcanza 100 mensajes válidos enviados en Nébula Eterna.',
        rewardText: 'Reconocimiento de comunicación',
    },
    {
        id: 'chatter_500',
        emoji: '🛰️',
        name: 'Transmisor Galáctico',
        description: 'Alcanza 500 mensajes válidos enviados en Nébula Eterna.',
        rewardText: 'Reconocimiento de veterano en chat',
    },
    {
        id: 'voice_60',
        emoji: '🎙️',
        name: 'Frecuencia Orbital',
        description: 'Acumula 1 hora en canales de voz activos.',
        rewardText: 'Reconocimiento inicial en voz',
    },
    {
        id: 'voice_600',
        emoji: '🎧',
        name: 'Voz de la Galaxia',
        description: 'Acumula 10 horas en canales de voz activos.',
        rewardText: 'Reconocimiento de orador',
    },
    {
        id: 'level_5',
        emoji: '🚀',
        name: 'Despegue Cósmico',
        description: 'Alcanza el Nivel 5 en Nébula Eterna.',
        rewardText: 'Hito de nivel 5',
    },
    {
        id: 'level_15',
        emoji: '🌌',
        name: 'Navegante de Nebulosa',
        description: 'Alcanza el Nivel 15 en Nébula Eterna.',
        rewardText: 'Hito de nivel 15',
    },
    {
        id: 'level_30',
        emoji: '🛸',
        name: 'Comandante Astral',
        description: 'Alcanza el Nivel 30 en Nébula Eterna.',
        rewardText: 'Hito de nivel 30',
    },
    {
        id: 'streak_7',
        emoji: '🔥',
        name: 'Constancia Estelar',
        description: 'Mantén una racha de 7 días consecutivos de actividad.',
        rewardText: 'Reconocimiento de constancia',
    },
    {
        id: 'streak_30',
        emoji: '💎',
        name: 'Núcleo Inmutable',
        description: 'Mantén una racha de 30 días consecutivos de actividad.',
        rewardText: 'Reconocimiento élite de lealtad',
    },
    {
        id: 'idea_architect',
        emoji: '💡',
        name: 'Arquitecto de Ideas',
        description: 'Logra que una sugerencia tuya sea aprobada o implementada.',
        rewardText: 'Contribución comunitaria verificada',
    },
    {
        id: 'top_10',
        emoji: '🏆',
        name: 'Pilar de Nébula',
        description: 'Ingresa al Top 10 de la clasificación global de XP.',
        rewardText: 'Élite de clasificación',
    },
];

function getUserDynamicArchetype(xpRecord, profile) {
    const msgs = xpRecord?.messagesCount || 0;
    const voiceMins = Math.floor((xpRecord?.voiceSeconds || 0) / 60);
    const streak = profile?.activeDaysStreak || 0;
    const unlocked = profile?.unlockedAchievements || [];

    if (unlocked.includes('idea_architect') && msgs >= 50) {
        return {
            title: 'Arquitecto Visionario',
            reason: 'Aporta ideas aprobadas y participa activamente en la evolución del servidor.',
        };
    }

    if (voiceMins >= 120 && voiceMins > msgs * 1.5) {
        return {
            title: 'Orador de la Galaxia',
            reason: 'Su presencia destaca principalmente en canales de voz y llamadas comunitarias.',
        };
    }

    if (streak >= 7) {
        return {
            title: 'Guardián Constante',
            reason: `Mantiene una presencia diaria constante (${streak} día(s) seguidos).`,
        };
    }

    if (msgs >= 150) {
        return {
            title: 'Cronista Estelar',
            reason: 'Mantiene vivos los canales de texto con participación frecuente.',
        };
    }

    if ((xpRecord?.level || 0) >= 5) {
        return {
            title: 'Explorador Orbital',
            reason: 'Avanza de forma equilibrada entre actividad social y progresión.',
        };
    }

    return {
        title: 'Viajero Emergente',
        reason: 'Está iniciando su trayectoria dentro de Nébula Eterna.',
    };
}

function getUserComparativeStats(guildId, userId) {
    const allUsers = getGuildUsersList(guildId);
    const userRecord = getOrCreateUserXp(guildId, userId);

    const activeUsers = allUsers.filter((u) => (u.totalXp || 0) > 0);
    const count = Math.max(1, activeUsers.length);

    const avgXp = activeUsers.reduce((acc, u) => acc + (u.totalXp || 0), 0) / count;
    const avgWeeklyXp = activeUsers.reduce((acc, u) => acc + (u.weeklyXp || 0), 0) / count;
    const avgMessages = activeUsers.reduce((acc, u) => acc + (u.messagesCount || 0), 0) / count;
    const avgVoiceMinutes = activeUsers.reduce((acc, u) => acc + ((u.voiceSeconds || 0) / 60), 0) / count;

    const pctCompare = (val, avg) => {
        if (avg <= 0) return val > 0 ? '+100%' : '0%';
        const diff = Math.round(((val - avg) / avg) * 100);
        return diff >= 0 ? `+${diff}%` : `${diff}%`;
    };

    const { position, totalRanked } = getUserGlobalRankPosition(guildId, userId);
    const topPercent = position && totalRanked > 0
        ? Math.max(1, Math.round((position / totalRanked) * 100))
        : null;

    const userVoiceMinutes = Math.floor((userRecord.voiceSeconds || 0) / 60);

    return {
        userRecord,
        position,
        totalRanked,
        topPercent,
        averages: {
            xp: Math.round(avgXp),
            weeklyXp: Math.round(avgWeeklyXp),
            messages: Math.round(avgMessages),
            voiceMinutes: Math.round(avgVoiceMinutes),
        },
        comparisons: {
            xpVsAvg: pctCompare(userRecord.totalXp || 0, avgXp),
            weeklyVsAvg: pctCompare(userRecord.weeklyXp || 0, avgWeeklyXp),
            messagesVsAvg: pctCompare(userRecord.messagesCount || 0, avgMessages),
            voiceVsAvg: pctCompare(userVoiceMinutes, avgVoiceMinutes),
        },
    };
}

function grantAchievement(profile, achievementId) {
    if (profile.unlockedAchievements.includes(achievementId)) {
        return null;
    }

    const meta = ACHIEVEMENTS_CATALOG.find((a) => a.id === achievementId);
    if (!meta) return null;

    profile.unlockedAchievements.push(achievementId);
    profile.recognitions.unshift({
        id: achievementId,
        name: meta.name,
        unlockedAt: Date.now(),
    });

    if (profile.recognitions.length > 25) {
        profile.recognitions = profile.recognitions.slice(0, 25);
    }

    markProfilesDirty(false);
    return meta;
}

function evaluateUserAchievements(guildId, userId, options = {}) {
    const force = Boolean(options.force);
    const key = `${guildId}:${userId}`;
    const now = Date.now();

    if (!force) {
        const lastEval = evalCooldownMap.get(key) || 0;
        if (now - lastEval < 30_000) {
            return [];
        }
    }
    evalCooldownMap.set(key, now);

    // Limpiar entradas antiguas del cooldown de evaluación
    if (evalCooldownMap.size > 400) {
        for (const [k, ts] of evalCooldownMap.entries()) {
            if (now - ts > 300_000) evalCooldownMap.delete(k);
        }
    }

    const xpRecord = getOrCreateUserXp(guildId, userId);
    const profile = getOrCreateIntelProfile(guildId, userId);
    const newlyUnlocked = [];

    const checkAndUnlock = (condition, id) => {
        if (!condition) return;
        const granted = grantAchievement(profile, id);
        if (granted) newlyUnlocked.push(granted);
    };

    const msgs = xpRecord.messagesCount || 0;
    const voiceMins = Math.floor((xpRecord.voiceSeconds || 0) / 60);
    const level = xpRecord.level || 0;
    const bestStreak = Math.max(profile.activeDaysStreak || 0, profile.bestStreak || 0);

    checkAndUnlock(msgs >= 1, 'first_signal');
    checkAndUnlock(msgs >= 100, 'chatter_100');
    checkAndUnlock(msgs >= 500, 'chatter_500');
    checkAndUnlock(voiceMins >= 60, 'voice_60');
    checkAndUnlock(voiceMins >= 600, 'voice_600');
    checkAndUnlock(level >= 5, 'level_5');
    checkAndUnlock(level >= 15, 'level_15');
    checkAndUnlock(level >= 30, 'level_30');
    checkAndUnlock(bestStreak >= 7, 'streak_7');
    checkAndUnlock(bestStreak >= 30, 'streak_30');

    if (options.suggestionApproved) {
        checkAndUnlock(true, 'idea_architect');
    }

    const { position } = getUserGlobalRankPosition(guildId, userId);
    if (position && position <= 10 && (xpRecord.totalXp || 0) > 0) {
        checkAndUnlock(true, 'top_10');
    }

    return newlyUnlocked;
}

function formatAchievementProgress(achievementId, xpRecord, profile) {
    const msgs = xpRecord.messagesCount || 0;
    const voiceMins = Math.floor((xpRecord.voiceSeconds || 0) / 60);
    const level = xpRecord.level || 0;
    const streak = Math.max(profile.activeDaysStreak || 0, profile.bestStreak || 0);

    switch (achievementId) {
        case 'first_signal':
            return `${Math.min(1, msgs)}/1 msg`;
        case 'chatter_100':
            return `${formatNumber(Math.min(100, msgs))}/100 msgs`;
        case 'chatter_500':
            return `${formatNumber(Math.min(500, msgs))}/500 msgs`;
        case 'voice_60':
            return `${formatVoiceTime(Math.min(60, voiceMins) * 60)} / 1h`;
        case 'voice_600':
            return `${formatVoiceTime(Math.min(600, voiceMins) * 60)} / 10h`;
        case 'level_5':
            return `Nivel ${Math.min(5, level)}/5`;
        case 'level_15':
            return `Nivel ${Math.min(15, level)}/15`;
        case 'level_30':
            return `Nivel ${Math.min(30, level)}/30`;
        case 'streak_7':
            return `${Math.min(7, streak)}/7 días`;
        case 'streak_30':
            return `${Math.min(30, streak)}/30 días`;
        default:
            return 'Hito especial';
    }
}

module.exports = {
    ACHIEVEMENTS_CATALOG,
    getUserDynamicArchetype,
    getUserComparativeStats,
    evaluateUserAchievements,
    formatAchievementProgress,
};