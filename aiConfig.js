const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '..', 'data');
const configFile = path.join(dataDir, 'ai-config.json');
const usageFile = path.join(dataDir, 'ai-usage.json');
const defaultModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const envOwnerIds = String(process.env.IA_OWNER_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

let configCache = null;
let usageCache = null;

function ensureDataDirectory() {
    fs.mkdirSync(dataDir, { recursive: true });
}

function readJson(filePath, fallback) {
    ensureDataDirectory();
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
    ensureDataDirectory();
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(temporaryPath, filePath);
}

function normalizeOwnerIds(value) {
    const values = Array.isArray(value) ? value : String(value || '').split(/[\s,]+/);
    return [...new Set(values.map((id) => String(id).trim()).filter(Boolean))];
}

function validateSettings(input, current) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'Configuración de IA inválida.' };
    }

    const allowedKeys = new Set([
        'enabled',
        'model',
        'allowProjectContext',
        'dailyLimitPerUser',
        'additionalInstructions',
        'ownerIds',
    ]);
    const unknownKey = Object.keys(input).find((key) => !allowedKeys.has(key));
    if (unknownKey) return { error: `Campo de configuración no permitido: ${unknownKey}.` };

    const next = { ...current };
    if ('enabled' in input) {
        if (typeof input.enabled !== 'boolean') return { error: 'El estado de IA debe ser verdadero o falso.' };
        next.enabled = input.enabled;
    }
    if ('model' in input) {
        const model = String(input.model || '').trim();
        if (!/^gemini-[a-zA-Z0-9._-]{1,70}$/.test(model)) {
            return { error: 'Modelo inválido. Escribe un identificador Gemini válido.' };
        }
        next.model = model;
    }
    if ('allowProjectContext' in input) {
        if (typeof input.allowProjectContext !== 'boolean') {
            return { error: 'El permiso para compartir contexto debe ser verdadero o falso.' };
        }
        next.allowProjectContext = input.allowProjectContext;
    }
    if ('dailyLimitPerUser' in input) {
        const limit = Number(input.dailyLimitPerUser);
        if (!Number.isInteger(limit) || limit < 0 || limit > 1000) {
            return { error: 'El límite diario debe ser un entero entre 0 y 1000; 0 significa sin límite.' };
        }
        next.dailyLimitPerUser = limit;
    }
    if ('additionalInstructions' in input) {
        if (typeof input.additionalInstructions !== 'string' || input.additionalInstructions.length > 4000) {
            return { error: 'Las instrucciones adicionales deben ser texto de hasta 4000 caracteres.' };
        }
        next.additionalInstructions = input.additionalInstructions.trim();
    }
    if ('ownerIds' in input) {
        if (envOwnerIds.length) {
            const submittedOwnerIds = normalizeOwnerIds(input.ownerIds);
            if (submittedOwnerIds.join(',') !== envOwnerIds.join(',')) {
                return { error: 'IA_OWNER_IDS está definido en el entorno y bloquea los cambios de permisos desde el dashboard.' };
            }
        } else {
            const ownerIds = normalizeOwnerIds(input.ownerIds);
            if (ownerIds.length > 100 || ownerIds.some((id) => !/^\d{17,20}$/.test(id))) {
                return { error: 'Los permisos deben ser IDs de Discord de 17 a 20 dígitos (máximo 100).' };
            }
            next.ownerIds = ownerIds;
        }
    }

    return { value: next };
}

function loadAiConfig() {
    if (configCache) return configCache;

    const saved = readJson(configFile, {});
    const initial = {
        enabled: saved.enabled ?? true,
        model: saved.model || defaultModel,
        allowProjectContext: saved.allowProjectContext ?? true,
        dailyLimitPerUser: saved.dailyLimitPerUser ?? 0,
        additionalInstructions: saved.additionalInstructions || '',
        ownerIds: envOwnerIds.length
            ? [...envOwnerIds]
            : (Array.isArray(saved.ownerIds) ? saved.ownerIds : []),
    };
    const validated = validateSettings(initial, {
        enabled: true,
        model: defaultModel,
        allowProjectContext: true,
        dailyLimitPerUser: 0,
        additionalInstructions: '',
        ownerIds: [...envOwnerIds],
    });
    if (validated.error) {
        throw new Error(`data/ai-config.json contiene una configuración inválida: ${validated.error}`);
    }
    configCache = validated.value;
    return configCache;
}

function getAiConfig() {
    const config = loadAiConfig();
    return {
        ...config,
        model: config.model || defaultModel,
        ownerIds: envOwnerIds.length ? [...envOwnerIds] : [...config.ownerIds],
    };
}

function updateAiConfig(input) {
    const current = loadAiConfig();
    const validated = validateSettings(input, current);
    if (validated.error) return { ok: false, error: validated.error };

    writeJson(configFile, validated.value);
    configCache = validated.value;
    return { ok: true, config: getAiConfig() };
}

function getCurrentDate() {
    return new Date().toISOString().slice(0, 10);
}

function loadUsage() {
    const date = getCurrentDate();
    if (usageCache?.date === date) return usageCache;

    const saved = readJson(usageFile, {});
    usageCache = saved.date === date
        ? {
            date,
            totalRequests: Number(saved.totalRequests) || 0,
            byMode: saved.byMode && typeof saved.byMode === 'object' ? saved.byMode : {},
            inputTokens: Number(saved.inputTokens) || 0,
            outputTokens: Number(saved.outputTokens) || 0,
            users: saved.users && typeof saved.users === 'object' ? saved.users : {},
        }
        : { date, totalRequests: 0, byMode: {}, inputTokens: 0, outputTokens: 0, users: {} };
    return usageCache;
}

function consumeAiRequest(userId, mode) {
    const usage = loadUsage();
    const userKey = String(userId);
    const userRequests = Number(usage.users[userKey]) || 0;
    const limit = getAiConfig().dailyLimitPerUser;
    if (limit > 0 && userRequests >= limit) {
        return { allowed: false, limit, used: userRequests };
    }

    usage.users[userKey] = userRequests + 1;
    usage.totalRequests += 1;
    usage.byMode[mode] = (Number(usage.byMode[mode]) || 0) + 1;
    writeJson(usageFile, usage);
    return { allowed: true, limit, used: userRequests + 1 };
}

function recordAiTokenUsage(inputTokens, outputTokens) {
    const usage = loadUsage();
    usage.inputTokens += Math.max(0, Number(inputTokens) || 0);
    usage.outputTokens += Math.max(0, Number(outputTokens) || 0);
    writeJson(usageFile, usage);
}

function getAiDashboardState() {
    const config = getAiConfig();
    const usage = loadUsage();
    return {
        provider: 'Google Gemini',
        apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
        ownerIdsLocked: envOwnerIds.length > 0,
        enabled: config.enabled,
        model: config.model,
        allowProjectContext: config.allowProjectContext,
        dailyLimitPerUser: config.dailyLimitPerUser,
        additionalInstructions: config.additionalInstructions,
        ownerIds: config.ownerIds,
        usage: {
            date: usage.date,
            totalRequests: usage.totalRequests,
            byMode: { ...usage.byMode },
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
        },
    };
}

module.exports = {
    getAiConfig,
    getAiDashboardState,
    updateAiConfig,
    consumeAiRequest,
    recordAiTokenUsage,
};