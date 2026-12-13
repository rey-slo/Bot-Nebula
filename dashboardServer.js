const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
    ActivityType,
    ChannelType,
    EmbedBuilder,
    PermissionFlagsBits,
} = require('discord.js');

const {
    getLogChannel,
    setLogChannel,
    getSanctionsChannel,
    setSanctionsChannel,
    getMuteRole,
    setMuteRole,
    getAppealUrl,
    setAppealUrl,
    getRejoinInviteUrl,
    setRejoinInviteUrl,
    listCustomEmbeds,
    getCustomEmbed,
    deleteCustomEmbed,
} = require('./storage');
const {
    buildDiscordEmbed,
    buildDiscordComponents,
    parseEmbedColor,
} = require('./embeds');
const { getGuildXpConfig, saveGuildXpConfig, getGuildUsersList } = require('./xpStorage');
const {
    getGuildSecurityConfig,
    saveGuildSecurityConfig,
    isRaidModeActive,
    activateRaidMode,
    deactivateRaidMode,
} = require('./automod');
const {
    listAnnouncements,
    createAnnouncement,
    updateAnnouncement,
    deleteAnnouncement,
    parseScheduleInterval,
} = require('./announcements');
const { getGuildTicketStore, saveTicketsStore } = require('./tickets');
const { getGuildAppsConfig, saveGuildAppsConfig } = require('./applications');
const { getGuildVoiceStore, saveVoiceRoomsStore } = require('./voiceRooms');
const { getGuildCommunityConfig, saveGuildCommunityConfig } = require('./welcomeAutoroles');
const { getGuildSuggestionStore, saveSuggestionsStore } = require('./suggestions');
const {
    getGuildCommandRules,
    getCommandRule,
    saveCommandRule,
    resetCommandRule,
} = require('./commandAccess');
const {
    getGuildBackupConfig,
    saveGuildBackupConfig,
    parseBackupInterval,
    getDataDirectoryStats,
    formatBytes,
    sendBackupToChannel,
} = require('./backupManager');
const {
    getGuildMetricsStore,
    getOrCreateDailyBucket,
    markMetricsDirty,
} = require('./intelligenceStore');
const { registerExtraDashboardRoutes } = require('./dashboardRoutesExtra');
const { registerVerificationRoutes } = require('./verificationWeb');

const COOKIE_NAME = 'nebula_dash_session';
const OAUTH_STATE_COOKIE = 'nebula_dash_oauth_state';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 5 * 60 * 1000;
const failedLoginAttempts = new Map();
const FAILED_LOGIN_ENTRY_TTL_MS = 15 * 60 * 1000;
const FAILED_LOGIN_BLOCK_MS = 60 * 1000;
const MAX_FAILED_LOGIN_IPS = 5000;
let lastFailedLoginPruneAt = 0;

function pruneFailedLoginAttempts(now = Date.now()) {
    if (now - lastFailedLoginPruneAt < 60_000) return;

    for (const [ip, attempt] of failedLoginAttempts) {
        const expired =
            now - attempt.lastAttemptAt >= FAILED_LOGIN_ENTRY_TTL_MS &&
            now >= attempt.blockedUntil;

        if (expired) {
            failedLoginAttempts.delete(ip);
        }
    }

    lastFailedLoginPruneAt = now;
}
let serverStarted = false;

const ACTIVITY_TYPE_MAP = {
    Custom: ActivityType.Custom,
    Playing: ActivityType.Playing,
    Watching: ActivityType.Watching,
    Listening: ActivityType.Listening,
    Competing: ActivityType.Competing,
};

function parseCookies(cookieHeader) {
    const cookies = {};
    if (!cookieHeader) return cookies;

    for (const part of cookieHeader.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim();
        try {
            cookies[key] = decodeURIComponent(part.slice(idx + 1).trim());
        } catch {
            continue;
        }
    }
    return cookies;
}

function getSessionSecret(password, token, oauthSecret = '') {
    const secretMaterial = oauthSecret
        ? `${password}:${token}:${oauthSecret}:nebula-oficial-dashboard`
        : `${password}:${token}:nebula-oficial-dashboard`;
    return crypto
        .createHash('sha256')
        .update(secretMaterial)
        .digest('hex');
}

function createSessionToken(secret, session = { kind: 'master' }) {
    const payload = Buffer.from(JSON.stringify({
        ...session,
        expiresAt: Date.now() + SESSION_TTL_MS,
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    return `${payload}.${sig}`;
}

function verifySessionToken(tokenValue, secret) {
    if (!tokenValue || typeof tokenValue !== 'string') return null;
    const parts = tokenValue.split('.');
    if (parts.length !== 2) return null;

    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const legacyExpiresAt = Number(payload);
    if (Number.isFinite(legacyExpiresAt) && legacyExpiresAt > 0) {
        return Date.now() <= legacyExpiresAt
            ? { kind: 'master', expiresAt: legacyExpiresAt }
            : null;
    }

    try {
        const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (!session || !Number.isFinite(session.expiresAt) || Date.now() > session.expiresAt) return null;
        if (session.kind === 'master') return session;
        if (session.kind === 'discord' && /^\d{15,22}$/.test(session.userId || '')) return session;
    } catch {
        return null;
    }
    return null;
}

function safeComparePassword(input, expected) {
    const hashA = crypto.createHash('sha256').update(String(input || '')).digest();
    const hashB = crypto.createHash('sha256').update(String(expected || '')).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}

function isValidHttpUrl(value) {
    try {
        const parsed = new URL(value);
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && value.length <= 512;
    } catch {
        return false;
    }
}

function safeCompareText(input, expected) {
    if (typeof input !== 'string' || typeof expected !== 'string') return false;
    const a = Buffer.from(input, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getOAuthConfig() {
    return {
        clientId: process.env.CLIENT_ID || '',
        clientSecret: process.env.DISCORD_CLIENT_SECRET || '',
        redirectUri: process.env.DASHBOARD_OAUTH_REDIRECT_URI || '',
    };
}

function oauthIsConfigured() {
    const { clientId, clientSecret, redirectUri } = getOAuthConfig();
    return Boolean(clientId && clientSecret && isValidHttpUrl(redirectUri));
}

function sessionCookieOptions(maxAge) {
    return {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge,
        path: '/',
    };
}

function startDashboardServer(client) {
    if (serverStarted) return;

    const configuredPassword = process.env.DASHBOARD_PASSWORD || '';
    const password = configuredPassword.length >= 6 ? configuredPassword : '';
    const botToken = process.env.TOKEN || '';
    const oauthSecret = process.env.DISCORD_CLIENT_SECRET || '';
    const port = Number(process.env.PORT || process.env.SERVER_PORT || 3000);

    if (!password && !oauthIsConfigured()) {
        console.warn('⚠️ [Dashboard] Configura DASHBOARD_PASSWORD (mín. 6 caracteres) o el OAuth2 de Discord; el panel permanece apagado.');
        return;
    }
    if (configuredPassword && !password) {
        console.warn('⚠️ [Dashboard] DASHBOARD_PASSWORD debe tener al menos 6 caracteres; el acceso maestro permanecerá desactivado.');
    }

    serverStarted = true;
    const sessionSecret = process.env.DASHBOARD_SESSION_SECRET
        || getSessionSecret(password, botToken, oauthSecret);
    const publicDir = path.join(__dirname, '..', 'public');
    if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
    }

    const app = express();
    app.set('trust proxy', process.env.DASHBOARD_TRUST_PROXY === 'true');
    app.use(express.json({ limit: '250kb' }));
    app.disable('x-powered-by');
    app.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https://cdn.discordapp.com; connect-src 'self'; frame-ancestors 'none'"
        );
        next();
    });
    app.use(express.static(publicDir));

    const requireSessionAuth = (req, res, next) => {
        const cookies = parseCookies(req.headers.cookie);
        const session = verifySessionToken(cookies[COOKIE_NAME], sessionSecret);
        if (!session) {
            return res.status(401).json({ ok: false, error: 'Sesión inválida o expirada.' });
        }
        req.dashboardSession = session;
        next();
    };
    const requireAuth = (req, res, next) => requireSessionAuth(req, res, () => {
        if (req.dashboardSession.kind !== 'master') {
            return res.status(403).json({ ok: false, error: 'Esta sección requiere la sesión administrativa.' });
        }
        next();
    });
    const requireDiscordAuth = (req, res, next) => requireSessionAuth(req, res, () => {
        if (req.dashboardSession.kind !== 'discord') {
            return res.status(403).json({ ok: false, error: 'Inicia sesión con Discord para ejecutar comandos como miembro.' });
        }
        next();
    });

    app.get('/', (req, res) => {
        const indexPath = path.join(publicDir, 'index.html');
        if (!fs.existsSync(indexPath)) {
            return res.status(404).send('Falta el archivo public/index.html en el servidor.');
        }
        res.sendFile(indexPath);
    });

    app.get('/api/auth/me', (req, res) => {
        const cookies = parseCookies(req.headers.cookie);
        const session = verifySessionToken(cookies[COOKIE_NAME], sessionSecret);
        res.json({
            ok: true,
            authenticated: Boolean(session),
            auth: session
                ? {
                    kind: session.kind,
                    userId: session.userId || null,
                    username: session.username || null,
                    avatar: session.avatar || null,
                }
                : null,
            oauthEnabled: oauthIsConfigured(),
        });
    });

    app.get('/api/auth/discord', (req, res) => {
        const { clientId, redirectUri } = getOAuthConfig();
        if (!oauthIsConfigured()) {
            return res.status(503).send('Discord OAuth2 no está configurado. El acceso administrativo por contraseña sigue disponible.');
        }

        const state = crypto.randomBytes(32).toString('hex');
        res.cookie(OAUTH_STATE_COOKIE, state, sessionCookieOptions(OAUTH_STATE_TTL_MS));
        const authorizeUrl = new URL('https://discord.com/oauth2/authorize');
        authorizeUrl.searchParams.set('client_id', clientId);
        authorizeUrl.searchParams.set('redirect_uri', redirectUri);
        authorizeUrl.searchParams.set('response_type', 'code');
        authorizeUrl.searchParams.set('scope', 'identify');
        authorizeUrl.searchParams.set('state', state);
        res.redirect(authorizeUrl.toString());
    });

    app.get('/api/auth/discord/callback', async (req, res) => {
        const cookies = parseCookies(req.headers.cookie);
        const storedState = cookies[OAUTH_STATE_COOKIE];
        res.clearCookie(OAUTH_STATE_COOKIE, sessionCookieOptions(0));
        if (req.query.error) return res.status(401).send('No se completó el inicio de sesión con Discord.');
        if (!safeCompareText(String(req.query.state || ''), storedState || '')) {
            return res.status(400).send('La validación de seguridad de OAuth2 falló. Vuelve a iniciar sesión.');
        }
        const code = typeof req.query.code === 'string' ? req.query.code : '';
        if (!code || code.length > 2048) return res.status(400).send('Discord no devolvió un código válido.');

        const { clientId, clientSecret, redirectUri } = getOAuthConfig();
        if (!oauthIsConfigured()) {
            return res.status(503).send('Discord OAuth2 no está configurado correctamente.');
        }

        try {
            const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    client_id: clientId,
                    client_secret: clientSecret,
                    grant_type: 'authorization_code',
                    code,
                    redirect_uri: redirectUri,
                }),
            });
            if (!tokenResponse.ok) {
                console.error('[Dashboard] Discord OAuth2 rechazó el intercambio del código:', tokenResponse.status);
                return res.status(401).send('No se pudo completar el inicio de sesión con Discord.');
            }
            const tokenData = await tokenResponse.json();
            if (typeof tokenData.access_token !== 'string' || tokenData.token_type !== 'Bearer') {
                return res.status(401).send('Discord devolvió una respuesta de autenticación inválida.');
            }

            const userResponse = await fetch('https://discord.com/api/users/@me', {
                headers: { Authorization: `Bearer ${tokenData.access_token}` },
            });
            if (!userResponse.ok) {
                console.error('[Dashboard] No se pudo obtener el usuario OAuth de Discord:', userResponse.status);
                return res.status(401).send('No se pudo verificar tu cuenta de Discord.');
            }
            const discordUser = await userResponse.json();
            if (typeof discordUser.id !== 'string' || !/^\d{15,22}$/.test(discordUser.id)) {
                return res.status(401).send('Discord devolvió una identidad inválida.');
            }

            res.cookie(COOKIE_NAME, createSessionToken(sessionSecret, {
                kind: 'discord',
                userId: discordUser.id,
                username: String(discordUser.global_name || discordUser.username || '').slice(0, 100),
                avatar: typeof discordUser.avatar === 'string' ? discordUser.avatar : null,
            }), sessionCookieOptions(SESSION_TTL_MS));
            return res.redirect('/');
        } catch (error) {
            console.error('[Dashboard] Error en OAuth2 de Discord:', error.message);
            return res.status(502).send('No se pudo conectar con Discord. Inténtalo de nuevo.');
        }
    });

     app.post('/api/login', (req, res) => {
        if (!password) return res.status(503).json({ ok: false, error: 'El acceso administrativo por contraseña no está configurado.' });
        const now = Date.now();
        pruneFailedLoginAttempts(now);

        const ip = (req.ip || 'unknown').slice(0, 128);
        let attempt = failedLoginAttempts.get(ip);

        if (attempt && now < attempt.blockedUntil) {
            const waitSec = Math.ceil((attempt.blockedUntil - now) / 1000);
            return res.status(429).json({
                ok: false,
                error: `Demasiados intentos. Espera ${waitSec}s.`,
            });
        }

        const { password: submitted } = req.body || {};
        if (!safeComparePassword(submitted, password)) {
            if (!attempt) {
                if (failedLoginAttempts.size >= MAX_FAILED_LOGIN_IPS) {
                    const oldestIp = failedLoginAttempts.keys().next().value;
                    if (oldestIp !== undefined) {
                        failedLoginAttempts.delete(oldestIp);
                    }
                }

                attempt = {
                    count: 0,
                    blockedUntil: 0,
                    lastAttemptAt: now,
                };
            }
            attempt.count += 1;
            attempt.lastAttemptAt = now;

            if (attempt.count >= 5) {
                attempt.blockedUntil = now + FAILED_LOGIN_BLOCK_MS;
                attempt.count = 0;
            }

            failedLoginAttempts.set(ip, attempt);
            return res.status(401).json({ ok: false, error: 'Contraseña incorrecta.' });
        }

        failedLoginAttempts.delete(ip);
        const sessionToken = createSessionToken(sessionSecret, { kind: 'master' });

        res.cookie(COOKIE_NAME, sessionToken, sessionCookieOptions(SESSION_TTL_MS));

        res.json({ ok: true, auth: { kind: 'master' } });
    });
    app.post('/api/logout', (req, res) => {
        res.clearCookie(COOKIE_NAME, sessionCookieOptions(0));
        res.clearCookie(OAUTH_STATE_COOKIE, sessionCookieOptions(0));
        res.json({ ok: true });
    });

    app.get('/api/overview', requireAuth, (req, res) => {
        const guilds = Array.from(client.guilds.cache.values()).map((g) => ({
            id: g.id,
            name: g.name,
            memberCount: g.memberCount,
        }));

        const selectedGuildId = req.query.guildId && client.guilds.cache.has(req.query.guildId)
            ? req.query.guildId
            : (guilds[0]?.id || null);

        const mem = process.memoryUsage();
        const dataStats = getDataDirectoryStats();
        const currentActivity = client.user?.presence?.activities?.[0];

        const botInfo = {
            online: client.isReady(),
            tag: client.user ? client.user.tag : 'Desconectado',
            avatarUrl: client.user ? client.user.displayAvatarURL({ size: 128 }) : null,
            ping: client.isReady() ? client.ws.ping : -1,
            guildsCount: guilds.length,
            commandsCount: client.commands ? client.commands.size : 0,
            uptimeSeconds: Math.floor(process.uptime()),
            ramMb: (mem.rss / (1024 * 1024)).toFixed(1),
            dataTotalFormatted: formatBytes(dataStats.totalBytes),
            presenceStatus: client.user?.presence?.status || 'online',
            presenceText: currentActivity?.state || currentActivity?.name || '',
        };

        let guildState = null;
        if (selectedGuildId) {
            const guild = client.guilds.cache.get(selectedGuildId);
            const xpConfig = getGuildXpConfig(selectedGuildId);
            const xpUsers = getGuildUsersList(selectedGuildId);
            const security = getGuildSecurityConfig(selectedGuildId);
            const ticketStore = getGuildTicketStore(selectedGuildId);
            const appsCfg = getGuildAppsConfig(selectedGuildId);
            const voiceStore = getGuildVoiceStore(selectedGuildId);
            const communityCfg = getGuildCommunityConfig(selectedGuildId);
            const suggestionStore = getGuildSuggestionStore(selectedGuildId);
            const intelStore = getGuildMetricsStore(selectedGuildId);
            const announcements = listAnnouncements(selectedGuildId);
            const backupCfg = getGuildBackupConfig(selectedGuildId);
            const commandRules = getGuildCommandRules(selectedGuildId);
            const savedEmbeds = listCustomEmbeds(selectedGuildId);
            const { bucket: todayBucket, dateKey } = getOrCreateDailyBucket(selectedGuildId);

            const textChannels = [];
            const voiceChannels = [];
            const categories = [];
            const botMember = guild.members.me;

            for (const ch of guild.channels.cache.values()) {
                if (ch.type === ChannelType.GuildCategory) {
                    categories.push({ id: ch.id, name: ch.name });
                } else if (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice) {
                    voiceChannels.push({ id: ch.id, name: ch.name });
                } else if (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement) {
                    const perms = botMember ? ch.permissionsFor(botMember) : null;
                    textChannels.push({
                        id: ch.id,
                        name: ch.name,
                        canSend: Boolean(perms && perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])),
                    });
                }
            }

            textChannels.sort((a, b) => a.name.localeCompare(b.name));
            voiceChannels.sort((a, b) => a.name.localeCompare(b.name));
            categories.sort((a, b) => a.name.localeCompare(b.name));

            const roles = Array.from(guild.roles.cache.values())
                .filter((r) => r.id !== guild.roles.everyone.id && !r.managed)
                .sort((a, b) => b.position - a.position)
                .map((r) => ({ id: r.id, name: r.name }));

            const allCommands = Array.from(client.commands.keys())
                .filter((name) => name !== 'configurar-comando')
                .sort((a, b) => a.localeCompare(b))
                .map((name) => {
                    const rule = getCommandRule(selectedGuildId, name);
                    const rawExists = Boolean(commandRules[name]);
                    return {
                        name,
                        hasCustom: rawExists,
                        mode: rule.mode,
                        allowRoles: rule.allowRoles,
                        denyRoles: rule.denyRoles,
                        allowUsers: rule.allowUsers,
                        denyUsers: rule.denyUsers,
                    };
                });

            guildState = {
                id: selectedGuildId,
                name: guild.name,
                memberCount: guild.memberCount,
                xpUsersCount: xpUsers.length,
                openTicketsCount: Object.keys(ticketStore.activeTickets || {}).length,
                activeVoiceRoomsCount: Object.keys(voiceStore.activeRooms || {}).length,
                activeVoiceRooms: Object.values(voiceStore.activeRooms || {}),
                textChannels,
                voiceChannels,
                categories,
                roles,
                todayMetrics: {
                    dateKey,
                    messages: todayBucket.messages || 0,
                    voiceMinutes: Math.round(todayBucket.voiceMinutes || 0),
                    joins: todayBucket.joins || 0,
                    leaves: todayBucket.leaves || 0,
                    automodTriggers: todayBucket.automodTriggers || 0,
                },
                moderationConfig: {
                    logChannelId: getLogChannel(selectedGuildId) || '',
                    sanctionsChannelId: getSanctionsChannel(selectedGuildId) || '',
                    muteRoleId: getMuteRole(selectedGuildId) || '',
                    appealUrl: getAppealUrl(selectedGuildId) || '',
                    rejoinInviteUrl: getRejoinInviteUrl(selectedGuildId) || '',
                },
                securityConfig: {
                    automod: security.automod,
                    antiraid: security.antiraid,
                    raidModeActive: isRaidModeActive(selectedGuildId),
                },
                xpConfig,
                voiceRoomsConfig: voiceStore.config,
                ticketsConfig: {
                    ...ticketStore.config,
                },
                applicationsConfig: {
                    trialRoleId: appsCfg.trialRoleId || '',
                    reviewChannelId: appsCfg.reviewChannelId || '',
                    minLevel: appsCfg.minLevel || 0,
                    minServerDays: appsCfg.minServerDays || 0,
                },
                communityConfig: {
                    welcome: communityCfg.welcome,
                    goodbye: communityCfg.goodbye,
                },
                suggestionsConfig: suggestionStore.config,
                intelligenceConfig: intelStore.config,
                backupConfig: {
                    enabled: Boolean(backupCfg.enabled),
                    channelId: backupCfg.channelId || '',
                    intervalLabel: backupCfg.intervalLabel || '24 horas',
                },
                               announcements: announcements.map((a) => ({
                    name: a.name,
                    enabled: Boolean(a.enabled),
                    intervalLabel: a.intervalLabel,
                    intervalValue: a.intervalMs % 86400000 === 0
                        ? `${a.intervalMs / 86400000}d`
                        : a.intervalMs % 3600000 === 0
                            ? `${a.intervalMs / 3600000}h`
                            : `${a.intervalMs / 60000}m`,
                    channelId: a.channelId,
                    runCount: a.runCount || 0,
                    title: a.embedData?.title || '',
                    description: a.embedData?.description || '',
                    color: a.embedData?.color ?? 0x5865f2,
                })),
                savedEmbeds: savedEmbeds.map((e) => ({
                    name: e.name,
                    title: e.title || '(Sin título)',
                })),
                commands: allCommands,
            };
        }

        res.json({ ok: true, bot: botInfo, guilds, guildState });
    });

    app.post('/api/presence', requireAuth, (req, res) => {
        if (!client.isReady()) return res.status(503).json({ ok: false, error: 'Bot desconectado.' });
        const { status, type, text } = req.body || {};
        const safeStatus = ['online', 'idle', 'dnd', 'invisible'].includes(status) ? status : 'online';
        const activityType = ACTIVITY_TYPE_MAP[type] ?? ActivityType.Custom;
        const cleanText = String(text || '').trim().slice(0, 128);

        if (!cleanText) {
            client.user.setPresence({ activities: [], status: safeStatus });
        } else {
            const activity = activityType === ActivityType.Custom
                ? { name: cleanText, state: cleanText, type: ActivityType.Custom }
                : { name: cleanText, type: activityType };
            client.user.setPresence({ activities: [activity], status: safeStatus });
        }
        res.json({ ok: true });
    });

    app.post('/api/config/moderation', requireAuth, (req, res) => {
        const { guildId, logChannelId, sanctionsChannelId, muteRoleId, appealUrl, rejoinInviteUrl } = req.body || {};
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        if (appealUrl && !isValidHttpUrl(appealUrl.trim())) {
            return res.status(400).json({ ok: false, error: 'URL de formulario inválida (debe iniciar con https:// o http://).' });
        }
        if (rejoinInviteUrl && !isValidHttpUrl(rejoinInviteUrl.trim())) {
            return res.status(400).json({ ok: false, error: 'URL de invitación inválida (debe iniciar con https:// o http://).' });
        }

        setLogChannel(guildId, logChannelId || null);
        setSanctionsChannel(guildId, sanctionsChannelId || null);
        setMuteRole(guildId, muteRoleId || null);
        setAppealUrl(guildId, appealUrl ? appealUrl.trim() : null);
        setRejoinInviteUrl(guildId, rejoinInviteUrl ? rejoinInviteUrl.trim() : null);

        res.json({ ok: true });
    });

    app.post('/api/config/security', requireAuth, async (req, res) => {
        const { guildId, automod, antiraid, raidModeActive } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const sec = getGuildSecurityConfig(guildId);

        if (automod) {
            sec.automod.enabled = Boolean(automod.enabled);
            sec.automod.blockInvites = Boolean(automod.blockInvites);
            sec.automod.blockLinks = Boolean(automod.blockLinks);
            sec.automod.antiFlood = Boolean(automod.antiFlood);
            sec.automod.maxMentions = Math.max(0, Math.min(30, Number(automod.maxMentions) || 0));
            sec.automod.floodMaxMessages = Math.max(3, Math.min(20, Number(automod.floodMaxMessages) || 6));
            sec.automod.floodWindowSeconds = Math.max(2, Math.min(30, Number(automod.floodWindowSeconds) || 5));
            sec.automod.timeoutSeconds = Math.max(0, Math.min(86400, Number(automod.timeoutSeconds) || 0));
            if (typeof automod.blockedWordsText === 'string') {
                sec.automod.blockedWords = automod.blockedWordsText
                    .split(',')
                    .map((w) => w.trim().toLowerCase())
                    .filter(Boolean);
            }
            if (Array.isArray(automod.exemptRoles)) {
                sec.automod.exemptRoles = automod.exemptRoles;
            }
            if (Array.isArray(automod.exemptChannels)) {
                sec.automod.exemptChannels = automod.exemptChannels;
            }
        }

        if (antiraid) {
            sec.antiraid.enabled = Boolean(antiraid.enabled);
            sec.antiraid.maxJoins = Math.max(3, Math.min(30, Number(antiraid.maxJoins) || 6));
            sec.antiraid.windowSeconds = Math.max(3, Math.min(60, Number(antiraid.windowSeconds) || 12));
            sec.antiraid.minAccountAgeDays = Math.max(0, Math.min(90, Number(antiraid.minAccountAgeDays) || 0));
            if (['alert_lock', 'kick', 'ban'].includes(antiraid.action)) {
                sec.antiraid.action = antiraid.action;
            }
            sec.antiraid.alertChannelId = antiraid.alertChannelId || null;
            if (Array.isArray(antiraid.lockChannelIds)) {
                sec.antiraid.lockChannelIds = antiraid.lockChannelIds;
            }
        }

        saveGuildSecurityConfig(guildId, sec);

        if (typeof raidModeActive === 'boolean') {
            if (raidModeActive && !isRaidModeActive(guildId)) {
                await activateRaidMode(guild, sec.antiraid, 'Activado desde el Panel Web Privado');
            } else if (!raidModeActive && isRaidModeActive(guildId)) {
                await deactivateRaidMode(guild, sec.antiraid);
            }
        }

        res.json({ ok: true });
    });

    app.post('/api/config/xp', requireAuth, (req, res) => {
        const { guildId, xp, voiceRooms } = req.body || {};
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        if (xp) {
            const cfg = getGuildXpConfig(guildId);
            cfg.enabled = Boolean(xp.enabled);
            cfg.minXp = Math.max(1, Math.min(500, Number(xp.minXp) || 15));
            cfg.maxXp = Math.max(cfg.minXp, Math.min(1000, Number(xp.maxXp) || 25));
            cfg.cooldownSeconds = Math.max(5, Math.min(3600, Number(xp.cooldownSeconds) || 60));
            if (['all_except_excluded', 'only_enabled'].includes(xp.channelMode)) {
                cfg.channelMode = xp.channelMode;
            }
            if (xp.voice) {
                cfg.voice.enabled = Boolean(xp.voice.enabled);
                cfg.voice.minXp = Math.max(1, Math.min(500, Number(xp.voice.minXp) || 10));
                cfg.voice.maxXp = Math.max(cfg.voice.minXp, Math.min(1000, Number(xp.voice.maxXp) || 20));
                cfg.voice.intervalSeconds = Math.max(15, Math.min(600, Number(xp.voice.intervalSeconds) || 60));
                cfg.voice.minHumanMembers = Math.max(1, Math.min(10, Number(xp.voice.minHumanMembers) || 2));
                cfg.voice.ignoreDeafened = Boolean(xp.voice.ignoreDeafened);
                cfg.voice.ignoreMuted = Boolean(xp.voice.ignoreMuted);
                cfg.voice.ignoreAfkChannel = Boolean(xp.voice.ignoreAfkChannel);
            }
            if (xp.formula) {
                if (['standard', 'exponential', 'linear'].includes(xp.formula.type)) {
                    cfg.formula.type = xp.formula.type;
                }
                cfg.formula.baseXp = Math.max(10, Math.min(10000, Number(xp.formula.baseXp) || 100));
                cfg.formula.linear = Math.max(0, Math.min(10000, Number(xp.formula.linear) || 50));
                cfg.formula.exponent = Math.max(1.05, Math.min(4, Number(xp.formula.exponent) || 1.5));
            }
            if (xp.levelUp) {
                cfg.levelUp.enabled = Boolean(xp.levelUp.enabled);
                cfg.levelUp.channelId = xp.levelUp.channelId || null;
                if (typeof xp.levelUp.message === 'string' && xp.levelUp.message.trim()) {
                    cfg.levelUp.message = xp.levelUp.message.trim().slice(0, 1000);
                }
            }
            saveGuildXpConfig(guildId, cfg);
        }

        if (voiceRooms) {
            const vStore = getGuildVoiceStore(guildId);
            vStore.config.enabled = Boolean(voiceRooms.enabled);
            vStore.config.creatorChannelId = voiceRooms.creatorChannelId || null;
            vStore.config.categoryId = voiceRooms.categoryId || null;
            vStore.config.defaultLimit = Math.max(0, Math.min(99, Number(voiceRooms.defaultLimit) || 0));
            vStore.config.fullRoomMinUsers = Math.max(2, Math.min(20, Number(voiceRooms.fullRoomMinUsers) || 5));
            saveVoiceRoomsStore();
        }

        res.json({ ok: true });
    });

    app.post('/api/xp/rewards', requireAuth, (req, res) => {
        const { guildId, action, level, roleId, title } = req.body || {};
        if (!client.guilds.cache.has(guildId)) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        const cfg = getGuildXpConfig(guildId);
        const lvl = Number.parseInt(level, 10);

        if (!Number.isFinite(lvl) || lvl < 1 || lvl > 500) {
            return res.status(400).json({ ok: false, error: 'Nivel inválido (1–500).' });
        }

        if (action === 'delete') {
            delete cfg.rewards[String(lvl)];
        } else {
            if (!roleId) return res.status(400).json({ ok: false, error: 'Selecciona un rol.' });
            cfg.rewards[String(lvl)] = { roleId, title: title ? String(title).trim().slice(0, 80) : null };
        }
        saveGuildXpConfig(guildId, cfg);
        res.json({ ok: true, rewards: cfg.rewards });
    });

    app.post('/api/xp/multipliers', requireAuth, (req, res) => {
        const { guildId, action, roleId, value } = req.body || {};
        if (!client.guilds.cache.has(guildId)) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        const cfg = getGuildXpConfig(guildId);

        if (!roleId) return res.status(400).json({ ok: false, error: 'Selecciona un rol.' });
        if (action === 'delete' || Number(value) <= 1) {
            delete cfg.roleMultipliers[roleId];
        } else {
            cfg.roleMultipliers[roleId] = Math.max(1.05, Math.min(10, Number(Number(value).toFixed(2))));
        }
        saveGuildXpConfig(guildId, cfg);
        res.json({ ok: true, roleMultipliers: cfg.roleMultipliers });
    });

    app.post('/api/config/systems', requireAuth, (req, res) => {
        const { guildId, tickets, applications, community, suggestions, intelligence, backup } = req.body || {};
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        if (tickets) {
            const tStore = getGuildTicketStore(guildId);
            tStore.config.categoryId = tickets.categoryId || null;
            tStore.config.logsChannelId = tickets.logsChannelId || null;
            tStore.config.maxOpenPerUser = Math.max(1, Math.min(5, Number(tickets.maxOpenPerUser) || 1));
            if (tickets.panelTitle) tStore.config.panelTitle = String(tickets.panelTitle).trim().slice(0, 200);
            if (tickets.panelDescription) tStore.config.panelDescription = String(tickets.panelDescription).replace(/\\n/g, '\n').trim().slice(0, 2000);
            saveTicketsStore();
        }

        if (applications) {
            const appsCfg = getGuildAppsConfig(guildId);
            appsCfg.trialRoleId = applications.trialRoleId || null;
            appsCfg.reviewChannelId = applications.reviewChannelId || null;
            appsCfg.minLevel = Math.max(0, Math.min(100, Number(applications.minLevel) || 0));
            appsCfg.minServerDays = Math.max(0, Math.min(365, Number(applications.minServerDays) || 0));
            saveGuildAppsConfig(guildId, appsCfg);
        }

        if (community) {
            const cCfg = getGuildCommunityConfig(guildId);
            if (community.welcome) {
                cCfg.welcome.enabled = Boolean(community.welcome.enabled);
                cCfg.welcome.channelId = community.welcome.channelId || null;
                cCfg.welcome.autoroleId = community.welcome.autoroleId || null;
                if (typeof community.welcome.title === 'string') cCfg.welcome.title = community.welcome.title.trim().slice(0, 256);
                if (typeof community.welcome.description === 'string') cCfg.welcome.description = community.welcome.description.trim().slice(0, 2000);
            }
            if (community.goodbye) {
                cCfg.goodbye.enabled = Boolean(community.goodbye.enabled);
                cCfg.goodbye.channelId = community.goodbye.channelId || null;
                if (typeof community.goodbye.title === 'string') cCfg.goodbye.title = community.goodbye.title.trim().slice(0, 256);
                if (typeof community.goodbye.description === 'string') cCfg.goodbye.description = community.goodbye.description.trim().slice(0, 2000);
            }
            saveGuildCommunityConfig(guildId, cCfg);
        }

        if (suggestions) {
            const sStore = getGuildSuggestionStore(guildId);
            sStore.config.channelId = suggestions.channelId || null;
            sStore.config.threadEnabled = Boolean(suggestions.threadEnabled);
            sStore.config.xpRewardOnApprove = Math.max(0, Math.min(10000, Number(suggestions.xpRewardOnApprove) || 0));
            saveSuggestionsStore();
        }

        if (intelligence) {
            const iStore = getGuildMetricsStore(guildId);
            iStore.config.timezoneOffset = Math.max(-12, Math.min(14, Number(intelligence.timezoneOffset) ?? -5));
            iStore.config.alertChannelId = intelligence.alertChannelId || null;
            iStore.config.weeklyReportEnabled = Boolean(intelligence.weeklyReportEnabled);
            iStore.config.channelDropThresholdPercent = Math.max(20, Math.min(90, Number(intelligence.channelDropThresholdPercent) || 50));
            markMetricsDirty(true);
        }

        if (backup) {
            const bCfg = getGuildBackupConfig(guildId);
            bCfg.channelId = backup.channelId || null;
            bCfg.enabled = Boolean(backup.enabled && bCfg.channelId);
            if (backup.interval) {
                const parsed = parseBackupInterval(backup.interval);
                if (parsed && !parsed.error) {
                    bCfg.intervalMs = parsed.ms;
                    bCfg.intervalLabel = parsed.label;
                }
            }
            bCfg.nextRunAt = bCfg.enabled ? Date.now() + bCfg.intervalMs : null;
            saveGuildBackupConfig(guildId, bCfg);
        }

        res.json({ ok: true });
    });

    app.post('/api/commands/rule', requireAuth, (req, res) => {
        const { guildId, commandName, action, targetType, targetId } = req.body || {};
        if (!guildId || !commandName) {
            return res.status(400).json({ ok: false, error: 'Faltan datos del comando.' });
        }

        if (action === 'reset') {
            resetCommandRule(guildId, commandName);
            return res.json({ ok: true });
        }

        const rule = getCommandRule(guildId, commandName);

        if (action === 'mode') {
            rule.mode = targetId === 'whitelist' ? 'whitelist' : 'blacklist';
            saveCommandRule(guildId, commandName, rule);
            return res.json({ ok: true, rule });
        }

        if (!targetId) {
            return res.status(400).json({ ok: false, error: 'Falta ID de usuario o rol.' });
        }

        const cleanId = String(targetId).replace(/\D/g, '');
        if (!cleanId) {
            return res.status(400).json({ ok: false, error: 'ID inválido.' });
        }

        if (targetType === 'role') {
            rule.allowRoles = rule.allowRoles.filter((id) => id !== cleanId);
            rule.denyRoles = rule.denyRoles.filter((id) => id !== cleanId);
            if (action === 'allow') rule.allowRoles.push(cleanId);
            if (action === 'deny') rule.denyRoles.push(cleanId);
        } else if (targetType === 'user') {
            rule.allowUsers = rule.allowUsers.filter((id) => id !== cleanId);
            rule.denyUsers = rule.denyUsers.filter((id) => id !== cleanId);
            if (action === 'allow') rule.allowUsers.push(cleanId);
            if (action === 'deny') rule.denyUsers.push(cleanId);
        }

        saveCommandRule(guildId, commandName, rule);
        res.json({ ok: true, rule });
    });

    app.post('/api/announcements/create', requireAuth, (req, res) => {
        const { guildId, name, channelId, interval, title, description, color } = req.body || {};
        if (!guildId || !name || !channelId || !interval || !description) {
            return res.status(400).json({ ok: false, error: 'Completa nombre, canal, intervalo y descripción.' });
        }
        const guild = client.guilds.cache.get(guildId);
        if (!guild) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 40) {
            return res.status(400).json({ ok: false, error: 'El nombre debe tener entre 1 y 40 caracteres.' });
        }

        if (typeof description !== 'string' || description.trim().length < 1 || description.trim().length > 3500) {
            return res.status(400).json({ ok: false, error: 'La descripción debe tener entre 1 y 3500 caracteres.' });
        }

        if (typeof title === 'string' && title.trim().length > 256) {
            return res.status(400).json({ ok: false, error: 'El título no puede superar 256 caracteres.' });
        }

        const channel = guild.channels.cache.get(channelId);
        const botMember = guild.members.me;
        const permissions = botMember ? channel?.permissionsFor(botMember) : null;

        if (!channel || !channel.isTextBased() || !permissions || !permissions.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
        ])) {
            return res.status(400).json({ ok: false, error: 'El canal no existe o el bot no puede publicar embeds allí.' });
        }
        const parsedInterval = parseScheduleInterval(interval);
        if (!parsedInterval || parsedInterval.error) {
            return res.status(400).json({ ok: false, error: parsedInterval?.error || 'Intervalo inválido (usa 30m, 4h, 1d).' });
        }

        const parsedColor = parseEmbedColor(color || 'morado') ?? 0x5865f2;
        const result = createAnnouncement(guildId, {
            name: String(name).trim().slice(0, 40),
            channelId,
            intervalMs: parsedInterval.ms,
            intervalLabel: parsedInterval.label,
            enabled: true,
            sentImmediately: false,
            embedData: {
                title: title ? String(title).trim().slice(0, 256) : null,
                description: String(description).trim().slice(0, 3500),
                color: parsedColor,
                footer: 'Nébula Nexus • Anuncio Programado',
                timestamp: true,
            },
            createdBy: 'DashboardWeb',
        });

        if (!result.ok) {
            return res.status(400).json({ ok: false, error: 'Ya existe un anuncio con ese nombre.' });
        }

        res.json({ ok: true });
    });

    app.post('/api/announcements/toggle', requireAuth, (req, res) => {
        const { guildId, name, enabled } = req.body || {};
        const updated = updateAnnouncement(guildId, name, (entry) => {
            entry.enabled = Boolean(enabled);
            entry.nextRunAt = entry.enabled ? Date.now() + entry.intervalMs : null;
            return entry;
        });
        if (!updated) return res.status(404).json({ ok: false, error: 'Anuncio no encontrado.' });
        res.json({ ok: true });
    });

    app.post('/api/announcements/delete', requireAuth, (req, res) => {
        const { guildId, name } = req.body || {};
        const removed = deleteAnnouncement(guildId, name);
        if (!removed) return res.status(404).json({ ok: false, error: 'Anuncio no encontrado.' });
        res.json({ ok: true });
    });

    app.post('/api/embeds/send', requireAuth, async (req, res) => {
        const { guildId, name, channelId } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const saved = getCustomEmbed(guildId, name);
        if (!saved) return res.status(404).json({ ok: false, error: 'Embed no encontrado.' });

        const channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) {
            return res.status(404).json({ ok: false, error: 'Canal no encontrado.' });
        }

        const permissions = channel.permissionsFor(guild.members.me);
        if (!permissions || !permissions.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
        ])) {
            return res.status(403).json({ ok: false, error: 'El bot no tiene permiso para publicar en ese canal.' });
        }

        const components = buildDiscordComponents(saved.buttons);
        await channel.send({ embeds: [buildDiscordEmbed(saved)], components });
        res.json({ ok: true });
    });
    app.post('/api/embeds/delete', requireAuth, (req, res) => {
        const { guildId, name } = req.body || {};
        const removed = deleteCustomEmbed(guildId, name);
        if (!removed) return res.status(404).json({ ok: false, error: 'Embed no encontrado.' });
        res.json({ ok: true });
    });

    app.post('/api/send-message', requireAuth, async (req, res) => {
        const { channelId, message, asEmbed, embedTitle, embedColor } = req.body || {};
        const cleanText = String(message || '').replace(/\\n/g, '\n').trim();

        if (!channelId || !cleanText) {
            return res.status(400).json({ ok: false, error: 'Selecciona un canal y escribe un mensaje.' });
        }

        const channel = await client.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) {
            return res.status(404).json({ ok: false, error: 'Canal no encontrado.' });
        }

        const perms = channel.permissionsFor(channel.guild.members.me);
        if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
            return res.status(403).json({ ok: false, error: 'Sin permisos para escribir en ese canal.' });
        }

        if (asEmbed) {
            if (!perms.has(PermissionFlagsBits.EmbedLinks)) {
                return res.status(403).json({ ok: false, error: 'Sin permiso Embed Links en ese canal.' });
            }
            const hexMatch = String(embedColor || '').trim().match(/^#?([0-9a-f]{6})$/i);
            const colorInt = hexMatch ? Number.parseInt(hexMatch[1], 16) : 0x5865f2;

            const embed = new EmbedBuilder()
                .setColor(colorInt)
                .setDescription(cleanText.slice(0, 4000))
                .setFooter({ text: channel.guild.name })
                .setTimestamp();

            if (embedTitle && String(embedTitle).trim()) {
                embed.setTitle(String(embedTitle).trim().slice(0, 256));
            }

            await channel.send({ embeds: [embed] });
        } else {
            await channel.send({ content: cleanText.slice(0, 2000) });
        }

        res.json({ ok: true });
    });

    app.post('/api/backup/run', requireAuth, async (req, res) => {
        const { guildId, channelId } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const backupCfg = getGuildBackupConfig(guildId);
        const destId = channelId || backupCfg.channelId;
        if (!destId) {
            return res.status(400).json({ ok: false, error: 'Configura primero un canal de respaldos.' });
        }

        const result = await sendBackupToChannel(guild, destId, 'Respaldo manual disparado desde el Panel Web Privado');
        if (!result.ok) return res.status(400).json({ ok: false, error: result.error });

        res.json({ ok: true, fileName: result.archive.fileName });
    });

    // Portal público y API de verificación
    registerVerificationRoutes(app, client, requireAuth);

    // Registrar todas las rutas avanzadas del Centro de Control
    registerExtraDashboardRoutes(app, client, requireAuth, {
        requireDiscordAuth,
        resolveDiscordGuildMember: async (userId, guildId) => {
            const guild = client.guilds.cache.get(guildId);
            if (!guild) {
                const error = new Error('Servidor no encontrado.');
                error.statusCode = 404;
                throw error;
            }
            const member = await guild.members.fetch({ user: userId, force: true }).catch(() => null);
            if (!member) {
                const error = new Error('Debes ser miembro de este servidor para usar sus comandos.');
                error.statusCode = 403;
                throw error;
            }
            return { guild, member };
        },
        listDiscordGuildMemberships: async (userId) => {
            const guilds = Array.from(client.guilds.cache.values());
            const matches = [];
            const chunkSize = 5;
            for (let index = 0; index < guilds.length; index += chunkSize) {
                const batch = await Promise.all(guilds.slice(index, index + chunkSize).map(async (guild) => {
                    const member = await guild.members.fetch({ user: userId, force: true }).catch(() => null);
                    return member ? { guild, member } : null;
                }));
                matches.push(...batch.filter(Boolean));
            }
            return matches;
        },
    });

    app.listen(port, '0.0.0.0', () => {
        console.log(`🌐 Dashboard privado de Nébula Oficial escuchando en puerto ${port}`);
    });
}

module.exports = {
    startDashboardServer,
    createSessionToken,
    getSessionSecret,
    parseCookies,
    safeCompareText,
    verifySessionToken,
};