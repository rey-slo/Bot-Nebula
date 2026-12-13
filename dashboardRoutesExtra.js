const fs = require('node:fs');
const path = require('node:path');
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');

const {
    addWarning,
    removeWarning,
    clearWarnings,
    removeActiveMute,
    getMuteRole,
    createCustomEmbed,
    getCustomEmbed,
    deleteCustomEmbed,
} = require('./storage');
const {
    notifyUserUnbanned,
    sendPunishmentDM,
    sendSanctionNotice,
    sendModLog,
    createSimpleSanctionEmbed,
    truncateAuditReason,
} = require('./moderation');
const { buildDiscordEmbed, parseEmbedColor, isValidHttpUrl } = require('./embeds');
const {
    getGuildXpConfig,
    saveGuildXpConfig,
    getGuildUsersList,
    getOrCreateUserXp,
    resetUserXpRecord,
    resetAllUsersXpRecords,
    markUsersDirty,
} = require('./xpStorage');
const { applyXpDelta, getTotalXpForLevel, syncLevelRewards } = require('./xpEngine');
const {
    getAnnouncement,
    updateAnnouncement,
    parseScheduleInterval,
    sendAnnouncementToChannel,
} = require('./announcements');
const {
    getGuildTicketStore,
    saveTicketsStore,
    parseComponentEmoji,
    buildTicketPanelPayload,
    closeTicketChannel,
    getTranscriptHtmlById,
} = require('./tickets');
const {
    getGuildCommunityConfig,
    saveGuildCommunityConfig,
    buildAutorolePanelPayload,
} = require('./welcomeAutoroles');
const {
    getGuildSuggestionStore,
    saveSuggestionsStore,
    buildSuggestionPayload,
} = require('./suggestions');
const {
    getGuildTimelineStore,
    addTimelineEvent,
    removeTimelineEvent,
} = require('./intelligenceStore');
const {
    getHourlyHeatmap,
    getChannelHealthAnalysis,
    getPredictionsReport,
    detectAnomaliesAndRecommendations,
    getVoiceThemeTelemetry,
} = require('./intelligenceEngine');
const { evaluateUserAchievements } = require('./achievements');
const { getAiDashboardState, updateAiConfig } = require('./aiConfig');
const {
    EMOJI_CATEGORIES,
    EMOJI_SLOTS,
    getGuildEmojiMap,
    getSlotMeta,
    setEmojiValue,
    resetEmojiValue,
    resetCategoryEmojis,
    resetAllEmojis,
    resolveEmojiInput,
} = require('./customEmojis');
const {
    authorizeDashboardCommand,
    dispatchDashboardComponent,
    executeDashboardCommand,
    listCommandSchemas,
    requiresDashboardConfirmation,
} = require('./dashboardCommandRunner');
const dataDir = path.join(__dirname, '..', 'data');
const warningsFile = path.join(dataDir, 'warnings.json');
const mutesFile = path.join(dataDir, 'mutes.json');

function safeReadJson(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

function buildTicketPreviewPayload(ticketStore) {
    return {
        panelTitle: ticketStore.config?.panelTitle || '🎫 Centro de Soporte — Nébula Eterna',
        panelDescription: ticketStore.config?.panelDescription || '',
        categories: Object.values(ticketStore.categories || {}).map((c) => ({
            key: c.key,
            label: c.label,
            emoji: c.emoji || '🎫',
            description: c.description || '',
            welcomeMessage: c.welcomeMessage || '',
        })),
    };
}

function validateEmbedFields(value) {
    if (value === undefined) return { fields: [] };
    if (!Array.isArray(value) || value.length > 25) return { error: 'Un embed admite hasta 25 campos.' };

    const fields = [];
    for (const field of value) {
        const name = typeof field?.name === 'string' ? field.name.trim() : '';
        const content = typeof field?.value === 'string' ? field.value.trim() : '';
        if (!name || !content || name.length > 256 || content.length > 1024) {
            return { error: 'Cada campo requiere nombre (1–256) y valor (1–1024 caracteres).' };
        }
        fields.push({ name, value: content, inline: Boolean(field.inline) });
    }
    return { fields };
}

function validateEmbedButtons(value) {
    if (value === undefined) return { buttons: [] };
    if (!Array.isArray(value) || value.length > 5) return { error: 'Un embed admite hasta 5 botones de enlace.' };

    const buttons = [];
    for (const button of value) {
        const label = typeof button?.label === 'string' ? button.label.trim() : '';
        const url = typeof button?.url === 'string' ? button.url.trim() : '';
        let parsedUrl;
        try {
            parsedUrl = new URL(url);
        } catch {
            return { error: 'Cada botón requiere una URL HTTPS válida.' };
        }
        if (!label || label.length > 80 || url.length > 512 || parsedUrl.protocol !== 'https:') {
            return { error: 'Cada botón requiere una etiqueta (1–80 caracteres) y una URL HTTPS.' };
        }
        buttons.push({ label, url });
    }
    return { buttons };
}

function registerExtraDashboardRoutes(app, client, requireAuth, dashboardAuth = {}) {
    const requireDiscordAuth = dashboardAuth.requireDiscordAuth || requireAuth;

    // ============================================================
    // VISOR WEB DE TRANSCRIPCIONES DE TICKETS
    // ============================================================
    app.get('/transcripts/:id', (req, res) => {
        const id = String(req.params.id || '');
        const token = String(req.query.t || '');
        const html = getTranscriptHtmlById(id, token, false);

        if (!html) {
            return res
                .status(404)
                .setHeader('Content-Type', 'text/html; charset=utf-8')
                .send(
                    '<!DOCTYPE html><html lang="es"><body style="background:#1e1f22;color:#dbdee1;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">' +
                    '<div style="background:#2b2d31;padding:28px 34px;border-radius:12px;border:1px solid #3f4147;text-align:center;max-width:440px;">' +
                    '<h2 style="margin-top:0;color:#f2f3f5;">🔒 Transcripción no disponible</h2>' +
                    '<p style="color:#949ba4;margin-bottom:0;">Este enlace es inválido, fue revocado o la transcripción superó el límite histórico de retención.</p>' +
                    '</div></body></html>'
                );
        }

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data:; font-src https: data:;"
        );
        return res.send(html);
    });

    app.get('/api/ai/config', requireAuth, (req, res) => {
        res.json({ ok: true, ai: getAiDashboardState() });
    });

    app.post('/api/ai/config', requireAuth, (req, res) => {
        const result = updateAiConfig(req.body || {});
        if (!result.ok) return res.status(400).json(result);
        res.json({ ok: true, ai: getAiDashboardState() });
    });

    // ============================================================
    // 0. GESTOR VISUAL DE EMOJIS DEL BOT
    // ============================================================
    app.get('/api/emojis/state', requireAuth, async (req, res) => {
        const { guildId } = req.query;
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        await guild.emojis.fetch().catch(() => null);

        const guildEmojis = Array.from(guild.emojis.cache.values())
            .map((emoji) => ({
                id: emoji.id,
                name: emoji.name,
                animated: Boolean(emoji.animated),
                tag: `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`,
                url: `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'webp'}?size=64&quality=lossless`,
            }))
            .sort((a, b) => a.name.localeCompare(b.name));

        const ticketStore = getGuildTicketStore(guildId);

        res.json({
            ok: true,
            categories: EMOJI_CATEGORIES,
            slots: EMOJI_SLOTS,
            customEmojis: getGuildEmojiMap(guildId),
            guildEmojis,
            ticketPreview: buildTicketPreviewPayload(ticketStore),
        });
    });

    app.post('/api/emojis/update', requireAuth, async (req, res) => {
        const { guildId, key, value, reset } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const ticketStore = getGuildTicketStore(guildId);

        if (typeof key === 'string' && key.startsWith('tk_cat:')) {
            const catKey = key.slice('tk_cat:'.length);
            const category = ticketStore.categories?.[catKey];
            if (!category) {
                return res.status(404).json({ ok: false, error: 'Categoría de ticket no encontrada.' });
            }

            if (reset) {
                const defaultCatEmojis = {
                    soporte: '🎧',
                    beneficios: '🎁',
                    reportes: '🛡️',
                    postulaciones: '📜',
                };
                category.emoji = defaultCatEmojis[catKey] || '🎫';
                saveTicketsStore();
                return res.json({
                    ok: true,
                    customEmojis: getGuildEmojiMap(guildId),
                    ticketPreview: buildTicketPreviewPayload(ticketStore),
                });
            }

            await guild.emojis.fetch().catch(() => null);
            const resolved = resolveEmojiInput(value, guild);
            if (!resolved.ok) {
                return res.status(400).json({ ok: false, error: resolved.error });
            }

            if (resolved.reset) {
                const defaultCatEmojis = {
                    soporte: '🎧',
                    beneficios: '🎁',
                    reportes: '🛡️',
                    postulaciones: '📜',
                };
                category.emoji = defaultCatEmojis[catKey] || '🎫';
            } else {
                category.emoji = resolved.value;
            }
            saveTicketsStore();

            return res.json({
                ok: true,
                customEmojis: getGuildEmojiMap(guildId),
                ticketPreview: buildTicketPreviewPayload(ticketStore),
            });
        }

        const slot = getSlotMeta(key);
        if (!slot) return res.status(400).json({ ok: false, error: 'Elemento de emoji no reconocido.' });

        if (reset) {
            resetEmojiValue(guildId, key);
            return res.json({
                ok: true,
                customEmojis: getGuildEmojiMap(guildId),
                ticketPreview: buildTicketPreviewPayload(ticketStore),
            });
        }

        await guild.emojis.fetch().catch(() => null);
        const resolved = resolveEmojiInput(value, guild);
        if (!resolved.ok) {
            return res.status(400).json({ ok: false, error: resolved.error });
        }

        if (resolved.reset) {
            resetEmojiValue(guildId, key);
        } else {
            setEmojiValue(guildId, key, resolved.value);
        }

        res.json({
            ok: true,
            customEmojis: getGuildEmojiMap(guildId),
            ticketPreview: buildTicketPreviewPayload(ticketStore),
        });
    });

    app.post('/api/emojis/reset', requireAuth, (req, res) => {
        const { guildId, categoryKey, all } = req.body || {};
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        if (all) {
            resetAllEmojis(guildId);
        } else if (categoryKey) {
            resetCategoryEmojis(guildId, categoryKey);
        } else {
            return res.status(400).json({ ok: false, error: 'Indica una categoría o restauración global.' });
        }

        const ticketStore = getGuildTicketStore(guildId);
        res.json({
            ok: true,
            customEmojis: getGuildEmojiMap(guildId),
            ticketPreview: buildTicketPreviewPayload(ticketStore),
        });
    });

    // ============================================================
    // 1. MODERACIÓN EN VIVO: BANS, MUTES, WARNS Y SANCIÓN RÁPIDA
    // ============================================================
    app.get('/api/moderation/live', requireAuth, async (req, res) => {
        const { guildId } = req.query;
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const bansCol = await guild.bans.fetch({ limit: 100 }).catch(() => null);
        const bans = bansCol
            ? Array.from(bansCol.values()).map((b) => ({
                userId: b.user.id,
                tag: b.user.tag,
                reason: b.reason || 'Sin razón',
            }))
            : [];

        const mutesDb = safeReadJson(mutesFile, { mutes: {} });
        const activeMutes = [];
        for (const entry of Object.values(mutesDb.mutes || {})) {
            if (entry && entry.guildId === guildId) {
                const cachedMember = guild.members.cache.get(entry.userId);
                activeMutes.push({
                    userId: entry.userId,
                    tag: cachedMember ? cachedMember.user.tag : entry.userId,
                    roleId: entry.roleId,
                    expiresAt: entry.expiresAt,
                });
            }
        }

        const warnsDb = safeReadJson(warningsFile, { guilds: {} });
        const guildWarnsUsers = warnsDb.guilds?.[guildId]?.users || {};
        const warningsSummary = [];
        for (const [userId, list] of Object.entries(guildWarnsUsers)) {
            if (!Array.isArray(list) || list.length === 0) continue;
            const cachedMember = guild.members.cache.get(userId);
            warningsSummary.push({
                userId,
                tag: cachedMember ? cachedMember.user.tag : userId,
                count: list.length,
                items: list.slice(-10).reverse(),
            });
        }
        warningsSummary.sort((a, b) => b.count - a.count);

        res.json({ ok: true, bans, activeMutes, warningsSummary });
    });

    app.post('/api/moderation/unban', requireAuth, async (req, res) => {
        const { guildId, userId, reason } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const cleanReason = String(reason || 'Apelación aprobada desde Panel Web').trim().slice(0, 400);
        const banEntry = await guild.bans.fetch(userId).catch(() => null);
        if (!banEntry) return res.status(404).json({ ok: false, error: 'El usuario no está baneado.' });

        await guild.bans.remove(userId, truncateAuditReason('PanelWeb', cleanReason));
        await notifyUserUnbanned(client, guild, banEntry.user, cleanReason);

        res.json({ ok: true });
    });

    app.post('/api/moderation/unmute', requireAuth, async (req, res) => {
        const { guildId, userId } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const muteRoleId = getMuteRole(guildId);
        const member = await guild.members.fetch(userId).catch(() => null);
        if (member && muteRoleId && member.roles.cache.has(muteRoleId)) {
            await member.roles.remove(muteRoleId, '[PanelWeb] Mute retirado manualmente').catch(() => null);
        }
        removeActiveMute(guildId, userId);
        res.json({ ok: true });
    });

    app.post('/api/moderation/warn-remove', requireAuth, (req, res) => {
        const { guildId, userId, warnId, all } = req.body || {};
        if (!guildId || !userId) return res.status(400).json({ ok: false, error: 'Faltan datos.' });

        if (all) {
            clearWarnings(guildId, userId);
        } else {
            removeWarning(guildId, userId, Number(warnId));
        }
        res.json({ ok: true });
    });

    app.post('/api/moderation/warn-add', requireAuth, async (req, res) => {
        const { guildId, userId, reason } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const cleanId = String(userId || '').replace(/\D/g, '');
        const cleanReason = String(reason || 'Advertencia desde Panel Web').trim().slice(0, 400);
        const targetUser = await client.users.fetch(cleanId).catch(() => null);
        if (!targetUser) return res.status(404).json({ ok: false, error: 'Usuario no encontrado.' });

        const { warning, totalWarnings } = addWarning(guildId, targetUser.id, client.user.id, cleanReason);

        await sendPunishmentDM({
            targetUser,
            guild,
            sanction: `Advertencia #${totalWarnings}`,
            reason: cleanReason,
            color: 0xf1c40f,
        });

        const fakeInteraction = { guildId, guild, channel: null, channelId: null };
        const simpleEmbed = createSimpleSanctionEmbed(
            `✅ **${targetUser.username} ha recibido un warn.** | ${cleanReason} (${totalWarnings})`
        );
        await sendSanctionNotice({ interaction: fakeInteraction, embed: simpleEmbed }).catch(() => null);

        const logEmbed = new EmbedBuilder()
            .setColor(0xf1c40f)
            .setTitle('⚠️ Usuario Advertido (Panel Web)')
            .addFields(
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Origen', value: 'Panel Web Privado', inline: true },
                { name: '🆔 ID', value: `\`#${warning.id}\` (Total: ${totalWarnings})`, inline: true },
                { name: '📝 Razón', value: cleanReason, inline: false }
            )
            .setTimestamp();
        await sendModLog({ interaction: fakeInteraction, embed: logEmbed }).catch(() => null);

        res.json({ ok: true, warningId: warning.id });
    });

    // ============================================================
    // 2. XP AVANZADO: CANALES Y GESTIÓN DE USUARIOS
    // ============================================================
    app.post('/api/xp/channels', requireAuth, (req, res) => {
        const { guildId, action, channelId } = req.body || {};
        if (!client.guilds.cache.has(guildId) || !channelId) {
            return res.status(400).json({ ok: false, error: 'Datos inválidos.' });
        }

        const cfg = getGuildXpConfig(guildId);
        if (action === 'exclude' && !cfg.excludedChannels.includes(channelId)) {
            cfg.excludedChannels.push(channelId);
        } else if (action === 'unexclude') {
            cfg.excludedChannels = cfg.excludedChannels.filter((id) => id !== channelId);
        } else if (action === 'enable' && !cfg.enabledChannels.includes(channelId)) {
            cfg.enabledChannels.push(channelId);
        } else if (action === 'disable') {
            cfg.enabledChannels = cfg.enabledChannels.filter((id) => id !== channelId);
        }

        saveGuildXpConfig(guildId, cfg);
        res.json({ ok: true, enabledChannels: cfg.enabledChannels, excludedChannels: cfg.excludedChannels });
    });

    app.get('/api/xp/users', requireAuth, (req, res) => {
        const { guildId, query } = req.query;
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const q = String(query || '').trim().toLowerCase();
        const users = getGuildUsersList(guildId)
            .map((u) => {
                const m = guild.members.cache.get(u.userId);
                return {
                    userId: u.userId,
                    username: m ? m.user.username : u.userId,
                    level: u.level || 0,
                    totalXp: u.totalXp || 0,
                    messagesCount: u.messagesCount || 0,
                    voiceMinutes: Math.floor((u.voiceSeconds || 0) / 60),
                };
            })
            .filter((u) => !q || u.userId.includes(q) || u.username.toLowerCase().includes(q))
            .sort((a, b) => b.totalXp - a.totalXp)
            .slice(0, 30);

        res.json({ ok: true, users });
    });

    app.post('/api/xp/user-manage', requireAuth, async (req, res) => {
        const { guildId, userId, action, value } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        if (action === 'reset_all') {
            const count = resetAllUsersXpRecords(guildId);
            return res.json({ ok: true, message: `Reiniciados ${count} usuarios.` });
        }

        const cleanId = String(userId || '').replace(/\D/g, '');
        if (!cleanId) return res.status(400).json({ ok: false, error: 'ID de usuario inválida.' });

        if (action === 'reset_user') {
            resetUserXpRecord(guildId, cleanId);
            return res.json({ ok: true, message: 'Usuario reiniciado.' });
        }

        const member = await guild.members.fetch(cleanId).catch(() => null);
        const cfg = getGuildXpConfig(guildId);
        const current = getOrCreateUserXp(guildId, cleanId);
        const num = Number(value);

        if (!Number.isFinite(num) || num < 0) {
            return res.status(400).json({ ok: false, error: 'Valor numérico inválido.' });
        }

        if (action === 'set_level') {
            const targetLevel = Math.min(500, Math.floor(num));
            const reqTotal = getTotalXpForLevel(targetLevel, cfg.formula);
            current.totalXp = reqTotal;
            current.level = targetLevel;
            if (member) await syncLevelRewards(guild, member, current, cfg);
            markUsersDirty(true);
            return res.json({ ok: true, message: `Nivel fijado a ${targetLevel}.` });
        }

        let delta = 0;
        if (action === 'add_xp') delta = Math.floor(num);
        else if (action === 'remove_xp') delta = -Math.floor(num);
        else if (action === 'set_xp') delta = Math.floor(num) - current.totalXp;

        await applyXpDelta({
            guild,
            member,
            userId: cleanId,
            amount: delta,
            type: 'web_admin',
            reason: 'Ajuste desde Panel Web',
            immediateSave: true,
        });

        res.json({ ok: true, message: 'XP actualizada correctamente.' });
    });

    // ============================================================
    // 3. TICKETS AVANZADO: CATEGORÍAS, ACTIVOS, PUBLICAR Y PANEL-MODS
    // ============================================================
    app.get('/api/tickets/details', requireAuth, (req, res) => {
        const { guildId } = req.query;
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        const store = getGuildTicketStore(guildId);
        res.json({
            ok: true,
            categories: Object.values(store.categories || {}),
            activeTickets: Object.values(store.activeTickets || {}),
            supportRoleIds: store.config.supportRoleIds || [],
            modPermissions: store.config.modPermissions || { roles: {}, users: {} },
        });
    });

    app.post('/api/tickets/category', requireAuth, (req, res) => {
        const { guildId, action, key, label, description, emoji, welcomeMessage, roleId } = req.body || {};
        if (!client.guilds.cache.has(guildId)) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const store = getGuildTicketStore(guildId);
        const cleanKey = String(key || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cleanKey) return res.status(400).json({ ok: false, error: 'Clave inválida.' });

        if (action === 'delete') {
            delete store.categories[cleanKey];
            saveTicketsStore();
            return res.json({ ok: true });
        }

        if (!label || !description) {
            return res.status(400).json({ ok: false, error: 'Nombre y descripción son obligatorios.' });
        }

        if (emoji && !parseComponentEmoji(emoji)) {
            return res.status(400).json({ ok: false, error: 'Emoji inválido (usa emoji estándar o <:nombre:id>).' });
        }

        store.categories[cleanKey] = {
            key: cleanKey,
            label: String(label).trim().slice(0, 80),
            emoji: emoji ? String(emoji).trim() : null,
            description: String(description).trim().slice(0, 100),
            welcomeMessage: welcomeMessage ? String(welcomeMessage).trim().slice(0, 1500) : null,
            roleId: roleId || null,
        };
        saveTicketsStore();
        res.json({ ok: true });
    });

    app.post('/api/tickets/send-panel', requireAuth, async (req, res) => {
        const { guildId, channelId } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild || !channelId) return res.status(400).json({ ok: false, error: 'Faltan datos.' });

        const channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) return res.status(404).json({ ok: false, error: 'Canal inválido.' });

        const store = getGuildTicketStore(guildId);
        const payload = buildTicketPanelPayload(guild, store);
        await channel.send(payload);
        res.json({ ok: true });
    });

    app.post('/api/tickets/close', requireAuth, async (req, res) => {
        const { guildId, channelId, reason } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel) {
            const store = getGuildTicketStore(guildId);
            delete store.activeTickets[channelId];
            saveTicketsStore();
            return res.json({ ok: true });
        }

        await closeTicketChannel(channel, client.user, String(reason || 'Cerrado desde Panel Web').slice(0, 300));
        res.json({ ok: true });
    });

    app.post('/api/tickets/panel-mods', requireAuth, (req, res) => {
        const { guildId, action, targetType, targetId, rule, supportRoleId, supportAction } = req.body || {};
        if (!client.guilds.cache.has(guildId)) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const store = getGuildTicketStore(guildId);

        if (supportRoleId) {
            if (supportAction === 'add' && !store.config.supportRoleIds.includes(supportRoleId)) {
                store.config.supportRoleIds.push(supportRoleId);
            } else if (supportAction === 'remove') {
                store.config.supportRoleIds = store.config.supportRoleIds.filter((id) => id !== supportRoleId);
            }
            saveTicketsStore();
            return res.json({ ok: true });
        }

        const cleanId = String(targetId || '').replace(/\D/g, '');
        if (!cleanId) return res.status(400).json({ ok: false, error: 'Falta ID de rol o usuario.' });

        const bucket = targetType === 'user' ? store.config.modPermissions.users : store.config.modPermissions.roles;

        if (action === 'delete') {
            delete bucket[cleanId];
        } else {
            bucket[cleanId] = {
                accessTickets: Boolean(rule?.accessTickets),
                claim: Boolean(rule?.claim),
                close: Boolean(rule?.close),
                manageMembers: Boolean(rule?.manageMembers),
                managePanels: Boolean(rule?.managePanels),
            };
        }

        saveTicketsStore();
        res.json({ ok: true });
    });

    // ============================================================
    // 4. AUTOROLES INTERACTIVOS (/autorol)
    // ============================================================
    app.get('/api/autoroles', requireAuth, (req, res) => {
        const { guildId } = req.query;
        if (!client.guilds.cache.has(guildId)) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        const cfg = getGuildCommunityConfig(guildId);
        res.json({ ok: true, panels: Object.values(cfg.autorolePanels || {}) });
    });

    app.post('/api/autoroles/panel', requireAuth, (req, res) => {
        const { guildId, action, name, style, title, description, color } = req.body || {};
        if (!client.guilds.cache.has(guildId)) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const cfg = getGuildCommunityConfig(guildId);
        const key = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!key) return res.status(400).json({ ok: false, error: 'Nombre de panel inválido.' });

        if (action === 'delete') {
            delete cfg.autorolePanels[key];
            saveGuildCommunityConfig(guildId, cfg);
            return res.json({ ok: true });
        }

        const parsedColor = parseEmbedColor(color || 'morado') ?? 0x5865f2;
        const existingItems = cfg.autorolePanels[key]?.items || [];

        cfg.autorolePanels[key] = {
            key,
            name: String(name).trim().slice(0, 30),
            style: style === 'menu' ? 'menu' : 'buttons',
            title: title ? String(title).trim().slice(0, 200) : `✨ ${name}`,
            description: description ? String(description).replace(/\\n/g, '\n').trim().slice(0, 2000) : 'Elige tus roles:',
            color: parsedColor,
            items: existingItems,
        };
        saveGuildCommunityConfig(guildId, cfg);
        res.json({ ok: true });
    });

    app.post('/api/autoroles/role', requireAuth, (req, res) => {
        const { guildId, panelKey, action, roleId, label, emoji } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const cfg = getGuildCommunityConfig(guildId);
        const panel = cfg.autorolePanels[panelKey];
        if (!panel) return res.status(404).json({ ok: false, error: 'Panel no encontrado.' });

        if (action === 'remove') {
            panel.items = panel.items.filter((i) => i.roleId !== roleId);
            saveGuildCommunityConfig(guildId, cfg);
            return res.json({ ok: true });
        }

        const role = guild.roles.cache.get(roleId);
        if (!role) return res.status(404).json({ ok: false, error: 'Rol no encontrado.' });
        if (panel.items.length >= 25) return res.status(400).json({ ok: false, error: 'Máximo 25 roles por panel.' });

        const idx = panel.items.findIndex((i) => i.roleId === roleId);
        const item = {
            roleId,
            label: (label ? String(label).trim() : role.name).slice(0, 80),
            emoji: emoji ? String(emoji).trim() : null,
        };
        if (idx !== -1) panel.items[idx] = item;
        else panel.items.push(item);

        saveGuildCommunityConfig(guildId, cfg);
        res.json({ ok: true });
    });

    app.post('/api/autoroles/send', requireAuth, async (req, res) => {
        const { guildId, panelKey, channelId } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const cfg = getGuildCommunityConfig(guildId);
        const panel = cfg.autorolePanels[panelKey];
        if (!panel || panel.items.length === 0) {
            return res.status(400).json({ ok: false, error: 'El panel no existe o no tiene roles añadidos.' });
        }

        const channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) return res.status(404).json({ ok: false, error: 'Canal inválido.' });

        const payload = buildAutorolePanelPayload(guild, panel);
        await channel.send(payload);
        res.json({ ok: true });
    });

    // ============================================================
    // 5. EMBED STUDIO COMPLETO (CREAR / EDITAR / CARGAR)
    // ============================================================
    app.get('/api/embeds/get', requireAuth, (req, res) => {
        const { guildId, name } = req.query;
        const embed = getCustomEmbed(guildId, name);
        if (!embed) return res.status(404).json({ ok: false, error: 'Embed no encontrado.' });
        res.json({ ok: true, embed });
    });

    app.post('/api/embeds/save', requireAuth, (req, res) => {
        const {
            guildId,
            name,
            title,
            description,
            color,
            image,
            thumbnail,
            footer,
            author,
            url,
            timestamp,
            overwrite,
            fields,
            buttons,
        } = req.body || {};

        if (!client.guilds.cache.has(guildId) || !name || !String(name).trim()) {
            return res.status(400).json({ ok: false, error: 'Nombre del Embed obligatorio.' });
        }

        const normalizedFields = validateEmbedFields(fields);
        if (normalizedFields.error) {
            return res.status(400).json({ ok: false, error: normalizedFields.error });
        }
        const normalizedButtons = validateEmbedButtons(buttons);
        if (normalizedButtons.error) {
            return res.status(400).json({ ok: false, error: normalizedButtons.error });
        }

        const textLimits = { title: 256, description: 4096, author: 256, footer: 2048 };
        for (const [field, limit] of Object.entries(textLimits)) {
            const value = req.body[field];
            if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > limit)) {
                return res.status(400).json({ ok: false, error: `El campo ${field} debe ser texto de hasta ${limit} caracteres.` });
            }
        }
        for (const [field, value] of Object.entries({ image, thumbnail, url })) {
            if (value !== undefined && value !== null && typeof value !== 'string') {
                return res.status(400).json({ ok: false, error: `La URL ${field} debe ser texto.` });
            }
        }

        if (!title && !description && !image && !thumbnail && !author && !footer && normalizedFields.fields.length === 0) {
            return res.status(400).json({ ok: false, error: 'El Embed debe tener al menos título, descripción, imagen o pie.' });
        }

        const contentLength = [title, description, author, footer, ...normalizedFields.fields.flatMap((field) => [field.name, field.value])]
            .reduce((total, value) => total + (typeof value === 'string' ? value.length : 0), 0);
        if (contentLength > 6000) {
            return res.status(400).json({ ok: false, error: 'El contenido total del embed no puede superar 6000 caracteres.' });
        }

        const parsedColor = parseEmbedColor(color || '#5865f2');
        if (parsedColor === null) {
            return res.status(400).json({ ok: false, error: 'Color inválido (usa #hex o nombre en español).' });
        }

        for (const u of [image, thumbnail, url]) {
            if (u && !isValidHttpUrl(u)) {
                return res.status(400).json({ ok: false, error: 'Una de las URLs no es válida (usa http:// o https://).' });
            }
        }

        const cleanName = String(name).trim().slice(0, 40);
        if (overwrite && getCustomEmbed(guildId, cleanName)) {
            deleteCustomEmbed(guildId, cleanName);
        }

        const resCreate = createCustomEmbed(guildId, {
            name: cleanName,
            title: title ? String(title).trim().slice(0, 256) : null,
            description: description ? String(description).trim().slice(0, 3500) : null,
            color: parsedColor,
            image: image ? String(image).trim() : null,
            thumbnail: thumbnail ? String(thumbnail).trim() : null,
            footer: footer ? String(footer).trim().slice(0, 1000) : null,
            author: author ? String(author).trim().slice(0, 256) : null,
            url: url && title ? String(url).trim() : null,
            timestamp: Boolean(timestamp),
            fields: normalizedFields.fields,
            buttons: normalizedButtons.buttons,
            createdBy: 'DashboardWeb',
        });

        if (!resCreate.ok) {
            return res.status(400).json({ ok: false, error: 'Ya existe un Embed con ese nombre (marca Sobrescribir si deseas editarlo).' });
        }

        res.json({ ok: true });
    });

    // ============================================================
    // 6. ANUNCIOS EDITAR Y PROBAR
    // ============================================================
    app.post('/api/announcements/test', requireAuth, async (req, res) => {
        const { guildId, name } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const entry = getAnnouncement(guildId, name);
        if (!entry) return res.status(404).json({ ok: false, error: 'Anuncio no encontrado.' });

        const ok = await sendAnnouncementToChannel(guild, entry).catch(() => false);
        if (!ok) return res.status(400).json({ ok: false, error: 'No se pudo enviar al canal configurado.' });
        res.json({ ok: true });
    });

    app.post('/api/announcements/edit', requireAuth, (req, res) => {
        const { guildId, name, channelId, interval, title, description, color } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const existing = getAnnouncement(guildId, name);
        if (!existing) return res.status(404).json({ ok: false, error: 'Anuncio no encontrado.' });

        if (channelId) {
            const channel = guild.channels.cache.get(channelId);
            const permissions = channel?.permissionsFor(guild.members.me);
            if (!channel || !channel.isTextBased() || !permissions || !permissions.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
            ])) {
                return res.status(400).json({ ok: false, error: 'El canal no existe o el bot no puede publicar embeds allí.' });
            }
        }

        let parsedInt = null;
        if (interval) {
            parsedInt = parseScheduleInterval(interval);
            if (!parsedInt || parsedInt.error) {
                return res.status(400).json({ ok: false, error: parsedInt?.error || 'Intervalo inválido.' });
            }
        }

        let parsedCol = null;
        if (color) {
            parsedCol = parseEmbedColor(color);
            if (parsedCol === null) return res.status(400).json({ ok: false, error: 'Color inválido.' });
        }
        if (typeof title === 'string' && title.trim().length > 256) {
            return res.status(400).json({ ok: false, error: 'El título no puede superar 256 caracteres.' });
        }
        if (typeof description === 'string' && (description.trim().length === 0 || description.trim().length > 3500)) {
            return res.status(400).json({ ok: false, error: 'La descripción debe tener entre 1 y 3500 caracteres.' });
        }

        const updated = updateAnnouncement(guildId, name, (entry) => {
            entry.embedData = entry.embedData || {};
            if (channelId) entry.channelId = channelId;
            if (parsedInt) {
                entry.intervalMs = parsedInt.ms;
                entry.intervalLabel = parsedInt.label;
                if (entry.enabled) entry.nextRunAt = Date.now() + parsedInt.ms;
            }
            if (typeof title === 'string') entry.embedData.title = title.trim() || null;
            if (typeof description === 'string' && description.trim()) entry.embedData.description = description.trim();
            if (parsedCol !== null) entry.embedData.color = parsedCol;
            return entry;
        });

        res.json({ ok: true, announcement: updated });
    });

    // ============================================================
    // 7. SUGERENCIAS, HISTORIA EVOLUTIVA E INTELIGENCIA EN VIVO
    // ============================================================
    app.get('/api/community/insights', requireAuth, (req, res) => {
        const { guildId } = req.query;
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const sugStore = getGuildSuggestionStore(guildId);
        const suggestions = Object.values(sugStore.items || {})
            .sort((a, b) => b.id - a.id)
            .slice(0, 25)
            .map((s) => ({
                id: s.id,
                authorId: s.authorId,
                text: s.text,
                status: s.status,
                up: s.upvoters?.length || 0,
                down: s.downvoters?.length || 0,
                staffReason: s.staffReason || null,
            }));

        const timelineStore = getGuildTimelineStore(guildId);
        const timeline = [...(timelineStore.events || [])].reverse().slice(0, 30);

        const health = getChannelHealthAnalysis(guildId);
        const mapChannelName = (id) => guild.channels.cache.get(id)?.name || id;
        const channelHealth = {
            topActive: health.topActive.map((c) => ({ ...c, name: mapChannelName(c.channelId) })),
            decliningChannels: health.decliningChannels.map((c) => ({ ...c, name: mapChannelName(c.channelId) })),
        };

        const heatmap = getHourlyHeatmap(guildId, 14);
        const predictions = getPredictionsReport(guildId);
        const anomalies = detectAnomaliesAndRecommendations(guildId);
        const voiceThemes = getVoiceThemeTelemetry(guildId, 30);

        res.json({
            ok: true,
            suggestions,
            timeline,
            intelligence: {
                channelHealth,
                heatmap,
                predictions,
                alerts: anomalies.alerts,
                recommendations: anomalies.recommendations,
                voiceThemes,
            },
        });
    });

    app.post('/api/suggestions/resolve', requireAuth, async (req, res) => {
        const { guildId, id, status, reason } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        if (!['approved', 'rejected', 'implemented'].includes(status)) {
            return res.status(400).json({ ok: false, error: 'Estado inválido.' });
        }

        const store = getGuildSuggestionStore(guildId);
        const suggestion = store.items[String(id)];
        if (!suggestion) return res.status(404).json({ ok: false, error: 'Sugerencia no encontrada.' });

        suggestion.status = status;
        suggestion.staffReason = String(reason || 'Revisado desde el Panel Web').trim().slice(0, 500);
        suggestion.resolvedBy = client.user.id;
        suggestion.resolvedAt = Date.now();

        const bonusXp = Number(store.config.xpRewardOnApprove) || 0;
        if ((status === 'approved' || status === 'implemented') && bonusXp > 0 && !suggestion.xpGranted) {
            const member = await guild.members.fetch(suggestion.authorId).catch(() => null);
            await applyXpDelta({
                guild,
                member,
                userId: suggestion.authorId,
                amount: bonusXp,
                type: 'suggestion_approved',
                reason: `Sugerencia #${suggestion.id} aprobada`,
                immediateSave: true,
            }).catch(() => null);
            suggestion.xpGranted = true;
        }

        if (status === 'approved' || status === 'implemented') {
            evaluateUserAchievements(guildId, suggestion.authorId, {
                force: true,
                suggestionApproved: true,
            });
        }

        if (status === 'implemented') {
            addTimelineEvent(guildId, {
                category: 'hito_auto',
                title: `Sugerencia #${suggestion.id} Implementada`,
                description: suggestion.text.slice(0, 350),
                autoGenerated: true,
            });
        }

        saveSuggestionsStore();

        const ch = await guild.channels.fetch(suggestion.channelId).catch(() => null);
        if (ch && ch.isTextBased() && suggestion.messageId) {
            const msg = await ch.messages.fetch(suggestion.messageId).catch(() => null);
            if (msg) await msg.edit(buildSuggestionPayload(suggestion, null, guild)).catch(() => null);
        }

        res.json({ ok: true });
    });

    app.post('/api/history/add', requireAuth, (req, res) => {
        const { guildId, category, title, description, date } = req.body || {};
        if (!client.guilds.cache.has(guildId) || !title || !description) {
            return res.status(400).json({ ok: false, error: 'Faltan campos obligatorios.' });
        }

        const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : null;
        const entry = addTimelineEvent(guildId, {
            date: validDate,
            category: ['evento', 'concurso', 'actualizacion', 'admin'].includes(category) ? category : 'evento',
            title: String(title).trim(),
            description: String(description).replace(/\\n/g, '\n').trim(),
            autoGenerated: false,
        });

        res.json({ ok: true, entry });
    });

    app.post('/api/history/delete', requireAuth, (req, res) => {
        const { guildId, id } = req.body || {};
        const removed = removeTimelineEvent(guildId, Number(id));
        if (!removed) return res.status(404).json({ ok: false, error: 'Hito no encontrado.' });
        res.json({ ok: true });
    });

    app.get('/api/commands/catalog', requireDiscordAuth, async (req, res) => {
        if (typeof dashboardAuth.listDiscordGuildMemberships !== 'function'
            || typeof dashboardAuth.resolveDiscordGuildMember !== 'function') {
            return res.status(503).json({ ok: false, error: 'La autorización de miembros no está disponible.' });
        }

        try {
            const memberships = await dashboardAuth.listDiscordGuildMemberships(req.dashboardSession.userId);
            const guilds = memberships.map(({ guild }) => ({
                id: guild.id,
                name: guild.name,
                memberCount: guild.memberCount,
            }));
            let selected;
            if (req.query.guildId) {
                selected = await dashboardAuth.resolveDiscordGuildMember(
                    req.dashboardSession.userId,
                    String(req.query.guildId)
                );
            } else if (memberships.length) {
                selected = memberships[0];
            }

            if (!selected) {
                return res.json({
                    ok: true,
                    user: {
                        id: req.dashboardSession.userId,
                        username: req.dashboardSession.username,
                        avatar: req.dashboardSession.avatar,
                    },
                    guilds,
                    guildState: null,
                    commands: [],
                });
            }

            const { guild, member } = selected;
            const channels = Array.from(guild.channels.cache.values())
                .filter((channel) => channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel))
                .map((channel) => ({
                    id: channel.id,
                    name: channel.name,
                    type: channel.type,
                    canSendContext: typeof channel.send === 'function',
                }))
                .sort((a, b) => a.name.localeCompare(b.name));
            const roles = Array.from(guild.roles.cache.values())
                .map((role) => ({
                    id: role.id,
                    name: role.name,
                    managed: role.managed,
                    everyone: role.id === guild.roles.everyone.id,
                }))
                .sort((a, b) => b.position - a.position);

            return res.json({
                ok: true,
                user: {
                    id: req.dashboardSession.userId,
                    username: req.dashboardSession.username,
                    avatar: req.dashboardSession.avatar,
                },
                guilds,
                guildState: {
                    id: guild.id,
                    name: guild.name,
                    channels,
                    roles,
                },
                commands: listCommandSchemas(client, guild, member),
                bot: {
                    tag: client.user?.tag || 'Desconectado',
                    avatarUrl: client.user?.displayAvatarURL({ size: 128 }) || null,
                },
            });
        } catch (error) {
            const status = error.statusCode || 500;
            if (status >= 500) console.error('[Dashboard] No se pudo cargar el catálogo de comandos:', error);
            return res.status(status).json({
                ok: false,
                error: status >= 500 ? 'No se pudo cargar la información del servidor.' : error.message,
            });
        }
    });

    app.post('/api/commands/execute', requireDiscordAuth, async (req, res) => {
        const { guildId, commandName, channelId, selection, confirmed } = req.body || {};
        if (typeof guildId !== 'string' || typeof commandName !== 'string'
            || !/^[a-z0-9-]{1,32}$/.test(commandName)
            || (channelId !== undefined && channelId !== null && !/^\d{15,22}$/.test(String(channelId)))) {
            return res.status(400).json({ ok: false, error: 'Servidor, comando o canal inválido.' });
        }
        if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
            return res.status(400).json({ ok: false, error: 'Las opciones del comando no tienen un formato válido.' });
        }
        if (requiresDashboardConfirmation(commandName, selection) && confirmed !== true) {
            return res.status(428).json({
                ok: false,
                error: 'Confirma esta acción antes de ejecutarla desde el Dashboard.',
            });
        }

        try {
            const { guild, member } = await dashboardAuth.resolveDiscordGuildMember(
                req.dashboardSession.userId,
                guildId
            );
            let channel = null;
            if (channelId) {
                channel = await guild.channels.fetch(String(channelId)).catch(() => null);
                if (!channel || !channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) {
                    return res.status(403).json({ ok: false, error: 'No puedes ver el canal de contexto seleccionado.' });
                }
            }

            const result = await executeDashboardCommand({
                client,
                guild,
                user: member.user,
                member,
                channel,
                commandName,
                selection,
            });
            return res.json({ ok: true, ...result });
        } catch (error) {
            const status = error.statusCode || 400;
            if (status >= 500) console.error(`[Dashboard] Error ejecutando /${commandName}:`, error);
            return res.status(status).json({
                ok: false,
                error: status >= 500 ? 'No se pudo ejecutar el comando. Revisa los permisos del bot e inténtalo de nuevo.' : error.message,
            });
        }
    });

    app.post('/api/commands/components', requireDiscordAuth, async (req, res) => {
        const { guildId, collectorId, customId, values } = req.body || {};
        if (typeof guildId !== 'string'
            || typeof collectorId !== 'string'
            || typeof customId !== 'string'
            || customId.length > 100
            || (values !== undefined && (!Array.isArray(values) || values.length > 25
                || values.some((value) => typeof value !== 'string' || value.length > 100)))) {
            return res.status(400).json({ ok: false, error: 'La interacción del componente no es válida.' });
        }

        try {
            const { guild, member } = await dashboardAuth.resolveDiscordGuildMember(
                req.dashboardSession.userId,
                guildId
            );
            const result = await dispatchDashboardComponent({
                collectorId,
                guildId,
                user: member.user,
                payload: { customId, values: values || [] },
                authorize: (commandName, channel) => authorizeDashboardCommand({
                    client,
                    guild,
                    user: member.user,
                    member,
                    channel,
                    commandName,
                }),
            });
            return res.json({ ok: true, ...result });
        } catch (error) {
            const status = error.statusCode || 400;
            if (status >= 500) console.error('[Dashboard] Error procesando componente de comando:', error);
            return res.status(status).json({
                ok: false,
                error: status >= 500 ? 'No se pudo procesar la interacción.' : error.message,
            });
        }
    });
}

module.exports = {
    registerExtraDashboardRoutes,
};