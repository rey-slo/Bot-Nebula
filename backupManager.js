const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {
    AttachmentBuilder,
    EmbedBuilder,
    PermissionFlagsBits,
} = require('discord.js');

const dataDir = path.join(__dirname, '..', 'data');
const backupConfigFile = path.join(dataDir, 'backup-config.json');

const INTERVAL_UNITS = {
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
};

const INTERVAL_LABELS = {
    h: ['hora', 'horas'],
    d: ['día', 'días'],
};

const MIN_BACKUP_INTERVAL_MS = 1 * 60 * 60 * 1000; // Mínimo 1 hora
const MAX_BACKUP_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000; // Máximo 30 días

let configCache = null;
let isProcessingBackups = false;

function ensureBackupConfigFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(backupConfigFile)) {
        writeJsonAtomic(backupConfigFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadBackupConfig() {
    ensureBackupConfigFile();

    if (!configCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(backupConfigFile, 'utf8'));
            configCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/backup-config.json:', error);
            configCache = { guilds: {} };
        }
    }

    return configCache;
}

function getGuildBackupConfig(guildId) {
    const db = loadBackupConfig();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            enabled: false,
            channelId: null,
            intervalMs: 24 * 60 * 60 * 1000,
            intervalLabel: '24 horas',
            nextRunAt: null,
            lastRunAt: null,
            runCount: 0,
        };
        writeJsonAtomic(backupConfigFile, db);
    }

    return db.guilds[guildId];
}

function saveGuildBackupConfig(guildId, updated) {
    const db = loadBackupConfig();
    db.guilds[guildId] = updated;
    writeJsonAtomic(backupConfigFile, db);
    return db.guilds[guildId];
}

function parseBackupInterval(input) {
    if (!input || typeof input !== 'string') return null;

    const cleaned = input.trim().toLowerCase();
    const match = cleaned.match(/^(\d+)\s*(h|d)$/);
    if (!match) return null;

    const amount = Number.parseInt(match[1], 10);
    const unit = match[2];

    if (!Number.isFinite(amount) || amount <= 0) return null;

    const ms = amount * INTERVAL_UNITS[unit];
    if (ms < MIN_BACKUP_INTERVAL_MS || ms > MAX_BACKUP_INTERVAL_MS) {
        return { error: 'El intervalo debe estar entre 1 hora (`1h`) y 30 días (`30d`).' };
    }

    const label = amount === 1 ? INTERVAL_LABELS[unit][0] : INTERVAL_LABELS[unit][1];
    return { ms, label: `${amount} ${label}` };
}

function getDataDirectoryStats() {
    ensureBackupConfigFile();

    const files = [];
    let totalBytes = 0;

    const entries = fs.readdirSync(dataDir).filter((name) => name.endsWith('.json'));
    for (const name of entries) {
        const fullPath = path.join(dataDir, name);
        try {
            const stat = fs.statSync(fullPath);
            if (stat.isFile()) {
                files.push({ name, bytes: stat.size });
                totalBytes += stat.size;
            }
        } catch {
            // Ignorar archivos inaccesibles temporalmente
        }
    }

    files.sort((a, b) => b.bytes - a.bytes);
    return { totalBytes, files };
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function createBackupArchiveBuffer(guildId, guildName = 'NebulaEterna') {
    ensureBackupConfigFile();

    if (typeof guildId !== 'string' || guildId.length === 0) {
        throw new TypeError('Se requiere un ID de servidor válido para crear el respaldo.');
    }

    const snapshot = {
        exportedAt: new Date().toISOString(),
        server: guildName,
        guildId,
        files: {},
    };

const globalConfigFiles = new Set(['ai-config.json', 'ai-usage.json']);
const jsonNames = fs.readdirSync(dataDir).filter(
    (name) => name.endsWith('.json') && !globalConfigFiles.has(name)
);
const fileDetails = [];

    for (const name of jsonNames) {
        const fullPath = path.join(dataDir, name);
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(`Esquema de respaldo no válido en ${name}.`);
        }

        let scopedData;

        if (
            parsed.guilds &&
            typeof parsed.guilds === 'object' &&
            !Array.isArray(parsed.guilds)
        ) {
            const guildData = Object.prototype.hasOwnProperty.call(parsed.guilds, guildId)
                ? { [guildId]: parsed.guilds[guildId] }
                : {};

            scopedData = { guilds: guildData };
        } else if (
            parsed.mutes &&
            typeof parsed.mutes === 'object' &&
            !Array.isArray(parsed.mutes)
        ) {
            const guildMutes = Object.fromEntries(
                Object.entries(parsed.mutes).filter(
                    ([, entry]) => entry && entry.guildId === guildId
                )
            );

            scopedData = { mutes: guildMutes };
        } else {
            throw new Error(`Esquema de respaldo no reconocido en ${name}; se canceló el respaldo.`);
        }

        snapshot.files[name] = scopedData;
        fileDetails.push({
            name,
            bytes: Buffer.byteLength(JSON.stringify(scopedData), 'utf8'),
        });
    }
    const rawJsonString = JSON.stringify(snapshot);
    const rawBytes = Buffer.byteLength(rawJsonString, 'utf8');
    const compressedBuffer = zlib.gzipSync(Buffer.from(rawJsonString, 'utf8'), { level: 9 });

    const dateStamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const fileName = `nebula-backup-${dateStamp}.json.gz`;

    return {
        buffer: compressedBuffer,
        fileName,
        fileCount: Object.keys(snapshot.files).length,
        rawBytes,
        compressedBytes: compressedBuffer.length,
        fileDetails,
    };
}
async function sendBackupToChannel(guild, channelId, reasonText = 'Respaldo automático programado') {
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
        return { ok: false, error: 'El canal de respaldos no existe o no es de texto.' };
    }

    const botMember = guild.members.me;
    const perms = channel.permissionsFor(botMember);
    if (
        !perms ||
        !perms.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
        ])
    ) {
        return { ok: false, error: 'Faltan permisos (`Ver Canal`, `Enviar Mensajes`, `Adjuntar Archivos`, `Insertar Enlaces`).' };
    }
    let archive;
    try {
        archive = createBackupArchiveBuffer(guild.id, guild.name);
    } catch (error) {
        console.error(`❌ No se pudo crear el respaldo seguro para ${guild.id}:`, error.message);
        return {
            ok: false,
            error: 'No se pudo generar el respaldo de forma segura.',
        };
    }
    const attachment = new AttachmentBuilder(archive.buffer, { name: archive.fileName });

    const summaryLines = archive.fileDetails
        .slice(0, 12)
        .map((f) => `• \`${f.name}\`: ${formatBytes(f.bytes)}`)
        .join('\n');

    const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle('💾 Respaldo de Base de Datos — Nébula Oficial')
        .setDescription(reasonText)
        .addFields(
            { name: '📦 Archivos incluidos', value: `\`${archive.fileCount}\``, inline: true },
            { name: '📄 Tamaño original', value: `\`${formatBytes(archive.rawBytes)}\``, inline: true },
            { name: '🗜️ Tamaño comprimido', value: `\`${formatBytes(archive.compressedBytes)}\``, inline: true },
            { name: '📂 Detalle de archivos', value: summaryLines || 'Sin archivos JSON', inline: false }
        )
        .setFooter({ text: 'Guarda este archivo .json.gz en un lugar seguro (se puede abrir con 7-Zip/WinRAR).' })
        .setTimestamp();

    await channel.send({
        embeds: [embed],
        files: [attachment],
    });

    return { ok: true, archive };
}

async function processScheduledBackups(readyClient) {
    if (isProcessingBackups) return;
    isProcessingBackups = true;

    const db = loadBackupConfig();
    const now = Date.now();
    let changed = false;

    try {
        for (const [guildId, cfg] of Object.entries(db.guilds)) {
            if (!cfg || !cfg.enabled || !cfg.channelId) continue;
            if (typeof cfg.nextRunAt !== 'number' || now < cfg.nextRunAt) continue;

            cfg.nextRunAt = now + cfg.intervalMs;
            cfg.lastRunAt = now;
            cfg.runCount = (cfg.runCount || 0) + 1;
            changed = true;

            const guild = await readyClient.guilds.fetch(guildId).catch(() => null);
            if (!guild) continue;

            try {
                await sendBackupToChannel(
                    guild,
                    cfg.channelId,
                    `Respaldo automático #${cfg.runCount} (cada ${cfg.intervalLabel})`
                );
            } catch (err) {
                console.error(`⚠️ Error enviando backup automático en ${guildId}:`, err.message);
            }
        }

        if (changed) {
            writeJsonAtomic(backupConfigFile, db);
        }
    } catch (error) {
        console.error('❌ Error en processScheduledBackups:', error);
    } finally {
        isProcessingBackups = false;
    }
}

module.exports = {
    loadBackupConfig,
    getGuildBackupConfig,
    saveGuildBackupConfig,
    parseBackupInterval,
    getDataDirectoryStats,
    formatBytes,
    createBackupArchiveBuffer,
    sendBackupToChannel,
    processScheduledBackups,
};