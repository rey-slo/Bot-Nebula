const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '..', 'data');
const warningsFile = path.join(dataDir, 'warnings.json');
const configFile = path.join(dataDir, 'config.json');
const mutesFile = path.join(dataDir, 'mutes.json');
const embedsFile = path.join(dataDir, 'embeds.json');
const banDmsFile = path.join(dataDir, 'ban-dms.json');

const DEFAULT_REJOIN_INVITE = 'https://discord.gg/Zxrp2jskjY';

function ensureStorageFiles() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(warningsFile)) {
        fs.writeFileSync(warningsFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }

    if (!fs.existsSync(configFile)) {
        fs.writeFileSync(configFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }

    if (!fs.existsSync(mutesFile)) {
        fs.writeFileSync(mutesFile, JSON.stringify({ mutes: {} }, null, 2), 'utf8');
    }

    if (!fs.existsSync(embedsFile)) {
        fs.writeFileSync(embedsFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }

    if (!fs.existsSync(banDmsFile)) {
        fs.writeFileSync(banDmsFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }
}

function readJson(filePath, fallback) {
    ensureStorageFiles();
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(raw);
    } catch (error) {
        console.error(`❌ Error leyendo ${filePath}:`, error);
        return fallback;
    }
}

function writeJson(filePath, data) {
    ensureStorageFiles();
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function addWarning(guildId, userId, moderatorId, reason) {
    const db = readJson(warningsFile, { guilds: {} });

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            lastId: 0,
            users: {},
        };
    }

    if (!db.guilds[guildId].users[userId]) {
        db.guilds[guildId].users[userId] = [];
    }

    db.guilds[guildId].lastId += 1;

    const newWarning = {
        id: db.guilds[guildId].lastId,
        userId,
        moderatorId,
        reason,
        createdAt: Date.now(),
    };

    db.guilds[guildId].users[userId].push(newWarning);
    writeJson(warningsFile, db);

    return {
        warning: newWarning,
        totalWarnings: db.guilds[guildId].users[userId].length,
    };
}

function getWarnings(guildId, userId) {
    const db = readJson(warningsFile, { guilds: {} });
    const guildData = db.guilds[guildId];

    if (!guildData || !guildData.users[userId]) {
        return [];
    }

    return guildData.users[userId];
}

function removeWarning(guildId, userId, warningId) {
    const db = readJson(warningsFile, { guilds: {} });
    const guildData = db.guilds[guildId];

    if (!guildData || !guildData.users[userId]) {
        return null;
    }

    const userWarnings = guildData.users[userId];
    const index = userWarnings.findIndex((warn) => warn.id === warningId);

    if (index === -1) {
        return null;
    }

    const [removed] = userWarnings.splice(index, 1);
    writeJson(warningsFile, db);

    return {
        removed,
        remainingCount: userWarnings.length,
    };
}

function removeLatestWarning(guildId, userId) {
    const db = readJson(warningsFile, { guilds: {} });
    const guildData = db.guilds[guildId];

    if (!guildData || !guildData.users[userId] || guildData.users[userId].length === 0) {
        return null;
    }

    const removed = guildData.users[userId].pop();
    writeJson(warningsFile, db);

    return {
        removed,
        remainingCount: Array.isArray(guildData.users[userId]) ? guildData.users[userId].length : 0,
    };
}

function clearWarnings(guildId, userId) {
    const db = readJson(warningsFile, { guilds: {} });
    const guildData = db.guilds[guildId];

    if (!guildData || !guildData.users[userId] || guildData.users[userId].length === 0) {
        return 0;
    }

    const count = guildData.users[userId].length;
    guildData.users[userId] = [];
    writeJson(warningsFile, db);

    return count;
}

function setLogChannel(guildId, channelId) {
    const config = readJson(configFile, { guilds: {} });

    if (!config.guilds[guildId]) {
        config.guilds[guildId] = {};
    }

    config.guilds[guildId].logChannelId = channelId;
    writeJson(configFile, config);
}

function getLogChannel(guildId) {
    const config = readJson(configFile, { guilds: {} });
    const guildConfig = config.guilds[guildId];

    if (guildConfig && Object.prototype.hasOwnProperty.call(guildConfig, 'logChannelId')) {
        return guildConfig.logChannelId;
    }

    return process.env.LOG_CHANNEL_ID || null;
}

function setSanctionsChannel(guildId, channelId) {
    const config = readJson(configFile, { guilds: {} });

    if (!config.guilds[guildId]) {
        config.guilds[guildId] = {};
    }

    config.guilds[guildId].sanctionsChannelId = channelId;
    writeJson(configFile, config);
}

function getSanctionsChannel(guildId) {
    const config = readJson(configFile, { guilds: {} });
    const guildConfig = config.guilds[guildId];

    if (guildConfig && Object.prototype.hasOwnProperty.call(guildConfig, 'sanctionsChannelId')) {
        return guildConfig.sanctionsChannelId;
    }

    return process.env.SANCTIONS_CHANNEL_ID || null;
}

function setMuteRole(guildId, roleId) {
    const config = readJson(configFile, { guilds: {} });

    if (!config.guilds[guildId]) {
        config.guilds[guildId] = {};
    }

    config.guilds[guildId].muteRoleId = roleId;
    writeJson(configFile, config);
}

function getMuteRole(guildId) {
    const config = readJson(configFile, { guilds: {} });
    const guildConfig = config.guilds[guildId];

    if (guildConfig && Object.prototype.hasOwnProperty.call(guildConfig, 'muteRoleId')) {
        return guildConfig.muteRoleId;
    }

    return process.env.MUTE_ROLE_ID || null;
}

function setAppealUrl(guildId, url) {
    const config = readJson(configFile, { guilds: {} });

    if (!config.guilds[guildId]) {
        config.guilds[guildId] = {};
    }

    config.guilds[guildId].appealUrl = url;
    writeJson(configFile, config);
}

function getAppealUrl(guildId) {
    const config = readJson(configFile, { guilds: {} });
    const guildConfig = config.guilds[guildId];

    if (guildConfig && Object.prototype.hasOwnProperty.call(guildConfig, 'appealUrl')) {
        return guildConfig.appealUrl;
    }

    return process.env.APPEAL_URL || null;
}

function setRejoinInviteUrl(guildId, url) {
    const config = readJson(configFile, { guilds: {} });

    if (!config.guilds[guildId]) {
        config.guilds[guildId] = {};
    }

    config.guilds[guildId].rejoinInviteUrl = url;
    writeJson(configFile, config);
}

function getRejoinInviteUrl(guildId) {
    const config = readJson(configFile, { guilds: {} });
    const guildConfig = config.guilds[guildId];

    if (guildConfig && Object.prototype.hasOwnProperty.call(guildConfig, 'rejoinInviteUrl')) {
        return guildConfig.rejoinInviteUrl;
    }

    return process.env.REJOIN_INVITE_URL || DEFAULT_REJOIN_INVITE;
}

function saveBanDmRecord(guildId, userId, record) {
    const db = readJson(banDmsFile, { guilds: {} });

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {};
    }

    db.guilds[guildId][userId] = {
        ...record,
        bannedAt: Date.now(),
    };

    writeJson(banDmsFile, db);
}

function consumeBanDmRecord(guildId, userId) {
    const db = readJson(banDmsFile, { guilds: {} });
    const entry = db.guilds[guildId]?.[userId] || null;

    if (entry) {
        delete db.guilds[guildId][userId];
        writeJson(banDmsFile, db);
    }

    return entry;
}

function ensureCommandPermEntry(config, guildId, commandName) {
    if (!config.guilds[guildId]) {
        config.guilds[guildId] = {};
    }
    if (!config.guilds[guildId].commandPermissions) {
        config.guilds[guildId].commandPermissions = {};
    }
    if (!config.guilds[guildId].commandPermissions[commandName]) {
        config.guilds[guildId].commandPermissions[commandName] = {
            roles: [],
            users: [],
        };
    }
    return config.guilds[guildId].commandPermissions[commandName];
}

function getCommandPermissions(guildId, commandName) {
    const config = readJson(configFile, { guilds: {} });
    const perms = config.guilds[guildId]?.commandPermissions?.[commandName];

    return {
        roles: Array.isArray(perms?.roles) ? perms.roles : [],
        users: Array.isArray(perms?.users) ? perms.users : [],
    };
}

function getAllCommandPermissions(guildId) {
    const config = readJson(configFile, { guilds: {} });
    return config.guilds[guildId]?.commandPermissions || {};
}

function addCommandPermission(guildId, commandName, { roleId = null, userId = null }) {
    const config = readJson(configFile, { guilds: {} });
    const entry = ensureCommandPermEntry(config, guildId, commandName);

    let addedRole = false;
    let addedUser = false;

    if (roleId && !entry.roles.includes(roleId)) {
        entry.roles.push(roleId);
        addedRole = true;
    }

    if (userId && !entry.users.includes(userId)) {
        entry.users.push(userId);
        addedUser = true;
    }

    writeJson(configFile, config);

    return {
        addedRole,
        addedUser,
        entry,
    };
}

function removeCommandPermission(guildId, commandName, { roleId = null, userId = null }) {
    const config = readJson(configFile, { guilds: {} });
    const entry = ensureCommandPermEntry(config, guildId, commandName);

    let removedRole = false;
    let removedUser = false;

    if (roleId) {
        const idx = entry.roles.indexOf(roleId);
        if (idx !== -1) {
            entry.roles.splice(idx, 1);
            removedRole = true;
        }
    }

    if (userId) {
        const idx = entry.users.indexOf(userId);
        if (idx !== -1) {
            entry.users.splice(idx, 1);
            removedUser = true;
        }
    }

    writeJson(configFile, config);

    return {
        removedRole,
        removedUser,
        entry,
    };
}

function clearCommandPermissions(guildId, commandName) {
    const config = readJson(configFile, { guilds: {} });

    if (config.guilds[guildId]?.commandPermissions?.[commandName]) {
        delete config.guilds[guildId].commandPermissions[commandName];
        writeJson(configFile, config);
        return true;
    }

    return false;
}

function upsertActiveMute({ guildId, userId, roleId, expiresAt }) {
    const db = readJson(mutesFile, { mutes: {} });
    const key = `${guildId}:${userId}`;

    db.mutes[key] = {
        guildId,
        userId,
        roleId,
        expiresAt,
    };

    writeJson(mutesFile, db);
}

function getExpiredMutes(now = Date.now()) {
    const db = readJson(mutesFile, { mutes: {} });
    const expired = [];

    for (const [key, entry] of Object.entries(db.mutes)) {
        if (entry && typeof entry.expiresAt === 'number' && entry.expiresAt <= now) {
            expired.push({ key, ...entry });
        }
    }

    return expired;
}

function removeActiveMute(guildId, userId) {
    const db = readJson(mutesFile, { mutes: {} });
    const key = `${guildId}:${userId}`;

    if (Object.prototype.hasOwnProperty.call(db.mutes, key)) {
        delete db.mutes[key];
        writeJson(mutesFile, db);
    }
}

function normalizeEmbedKey(name) {
    return (name || '').trim().toLowerCase();
}

function createCustomEmbed(guildId, embedData) {
    const db = readJson(embedsFile, { guilds: {} });

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {};
    }

    const key = normalizeEmbedKey(embedData.name);

    if (!key) {
        return { ok: false, error: 'invalid_name' };
    }

    if (Object.prototype.hasOwnProperty.call(db.guilds[guildId], key)) {
        return { ok: false, error: 'already_exists' };
    }

    const saved = {
        ...embedData,
        key,
        name: embedData.name.trim(),
        createdAt: Date.now(),
    };

    db.guilds[guildId][key] = saved;
    writeJson(embedsFile, db);

    return { ok: true, embed: saved };
}

function getCustomEmbed(guildId, name) {
    const db = readJson(embedsFile, { guilds: {} });
    const key = normalizeEmbedKey(name);

    if (!key || !db.guilds[guildId]) {
        return null;
    }

    return db.guilds[guildId][key] || null;
}

function listCustomEmbeds(guildId) {
    const db = readJson(embedsFile, { guilds: {} });
    const guildEmbeds = db.guilds[guildId];

    if (!guildEmbeds) {
        return [];
    }

    return Object.values(guildEmbeds).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function deleteCustomEmbed(guildId, name) {
    const db = readJson(embedsFile, { guilds: {} });
    const key = normalizeEmbedKey(name);

    if (!key || !db.guilds[guildId] || !Object.prototype.hasOwnProperty.call(db.guilds[guildId], key)) {
        return null;
    }

    const removed = db.guilds[guildId][key];
    delete db.guilds[guildId][key];
    writeJson(embedsFile, db);

    return removed;
}

module.exports = {
    ensureStorageFiles,
    addWarning,
    getWarnings,
    removeWarning,
    removeLatestWarning,
    clearWarnings,
    setLogChannel,
    getLogChannel,
    setSanctionsChannel,
    getSanctionsChannel,
    setMuteRole,
    getMuteRole,
    setAppealUrl,
    getAppealUrl,
    setRejoinInviteUrl,
    getRejoinInviteUrl,
    saveBanDmRecord,
    consumeBanDmRecord,
    getCommandPermissions,
    getAllCommandPermissions,
    addCommandPermission,
    removeCommandPermission,
    clearCommandPermissions,
    upsertActiveMute,
    getExpiredMutes,
    removeActiveMute,
    createCustomEmbed,
    getCustomEmbed,
    listCustomEmbeds,
    deleteCustomEmbed,
};