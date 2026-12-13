const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '..', 'data');
const metricsFile = path.join(dataDir, 'intel-metrics.json');
const timelineFile = path.join(dataDir, 'intel-timeline.json');
const profilesFile = path.join(dataDir, 'intel-profiles.json');

const MAX_DAILY_RETENTION = 90;
const MAX_TIMELINE_EVENTS = 500;

let metricsCache = null;
let timelineCache = null;
let profilesCache = null;

let metricsDirty = false;
let timelineDirty = false;
let profilesDirty = false;
let flushTimer = null;

// Set en RAM únicamente para contar usuarios únicos del día actual sin guardar miles de IDs en disco
const activeUsersRamMap = new Map();

function ensureIntelFiles() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(metricsFile)) {
        writeJsonAtomic(metricsFile, { guilds: {} });
    }

    if (!fs.existsSync(timelineFile)) {
        writeJsonAtomic(timelineFile, { guilds: {} });
    }

    if (!fs.existsSync(profilesFile)) {
        writeJsonAtomic(profilesFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadIntelligenceStorage() {
    ensureIntelFiles();

    if (!metricsCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(metricsFile, 'utf8'));
            metricsCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error cargando data/intel-metrics.json:', error);
            metricsCache = { guilds: {} };
        }
    }

    if (!timelineCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(timelineFile, 'utf8'));
            timelineCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error cargando data/intel-timeline.json:', error);
            timelineCache = { guilds: {} };
        }
    }

    if (!profilesCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(profilesFile, 'utf8'));
            profilesCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error cargando data/intel-profiles.json:', error);
            profilesCache = { guilds: {} };
        }
    }

    if (!flushTimer) {
        flushTimer = setInterval(() => {
            flushIntelligenceStorage();
        }, 30_000);
        if (typeof flushTimer.unref === 'function') {
            flushTimer.unref();
        }
    }
}

function flushIntelligenceStorage() {
    ensureIntelFiles();

    if (metricsDirty && metricsCache) {
        try {
            writeJsonAtomic(metricsFile, metricsCache);
            metricsDirty = false;
        } catch (error) {
            console.error('❌ Error guardando data/intel-metrics.json:', error);
        }
    }

    if (timelineDirty && timelineCache) {
        try {
            writeJsonAtomic(timelineFile, timelineCache);
            timelineDirty = false;
        } catch (error) {
            console.error('❌ Error guardando data/intel-timeline.json:', error);
        }
    }

    if (profilesDirty && profilesCache) {
        try {
            writeJsonAtomic(profilesFile, profilesCache);
            profilesDirty = false;
        } catch (error) {
            console.error('❌ Error guardando data/intel-profiles.json:', error);
        }
    }
}

function getLocalDateAndHour(timezoneOffset = -5, date = new Date()) {
    const offsetHours = Math.max(-12, Math.min(14, Number(timezoneOffset) || 0));
    const shifted = new Date(date.getTime() + offsetHours * 60 * 60 * 1000);
    const year = shifted.getUTCFullYear();
    const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    const hour = shifted.getUTCHours();

    return {
        dateKey: `${year}-${month}-${day}`,
        hour,
    };
}

function createDefaultMetricsGuild() {
    return {
        config: {
            timezoneOffset: -5,
            alertChannelId: null,
            weeklyReportEnabled: false,
            lastWeeklyReportKey: null,
            channelDropThresholdPercent: 50,
            minBaselineWeeklyMsgs: 20,
            anomalyZThreshold: 2.0,
        },
        alertCooldowns: {},
        lastMemberMilestone: 0,
        daily: {},
    };
}

function getGuildMetricsStore(guildId) {
    loadIntelligenceStorage();

    if (!metricsCache.guilds[guildId]) {
        metricsCache.guilds[guildId] = createDefaultMetricsGuild();
        metricsDirty = true;
    }

    const store = metricsCache.guilds[guildId];
    const def = createDefaultMetricsGuild();

    store.config = { ...def.config, ...(store.config || {}) };
    store.alertCooldowns = store.alertCooldowns && typeof store.alertCooldowns === 'object' ? store.alertCooldowns : {};
    store.daily = store.daily && typeof store.daily === 'object' ? store.daily : {};

    return store;
}

function createEmptyDailyBucket() {
    return {
        messages: 0,
        voiceMinutes: 0,
        joins: 0,
        leaves: 0,
        automodTriggers: 0,
        raidTriggers: 0,
        ticketsOpened: 0,
        suggestionsCreated: 0,
        uniqueActiveUsers: 0,
        hours: new Array(24).fill(0),
        channels: {},
    };
}

function pruneOldDailyBuckets(store) {
    const keys = Object.keys(store.daily).sort();
    if (keys.length <= MAX_DAILY_RETENTION) return;

    const toDelete = keys.slice(0, keys.length - MAX_DAILY_RETENTION);
    for (const oldKey of toDelete) {
        delete store.daily[oldKey];
    }

    // Limpiar también Sets viejos en RAM
    for (const ramKey of activeUsersRamMap.keys()) {
        if (ramKey.startsWith(`${store._guildId || ''}:`) && toDelete.some((d) => ramKey.endsWith(`:${d}`))) {
            activeUsersRamMap.delete(ramKey);
        }
    }
}

function getOrCreateDailyBucket(guildId, dateKey = null) {
    const store = getGuildMetricsStore(guildId);
    const resolvedKey = dateKey || getLocalDateAndHour(store.config.timezoneOffset).dateKey;

    if (!store.daily[resolvedKey]) {
        store.daily[resolvedKey] = createEmptyDailyBucket();
        pruneOldDailyBuckets(store);
        metricsDirty = true;
    }

    const bucket = store.daily[resolvedKey];
    if (!Array.isArray(bucket.hours) || bucket.hours.length !== 24) {
        bucket.hours = new Array(24).fill(0);
    }
    if (!bucket.channels || typeof bucket.channels !== 'object') {
        bucket.channels = {};
    }

    return { store, bucket, dateKey: resolvedKey };
}

function trackUniqueActiveUser(guildId, dateKey, userId) {
    const ramKey = `${guildId}:${dateKey}`;
    let userSet = activeUsersRamMap.get(ramKey);

    if (!userSet) {
        // Limpiar días anteriores de este servidor en RAM para no acumular memoria
        for (const existingKey of activeUsersRamMap.keys()) {
            if (existingKey.startsWith(`${guildId}:`) && existingKey !== ramKey) {
                activeUsersRamMap.delete(existingKey);
            }
        }
        userSet = new Set();
        activeUsersRamMap.set(ramKey, userSet);
    }

    if (!userSet.has(userId)) {
        userSet.add(userId);
        const { bucket } = getOrCreateDailyBucket(guildId, dateKey);
        bucket.uniqueActiveUsers = Math.max(bucket.uniqueActiveUsers || 0, userSet.size);
        metricsDirty = true;
    }
}

function markMetricsDirty(immediate = false) {
    metricsDirty = true;
    if (immediate) {
        flushIntelligenceStorage();
    }
}

// === MEMORIA EVOLUTIVA (TIMELINE) ===
function getGuildTimelineStore(guildId) {
    loadIntelligenceStorage();

    if (!timelineCache.guilds[guildId]) {
        timelineCache.guilds[guildId] = {
            nextId: 1,
            events: [],
        };
        timelineDirty = true;
    }

    const store = timelineCache.guilds[guildId];
    if (!Array.isArray(store.events)) store.events = [];
    if (typeof store.nextId !== 'number') store.nextId = store.events.length + 1;

    return store;
}

function addTimelineEvent(guildId, { date = null, category = 'evento', title, description, authorId = null, autoGenerated = false }) {
    const store = getGuildTimelineStore(guildId);
    const metricsStore = getGuildMetricsStore(guildId);
    const resolvedDate = date || getLocalDateAndHour(metricsStore.config.timezoneOffset).dateKey;

    const entry = {
        id: store.nextId,
        date: resolvedDate,
        timestamp: Date.now(),
        category,
        title: title.slice(0, 120),
        description: description.slice(0, 800),
        authorId,
        autoGenerated: Boolean(autoGenerated),
    };

    store.nextId += 1;
    store.events.push(entry);

    if (store.events.length > MAX_TIMELINE_EVENTS) {
        store.events = store.events.slice(-MAX_TIMELINE_EVENTS);
    }

    timelineDirty = true;
    flushIntelligenceStorage();
    return entry;
}

function removeTimelineEvent(guildId, eventId) {
    const store = getGuildTimelineStore(guildId);
    const idx = store.events.findIndex((ev) => ev.id === eventId);

    if (idx === -1) return null;

    const [removed] = store.events.splice(idx, 1);
    timelineDirty = true;
    flushIntelligenceStorage();
    return removed;
}

// === PERFILES DINÁMICOS DE USUARIO ===
function getOrCreateIntelProfile(guildId, userId) {
    loadIntelligenceStorage();

    if (!profilesCache.guilds[guildId]) {
        profilesCache.guilds[guildId] = {};
    }

    if (!profilesCache.guilds[guildId][userId]) {
        profilesCache.guilds[guildId][userId] = {
            userId,
            activeDaysStreak: 0,
            bestStreak: 0,
            lastActiveDate: null,
            unlockedAchievements: [],
            recognitions: [],
        };
        profilesDirty = true;
    }

    const profile = profilesCache.guilds[guildId][userId];
    if (!Array.isArray(profile.unlockedAchievements)) profile.unlockedAchievements = [];
    if (!Array.isArray(profile.recognitions)) profile.recognitions = [];

    return profile;
}

function getGuildIntelProfiles(guildId) {
    loadIntelligenceStorage();
    return profilesCache.guilds[guildId] || {};
}

function markProfilesDirty(immediate = false) {
    profilesDirty = true;
    if (immediate) {
        flushIntelligenceStorage();
    }
}

module.exports = {
    loadIntelligenceStorage,
    flushIntelligenceStorage,
    getLocalDateAndHour,
    getGuildMetricsStore,
    getOrCreateDailyBucket,
    trackUniqueActiveUser,
    markMetricsDirty,
    getGuildTimelineStore,
    addTimelineEvent,
    removeTimelineEvent,
    getOrCreateIntelProfile,
    getGuildIntelProfiles,
    markProfilesDirty,
};