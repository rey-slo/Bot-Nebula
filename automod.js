const fs = require('node:fs');
const path = require('node:path');
const {
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const { getLogChannel } = require('./storage');
const { recordSecurityTrigger } = require('./intelligenceEngine');
const { addTimelineEvent } = require('./intelligenceStore');

const dataDir = path.join(__dirname, '..', 'data');
const securityConfigFile = path.join(dataDir, 'security-config.json');

const floodMap = new Map();
const joinWindowMap = new Map();
const raidModeMap = new Map();

let securityCache = null;

function createDefaultSecurityConfig() {
    return {
        automod: {
            enabled: false,
            blockInvites: true,
            blockLinks: false,
            allowedDomains: ['youtube.com', 'youtu.be', 'tenor.com', 'giphy.com'],
            maxMentions: 5,
            antiFlood: true,
            floodMaxMessages: 6,
            floodWindowSeconds: 5,
            blockedWords: [],
            timeoutSeconds: 300,
            exemptRoles: [],
            exemptChannels: [],
        },
        antiraid: {
            enabled: false,
            maxJoins: 6,
            windowSeconds: 12,
            minAccountAgeDays: 0,
            action: 'alert_lock',
            alertChannelId: null,
            lockChannelIds: [],
        },
    };
}

function ensureSecurityFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(securityConfigFile)) {
        writeJsonAtomic(securityConfigFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadSecurityConfig() {
    ensureSecurityFile();

    if (!securityCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(securityConfigFile, 'utf8'));
            securityCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/security-config.json:', error);
            securityCache = { guilds: {} };
        }
    }

    return securityCache;
}

function getGuildSecurityConfig(guildId) {
    const db = loadSecurityConfig();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = createDefaultSecurityConfig();
        writeJsonAtomic(securityConfigFile, db);
    }

    const defaults = createDefaultSecurityConfig();
    const current = db.guilds[guildId];

    current.automod = { ...defaults.automod, ...(current.automod || {}) };
    current.antiraid = { ...defaults.antiraid, ...(current.antiraid || {}) };
    current.automod.allowedDomains = Array.isArray(current.automod.allowedDomains)
        ? current.automod.allowedDomains
        : defaults.automod.allowedDomains;
    current.automod.blockedWords = Array.isArray(current.automod.blockedWords)
        ? current.automod.blockedWords
        : [];
    current.automod.exemptRoles = Array.isArray(current.automod.exemptRoles)
        ? current.automod.exemptRoles
        : [];
    current.automod.exemptChannels = Array.isArray(current.automod.exemptChannels)
        ? current.automod.exemptChannels
        : [];
    current.antiraid.lockChannelIds = Array.isArray(current.antiraid.lockChannelIds)
        ? current.antiraid.lockChannelIds
        : [];

    return current;
}

function saveGuildSecurityConfig(guildId, updated) {
    const db = loadSecurityConfig();
    db.guilds[guildId] = updated;
    writeJsonAtomic(securityConfigFile, db);
    return db.guilds[guildId];
}

function isRaidModeActive(guildId) {
    const state = raidModeMap.get(guildId);
    return Boolean(state && state.active);
}

function cleanupOldFloodEntries(now) {
    if (floodMap.size <= 300) return;
    for (const [key, entry] of floodMap.entries()) {
        if (now - entry.lastAt > 300_000) {
            floodMap.delete(key);
        }
    }
}

function detectViolation(message, automod) {
    const content = message.content || '';
    const lower = content.toLowerCase();

    if (automod.blockInvites) {
        const inviteRegex = /(https?:\/\/)?(www\.)?(discord\.gg|discord\.com\/invite|discordapp\.com\/invite)\/[a-zA-Z0-9-]+/i;
        if (inviteRegex.test(content)) {
            return 'Invitación externa de Discord no permitida';
        }
    }

    if (automod.blockLinks) {
        const urlMatches = content.match(/https?:\/\/[^\s]+/gi);
        if (urlMatches) {
            for (const rawUrl of urlMatches) {
                try {
                    const hostname = new URL(rawUrl).hostname.toLowerCase();
                    const isAllowed = automod.allowedDomains.some(
                        (dom) => hostname === dom || hostname.endsWith(`.${dom}`)
                    );
                    if (!isAllowed) {
                        return `Enlace externo bloqueado (\`${hostname}\`)`;
                    }
                } catch {
                    return 'Enlace sospechoso o malformado';
                }
            }
        }
    }

    if (automod.maxMentions > 0) {
        const mentionCount =
            (message.mentions?.users?.size || 0) + (message.mentions?.roles?.size || 0);
        if (mentionCount >= automod.maxMentions) {
            return `Exceso de menciones (${mentionCount} menciones)`;
        }
    }

    if (automod.blockedWords.length > 0) {
        for (const word of automod.blockedWords) {
            if (word && lower.includes(word.toLowerCase())) {
                return `Palabra prohibida detectada (\`${word}\`)`;
            }
        }
    }

    if (automod.antiFlood) {
        const now = Date.now();
        cleanupOldFloodEntries(now);

        const key = `${message.guild.id}:${message.author.id}`;
        const windowMs = Math.max(2, Number(automod.floodWindowSeconds) || 5) * 1000;
        const maxMsgs = Math.max(3, Number(automod.floodMaxMessages) || 6);

        let entry = floodMap.get(key);
        if (!entry) {
            entry = { timestamps: [], lastAt: now };
            floodMap.set(key, entry);
        }

        entry.timestamps = entry.timestamps.filter((t) => now - t <= windowMs);
        entry.timestamps.push(now);
        entry.lastAt = now;

        if (entry.timestamps.length >= maxMsgs) {
            entry.timestamps = [];
            return `Flood / Spam rápido (${maxMsgs}+ mensajes en ${automod.floodWindowSeconds}s)`;
        }
    }

    return null;
}

async function sendSecurityLog(guild, embed, customChannelId = null, components = []) {
    const targetId = customChannelId || getLogChannel(guild.id);
    if (!targetId) return;

    const channel = await guild.channels.fetch(targetId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const botMember = guild.members.me;
    const perms = channel.permissionsFor(botMember);
    if (
        !perms ||
        !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    ) {
        return;
    }

    await channel.send({ embeds: [embed], components }).catch(() => null);
}

async function handleAutomodMessage(message) {
    if (!message || !message.guild || !message.member || message.author.bot || message.system) {
        return false;
    }

    const sec = getGuildSecurityConfig(message.guild.id);
    const automod = sec.automod;

    if (!automod.enabled) return false;

    if (message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return false;
    }

    if (automod.exemptChannels.includes(message.channel.id)) {
        return false;
    }

    if (automod.exemptRoles.some((roleId) => message.member.roles.cache.has(roleId))) {
        return false;
    }

    const violation = detectViolation(message, automod);
    if (!violation) return false;

    // Registrar métrica de seguridad para Nébula Intelligence
    recordSecurityTrigger(message.guild.id, 'automod');

    const botMember = message.guild.members.me;

    if (
        message.deletable &&
        botMember &&
        message.channel.permissionsFor(botMember)?.has(PermissionFlagsBits.ManageMessages)
    ) {
        await message.delete().catch(() => null);
    }

    let timeoutAppliedText = 'Solo eliminación';
    if (
        automod.timeoutSeconds > 0 &&
        botMember &&
        botMember.permissions.has(PermissionFlagsBits.ModerateMembers) &&
        message.member.moderatable &&
        !message.member.isCommunicationDisabled()
    ) {
        const timeoutMs = Math.min(28 * 24 * 60 * 60 * 1000, automod.timeoutSeconds * 1000);
        await message.member
            .timeout(timeoutMs, `[AutoMod] ${violation}`)
            .then(() => {
                timeoutAppliedText = `Timeout de ${automod.timeoutSeconds}s`;
            })
            .catch(() => null);
    }

    if (
        botMember &&
        message.channel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
    ) {
        const warnMsg = await message.channel
            .send({ content: `🛡️ <@${message.author.id}>, tu mensaje fue bloqueado: **${violation}**.` })
            .catch(() => null);

        if (warnMsg) {
            setTimeout(() => {
                warnMsg.delete().catch(() => null);
            }, 5000);
        }
    }

    const logEmbed = new EmbedBuilder()
        .setColor(0xe67e22)
        .setTitle('🛡️ Auto-Moderación Activada')
        .addFields(
            { name: '👤 Usuario', value: `${message.author.tag} (\`${message.author.id}\`)`, inline: true },
            { name: '💬 Canal', value: `<#${message.channel.id}>`, inline: true },
            { name: '⚡ Acción', value: timeoutAppliedText, inline: true },
            { name: '🚨 Motivo', value: violation, inline: false },
            {
                name: '📝 Contenido detectado',
                value: (message.content || 'Sin texto').slice(0, 500),
                inline: false,
            }
        )
        .setTimestamp();

    await sendSecurityLog(message.guild, logEmbed);
    return true;
}

async function lockConfiguredRaidChannels(guild, channelIds) {
    const locked = [];
    const botMember = guild.members.me;
    if (!botMember) return locked;

    const everyoneRole = guild.roles.everyone;

    for (const channelId of channelIds) {
        const ch = await guild.channels.fetch(channelId).catch(() => null);
        if (!ch || !ch.isTextBased()) continue;

        const perms = ch.permissionsFor(botMember);
        if (!perms || !perms.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
            continue;
        }

        await ch.permissionOverwrites
            .edit(
                everyoneRole,
                { SendMessages: false, SendMessagesInThreads: false },
                { reason: '[Anti-Raid] Bloqueo automático de emergencia' }
            )
            .then(() => {
                locked.push(channelId);
            })
            .catch(() => null);
    }

    return locked;
}

async function unlockConfiguredRaidChannels(guild, channelIds) {
    const unlocked = [];
    const botMember = guild.members.me;
    if (!botMember) return unlocked;

    const everyoneRole = guild.roles.everyone;

    for (const channelId of channelIds) {
        const ch = await guild.channels.fetch(channelId).catch(() => null);
        if (!ch || !ch.isTextBased()) continue;

        const perms = ch.permissionsFor(botMember);
        if (!perms || !perms.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
            continue;
        }

        await ch.permissionOverwrites
            .edit(
                everyoneRole,
                { SendMessages: null, SendMessagesInThreads: null },
                { reason: '[Anti-Raid] Desbloqueo tras desactivar Modo Raid' }
            )
            .then(() => {
                unlocked.push(channelId);
            })
            .catch(() => null);
    }

    return unlocked;
}

async function activateRaidMode(guild, antiraidConfig, triggerReason) {
    const existing = raidModeMap.get(guild.id);
    if (existing && existing.active) return;

    raidModeMap.set(guild.id, {
        active: true,
        activatedAt: Date.now(),
    });

    recordSecurityTrigger(guild.id, 'raid');
    addTimelineEvent(guild.id, {
        category: 'hito_auto',
        title: 'Alerta Anti-Raid Activada',
        description: triggerReason,
        autoGenerated: true,
    });

    const lockedIds = await lockConfiguredRaidChannels(guild, antiraidConfig.lockChannelIds);

    const alertEmbed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle('🚨 ALERTA ANTI-RAID — MODO EMERGENCIA ACTIVADO')
        .setDescription(
            `**Motivo:** ${triggerReason}\n` +
            `**Acción configurada:** \`${antiraidConfig.action}\`\n` +
            `**Canales bloqueados:** ${lockedIds.length > 0 ? lockedIds.map((id) => `<#${id}>`).join(', ') : 'Ninguno configurado'}`
        )
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('antiraid_off')
            .setLabel('Desactivar Modo Raid y Desbloquear')
            .setEmoji('🟢')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId('antiraid_keep')
            .setLabel('Mantener Bloqueo')
            .setEmoji('🔒')
            .setStyle(ButtonStyle.Secondary)
    );

    await sendSecurityLog(guild, alertEmbed, antiraidConfig.alertChannelId, [row]);
}

async function deactivateRaidMode(guild, antiraidConfig) {
    raidModeMap.delete(guild.id);
    const unlockedIds = await unlockConfiguredRaidChannels(guild, antiraidConfig.lockChannelIds);
    return unlockedIds;
}

async function applyRaidActionToMember(member, action, reason) {
    const botMember = member.guild.members.me;
    if (!botMember) return;

    if (action === 'kick' && botMember.permissions.has(PermissionFlagsBits.KickMembers) && member.kickable) {
        await member.kick(`[Anti-Raid] ${reason}`).catch(() => null);
    } else if (action === 'ban' && botMember.permissions.has(PermissionFlagsBits.BanMembers) && member.bannable) {
        await member.ban({ reason: `[Anti-Raid] ${reason}` }).catch(() => null);
    }
}

async function handleAntiRaidJoin(member) {
    if (!member || !member.guild || member.user.bot) return;

    const sec = getGuildSecurityConfig(member.guild.id);
    const antiraid = sec.antiraid;

    if (!antiraid.enabled) return;

    const now = Date.now();

    if (antiraid.minAccountAgeDays > 0) {
        const accountAgeMs = now - member.user.createdTimestamp;
        const minAgeMs = antiraid.minAccountAgeDays * 24 * 60 * 60 * 1000;

        if (accountAgeMs < minAgeMs) {
            await applyRaidActionToMember(
                member,
                antiraid.action,
                `Cuenta menor a ${antiraid.minAccountAgeDays} día(s)`
            );

            const ageLog = new EmbedBuilder()
                .setColor(0xfee75c)
                .setTitle('⚠️ Cuenta Reciente Detectada (Anti-Raid)')
                .addFields(
                    { name: '👤 Usuario', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
                    { name: '📅 Creada', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`, inline: true },
                    { name: '⚡ Acción', value: `\`${antiraid.action}\``, inline: true }
                )
                .setTimestamp();

            await sendSecurityLog(member.guild, ageLog, antiraid.alertChannelId);
            if (antiraid.action === 'kick' || antiraid.action === 'ban') return;
        }
    }

    if (isRaidModeActive(member.guild.id)) {
        await applyRaidActionToMember(member, antiraid.action, 'Ingreso durante Modo Raid activo');
        return;
    }

    const windowMs = Math.max(3, Number(antiraid.windowSeconds) || 12) * 1000;
    const maxJoins = Math.max(3, Number(antiraid.maxJoins) || 6);

    let joins = joinWindowMap.get(member.guild.id) || [];
    joins = joins.filter((t) => now - t <= windowMs);
    joins.push(now);
    joinWindowMap.set(member.guild.id, joins);

    if (joins.length >= maxJoins) {
        joinWindowMap.set(member.guild.id, []);
        await activateRaidMode(
            member.guild,
            antiraid,
            `Ingresaron ${maxJoins}+ usuarios en ${antiraid.windowSeconds} segundos.`
        );
        await applyRaidActionToMember(member, antiraid.action, 'Oleada de raid detectada');
    }
}

async function handleAntiRaidButton(interaction) {
    if (!interaction.guild || !interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({
            content: '❌ Solo un Administrador puede controlar los botones del Modo Anti-Raid.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const sec = getGuildSecurityConfig(interaction.guildId);

    if (interaction.customId === 'antiraid_off') {
        await interaction.deferUpdate();
        const unlocked = await deactivateRaidMode(interaction.guild, sec.antiraid);

        const resolvedEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('🟢 Modo Anti-Raid Desactivado')
            .setDescription(
                `Desactivado por **${interaction.user.tag}**.\n` +
                `**Canales desbloqueados:** ${unlocked.length > 0 ? unlocked.map((id) => `<#${id}>`).join(', ') : 'Ninguno'}`
            )
            .setTimestamp();

        return interaction.editReply({ embeds: [resolvedEmbed], components: [] });
    }

    if (interaction.customId === 'antiraid_keep') {
        await interaction.update({ components: [] });
        return interaction.followUp({
            content: '🔒 El bloqueo de canales se mantiene activo. Usa `/antiraid desactivar` cuando estés listo.',
            flags: MessageFlags.Ephemeral,
        });
    }
}

module.exports = {
    loadSecurityConfig,
    getGuildSecurityConfig,
    saveGuildSecurityConfig,
    isRaidModeActive,
    activateRaidMode,
    deactivateRaidMode,
    handleAutomodMessage,
    handleAntiRaidJoin,
    handleAntiRaidButton,
};