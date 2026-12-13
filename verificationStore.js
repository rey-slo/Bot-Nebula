const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const dataDir = path.join(__dirname, '..', 'data');
const verificationFile = path.join(dataDir, 'verification.json');

let storeCache = null;

function getEncryptionKey() {
    const baseSecret =
        process.env.DASHBOARD_SESSION_SECRET ||
        process.env.TOKEN ||
        'nebula-verification-fallback-key';
    return crypto.createHash('sha256').update(`verif-aes:${baseSecret}`).digest();
}

function getNetworkHashSecret() {
    const baseSecret =
        process.env.DASHBOARD_SESSION_SECRET ||
        process.env.TOKEN ||
        'nebula-net-hmac-fallback';
    return crypto.createHash('sha256').update(`net-hmac:${baseSecret}`).digest('hex');
}

function encryptSensitiveText(plainText) {
    if (!plainText) return null;
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSensitiveText(payload) {
    if (!payload || typeof payload !== 'string') return null;
    const parts = payload.split(':');
    if (parts.length !== 3) return null;
    try {
        const [ivHex, tagHex, encHex] = parts;
        const decipher = crypto.createDecipheriv(
            'aes-256-gcm',
            getEncryptionKey(),
            Buffer.from(ivHex, 'hex')
        );
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        const decrypted = Buffer.concat([
            decipher.update(Buffer.from(encHex, 'hex')),
            decipher.final(),
        ]);
        return decrypted.toString('utf8');
    } catch {
        return null;
    }
}

function hashNetworkIdentifier(ip) {
    if (!ip) return null;
    const normalized = normalizeIpAddress(ip);
    if (!normalized || isLocalOrPrivateIp(normalized)) return null;
    return crypto
        .createHmac('sha256', getNetworkHashSecret())
        .update(normalized)
        .digest('hex');
}

function normalizeIpAddress(ip) {
    if (!ip || typeof ip !== 'string') return null;
    let value = ip.trim();
    if (value.startsWith('::ffff:')) value = value.slice(7);
    if (value.includes('%')) value = value.slice(0, value.indexOf('%'));
    if (value === '::1' || value === '127.0.0.1') return value;
    return value;
}

function isLocalOrPrivateIp(ip) {
    if (!ip) return true;
    if (ip === '127.0.0.1' || ip === '::1' || ip === 'unknown') return true;
    if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
    if (/^(127|169\.254)\./.test(ip)) return true;
    if (/^(fc|fd)[0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;
    return false;
}

function hashNetworkSubnet(ip) {
    const normalized = normalizeIpAddress(ip);
    if (!normalized || isLocalOrPrivateIp(normalized)) return null;
    let subnet = normalized;
    if (normalized.includes(':')) {
        const parts = normalized.split(':').filter(Boolean);
        subnet = parts.slice(0, 3).join(':') || normalized;
    } else {
        const parts = normalized.split('.');
        if (parts.length === 4) subnet = parts.slice(0, 3).join('.');
    }
    return crypto
        .createHmac('sha256', getNetworkHashSecret())
        .update(`subnet:${subnet}`)
        .digest('hex');
}

function createDefaultVerificationConfig() {
    return {
        enabled: false,
        verificationChannelId: null,
        unverifiedRoleId: null,
        verifiedRoleId: null,
        logsChannelId: null,
        reviewChannelId: null,
        panelEmbed: {
            title: 'VERIFICACIÓN REQUERIDA',
            description:
                'Viajero, estás frente a las puertas de **Nébula Eterna**, una galaxia de juegos, eventos y buena charla.\n\n' +
                'Presiona **VERIFICAR** para demostrar que eres humano y entrar.',
            color: 0x00a8ff,
            thumbnailUrl: null,
            imageUrl: null,
            footerText: 'Sistema de Seguridad • Nébula Eterna',
            buttonLabel: 'VERIFICAR',
        },
        accountSecurity: {
            minAccountAgeDays: 7,
            requireAvatar: false,
            requireMfaOAuth: false,
            blockDisposableEmail: true,
            useOAuth2: false,
        },
        alternativeAccounts: {
            enabled: true,
            checkNetworkHash: true,
            checkNameSimilarity: true,
            nameSimilarityThreshold: 0.8,
            checkPostBanJoinWindowMinutes: 60,
            networkHashRetentionHours: 72,
        },
        networkIntel: {
            blockVpnProxy: false,
            geoblockMode: 'disabled', // 'disabled' | 'blacklist' | 'whitelist'
            countries: [],
        },
        browserSecurity: {
            captchaMode: 'svg', // 'svg' | 'turnstile' | 'off'
            honeypotEnabled: true,
            automationChecksEnabled: true,
            minSubmitSeconds: 2,
            csrfStrict: true,
        },
        deviceSecurity: {
            blockKnownHeadless: true,
            requireAcceptLanguage: true,
            maxConcurrentSessionsPerUser: 2,
        },
        verificationRules: {
            maxAttemptsPerWindow: 3,
            attemptWindowMinutes: 15,
            linkExpiryMinutes: 5,
            sanctionAction: 'deny', // 'deny' | 'kick' | 'timeout' | 'ban'
            timeoutMinutes: 60,
            deferWelcomeAutorole: true,
        },
        riskEngine: {
            reviewThreshold: 40,
            blockThreshold: 75,
            weights: {
                lowAccountAge: 25,
                noAvatar: 15,
                noMfa: 15,
                disposableEmail: 35,
                altNetworkMatch: 45,
                altNameMatch: 25,
                altSubnetMatch: 20,
                postBanJoin: 30,
                vpnProxy: 40,
                geoBlocked: 50,
                browserBotSignal: 60,
                deviceHeadlessSignal: 40,
                priorFailedAttempt: 15,
                raidModeBonus: 20,
            },
        },
        advanced: {
            requireConsent: true,
            consentText:
                'Al continuar, autorizas la verificación temporal de tus datos de cuenta y señales técnicas de seguridad (sin almacenar IPs en texto claro) para proteger a Nébula Eterna contra bots y multicuentas.',
            logRetentionDays: 30,
            maxLogsStored: 400,
            encryptStoredNotes: true,
        },
    };
}

function ensureVerificationFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(verificationFile)) {
        writeJsonAtomic(verificationFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadVerificationStore() {
    ensureVerificationFile();
    if (!storeCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(verificationFile, 'utf8'));
            storeCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/verification.json:', error);
            storeCache = { guilds: {} };
        }
    }
    return storeCache;
}

function getGuildVerificationStore(guildId) {
    const db = loadVerificationStore();
    const def = createDefaultVerificationConfig();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            config: def,
            whitelist: [],
            blacklist: [],
            manualReviews: {},
            userAttempts: {},
            networkHashes: [],
            recentNames: [],
            logs: [],
            nextLogId: 1,
            stats: {
                totalApproved: 0,
                totalManualApproved: 0,
                totalManualReviews: 0,
                totalBlocked: 0,
                totalAttempts: 0,
            },
        };
        writeJsonAtomic(verificationFile, db);
    }

    const store = db.guilds[guildId];
    store.config = store.config || {};
    store.config.panelEmbed = { ...def.panelEmbed, ...(store.config.panelEmbed || {}) };
    store.config.accountSecurity = { ...def.accountSecurity, ...(store.config.accountSecurity || {}) };
    store.config.alternativeAccounts = { ...def.alternativeAccounts, ...(store.config.alternativeAccounts || {}) };
    store.config.networkIntel = { ...def.networkIntel, ...(store.config.networkIntel || {}) };
    store.config.browserSecurity = { ...def.browserSecurity, ...(store.config.browserSecurity || {}) };
    store.config.deviceSecurity = { ...def.deviceSecurity, ...(store.config.deviceSecurity || {}) };
    store.config.verificationRules = { ...def.verificationRules, ...(store.config.verificationRules || {}) };
    store.config.riskEngine = {
        ...def.riskEngine,
        ...(store.config.riskEngine || {}),
        weights: { ...def.riskEngine.weights, ...(store.config.riskEngine?.weights || {}) },
    };
    store.config.advanced = { ...def.advanced, ...(store.config.advanced || {}) };

    if (!Array.isArray(store.whitelist)) store.whitelist = [];
    if (!Array.isArray(store.blacklist)) store.blacklist = [];
    if (!store.manualReviews || typeof store.manualReviews !== 'object') store.manualReviews = {};
    if (!store.userAttempts || typeof store.userAttempts !== 'object') store.userAttempts = {};
    if (!Array.isArray(store.networkHashes)) store.networkHashes = [];
    if (!Array.isArray(store.recentNames)) store.recentNames = [];
    if (!Array.isArray(store.logs)) store.logs = [];
    if (typeof store.nextLogId !== 'number') store.nextLogId = 1;
    store.stats = {
        totalApproved: 0,
        totalManualApproved: 0,
        totalManualReviews: 0,
        totalBlocked: 0,
        totalAttempts: 0,
        ...(store.stats || {}),
    };

    return store;
}

function pruneVerificationStore(store) {
    const now = Date.now();
    const netTtlMs = Math.max(1, Number(store.config.alternativeAccounts.networkHashRetentionHours) || 72) * 3_600_000;
    store.networkHashes = store.networkHashes.filter((item) => item && now - item.createdAt <= netTtlMs).slice(-1000);

    store.recentNames = store.recentNames.filter((item) => item && now - item.timestamp <= 7 * 86_400_000).slice(-200);

    const logTtlMs = Math.max(1, Number(store.config.advanced.logRetentionDays) || 30) * 86_400_000;
    const maxLogs = Math.max(50, Math.min(1000, Number(store.config.advanced.maxLogsStored) || 400));
    store.logs = store.logs.filter((l) => l && now - l.timestamp <= logTtlMs).slice(0, maxLogs);
}

function saveVerificationStore(guildId = null) {
    if (!storeCache) return;
    if (guildId && storeCache.guilds[guildId]) {
        pruneVerificationStore(storeCache.guilds[guildId]);
    }
    writeJsonAtomic(verificationFile, storeCache);
}

function appendVerificationLog(guildId, entry) {
    const store = getGuildVerificationStore(guildId);
    const id = store.nextLogId++;

    const logItem = {
        id,
        userId: entry.userId,
        userTag: entry.userTag,
        outcome: entry.outcome,
        riskScore: entry.riskScore ?? 0,
        reasons: Array.isArray(entry.reasons) ? entry.reasons.slice(0, 10) : [],
        encryptedDetails: store.config.advanced.encryptStoredNotes && entry.sensitiveDetails
            ? encryptSensitiveText(entry.sensitiveDetails)
            : null,
        timestamp: Date.now(),
    };

    store.logs.unshift(logItem);
    saveVerificationStore(guildId);
    return logItem;
}

module.exports = {
    createDefaultVerificationConfig,
    loadVerificationStore,
    getGuildVerificationStore,
    saveVerificationStore,
    appendVerificationLog,
    encryptSensitiveText,
    decryptSensitiveText,
    hashNetworkIdentifier,
    hashNetworkSubnet,
    normalizeIpAddress,
    isLocalOrPrivateIp,
};