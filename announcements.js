const fs = require('node:fs');
const path = require('node:path');
const { PermissionFlagsBits } = require('discord.js');
const { buildDiscordEmbed } = require('./embeds');

const dataDir = path.join(__dirname, '..', 'data');
const announcementsFile = path.join(dataDir, 'announcements.json');

const INTERVAL_UNITS = {
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
};

const INTERVAL_LABELS = {
    m: ['minuto', 'minutos'],
    h: ['hora', 'horas'],
    d: ['día', 'días'],
};

const MIN_INTERVAL_MS = 1 * 60 * 1000; // Mínimo 1 minuto
const MAX_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000; // Máximo 30 días

let cache = null;
let isProcessingAnnouncements = false;

function ensureAnnouncementsFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(announcementsFile)) {
        fs.writeFileSync(announcementsFile, JSON.stringify({ guilds: {} }, null, 2), 'utf8');
    }
}

function loadAnnouncements() {
    ensureAnnouncementsFile();

    if (!cache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(announcementsFile, 'utf8'));
            cache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/announcements.json:', error);
            cache = { guilds: {} };
        }
    }

    return cache;
}

function saveAnnouncements() {
    ensureAnnouncementsFile();
    if (!cache) return;

    try {
        fs.writeFileSync(announcementsFile, JSON.stringify(cache, null, 2), 'utf8');
    } catch (error) {
        console.error('❌ Error guardando data/announcements.json:', error);
    }
}

function normalizeKey(name) {
    return (name || '').trim().toLowerCase();
}

function parseScheduleInterval(input) {
    if (!input || typeof input !== 'string') return null;

    const cleaned = input.trim().toLowerCase();
    const match = cleaned.match(/^(\d+)\s*(m|h|d)$/);

    if (!match) return null;

    const amount = Number.parseInt(match[1], 10);
    const unit = match[2];

    if (!Number.isFinite(amount) || amount <= 0) return null;

    const ms = amount * INTERVAL_UNITS[unit];

    if (ms < MIN_INTERVAL_MS || ms > MAX_INTERVAL_MS) {
        return { error: 'El intervalo debe estar entre 1 minuto (`1m`) y 30 días (`30d`).' };
    }

    const unitLabel = amount === 1 ? INTERVAL_LABELS[unit][0] : INTERVAL_LABELS[unit][1];

    return {
        ms,
        label: `${amount} ${unitLabel}`,
    };
}

function createAnnouncement(guildId, data) {
    const db = loadAnnouncements();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {};
    }

    const key = normalizeKey(data.name);
    if (!key) {
        return { ok: false, error: 'invalid_name' };
    }

    if (Object.prototype.hasOwnProperty.call(db.guilds[guildId], key)) {
        return { ok: false, error: 'already_exists' };
    }

    const now = Date.now();
    const entry = {
        key,
        name: data.name.trim(),
        guildId,
        channelId: data.channelId,
        intervalMs: data.intervalMs,
        intervalLabel: data.intervalLabel,
        enabled: Boolean(data.enabled),
        nextRunAt: data.enabled ? now + data.intervalMs : null,
        lastRunAt: data.sentImmediately ? now : null,
        runCount: data.sentImmediately ? 1 : 0,
        embedData: data.embedData,
        createdBy: data.createdBy,
        createdAt: now,
    };

    db.guilds[guildId][key] = entry;
    saveAnnouncements();

    return { ok: true, announcement: entry };
}

function getAnnouncement(guildId, name) {
    const db = loadAnnouncements();
    const key = normalizeKey(name);

    if (!key || !db.guilds[guildId]) return null;
    return db.guilds[guildId][key] || null;
}

function listAnnouncements(guildId) {
    const db = loadAnnouncements();
    const guildData = db.guilds[guildId];

    if (!guildData) return [];

    return Object.values(guildData).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function updateAnnouncement(guildId, name, updater) {
    const db = loadAnnouncements();
    const key = normalizeKey(name);

    if (!key || !db.guilds[guildId] || !db.guilds[guildId][key]) {
        return null;
    }

    const updated = updater(db.guilds[guildId][key]);
    db.guilds[guildId][key] = updated;
    saveAnnouncements();

    return updated;
}

function deleteAnnouncement(guildId, name) {
    const db = loadAnnouncements();
    const key = normalizeKey(name);

    if (!key || !db.guilds[guildId] || !Object.prototype.hasOwnProperty.call(db.guilds[guildId], key)) {
        return null;
    }

    const removed = db.guilds[guildId][key];
    delete db.guilds[guildId][key];
    saveAnnouncements();

    return removed;
}

async function sendAnnouncementToChannel(guild, entry) {
    if (!guild || !entry || !entry.channelId) return false;

    const channel = await guild.channels.fetch(entry.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return false;

    const botMember = guild.members.me;
    const perms = channel.permissionsFor(botMember);
    if (
        !perms ||
        !perms.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
        ])
    ) {
        return false;
    }

    const embed = buildDiscordEmbed(entry.embedData);

    await channel.send({ embeds: [embed] });
    return true;
}

async function processScheduledAnnouncements(readyClient) {
    if (isProcessingAnnouncements) return;
    isProcessingAnnouncements = true;

    const db = loadAnnouncements();
    const now = Date.now();
    let changed = false;

    try {
        for (const [guildId, guildAnnouncements] of Object.entries(db.guilds)) {
            if (!guildAnnouncements || typeof guildAnnouncements !== 'object') continue;

            for (const entry of Object.values(guildAnnouncements)) {
                if (!entry || !entry.enabled) continue;
                if (typeof entry.nextRunAt !== 'number' || now < entry.nextRunAt) continue;

                // Se actualiza nextRunAt desde "now" antes de enviar para evitar
                // duplicados o acumulación de envíos atrasados si el bot estuvo apagado.
                entry.nextRunAt = now + entry.intervalMs;
                entry.lastRunAt = now;
                entry.runCount = (entry.runCount || 0) + 1;
                changed = true;

                const guild = await readyClient.guilds.fetch(guildId).catch(() => null);
                if (!guild) continue;

                try {
                    await sendAnnouncementToChannel(guild, entry);
                } catch (sendError) {
                    console.error(`⚠️ Error enviando anuncio "${entry.name}" en ${guildId}:`, sendError.message);
                }
            }
        }

        if (changed) {
            saveAnnouncements();
        }
    } catch (error) {
        console.error('❌ Error en processScheduledAnnouncements:', error);
    } finally {
        isProcessingAnnouncements = false;
    }
}

module.exports = {
    loadAnnouncements,
    parseScheduleInterval,
    createAnnouncement,
    getAnnouncement,
    listAnnouncements,
    updateAnnouncement,
    deleteAnnouncement,
    sendAnnouncementToChannel,
    processScheduledAnnouncements,
};