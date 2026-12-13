const fs = require('node:fs');
const path = require('node:path');
const { PermissionFlagsBits } = require('discord.js');

const dataDir = path.join(__dirname, '..', 'data');
const rulesFile = path.join(dataDir, 'command-rules.json');

let rulesCache = null;

function createEmptyRule() {
    return {
        mode: 'blacklist', // 'blacklist' (todos excepto restringidos) | 'whitelist' (solo autorizados)
        allowUsers: [],
        denyUsers: [],
        allowRoles: [],
        denyRoles: [],
        updatedAt: Date.now(),
    };
}

function ensureRulesFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(rulesFile)) {
        writeJsonAtomic(rulesFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadCommandRules() {
    ensureRulesFile();

    if (!rulesCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
            rulesCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/command-rules.json:', error);
            rulesCache = { guilds: {} };
        }
    }

    return rulesCache;
}

function normalizeRule(raw) {
    const base = createEmptyRule();
    if (!raw || typeof raw !== 'object') return base;

    return {
        mode: raw.mode === 'whitelist' ? 'whitelist' : 'blacklist',
        allowUsers: Array.isArray(raw.allowUsers) ? raw.allowUsers : [],
        denyUsers: Array.isArray(raw.denyUsers) ? raw.denyUsers : [],
        allowRoles: Array.isArray(raw.allowRoles) ? raw.allowRoles : [],
        denyRoles: Array.isArray(raw.denyRoles) ? raw.denyRoles : [],
        updatedAt: raw.updatedAt || Date.now(),
    };
}

function getGuildCommandRules(guildId) {
    const db = loadCommandRules();
    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {};
    }
    return db.guilds[guildId];
}

function getCommandRule(guildId, commandName) {
    const guildRules = getGuildCommandRules(guildId);
    return normalizeRule(guildRules[commandName]);
}

function hasAnyCustomRule(rule) {
    if (!rule) return false;
    return (
        rule.mode === 'whitelist' ||
        rule.allowUsers.length > 0 ||
        rule.denyUsers.length > 0 ||
        rule.allowRoles.length > 0 ||
        rule.denyRoles.length > 0
    );
}

function saveCommandRule(guildId, commandName, updatedRule) {
    const db = loadCommandRules();
    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {};
    }

    const clean = normalizeRule(updatedRule);
    clean.updatedAt = Date.now();

    if (!hasAnyCustomRule(clean)) {
        delete db.guilds[guildId][commandName];
    } else {
        db.guilds[guildId][commandName] = clean;
    }

    writeJsonAtomic(rulesFile, db);
    return clean;
}

function resetCommandRule(guildId, commandName) {
    const db = loadCommandRules();
    if (db.guilds[guildId] && db.guilds[guildId][commandName]) {
        delete db.guilds[guildId][commandName];
        writeJsonAtomic(rulesFile, db);
        return true;
    }
    return false;
}

function evaluateCommandAccess(interaction, commandName) {
    if (!interaction.guild || !interaction.member) {
        return { allowed: true, hasCustomAllow: false };
    }

    // Dueño del servidor y Administradores siempre mantienen acceso total
    if (
        interaction.user.id === interaction.guild.ownerId ||
        interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    ) {
        return { allowed: true, hasCustomAllow: false };
    }

    const guildRules = getGuildCommandRules(interaction.guildId);
    const rawRule = guildRules[commandName];
    if (!rawRule) {
        return { allowed: true, hasCustomAllow: false };
    }

    const rule = normalizeRule(rawRule);

    // 1. Restricción explícita al usuario (máxima prioridad)
    if (rule.denyUsers.includes(interaction.user.id)) {
        return {
            allowed: false,
            hasCustomAllow: false,
            reason: `Tu usuario tiene restringido el acceso al comando \`/${commandName}\`.`,
        };
    }

    // 2. Autorización explícita al usuario
    if (rule.allowUsers.includes(interaction.user.id)) {
        return { allowed: true, hasCustomAllow: true };
    }

    // 3. Evaluación de roles del miembro
    const memberRoles = interaction.member.roles?.cache;
    const hasAllowedRole = memberRoles
        ? rule.allowRoles.some((roleId) => memberRoles.has(roleId))
        : false;
    const hasDeniedRole = memberRoles
        ? rule.denyRoles.some((roleId) => memberRoles.has(roleId))
        : false;

    if (hasDeniedRole && !hasAllowedRole) {
        return {
            allowed: false,
            hasCustomAllow: false,
            reason: `Uno de tus roles tiene restringido el acceso al comando \`/${commandName}\`.`,
        };
    }

    if (rule.mode === 'whitelist') {
        if (hasAllowedRole) {
            return { allowed: true, hasCustomAllow: true };
        }
        return {
            allowed: false,
            hasCustomAllow: false,
            reason: `El comando \`/${commandName}\` solo está disponible para usuarios o roles autorizados.`,
        };
    }

    return {
        allowed: true,
        hasCustomAllow: hasAllowedRole,
    };
}

module.exports = {
    loadCommandRules,
    getGuildCommandRules,
    getCommandRule,
    hasAnyCustomRule,
    saveCommandRule,
    resetCommandRule,
    evaluateCommandAccess,
};