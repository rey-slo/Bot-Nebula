const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '..', 'data');
const xpUsersFile = path.join(dataDir, 'xp-users.json');
const xpConfigFile = path.join(dataDir, 'xp-config.json');

let usersCache = null;
let configCache = null;
let usersDirty = false;
let configDirty = false;
let flushTimer = null;

function createDefaultGuildXpConfig() {
    return {
        enabled: true,
        minXp: 15,
        maxXp: 25,
        cooldownSeconds: 60,
        voice: {
            enabled: true,
            minXp: 10,
            maxXp: 20,
            intervalSeconds: 60,
            minHumanMembers: 2,
            ignoreDeafened: true,
            ignoreMuted: false,
            ignoreAfkChannel: true,
        },
        antiSpam: {
            minLength: 5,
            maxBurstMessages: 5,
            burstWindowSeconds: 8,
            penaltySeconds: 180,
        },
        channelMode: 'all_except_excluded',
        enabledChannels: [],
        excludedChannels: [],
        roleMultipliers: {},
        formula: {
            type: 'standard',
            baseXp: 100,
            linear: 50,
            exponent: 1.5,
        },
        levelUp: {
            enabled: true,
            channelId: null,
            message: '🎁 ¡Felicidades {user}! Alcanzaste el **Nivel {level}** y obtuviste el rol {reward} en **Nébula Eterna**.',
        },
        rewards: {},
    };
}

function ensureXpFiles() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(xpUsersFile)) {
        fs.writeFileSync(xpUsersFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }

    if (!fs.existsSync(xpConfigFile)) {
        fs.writeFileSync(xpConfigFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }
}

function loadXpStorage() {
    ensureXpFiles();

    if (!usersCache) {
        try {
            usersCache = JSON.parse(fs.readFileSync(xpUsersFile, 'utf8'));
            if (!usersCache || typeof usersCache !== 'object' || !usersCache.guilds) {
                usersCache = { guilds: {} };
            }
        } catch (error) {
            console.error('❌ Error cargando xp-users.json:', error);
            usersCache = { guilds: {} };
        }
    }

    if (!configCache) {
        try {
            configCache = JSON.parse(fs.readFileSync(xpConfigFile, 'utf8'));
            if (!configCache || typeof configCache !== 'object' || !configCache.guilds) {
                configCache = { guilds: {} };
            }
        } catch (error) {
            console.error('❌ Error cargando xp-config.json:', error);
            configCache = { guilds: {} };
        }
    }

    if (!flushTimer) {
        flushTimer = setInterval(() => {
            flushXpStorage();
        }, 10_000);
        if (typeof flushTimer.unref === 'function') {
            flushTimer.unref();
        }
    }
}

function flushXpStorage() {
    ensureXpFiles();

    if (usersDirty && usersCache) {
        try {
            fs.writeFileSync(xpUsersFile, JSON.stringify(usersCache, null, 2), 'utf8');
            usersDirty = false;
        } catch (error) {
            console.error('❌ Error guardando xp-users.json:', error);
        }
    }

    if (configDirty && configCache) {
        try {
            fs.writeFileSync(xpConfigFile, JSON.stringify(configCache, null, 2), 'utf8');
            configDirty = false;
        } catch (error) {
            console.error('❌ Error guardando xp-config.json:', error);
        }
    }
}

function getGuildXpConfig(guildId) {
    loadXpStorage();

    if (!configCache.guilds[guildId]) {
        configCache.guilds[guildId] = createDefaultGuildXpConfig();
        configDirty = true;
        flushXpStorage();
    }

    const defaults = createDefaultGuildXpConfig();
    const current = configCache.guilds[guildId];

    current.voice = { ...defaults.voice, ...(current.voice || {}) };
    current.antiSpam = { ...defaults.antiSpam, ...(current.antiSpam || {}) };
    current.formula = { ...defaults.formula, ...(current.formula || {}) };
    current.levelUp = { ...defaults.levelUp, ...(current.levelUp || {}) };
    current.enabledChannels = Array.isArray(current.enabledChannels) ? current.enabledChannels : [];
    current.excludedChannels = Array.isArray(current.excludedChannels) ? current.excludedChannels : [];
    current.roleMultipliers = current.roleMultipliers && typeof current.roleMultipliers === 'object' ? current.roleMultipliers : {};
    current.rewards = current.rewards && typeof current.rewards === 'object' ? current.rewards : {};

    return current;
}

function saveGuildXpConfig(guildId, updatedConfig) {
    loadXpStorage();
    configCache.guilds[guildId] = updatedConfig;
    configDirty = true;
    flushXpStorage();
    return configCache.guilds[guildId];
}

function getCurrentWeekKey(date = new Date()) {
    const temp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayNum = temp.getUTCDay() || 7;
    temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((temp - yearStart) / 86400000 + 1) / 7);
    return `${temp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getCurrentMonthKey(date = new Date()) {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function createDefaultUserRecord(userId) {
    return {
        userId,
        totalXp: 0,
        level: 0,
        messagesCount: 0,
        voiceSeconds: 0,
        weeklyXp: 0,
        weekKey: getCurrentWeekKey(),
        monthlyXp: 0,
        monthKey: getCurrentMonthKey(),
        lastXpAt: 0,
        claimedRewards: [],
        history: [],
    };
}

function syncPeriodCounters(record) {
    const currentWeek = getCurrentWeekKey();
    const currentMonth = getCurrentMonthKey();
    let changed = false;

    if (typeof record.voiceSeconds !== 'number') {
        record.voiceSeconds = 0;
        changed = true;
    }

    if (record.weekKey !== currentWeek) {
        record.weekKey = currentWeek;
        record.weeklyXp = 0;
        changed = true;
    }

    if (record.monthKey !== currentMonth) {
        record.monthKey = currentMonth;
        record.monthlyXp = 0;
        changed = true;
    }

    if (changed) {
        usersDirty = true;
    }

    return record;
}

function getOrCreateUserXp(guildId, userId) {
    loadXpStorage();

    if (!usersCache.guilds[guildId]) {
        usersCache.guilds[guildId] = {};
    }

    if (!usersCache.guilds[guildId][userId]) {
        usersCache.guilds[guildId][userId] = createDefaultUserRecord(userId);
        usersDirty = true;
    }

    return syncPeriodCounters(usersCache.guilds[guildId][userId]);
}

function getUserXpIfExists(guildId, userId) {
    loadXpStorage();
    const record = usersCache.guilds[guildId]?.[userId];
    if (!record) return null;
    return syncPeriodCounters(record);
}

function getGuildUsersList(guildId) {
    loadXpStorage();
    const guildUsers = usersCache.guilds[guildId];
    if (!guildUsers) return [];

    return Object.values(guildUsers).map((record) => syncPeriodCounters(record));
}

function resetUserXpRecord(guildId, userId) {
    loadXpStorage();

    if (!usersCache.guilds[guildId]) {
        usersCache.guilds[guildId] = {};
    }

    usersCache.guilds[guildId][userId] = createDefaultUserRecord(userId);
    usersDirty = true;
    flushXpStorage();

    return usersCache.guilds[guildId][userId];
}

function resetAllUsersXpRecords(guildId) {
    loadXpStorage();

    const previousCount = usersCache.guilds[guildId]
        ? Object.keys(usersCache.guilds[guildId]).length
        : 0;

    usersCache.guilds[guildId] = {};
    usersDirty = true;
    flushXpStorage();

    return previousCount;
}

function markUsersDirty(immediate = false) {
    usersDirty = true;
    if (immediate) {
        flushXpStorage();
    }
}

module.exports = {
    loadXpStorage,
    flushXpStorage,
    getGuildXpConfig,
    saveGuildXpConfig,
    getOrCreateUserXp,
    getUserXpIfExists,
    getGuildUsersList,
    resetUserXpRecord,
    resetAllUsersXpRecords,
    markUsersDirty,
    getCurrentWeekKey,
    getCurrentMonthKey,
};