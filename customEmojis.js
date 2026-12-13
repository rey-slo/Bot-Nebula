const fs = require('node:fs');
const path = require('node:path');
const { parseEmoji } = require('discord.js');

const dataDir = path.join(__dirname, '..', 'data');
const emojisFile = path.join(dataDir, 'emojis-config.json');

let emojisCache = null;

const EMOJI_CATEGORIES = [
    {
        key: 'salas',
        name: 'Salas de Voz',
        emoji: '🎙️',
        description: 'Panel interno de sala, panel general y temáticas de voz.',
    },
    {
        key: 'xp',
        name: 'XP, Rank y Top',
        emoji: '⚡',
        description: 'Perfil /rank, /xp, /level y clasificaciones /top /leaderboard.',
    },
    {
        key: 'tickets',
        name: 'Tickets y Postulaciones',
        emoji: '🎫',
        description: 'Paneles de tickets, botones de reclamar/cerrar y postulaciones.',
    },
    {
        key: 'comunidad',
        name: 'Bienvenida, Autorol y Sugerencias',
        emoji: '💡',
        description: 'Bienvenidas, despedidas, autoroles y votaciones de sugerencias.',
    },
    {
        key: 'moderacion',
        name: 'Moderación y Seguridad',
        emoji: '🛡️',
        description: 'Sanciones, DMs, avisos en canales, AutoMod y Anti-Raid.',
    },
    {
        key: 'inteligencia',
        name: 'Logros, Historia y Sistema',
        emoji: '🧠',
        description: 'Logros, Memoria Evolutiva, Inteligencia, Stats, Backups y Anuncios.',
    },
];

const EMOJI_SLOTS = [
    // === SALAS DE VOZ ===
    { key: 'vr.panel_title', category: 'salas', label: 'Título Panel de Sala', defaultEmoji: '🎙️' },
    { key: 'vr.general_title', category: 'salas', label: 'Título Panel General', defaultEmoji: '🎛️' },
    { key: 'vr.owner', category: 'salas', label: 'Campo Dueño', defaultEmoji: '👑' },
    { key: 'vr.theme', category: 'salas', label: 'Campo / Menú Temática', defaultEmoji: '🏷️' },
    { key: 'vr.lock_state', category: 'salas', label: 'Campo Estado', defaultEmoji: '🔒' },
    { key: 'vr.open_dot', category: 'salas', label: 'Estado Sala Abierta', defaultEmoji: '🟢' },
    { key: 'vr.closed_dot', category: 'salas', label: 'Estado Sala Cerrada', defaultEmoji: '🔴' },
    { key: 'vr.limit', category: 'salas', label: 'Campo / Botón Límite', defaultEmoji: '👥' },
    { key: 'vr.bonus', category: 'salas', label: 'Bonus Sala Llena', defaultEmoji: '✨' },
    { key: 'vr.btn_lock', category: 'salas', label: 'Botón Cerrar Sala', defaultEmoji: '🔒' },
    { key: 'vr.btn_unlock', category: 'salas', label: 'Botón Abrir Sala', defaultEmoji: '🔓' },
    { key: 'vr.btn_toggle', category: 'salas', label: 'Botón Abrir/Cerrar (General)', defaultEmoji: '🔐' },
    { key: 'vr.btn_rename', category: 'salas', label: 'Botón Renombrar', defaultEmoji: '✏️' },
    { key: 'vr.btn_kick', category: 'salas', label: 'Botón Expulsar', defaultEmoji: '🚫' },
    { key: 'vr.btn_permit', category: 'salas', label: 'Botón Permitir', defaultEmoji: '✅' },
    { key: 'vr.theme_charla', category: 'salas', label: 'Temática: Charla', defaultEmoji: '💬' },
    { key: 'vr.theme_gaming', category: 'salas', label: 'Temática: Gaming', defaultEmoji: '🎮' },
    { key: 'vr.theme_estudio', category: 'salas', label: 'Temática: Estudio', defaultEmoji: '📚' },
    { key: 'vr.theme_musica', category: 'salas', label: 'Temática: Música', defaultEmoji: '🎵' },
    { key: 'vr.theme_cine', category: 'salas', label: 'Temática: Cine / Streams', defaultEmoji: '🎬' },

    // === XP, RANK Y TOP ===
    { key: 'xp.rank_title', category: 'xp', label: 'Título / Rango en Rank', defaultEmoji: '🛸' },
    { key: 'xp.level', category: 'xp', label: 'Nivel Actual', defaultEmoji: '✨' },
    { key: 'xp.rank_pos', category: 'xp', label: 'Posición Global', defaultEmoji: '🏆' },
    { key: 'xp.activity', category: 'xp', label: 'Actividad / Progreso', defaultEmoji: '📊' },
    { key: 'xp.messages', category: 'xp', label: 'Mensajes', defaultEmoji: '💬' },
    { key: 'xp.voice', category: 'xp', label: 'Tiempo en Voz', defaultEmoji: '🎙️' },
    { key: 'xp.bolt', category: 'xp', label: 'Experiencia / XP', defaultEmoji: '⚡' },
    { key: 'xp.multiplier', category: 'xp', label: 'Multiplicador', defaultEmoji: '🚀' },
    { key: 'xp.joined', category: 'xp', label: 'Ingreso al Servidor', defaultEmoji: '📅' },
    { key: 'xp.reward', category: 'xp', label: 'Recompensa de Rol', defaultEmoji: '🎁' },
    { key: 'xp.medal_1', category: 'xp', label: 'Top #1', defaultEmoji: '🥇' },
    { key: 'xp.medal_2', category: 'xp', label: 'Top #2', defaultEmoji: '🥈' },
    { key: 'xp.medal_3', category: 'xp', label: 'Top #3', defaultEmoji: '🥉' },
    { key: 'xp.lb_global', category: 'xp', label: 'Ranking Global', defaultEmoji: '🌌' },
    { key: 'xp.lb_weekly', category: 'xp', label: 'Ranking Semanal', defaultEmoji: '☄️' },
    { key: 'xp.lb_monthly', category: 'xp', label: 'Ranking Mensual', defaultEmoji: '🪐' },
    { key: 'xp.table', category: 'xp', label: 'Tabla de Niveles', defaultEmoji: '📐' },

    // === TICKETS Y POSTULACIONES ===
    { key: 'tk.ticket', category: 'tickets', label: 'Título Ticket / Panel', defaultEmoji: '🎫' },
    { key: 'tk.category', category: 'tickets', label: 'Campo Categoría', defaultEmoji: '📂' },
    { key: 'tk.creator', category: 'tickets', label: 'Campo Creado por', defaultEmoji: '👤' },
    { key: 'tk.status', category: 'tickets', label: 'Campo Estado', defaultEmoji: '🛡️' },
    { key: 'tk.pending', category: 'tickets', label: 'Ticket Pendiente', defaultEmoji: '🔴' },
    { key: 'tk.claimed', category: 'tickets', label: 'Ticket Reclamado', defaultEmoji: '🟢' },
    { key: 'tk.btn_claim', category: 'tickets', label: 'Botón Reclamar', defaultEmoji: '✋' },
    { key: 'tk.btn_close', category: 'tickets', label: 'Botón Cerrar', defaultEmoji: '🔒' },
    { key: 'app.interview', category: 'tickets', label: 'Entrevista / Respuestas', defaultEmoji: '📝' },
    { key: 'app.analyze', category: 'tickets', label: 'Botón Análisis Privado', defaultEmoji: '🧠' },
    { key: 'app.accept', category: 'tickets', label: 'Botón Aprobar', defaultEmoji: '✅' },
    { key: 'app.reject', category: 'tickets', label: 'Botón Rechazar', defaultEmoji: '❌' },

    // === BIENVENIDA, AUTOROL Y SUGERENCIAS ===
    { key: 'com.welcome', category: 'comunidad', label: 'Título Bienvenida', defaultEmoji: '🌌' },
    { key: 'com.goodbye', category: 'comunidad', label: 'Título Despedida', defaultEmoji: '🌠' },
    { key: 'com.autorol', category: 'comunidad', label: 'Título Panel Autorol', defaultEmoji: '✨' },
    { key: 'sug.title', category: 'comunidad', label: 'Título Sugerencia', defaultEmoji: '💡' },
    { key: 'sug.pending', category: 'comunidad', label: 'Sugerencia En Revisión', defaultEmoji: '🟡' },
    { key: 'sug.approved', category: 'comunidad', label: 'Sugerencia Aprobada', defaultEmoji: '🟢' },
    { key: 'sug.rejected', category: 'comunidad', label: 'Sugerencia Rechazada', defaultEmoji: '🔴' },
    { key: 'sug.implemented', category: 'comunidad', label: 'Sugerencia Implementada', defaultEmoji: '🟣' },
    { key: 'sug.up', category: 'comunidad', label: 'Botón Voto A Favor', defaultEmoji: '👍' },
    { key: 'sug.down', category: 'comunidad', label: 'Botón Voto En Contra', defaultEmoji: '👎' },

    // === MODERACIÓN Y SEGURIDAD ===
    { key: 'mod.dm_title', category: 'moderacion', label: 'Título DM Sanción', defaultEmoji: '⚖️' },
    { key: 'mod.sanction', category: 'moderacion', label: 'Campo Sanción', defaultEmoji: '📌' },
    { key: 'mod.duration', category: 'moderacion', label: 'Campo Duración', defaultEmoji: '⏱️' },
    { key: 'mod.reason', category: 'moderacion', label: 'Campo Razón', defaultEmoji: '📝' },
    { key: 'mod.appeal', category: 'moderacion', label: 'Botón Apelar', defaultEmoji: '📝' },
    { key: 'mod.link', category: 'moderacion', label: 'Enlace / Botón Invitación', defaultEmoji: '🔗' },
    { key: 'mod.rejoin', category: 'moderacion', label: 'Invitación Regreso', defaultEmoji: '🚪' },
    { key: 'mod.ban', category: 'moderacion', label: 'Log / Icono Ban', defaultEmoji: '🔨' },
    { key: 'mod.unban', category: 'moderacion', label: 'Log / Icono Unban', defaultEmoji: '🔓' },
    { key: 'mod.kick', category: 'moderacion', label: 'Log / Icono Kick', defaultEmoji: '👢' },
    { key: 'mod.timeout', category: 'moderacion', label: 'Log / Icono Timeout', defaultEmoji: '⏳' },
    { key: 'mod.warn', category: 'moderacion', label: 'Log / Aviso Warn', defaultEmoji: '⚠️' },
    { key: 'mod.clear', category: 'moderacion', label: 'Log / Icono Clear', defaultEmoji: '🧹' },
    { key: 'mod.lock', category: 'moderacion', label: 'Canal Cerrado / Importante', defaultEmoji: '🔒' },
    { key: 'mod.unlock', category: 'moderacion', label: 'Canal Desbloqueado', defaultEmoji: '🔓' },
    { key: 'sec.automod', category: 'moderacion', label: 'Auto-Moderación', defaultEmoji: '🛡️' },
    { key: 'sec.antiraid', category: 'moderacion', label: 'Alerta Anti-Raid', defaultEmoji: '🚨' },
    { key: 'sec.success', category: 'moderacion', label: 'Confirmación Sanciones', defaultEmoji: '✅' },

    // === LOGROS, HISTORIA Y SISTEMA ===
    { key: 'int.logros_profile', category: 'inteligencia', label: 'Perfil Evolutivo', defaultEmoji: '🌟' },
    { key: 'int.streak', category: 'inteligencia', label: 'Racha de Actividad', defaultEmoji: '🔥' },
    { key: 'int.badges', category: 'inteligencia', label: 'Insignias / Logros', defaultEmoji: '🏅' },
    { key: 'int.catalog', category: 'inteligencia', label: 'Catálogo de Logros', defaultEmoji: '🏆' },
    { key: 'int.history', category: 'inteligencia', label: 'Memoria Evolutiva', defaultEmoji: '📜' },
    { key: 'int.brain', category: 'inteligencia', label: 'Nébula Intelligence', defaultEmoji: '🧠' },
    { key: 'int.stats', category: 'inteligencia', label: 'Estadísticas', defaultEmoji: '📊' },
    { key: 'int.backup', category: 'inteligencia', label: 'Respaldos Backup', defaultEmoji: '💾' },
    { key: 'int.announce', category: 'inteligencia', label: 'Anuncios Programados', defaultEmoji: '📢' },
];

const SLOT_MAP = new Map(EMOJI_SLOTS.map((slot) => [slot.key, slot]));

function ensureEmojisFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(emojisFile)) {
        writeJsonAtomic(emojisFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadCustomEmojis() {
    ensureEmojisFile();
    if (!emojisCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(emojisFile, 'utf8'));
            emojisCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/emojis-config.json:', error);
            emojisCache = { guilds: {} };
        }
    }
    return emojisCache;
}

function getGuildEmojiStore(guildId) {
    const db = loadCustomEmojis();
    if (!db.guilds[guildId] || typeof db.guilds[guildId] !== 'object') {
        db.guilds[guildId] = { emojis: {} };
        writeJsonAtomic(emojisFile, db);
    }
    if (!db.guilds[guildId].emojis || typeof db.guilds[guildId].emojis !== 'object') {
        db.guilds[guildId].emojis = {};
    }
    return db.guilds[guildId];
}

function saveCustomEmojis() {
    if (!emojisCache) return;
    writeJsonAtomic(emojisFile, emojisCache);
}

function getSlotMeta(key) {
    return SLOT_MAP.get(key) || null;
}

function getSlotsByCategory(categoryKey) {
    return EMOJI_SLOTS.filter((slot) => slot.category === categoryKey);
}

function getGuildEmojiMap(guildId) {
    return getGuildEmojiStore(guildId).emojis;
}

function getEmojiValue(guildId, key) {
    const slot = SLOT_MAP.get(key);
    const custom = guildId ? getGuildEmojiStore(guildId).emojis[key] : null;
    return custom || slot?.defaultEmoji || '✨';
}

function setEmojiValue(guildId, key, value) {
    if (!SLOT_MAP.has(key)) return false;
    const store = getGuildEmojiStore(guildId);
    store.emojis[key] = value;
    saveCustomEmojis();
    return true;
}

function resetEmojiValue(guildId, key) {
    const store = getGuildEmojiStore(guildId);
    if (Object.prototype.hasOwnProperty.call(store.emojis, key)) {
        delete store.emojis[key];
        saveCustomEmojis();
        return true;
    }
    return false;
}

function resetCategoryEmojis(guildId, categoryKey) {
    const store = getGuildEmojiStore(guildId);
    let count = 0;
    for (const slot of getSlotsByCategory(categoryKey)) {
        if (Object.prototype.hasOwnProperty.call(store.emojis, slot.key)) {
            delete store.emojis[slot.key];
            count += 1;
        }
    }
    if (count > 0) saveCustomEmojis();
    return count;
}

function resetAllEmojis(guildId) {
    const store = getGuildEmojiStore(guildId);
    const count = Object.keys(store.emojis).length;
    store.emojis = {};
    if (count > 0) saveCustomEmojis();
    return count;
}

function isCustomEmojiAccessible(guild, emojiId) {
    if (!guild || !emojiId) return true;
    if (guild.emojis?.cache?.has(emojiId)) return true;
    if (guild.client?.emojis?.cache?.has(emojiId)) return true;
    return false;
}

function getTextEmoji(guildOrId, key) {
    const guild = typeof guildOrId === 'string' ? null : guildOrId;
    const guildId = typeof guildOrId === 'string' ? guildOrId : guild?.id;
    const slot = SLOT_MAP.get(key);
    const raw = getEmojiValue(guildId, key);

    const parsed = parseEmoji(raw);
    if (parsed && parsed.id && guild && !isCustomEmojiAccessible(guild, parsed.id)) {
        return slot?.defaultEmoji || '✨';
    }

    return raw;
}

function getButtonEmoji(guildOrId, key) {
    const guild = typeof guildOrId === 'string' ? null : guildOrId;
    const guildId = typeof guildOrId === 'string' ? guildOrId : guild?.id;
    const slot = SLOT_MAP.get(key);
    const raw = getEmojiValue(guildId, key);

    const parsed = parseEmoji(raw);
    if (parsed && parsed.id) {
        if (guild && !isCustomEmojiAccessible(guild, parsed.id)) {
            return slot?.defaultEmoji || '✨';
        }
        return {
            id: parsed.id,
            name: parsed.name,
            animated: Boolean(parsed.animated),
        };
    }

    return raw || slot?.defaultEmoji || '✨';
}

function formatGuildEmojiTag(emoji) {
    return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
}

function resolveEmojiInput(rawInput, guild) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) {
        return { ok: false, error: 'Debes escribir o pegar un emoji.' };
    }

    const lower = trimmed.toLowerCase();
    if (['reset', 'default', 'predeterminado', 'quitar'].includes(lower)) {
        return { ok: true, reset: true };
    }

    const fullMatch = trimmed.match(/^<(a?):([a-zA-Z0-9_]{2,32}):(\d{15,22})>$/);
    if (fullMatch) {
        const [, animFlag, name, id] = fullMatch;
        if (guild && !isCustomEmojiAccessible(guild, id)) {
            return {
                ok: false,
                error: 'Ese emoji personalizado pertenece a otro servidor donde el bot no está (o fue borrado). Usa un emoji de este servidor.',
            };
        }
        return {
            ok: true,
            value: `<${animFlag ? 'a' : ''}:${name}:${id}>`,
            resolvedFromName: false,
        };
    }

    const nameMatch = trimmed.match(/^:?([a-zA-Z0-9_]{2,32}):?$/);
    if (nameMatch) {
        const searchName = nameMatch[1].toLowerCase();
        const guildEmoji = guild?.emojis?.cache?.find((e) => e.name.toLowerCase() === searchName);
        if (guildEmoji) {
            return {
                ok: true,
                value: formatGuildEmojiTag(guildEmoji),
                resolvedFromName: true,
            };
        }

        const globalEmoji = guild?.client?.emojis?.cache?.find((e) => e.name.toLowerCase() === searchName);
        if (globalEmoji) {
            return {
                ok: true,
                value: formatGuildEmojiTag(globalEmoji),
                resolvedFromName: true,
            };
        }

        return {
            ok: false,
            error: `No encontré ningún emoji llamado \`:${nameMatch[1]}:\` en este servidor. Verifica el nombre o pégalo con \`\\:emoji:\`.`,
        };
    }

    if (trimmed.length > 20 || /[a-zA-Z0-9]/.test(trimmed.replace(/\uFE0F|\u200D/g, ''))) {
        return {
            ok: false,
            error: 'Formato inválido. Pega un emoji normal (`👑`), escribe su nombre (`:nombre:`) o pégalo como `<:nombre:id>`.',
        };
    }

    const parsed = parseEmoji(trimmed);
    if (!parsed || !parsed.name) {
        return {
            ok: false,
            error: 'No se pudo reconocer ese emoji. Intenta pegando un emoji normal o escribiendo `:nombre:` de un emoji del servidor.',
        };
    }

    return {
        ok: true,
        value: trimmed,
        resolvedFromName: false,
    };
}

module.exports = {
    EMOJI_CATEGORIES,
    EMOJI_SLOTS,
    loadCustomEmojis,
    getSlotMeta,
    getSlotsByCategory,
    getGuildEmojiMap,
    getEmojiValue,
    setEmojiValue,
    resetEmojiValue,
    resetCategoryEmojis,
    resetAllEmojis,
    getTextEmoji,
    getButtonEmoji,
    resolveEmojiInput,
};