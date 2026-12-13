const {
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
} = require('discord.js');
const {
    getGuildXpConfig,
    getOrCreateUserXp,
    getGuildUsersList,
    markUsersDirty,
} = require('./xpStorage');
const { recordVoiceMinuteMetric, recordVoiceThemeMetric } = require('./intelligenceEngine');
const { getTempRoomXpContext } = require('./voiceRooms');
const { getTextEmoji, getButtonEmoji } = require('./customEmojis');

// Buffers en memoria para anti-spam de texto y cooldown de voz
const antiAbuseCache = new Map();
const lastVoiceTickMap = new Map();
let isProcessingVoiceXp = false;

const COSMIC_TIERS = [
    { minLevel: 75, name: 'Entidad Cósmica', color: 0xf1c40f },
    { minLevel: 50, name: 'Guardián Galáctico', color: 0xe84393 },
    { minLevel: 30, name: 'Comandante Astral', color: 0x9b59b6 },
    { minLevel: 15, name: 'Navegante de Nebulosa', color: 0x00cec9 },
    { minLevel: 5, name: 'Viajero Orbital', color: 0x3498db },
    { minLevel: 0, name: 'Polvo Estelar', color: 0x5865f2 },
];

function getCosmicTier(level) {
    for (const tier of COSMIC_TIERS) {
        if (level >= tier.minLevel) {
            return tier;
        }
    }
    return COSMIC_TIERS[COSMIC_TIERS.length - 1];
}

function getXpForLevel(level, formula) {
    const safeLevel = Math.max(0, Math.floor(level));
    const baseXp = Math.max(10, Number(formula?.baseXp) || 100);
    const linear = Math.max(0, Number(formula?.linear) || 50);
    const exponent = Math.max(1.05, Number(formula?.exponent) || 1.5);
    const type = formula?.type || 'standard';

    let result = 100;

    if (type === 'exponential') {
        result = Math.floor(baseXp * Math.pow(safeLevel + 1, exponent));
    } else if (type === 'linear') {
        result = Math.floor(baseXp + linear * safeLevel);
    } else {
        result = Math.floor(5 * (safeLevel ** 2) + linear * safeLevel + baseXp);
    }

    return Math.max(10, result);
}

function getTotalXpForLevel(targetLevel, formula) {
    const safeTarget = Math.max(0, Math.floor(targetLevel));
    let total = 0;

    for (let lvl = 0; lvl < safeTarget; lvl += 1) {
        total += getXpForLevel(lvl, formula);
    }

    return total;
}

function calculateProgressFromTotalXp(totalXp, formula) {
    let remainingXp = Math.max(0, Math.floor(totalXp));
    let level = 0;

    while (level < 1000) {
        const needed = getXpForLevel(level, formula);
        if (remainingXp < needed) {
            return {
                level,
                currentLevelXp: remainingXp,
                nextLevelXp: needed,
                totalXp: Math.max(0, Math.floor(totalXp)),
            };
        }
        remainingXp -= needed;
        level += 1;
    }

    const capNeeded = getXpForLevel(level, formula);
    return {
        level,
        currentLevelXp: remainingXp,
        nextLevelXp: capNeeded,
        totalXp: Math.max(0, Math.floor(totalXp)),
    };
}

function createCosmicProgressBar(current, total, length = 14) {
    const safeTotal = Math.max(1, total);
    const ratio = Math.min(1, Math.max(0, current / safeTotal));
    const filled = Math.round(ratio * length);
    const empty = Math.max(0, length - filled);
    const percent = Math.round(ratio * 100);

    return {
        bar: `${'▰'.repeat(filled)}${'▱'.repeat(empty)}`,
        percent,
    };
}

function formatNumber(num) {
    return Number(num || 0).toLocaleString('es-ES');
}

function formatVoiceTime(voiceSeconds) {
    const totalMinutes = Math.floor(Math.max(0, Number(voiceSeconds) || 0) / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (hours > 0) {
        return `${hours}h ${minutes}m`;
    }
    return `${minutes}m`;
}

function isChannelEligible(channelId, config) {
    if (config.excludedChannels.includes(channelId)) {
        return false;
    }

    if (config.channelMode === 'only_enabled') {
        return config.enabledChannels.includes(channelId);
    }

    return true;
}

function getHighestRoleMultiplier(member, config) {
    if (!member || !member.roles || !config.roleMultipliers) return 1;

    let highest = 1;
    for (const [roleId, mult] of Object.entries(config.roleMultipliers)) {
        const numericMult = Number(mult);
        if (numericMult > highest && member.roles.cache.has(roleId)) {
            highest = numericMult;
        }
    }

    return highest;
}

function evaluateAntiAbuse(guildId, userId, content, antiSpamConfig) {
    const now = Date.now();
    const key = `${guildId}:${userId}`;

    if (antiAbuseCache.size > 400) {
        for (const [k, entry] of antiAbuseCache.entries()) {
            if (now - (entry.lastSeenAt || 0) > 3_600_000) {
                antiAbuseCache.delete(k);
            }
        }
    }

    let state = antiAbuseCache.get(key);
    if (!state) {
        state = {
            recentMessages: [],
            timestamps: [],
            blockedUntil: 0,
            lastSeenAt: now,
        };
        antiAbuseCache.set(key, state);
    }
    state.lastSeenAt = now;

    if (now < state.blockedUntil) {
        return { allowed: false, countMessage: false, reason: 'penalty' };
    }

    const trimmed = (content || '').trim();
    const minLength = Math.max(1, Number(antiSpamConfig?.minLength) || 5);

    const burstWindowMs = Math.max(2, Number(antiSpamConfig?.burstWindowSeconds) || 8) * 1000;
    const maxBurst = Math.max(3, Number(antiSpamConfig?.maxBurstMessages) || 5);
    state.timestamps = state.timestamps.filter((t) => now - t <= burstWindowMs);
    state.timestamps.push(now);

    if (state.timestamps.length >= maxBurst) {
        const penaltyMs = Math.max(30, Number(antiSpamConfig?.penaltySeconds) || 180) * 1000;
        state.blockedUntil = now + penaltyMs;
        state.timestamps = [];
        return { allowed: false, countMessage: false, reason: 'burst_spam' };
    }

    if (trimmed.length < minLength) {
        return { allowed: false, countMessage: false, reason: 'too_short' };
    }

    const alphaMatches = trimmed.match(/[a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/g);
    if (!alphaMatches || alphaMatches.length < 2) {
        return { allowed: false, countMessage: false, reason: 'no_meaningful_text' };
    }

    const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
    const uniqueChars = new Set(normalized.replace(/\s/g, '').split(''));
    if (normalized.length >= 6 && uniqueChars.size <= 2) {
        return { allowed: false, countMessage: false, reason: 'repetitive_chars' };
    }

    if (state.recentMessages.includes(normalized)) {
        return { allowed: false, countMessage: false, reason: 'duplicate_message' };
    }

    state.recentMessages.push(normalized);
    if (state.recentMessages.length > 3) {
        state.recentMessages.shift();
    }

    return { allowed: true, countMessage: true };
}

function appendXpHistory(userRecord, entry) {
    if (!Array.isArray(userRecord.history)) {
        userRecord.history = [];
    }

    userRecord.history.unshift({
        ...entry,
        timestamp: Date.now(),
    });

    if (userRecord.history.length > 25) {
        userRecord.history = userRecord.history.slice(0, 25);
    }
}

async function syncLevelRewards(guild, member, userRecord, config) {
    if (!member || !guild || !config.rewards) return [];

    const botMember = guild.members.me;
    const canManageRoles = Boolean(botMember && botMember.permissions.has(PermissionFlagsBits.ManageRoles));

    if (!Array.isArray(userRecord.claimedRewards)) {
        userRecord.claimedRewards = [];
    }

    const unlockedRewards = [];
    const sortedEntries = Object.entries(config.rewards)
        .map(([lvl, data]) => ({ level: Number(lvl), ...data }))
        .filter((item) => Number.isFinite(item.level) && item.level <= userRecord.level && item.roleId)
        .sort((a, b) => a.level - b.level);

    for (const reward of sortedEntries) {
        const alreadyClaimed = userRecord.claimedRewards.some(
            (claimed) => claimed.level === reward.level && claimed.roleId === reward.roleId
        );

        const role = await guild.roles.fetch(reward.roleId).catch(() => null);
        if (!role) continue;

        const hasRole = member.roles.cache.has(role.id);

        if (!hasRole && canManageRoles && role.position < botMember.roles.highest.position) {
            await member.roles.add(
                role,
                `Recompensa automática de Nébula Eterna por alcanzar el Nivel ${reward.level}`
            ).catch(() => null);
        }

        if (!alreadyClaimed) {
            userRecord.claimedRewards.push({
                level: reward.level,
                roleId: reward.roleId,
                claimedAt: Date.now(),
            });
            unlockedRewards.push({
                level: reward.level,
                role,
                title: reward.title || null,
            });
        }
    }

    return unlockedRewards;
}

async function applyXpDelta({
    guild,
    member,
    userId,
    amount,
    type = 'message',
    reason = 'Actividad en el servidor',
    moderatorId = null,
    immediateSave = false,
}) {
    const config = getGuildXpConfig(guild.id);
    const userRecord = getOrCreateUserXp(guild.id, userId);

    const oldLevel = userRecord.level;
    const oldTotalXp = userRecord.totalXp;

    const newTotalXp = Math.max(0, oldTotalXp + amount);
    const delta = newTotalXp - oldTotalXp;

    userRecord.totalXp = newTotalXp;

    if (delta > 0) {
        userRecord.weeklyXp = (userRecord.weeklyXp || 0) + delta;
        userRecord.monthlyXp = (userRecord.monthlyXp || 0) + delta;
    } else if (delta < 0) {
        userRecord.weeklyXp = Math.max(0, (userRecord.weeklyXp || 0) + delta);
        userRecord.monthlyXp = Math.max(0, (userRecord.monthlyXp || 0) + delta);
    }

    const progress = calculateProgressFromTotalXp(newTotalXp, config.formula);
    userRecord.level = progress.level;

    appendXpHistory(userRecord, {
        type,
        amount: delta,
        reason,
        moderatorId,
    });

    let newlyGrantedRewards = [];
    if (member && userRecord.level > oldLevel) {
        newlyGrantedRewards = await syncLevelRewards(guild, member, userRecord, config);
    }

    markUsersDirty(immediateSave);

    try {
        const { evaluateUserAchievements } = require('./achievements');
        evaluateUserAchievements(guild.id, userId);
    } catch {
        // Ignorar si aún no existe achievements.js
    }

    return {
        oldLevel,
        newLevel: userRecord.level,
        leveledUp: userRecord.level > oldLevel,
        delta,
        progress,
        userRecord,
        newlyGrantedRewards,
    };
}

function formatLevelUpMessage(template, { user, level, totalXp, guildName, rewardText }) {
    return (template || '🎁 ¡Felicidades {user}! Alcanzaste el **Nivel {level}** y obtuviste el rol {reward} en **Nébula Eterna**.')
        .replace(/\{user\}/gi, `<@${user.id}>`)
        .replace(/\{username\}/gi, user.username)
        .replace(/\{level\}/gi, String(level))
        .replace(/\{xp\}/gi, formatNumber(totalXp))
        .replace(/\{server\}/gi, guildName)
        .replace(/\{reward\}/gi, rewardText || 'Ninguna');
}

async function sendRoleRewardNotification({ guild, fallbackChannel, member, result, config }) {
    if (!config.levelUp?.enabled) return;
    if (!result.newlyGrantedRewards || result.newlyGrantedRewards.length === 0) return;

    let targetChannel = fallbackChannel;
    if (config.levelUp.channelId) {
        const configuredChannel = await guild.channels.fetch(config.levelUp.channelId).catch(() => null);
        if (configuredChannel && configuredChannel.isTextBased()) {
            targetChannel = configuredChannel;
        }
    }

    if (!targetChannel || !targetChannel.isTextBased()) return;

    const botMember = guild.members.me;
    const perms = targetChannel.permissionsFor(botMember);
    if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return;
    }

    const rewardList = result.newlyGrantedRewards
        .map((r) => `${r.role}${r.title ? ` (${r.title})` : ''}`)
        .join(', ');

    const customText = formatLevelUpMessage(config.levelUp.message, {
        user: member.user,
        level: result.newLevel,
        totalXp: result.userRecord.totalXp,
        guildName: guild.name,
        rewardText: rewardList,
    });

    const tier = getCosmicTier(result.newLevel);

    const rewardIcon = getTextEmoji(guild, 'xp.reward');
    const levelIcon = getTextEmoji(guild, 'xp.level');
    const rankIcon = getTextEmoji(guild, 'xp.rank_title');
    const boltIcon = getTextEmoji(guild, 'xp.bolt');

    const rewardEmbed = new EmbedBuilder()
        .setColor(tier.color)
        .setTitle(`${rewardIcon} ¡Nueva Recompensa de Rol Desbloqueada! — Nébula Eterna`)
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
        .setDescription(customText)
        .addFields(
            { name: `${rewardIcon} Rol Obtenido`, value: rewardList, inline: false },
            { name: `${levelIcon} Nivel Alcanzado`, value: `\`Nivel ${result.newLevel}\``, inline: true },
            { name: `${rankIcon} Rango Estelar`, value: tier.name, inline: true },
            { name: `${boltIcon} XP Total`, value: `\`${formatNumber(result.userRecord.totalXp)} XP\``, inline: true }
        )
        .setFooter({ text: 'Nébula Eterna • Progresión Estelar' })
        .setTimestamp();

    await targetChannel.send({
        content: `<@${member.id}>`,
        embeds: [rewardEmbed],
        allowedMentions: { users: [member.id] },
    }).catch(() => null);
}

async function handleXpMessage(message) {
    if (!message || !message.guild || !message.member || message.author.bot || message.system) {
        return;
    }

    const config = getGuildXpConfig(message.guild.id);
    if (!config.enabled) return;

    if (!isChannelEligible(message.channel.id, config)) {
        return;
    }

    const abuseCheck = evaluateAntiAbuse(
        message.guild.id,
        message.author.id,
        message.content,
        config.antiSpam
    );

    if (!abuseCheck.allowed) {
        return;
    }

    const userRecord = getOrCreateUserXp(message.guild.id, message.author.id);

    if (abuseCheck.countMessage) {
        userRecord.messagesCount = (userRecord.messagesCount || 0) + 1;
        markUsersDirty(false);
    }

    const now = Date.now();
    const cooldownMs = Math.max(5, Number(config.cooldownSeconds) || 60) * 1000;

    if (now - (userRecord.lastXpAt || 0) < cooldownMs) {
        return;
    }

    userRecord.lastXpAt = now;

    const minXp = Math.max(1, Number(config.minXp) || 15);
    const maxXp = Math.max(minXp, Number(config.maxXp) || 25);
    const baseGain = Math.floor(Math.random() * (maxXp - minXp + 1)) + minXp;

    const multiplier = getHighestRoleMultiplier(message.member, config);
    const finalGain = Math.max(1, Math.round(baseGain * multiplier));

    const result = await applyXpDelta({
        guild: message.guild,
        member: message.member,
        userId: message.author.id,
        amount: finalGain,
        type: 'message',
        reason: multiplier > 1 ? `Mensaje (x${multiplier})` : 'Mensaje en canal habilitado',
        immediateSave: false,
    });

    if (result.leveledUp && result.newlyGrantedRewards.length > 0) {
        await sendRoleRewardNotification({
            guild: message.guild,
            fallbackChannel: message.channel,
            member: message.member,
            result,
            config,
        });
    }
}

async function processVoiceXpTick(readyClient) {
    if (isProcessingVoiceXp) return;
    isProcessingVoiceXp = true;

    const now = Date.now();

    try {
        for (const guild of readyClient.guilds.cache.values()) {
            const config = getGuildXpConfig(guild.id);
            if (!config.enabled || !config.voice?.enabled) continue;

            const intervalSeconds = Math.max(15, Number(config.voice.intervalSeconds) || 60);
            const intervalMs = intervalSeconds * 1000;
            const minHumans = Math.max(1, Number(config.voice.minHumanMembers) || 2);

            for (const voiceState of guild.voiceStates.cache.values()) {
                const channel = voiceState.channel;
                const member = voiceState.member;

                if (!channel || !member || member.user.bot) continue;

                if (config.voice.ignoreAfkChannel && guild.afkChannelId && channel.id === guild.afkChannelId) {
                    continue;
                }

                if (!isChannelEligible(channel.id, config)) {
                    continue;
                }

                if (config.voice.ignoreDeafened && (voiceState.selfDeaf || voiceState.serverDeaf)) {
                    continue;
                }

                if (config.voice.ignoreMuted && (voiceState.selfMute || voiceState.serverMute)) {
                    continue;
                }

                const humanCount = channel.members.filter((m) => !m.user.bot).size;
                if (humanCount < minHumans) {
                    continue;
                }

                const key = `${guild.id}:${member.id}`;
                const lastTickAt = lastVoiceTickMap.get(key) || 0;

                if (now - lastTickAt < intervalMs) {
                    continue;
                }

                lastVoiceTickMap.set(key, now);

                const userRecord = getOrCreateUserXp(guild.id, member.id);
                userRecord.voiceSeconds = (userRecord.voiceSeconds || 0) + intervalSeconds;
                recordVoiceMinuteMetric(guild.id, intervalSeconds / 60);

                // Revisar si está en una sala temporal para telemetría de temáticas y Bonus +25% XP
                const tempRoomCtx = getTempRoomXpContext(guild.id, channel);
                if (tempRoomCtx) {
                    recordVoiceThemeMetric(guild.id, tempRoomCtx.theme, intervalSeconds / 60);
                }

                const minVoiceXp = Math.max(1, Number(config.voice.minXp) || 10);
                const maxVoiceXp = Math.max(minVoiceXp, Number(config.voice.maxXp) || 20);
                const baseGain = Math.floor(Math.random() * (maxVoiceXp - minVoiceXp + 1)) + minVoiceXp;

                const roleMult = getHighestRoleMultiplier(member, config);
                const roomMult = tempRoomCtx ? tempRoomCtx.multiplier : 1;
                const totalMult = roleMult * roomMult;
                const finalGain = Math.max(1, Math.round(baseGain * totalMult));

                const reasonParts = ['Actividad en voz'];
                if (roleMult > 1) reasonParts.push(`Rol x${roleMult}`);
                if (tempRoomCtx?.fullRoomActive) reasonParts.push('Sala Llena +25%');

                const result = await applyXpDelta({
                    guild,
                    member,
                    userId: member.id,
                    amount: finalGain,
                    type: 'voice',
                    reason: reasonParts.join(' • '),
                    immediateSave: false,
                });

                if (result.leveledUp && result.newlyGrantedRewards.length > 0) {
                    await sendRoleRewardNotification({
                        guild,
                        fallbackChannel: channel,
                        member,
                        result,
                        config,
                    });
                }
            }
        }

        for (const [key, timestamp] of lastVoiceTickMap.entries()) {
            if (now - timestamp > 3_600_000) {
                lastVoiceTickMap.delete(key);
            }
        }
    } catch (error) {
        console.error('❌ Error procesando XP por voz:', error);
    } finally {
        isProcessingVoiceXp = false;
    }
}

function getRankedUsers(guildId, type = 'global') {
    const users = getGuildUsersList(guildId);

    if (type === 'weekly') {
        return users
            .filter((u) => (u.weeklyXp || 0) > 0)
            .sort((a, b) => (b.weeklyXp || 0) - (a.weeklyXp || 0) || (b.totalXp || 0) - (a.totalXp || 0));
    }

    if (type === 'monthly') {
        return users
            .filter((u) => (u.monthlyXp || 0) > 0)
            .sort((a, b) => (b.monthlyXp || 0) - (a.monthlyXp || 0) || (b.totalXp || 0) - (a.totalXp || 0));
    }

    if (type === 'levels') {
        return users.sort(
            (a, b) => (b.level || 0) - (a.level || 0) || (b.totalXp || 0) - (a.totalXp || 0)
        );
    }

    return users.sort((a, b) => (b.totalXp || 0) - (a.totalXp || 0));
}

function getUserGlobalRankPosition(guildId, userId) {
    const ranked = getRankedUsers(guildId, 'global');
    const index = ranked.findIndex((u) => u.userId === userId);
    return {
        position: index === -1 ? null : index + 1,
        totalRanked: ranked.length,
    };
}

const LEADERBOARD_META = {
    global: {
        emojiKey: 'xp.lb_global',
        titleSuffix: 'Clasificación Global de XP — Nébula Eterna',
        color: 0x5865f2,
        label: 'Global (XP Total)',
    },
    levels: {
        emojiKey: 'xp.rank_title',
        titleSuffix: 'Clasificación por Niveles — Nébula Eterna',
        color: 0x9b59b6,
        label: 'Por Niveles',
    },
    weekly: {
        emojiKey: 'xp.lb_weekly',
        titleSuffix: 'Clasificación Semanal — Nébula Eterna',
        color: 0x00cec9,
        label: 'Semanal',
    },
    monthly: {
        emojiKey: 'xp.lb_monthly',
        titleSuffix: 'Clasificación Mensual — Nébula Eterna',
        color: 0xf1c40f,
        label: 'Mensual',
    },
};

function buildLeaderboardPayload({ guild, requesterId, type = 'global', page = 1, disabled = false }) {
    const safeType = LEADERBOARD_META[type] ? type : 'global';
    const meta = LEADERBOARD_META[safeType];
    const ranked = getRankedUsers(guild.id, safeType);

    const perPage = 10;
    const totalPages = Math.max(1, Math.ceil(ranked.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (currentPage - 1) * perPage;
    const slice = ranked.slice(startIdx, startIdx + perPage);

    const titleEmoji = getTextEmoji(guild, meta.emojiKey);
    const medal1 = getTextEmoji(guild, 'xp.medal_1');
    const medal2 = getTextEmoji(guild, 'xp.medal_2');
    const medal3 = getTextEmoji(guild, 'xp.medal_3');

    const embed = new EmbedBuilder()
        .setColor(meta.color)
        .setTitle(`${titleEmoji} ${meta.titleSuffix}`)
        .setThumbnail(guild.iconURL({ size: 256 }) || null)
        .setFooter({
            text: `Nébula Eterna • Página ${currentPage} de ${totalPages} • ${ranked.length} usuario(s) clasificados`,
        })
        .setTimestamp();

    if (slice.length === 0) {
        embed.setDescription('Aún no hay actividad registrada en esta clasificación. ¡Envía mensajes o conéctate a voz para comenzar!');
    } else {
        const lines = slice.map((entry, idx) => {
            const pos = startIdx + idx + 1;
            const medal = pos === 1 ? medal1 : pos === 2 ? medal2 : pos === 3 ? medal3 : `\`#${pos}\``;

            let statText = `Nivel **${entry.level}** • \`${formatNumber(entry.totalXp)} XP\``;
            if (safeType === 'weekly') {
                statText = `\`${formatNumber(entry.weeklyXp)} XP esta semana\` • Nivel **${entry.level}**`;
            } else if (safeType === 'monthly') {
                statText = `\`${formatNumber(entry.monthlyXp)} XP este mes\` • Nivel **${entry.level}**`;
            } else if (safeType === 'levels') {
                statText = `**Nivel ${entry.level}** • \`${formatNumber(entry.totalXp)} XP\``;
            }

            return `${medal} <@${entry.userId}> — ${statText}`;
        });

        const callerPos = ranked.findIndex((u) => u.userId === requesterId);
        const callerText = callerPos !== -1
            ? `\n\n📍 **Tu posición actual:** \`#${callerPos + 1}\` de \`${ranked.length}\``
            : '';

        embed.setDescription(`${lines.join('\n')}${callerText}`);
    }

    const navRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('lb_first')
            .setEmoji('⏮️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || currentPage <= 1),
        new ButtonBuilder()
            .setCustomId('lb_prev')
            .setLabel('Anterior')
            .setEmoji('◀️')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled || currentPage <= 1),
        new ButtonBuilder()
            .setCustomId('lb_next')
            .setLabel('Siguiente')
            .setEmoji('▶️')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled || currentPage >= totalPages),
        new ButtonBuilder()
            .setCustomId('lb_last')
            .setEmoji('⏭️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || currentPage >= totalPages)
    );

    const selectRow = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('lb_type')
            .setPlaceholder('Cambiar tipo de clasificación...')
            .setDisabled(disabled)
            .addOptions(
                { label: 'Global (XP Total)', value: 'global', emoji: getButtonEmoji(guild, 'xp.lb_global'), default: safeType === 'global' },
                { label: 'Por Niveles', value: 'levels', emoji: getButtonEmoji(guild, 'xp.rank_title'), default: safeType === 'levels' },
                { label: 'Ranking Semanal', value: 'weekly', emoji: getButtonEmoji(guild, 'xp.lb_weekly'), default: safeType === 'weekly' },
                { label: 'Ranking Mensual', value: 'monthly', emoji: getButtonEmoji(guild, 'xp.lb_monthly'), default: safeType === 'monthly' }
            )
    );

    return {
        embeds: [embed],
        components: [navRow, selectRow],
        meta: { currentPage, totalPages, safeType },
    };
}

module.exports = {
    getCosmicTier,
    getXpForLevel,
    getTotalXpForLevel,
    calculateProgressFromTotalXp,
    createCosmicProgressBar,
    formatNumber,
    formatVoiceTime,
    getHighestRoleMultiplier,
    syncLevelRewards,
    applyXpDelta,
    handleXpMessage,
    processVoiceXpTick,
    getRankedUsers,
    getUserGlobalRankPosition,
    buildLeaderboardPayload,
};