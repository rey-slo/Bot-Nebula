const crypto = require('node:crypto');
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits,
} = require('discord.js');
const {
    getGuildVerificationStore,
    saveVerificationStore,
    appendVerificationLog,
    hashNetworkIdentifier,
    hashNetworkSubnet,
    isLocalOrPrivateIp,
    encryptSensitiveText,
} = require('./verificationStore');
const { getLogChannel } = require('./storage');
const { isRaidModeActive } = require('./automod');
const { getGuildCommunityConfig } = require('./welcomeAutoroles');

const svgCaptchaMap = new Map();
const oauthVerifiedMap = new Map();
const activeUserSessionsMap = new Map();
const recentBansMap = new Map();

const DISPOSABLE_EMAIL_DOMAINS = new Set([
    '10minutemail.com', '10minutemail.net', 'tempmail.com', 'temp-mail.org',
    'guerrillamail.com', 'guerrillamailblock.com', 'mailinator.com', 'yopmail.com',
    'trashmail.com', 'dispostable.com', 'getnada.com', 'sharklasers.com',
    'mohmal.com', 'maildrop.cc', 'fakeinbox.com', 'throwawaymail.com',
    'mintemail.com', 'mytemp.email', 'emailondeck.com', 'tempail.com',
]);

const HEADLESS_UA_REGEX = /(headlesschrome|puppeteer|playwright|selenium|phantomjs|curl\/|wget\/|python-requests|aiohttp|httpx|axios\/|node-fetch|scrapy)/i;

function getTokenSigningSecret() {
    const base = process.env.DASHBOARD_SESSION_SECRET || process.env.TOKEN || 'nebula-verif-secret';
    return crypto.createHash('sha256').update(`verif-token:${base}`).digest('hex');
}

function getVerificationCapabilities() {
    const publicBaseUrl = (process.env.PUBLIC_BASE_URL || 'http://fi19.bot-hosting.cloud:25561').replace(/\/+$/, '');
    const clientSecret = process.env.DISCORD_CLIENT_SECRET || process.env.CLIENT_SECRET || '';
    const clientId = process.env.CLIENT_ID || '';

    return {
        publicBaseUrl,
        oauth2Ready: Boolean(clientSecret && clientId),
        oauthRedirectUri: process.env.VERIFY_OAUTH_REDIRECT_URI || `${publicBaseUrl}/verify/callback`,
        vpnProviderReady: Boolean(process.env.IP_INTEL_API_KEY),
        vpnProviderName: process.env.IP_INTEL_PROVIDER || 'proxycheck',
        turnstileReady: Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY),
        turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
    };
}

function createVerifyToken(guildId, userId, expiryMinutes = 5) {
    const now = Date.now();
    const ttlMs = Math.max(1, Math.min(30, Number(expiryMinutes) || 5)) * 60_000;
    const payloadObj = {
        g: guildId,
        u: userId,
        n: crypto.randomBytes(6).toString('hex'),
        exp: now + ttlMs,
    };

    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto
        .createHmac('sha256', getTokenSigningSecret())
        .update(payloadB64)
        .digest('base64url');

    return `${payloadB64}.${sig}`;
}

function verifySignedToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;

    const [payloadB64, sig] = parts;
    const expectedSig = crypto
        .createHmac('sha256', getTokenSigningSecret())
        .update(payloadB64)
        .digest('base64url');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return null;
    }

    try {
        const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!decoded || !decoded.g || !decoded.u || !decoded.exp) return null;
        if (Date.now() > decoded.exp) return { expired: true };
        return {
            expired: false,
            guildId: decoded.g,
            userId: decoded.u,
            nonce: decoded.n,
            exp: decoded.exp,
        };
    } catch {
        return null;
    }
}

function registerActiveSession(guildId, userId, nonce, maxSessions = 2) {
    const now = Date.now();
    const key = `${guildId}:${userId}`;
    let list = activeUserSessionsMap.get(key) || [];
    list = list.filter((s) => s.exp > now);

    const existing = list.find((s) => s.nonce === nonce);
    if (!existing) {
        if (list.length >= Math.max(1, Number(maxSessions) || 2)) {
            return false;
        }
        list.push({ nonce, exp: now + 10 * 60_000 });
        activeUserSessionsMap.set(key, list);
    }

    if (activeUserSessionsMap.size > 500) {
        for (const [k, items] of activeUserSessionsMap.entries()) {
            const valid = items.filter((s) => s.exp > now);
            if (valid.length === 0) activeUserSessionsMap.delete(k);
            else activeUserSessionsMap.set(k, valid);
        }
    }

    return true;
}

function createSvgCaptchaChallenge() {
    const now = Date.now();
    if (svgCaptchaMap.size > 500) {
        for (const [id, item] of svgCaptchaMap.entries()) {
            if (now > item.exp) svgCaptchaMap.delete(id);
        }
    }

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 5; i += 1) {
        code += chars[crypto.randomInt(0, chars.length)];
    }

    const challengeId = crypto.randomBytes(12).toString('hex');
    svgCaptchaMap.set(challengeId, {
        answer: code,
        createdAt: now,
        exp: now + 5 * 60_000,
    });

    const lettersSvg = code
        .split('')
        .map((ch, idx) => {
            const x = 22 + idx * 34 + crypto.randomInt(-3, 4);
            const y = 38 + crypto.randomInt(-5, 6);
            const rot = crypto.randomInt(-18, 19);
            const colors = ['#f2f3f5', '#7c5cff', '#00cec9', '#f1c40f', '#ff7675'];
            const fill = colors[idx % colors.length];
            return `<text x="${x}" y="${y}" fill="${fill}" font-family="monospace" font-size="26" font-weight="bold" transform="rotate(${rot} ${x} ${y})">${ch}</text>`;
        })
        .join('');

    let noise = '';
    for (let i = 0; i < 6; i += 1) {
        const x1 = crypto.randomInt(0, 200);
        const y1 = crypto.randomInt(0, 60);
        const x2 = crypto.randomInt(0, 200);
        const y2 = crypto.randomInt(0, 60);
        noise += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>`;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60" viewBox="0 0 200 60">
        <rect width="200" height="60" rx="8" fill="#181920"/>
        ${noise}
        ${lettersSvg}
    </svg>`;

    return { challengeId, svg };
}

function getSvgCaptchaById(challengeId) {
    const item = svgCaptchaMap.get(challengeId);
    if (!item || Date.now() > item.exp) return null;
    return item;
}

function verifySvgCaptchaAnswer(challengeId, userAnswer) {
    const item = svgCaptchaMap.get(challengeId);
    if (!item) return { ok: false, reason: 'CAPTCHA expirado o inválido.' };

    svgCaptchaMap.delete(challengeId);
    if (Date.now() > item.exp) {
        return { ok: false, reason: 'CAPTCHA expirado.' };
    }

    const clean = String(userAnswer || '').trim().toUpperCase();
    if (clean !== item.answer) {
        return { ok: false, reason: 'Código CAPTCHA incorrecto.' };
    }

    return { ok: true };
}

async function verifyTurnstileResponse(token, ip) {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) return { ok: false, reason: 'Turnstile no configurado.' };
    if (!token) return { ok: false, reason: 'Completa el CAPTCHA de Turnstile.' };

    try {
        const params = new URLSearchParams();
        params.append('secret', secret);
        params.append('response', token);
        if (ip) params.append('remoteip', ip);

        const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            body: params,
            signal: AbortSignal.timeout(4000),
        });
        const data = await res.json();
        return data.success
            ? { ok: true }
            : { ok: false, reason: 'Falló la validación de Cloudflare Turnstile.' };
    } catch {
        return { ok: false, reason: 'Error verificando Turnstile.' };
    }
}

async function queryIpIntelligence(ip) {
    const apiKey = process.env.IP_INTEL_API_KEY;
    if (!apiKey || !ip || ip === '127.0.0.1' || ip === '::1' || isLocalOrPrivateIp(ip)) {
        return { configured: Boolean(apiKey), isVpnOrProxy: false, countryCode: null };
    }

    try {
        const url = `https://proxycheck.io/v2/${encodeURIComponent(ip)}?key=${encodeURIComponent(apiKey)}&vpn=1&asn=1`;
        const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
        const data = await res.json();
        const ipData = data?.[ip];
        if (!ipData) {
            return { configured: true, isVpnOrProxy: false, countryCode: null };
        }
        return {
            configured: true,
            isVpnOrProxy: ipData.proxy === 'yes' || ipData.type === 'VPN',
            countryCode: ipData.isocode ? String(ipData.isocode).toUpperCase() : null,
        };
    } catch {
        return { configured: true, isVpnOrProxy: false, countryCode: null, error: true };
    }
}

function computeNameSimilarity(a, b) {
    const s1 = String(a || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const s2 = String(b || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!s1 || !s2) return 0;
    if (s1 === s2) return 1;

    const len1 = s1.length;
    const len2 = s2.length;
    const dp = Array.from({ length: len1 + 1 }, () => new Array(len2 + 1).fill(0));

    for (let i = 0; i <= len1; i += 1) dp[i][0] = i;
    for (let j = 0; j <= len2; j += 1) dp[0][j] = j;

    for (let i = 1; i <= len1; i += 1) {
        for (let j = 1; j <= len2; j += 1) {
            const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
        }
    }

    const maxLen = Math.max(len1, len2);
    return 1 - dp[len1][len2] / maxLen;
}

function storeOAuthResult(nonce, oauthUser) {
    const now = Date.now();
    if (oauthVerifiedMap.size > 400) {
        for (const [k, v] of oauthVerifiedMap.entries()) {
            if (now > v.exp) oauthVerifiedMap.delete(k);
        }
    }
    oauthVerifiedMap.set(nonce, {
        user: oauthUser,
        exp: now + 10 * 60_000,
    });
}

function getOAuthResult(nonce) {
    const item = oauthVerifiedMap.get(nonce);
    if (!item || Date.now() > item.exp) return null;
    return item.user;
}

function recordRecentBanForAntiAlt(guildId, user) {
    if (!guildId || !user) return;
    const now = Date.now();
    const list = recentBansMap.get(guildId) || [];
    list.push({ userId: user.id, username: user.username, bannedAt: now });
    recentBansMap.set(guildId, list.filter((b) => now - b.bannedAt <= 24 * 3_600_000));

    const store = getGuildVerificationStore(guildId);
    for (const nh of store.networkHashes) {
        if (nh.userId === user.id) nh.banned = true;
    }
    saveVerificationStore(guildId);
}

function isDisposableEmail(email) {
    if (!email || typeof email !== 'string' || !email.includes('@')) return false;
    const domain = email.split('@')[1].trim().toLowerCase();
    return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

function buildVerificationPanelPayload(guild, store) {
    const p = store.config.panelEmbed;
    const embed = new EmbedBuilder()
        .setColor(typeof p.color === 'number' ? p.color : 0x00a8ff)
        .setTitle(p.title || 'VERIFICACIÓN REQUERIDA')
        .setDescription((p.description || '').replace(/\\n/g, '\n'))
        .setFooter({ text: p.footerText || `Sistema de Seguridad • ${guild.name}` });

    if (p.thumbnailUrl) embed.setThumbnail(p.thumbnailUrl);
    else if (guild.iconURL()) embed.setThumbnail(guild.iconURL({ size: 256 }));

    if (p.imageUrl) embed.setImage(p.imageUrl);

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('verif_start')
            .setLabel((p.buttonLabel || 'VERIFICAR').slice(0, 80))
            .setEmoji('✅')
            .setStyle(ButtonStyle.Success)
    );

    return { embeds: [embed], components: [row] };
}

async function assignUnverifiedRoleOnJoin(member) {
    if (!member || !member.guild || member.user.bot) return false;
    const store = getGuildVerificationStore(member.guild.id);
    const cfg = store.config;

    if (!cfg.enabled || !cfg.unverifiedRoleId) return false;

    const botMember = member.guild.members.me;
    if (!botMember || !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) return false;

    const role = await member.guild.roles.fetch(cfg.unverifiedRoleId).catch(() => null);
    if (!role || role.position >= botMember.roles.highest.position) return false;

    await member.roles
        .add(role, '[Verificación] Rol No Verificado asignado al ingresar')
        .catch(() => null);

    return true;
}

async function grantVerifiedRoles(guild, userId, reason = 'Verificación completada') {
    const store = getGuildVerificationStore(guild.id);
    const cfg = store.config;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return { ok: false, error: 'El usuario ya no está en el servidor.' };

    const botMember = guild.members.me;
    if (!botMember || !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return { ok: false, error: 'El bot no tiene permiso Gestionar Roles.' };
    }

    if (cfg.unverifiedRoleId && member.roles.cache.has(cfg.unverifiedRoleId)) {
        const unvRole = await guild.roles.fetch(cfg.unverifiedRoleId).catch(() => null);
        if (unvRole && unvRole.position < botMember.roles.highest.position) {
            await member.roles.remove(unvRole, `[Verificación] ${reason}`).catch(() => null);
        }
    }

    if (cfg.verifiedRoleId && !member.roles.cache.has(cfg.verifiedRoleId)) {
        const verRole = await guild.roles.fetch(cfg.verifiedRoleId).catch(() => null);
        if (verRole && verRole.position < botMember.roles.highest.position) {
            await member.roles.add(verRole, `[Verificación] ${reason}`).catch(() => null);
        }
    }

    // Si el autorol de bienvenida estaba diferido hasta verificar, entregarlo ahora
    if (cfg.verificationRules.deferWelcomeAutorole) {
        const commCfg = getGuildCommunityConfig(guild.id);
        const welcomeRoleId = commCfg?.welcome?.autoroleId;
        if (welcomeRoleId && !member.roles.cache.has(welcomeRoleId)) {
            const wRole = await guild.roles.fetch(welcomeRoleId).catch(() => null);
            if (wRole && wRole.position < botMember.roles.highest.position) {
                await member.roles.add(wRole, '[Bienvenida] Entregado tras aprobar verificación').catch(() => null);
            }
        }
    }

    return { ok: true, member };
}

async function sendVerificationAuditLog(guild, title, color, fields) {
    const store = getGuildVerificationStore(guild.id);
    const logChannelId = store.config.logsChannelId || getLogChannel(guild.id);
    if (!logChannelId) return;

    const ch = await guild.channels.fetch(logChannelId).catch(() => null);
    if (!ch || !ch.isTextBased()) return;

    const botMember = guild.members.me;
    const perms = ch.permissionsFor(botMember);
    if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return;
    }

    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .addFields(fields)
        .setTimestamp();

    await ch.send({ embeds: [embed] }).catch(() => null);
}

async function sendManualReviewNotification(guild, member, reviewEntry) {
    const store = getGuildVerificationStore(guild.id);
    const targetId = store.config.reviewChannelId || store.config.logsChannelId || getLogChannel(guild.id);
    if (!targetId) return;

    const ch = await guild.channels.fetch(targetId).catch(() => null);
    if (!ch || !ch.isTextBased()) return;

    const embed = new EmbedBuilder()
        .setColor(0xf1c40f)
        .setTitle('🟡 Verificación en Revisión Manual')
        .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
        .addFields(
            { name: '👤 Usuario', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
            { name: '📊 Puntuación de Riesgo', value: `\`${reviewEntry.riskScore} / 100\``, inline: true },
            { name: '🚨 Señales Detectadas', value: reviewEntry.reasons.join('\n') || 'Revisión preventiva', inline: false }
        )
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`verif_rev_approve:${member.id}`)
            .setLabel('Aprobar Verificación')
            .setEmoji('✅')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`verif_rev_reject:${member.id}`)
            .setLabel('Rechazar')
            .setEmoji('❌')
            .setStyle(ButtonStyle.Danger)
    );

    await ch.send({ embeds: [embed], components: [row] }).catch(() => null);
}

async function evaluateVerificationSubmission({
    guild,
    member,
    ip,
    userAgent,
    acceptLanguage,
    oauthUser,
    honeypotValue,
    webdriverDetected,
    elapsedMs,
}) {
    const store = getGuildVerificationStore(guild.id);
    const cfg = store.config;
    const w = cfg.riskEngine.weights;
    const now = Date.now();

    store.stats.totalAttempts += 1;

    // Control de límites de intentos por usuario
    const attemptEntry = store.userAttempts[member.id] || { count: 0, windowStart: now, totalFails: 0 };
    const windowMs = Math.max(1, Number(cfg.verificationRules.attemptWindowMinutes) || 15) * 60_000;
    if (now - attemptEntry.windowStart > windowMs) {
        attemptEntry.count = 0;
        attemptEntry.windowStart = now;
    }

    if (attemptEntry.count >= (cfg.verificationRules.maxAttemptsPerWindow || 3)) {
        return {
            ok: false,
            rateLimited: true,
            message: 'Has superado el límite temporal de intentos de verificación. Espera unos minutos.',
        };
    }

    attemptEntry.count += 1;
    store.userAttempts[member.id] = attemptEntry;

    // 1. Blacklist / Whitelist
    if (store.blacklist.includes(member.id)) {
        return {
            ok: true,
            decision: 'block',
            riskScore: 100,
            reasons: ['Usuario en Lista Negra (Blacklist) del servidor.'],
            networkHash: null,
        };
    }

    if (store.whitelist.includes(member.id)) {
        return {
            ok: true,
            decision: 'approve',
            riskScore: 0,
            reasons: ['Usuario en Lista Blanca (Whitelist).'],
            networkHash: null,
        };
    }

    let riskScore = 0;
    const reasons = [];

    // 2. Account Security
    const accountAgeDays = Math.floor((now - member.user.createdTimestamp) / 86_400_000);
    if (accountAgeDays < (cfg.accountSecurity.minAccountAgeDays || 0)) {
        riskScore += w.lowAccountAge || 25;
        reasons.push(`Cuenta reciente (${accountAgeDays} días; mínimo ${cfg.accountSecurity.minAccountAgeDays}d).`);
    }

    if (cfg.accountSecurity.requireAvatar && !member.user.avatar) {
        riskScore += w.noAvatar || 15;
        reasons.push('Cuenta sin avatar personalizado.');
    }

    if (oauthUser) {
        if (cfg.accountSecurity.requireMfaOAuth && !oauthUser.mfa_enabled) {
            riskScore += w.noMfa || 15;
            reasons.push('Cuenta sin MFA/2FA activo (verificado vía OAuth2).');
        }
        if (cfg.accountSecurity.blockDisposableEmail && oauthUser.email && isDisposableEmail(oauthUser.email)) {
            riskScore += w.disposableEmail || 35;
            reasons.push('Dominio de correo temporal/desechable detectado vía OAuth2.');
        }
    }

    // 3. Browser & Device Security (No invasivo)
    if (cfg.browserSecurity.honeypotEnabled && honeypotValue && String(honeypotValue).trim().length > 0) {
        riskScore += w.browserBotSignal || 60;
        reasons.push('Campo trampa (Honeypot) rellenado por posible bot.');
    }

    if (cfg.browserSecurity.automationChecksEnabled) {
        if (webdriverDetected) {
            riskScore += w.browserBotSignal || 60;
            reasons.push('Navegador automatizado detectado (`webdriver`).');
        }
        const minMs = Math.max(0.5, Number(cfg.browserSecurity.minSubmitSeconds) || 2) * 1000;
        if (typeof elapsedMs === 'number' && elapsedMs < minMs) {
            riskScore += Math.round((w.browserBotSignal || 60) * 0.6);
            reasons.push(`Envío demasiado rápido (${Math.round(elapsedMs)}ms).`);
        }
    }

    if (cfg.deviceSecurity.blockKnownHeadless && HEADLESS_UA_REGEX.test(userAgent || '')) {
        riskScore += w.deviceHeadlessSignal || 40;
        reasons.push('User-Agent corresponde a cliente headless o script.');
    }

    if (cfg.deviceSecurity.requireAcceptLanguage && !acceptLanguage) {
        riskScore += Math.round((w.deviceHeadlessSignal || 40) * 0.5);
        reasons.push('Cabecera HTTP `Accept-Language` ausente.');
    }

    // 4. Alternative Accounts (señales legítimas)
    const networkHash = ip ? hashNetworkIdentifier(ip) : null;
    const networkSubnetHash = ip ? hashNetworkSubnet(ip) : null;
    if (cfg.alternativeAccounts.enabled) {
        if (cfg.alternativeAccounts.checkNetworkHash && networkHash) {
            const exactMatch = store.networkHashes.find(
                (h) => h.hash === networkHash && h.userId !== member.id
            );
            if (exactMatch) {
                riskScore += w.altNetworkMatch || 45;
                reasons.push(
                    exactMatch.banned
                        ? `Coincidencia exacta de red con cuenta baneada (\`${exactMatch.userId}\`).`
                        : `Coincidencia exacta de red con otra cuenta conocida (\`${exactMatch.userId}\`).`
                );
            }
        }

        if (cfg.alternativeAccounts.checkNetworkHash && networkSubnetHash) {
            const subnetMatch = store.networkHashes.find(
                (h) => h.subnetHash === networkSubnetHash && h.userId !== member.id
            );
            if (subnetMatch && !reasons.some((reason) => reason.includes(subnetMatch.userId))) {
                riskScore += w.altSubnetMatch || 20;
                reasons.push(`Coincidencia de segmento de red con otra cuenta conocida (\`${subnetMatch.userId}\`).`);
            }
        }

        const recentBans = recentBansMap.get(guild.id) || [];
        const postBanMs = (cfg.alternativeAccounts.checkPostBanJoinWindowMinutes || 60) * 60_000;
        const recentBanHit = recentBans.find((b) => now - b.bannedAt <= postBanMs && b.userId !== member.id);

        if (recentBanHit && member.joinedTimestamp && member.joinedTimestamp >= recentBanHit.bannedAt) {
            riskScore += w.postBanJoin || 30;
            reasons.push(`Ingreso poco después del baneo de \`${recentBanHit.username}\`.`);
        }

        if (cfg.alternativeAccounts.checkNameSimilarity) {
            const threshold = Number(cfg.alternativeAccounts.nameSimilarityThreshold) || 0.8;
            const knownNames = [
                ...(store.recentNames || []).map((item) => ({
                    username: item.username,
                    userId: item.userId,
                })),
                ...recentBans.map((item) => ({
                    username: item.username,
                    userId: item.userId,
                })),
            ];
            const similarAccount = knownNames.find(
                (b) => b.userId !== member.id && computeNameSimilarity(member.user.username, b.username) >= threshold
            );
            if (similarAccount) {
                riskScore += w.altNameMatch || 25;
                reasons.push(`Nombre similar a otra cuenta conocida (\`${similarAccount.username}\` / \`${similarAccount.userId}\`).`);
            }
        }
    }

    // 5. Network Intelligence (solo si hay API key real)
    if (ip && (cfg.networkIntel.blockVpnProxy || cfg.networkIntel.geoblockMode !== 'disabled')) {
        const netIntel = await queryIpIntelligence(ip);
        if (netIntel.configured) {
            if (cfg.networkIntel.blockVpnProxy && netIntel.isVpnOrProxy) {
                riskScore += w.vpnProxy || 40;
                reasons.push('Uso de VPN / Proxy / Datacenter detectado.');
            }
            if (netIntel.countryCode && cfg.networkIntel.geoblockMode !== 'disabled') {
                const countries = (cfg.networkIntel.countries || []).map((c) => c.toUpperCase());
                const blockedByGeo =
                    (cfg.networkIntel.geoblockMode === 'blacklist' && countries.includes(netIntel.countryCode)) ||
                    (cfg.networkIntel.geoblockMode === 'whitelist' && !countries.includes(netIntel.countryCode));
                if (blockedByGeo) {
                    riskScore += w.geoBlocked || 50;
                    reasons.push(`País restringido por geobloqueo (${netIntel.countryCode}).`);
                }
            }
        }
    }

    // 6. Historial previo y Modo Raid activo
    if (attemptEntry.totalFails > 0) {
        riskScore += Math.min(30, attemptEntry.totalFails * (w.priorFailedAttempt || 15));
        reasons.push(`Intentos previos fallidos/rechazados (${attemptEntry.totalFails}).`);
    }

    if (isRaidModeActive(guild.id)) {
        riskScore += w.raidModeBonus || 20;
        reasons.push('Modo Anti-Raid activo en el servidor.');
    }

    riskScore = Math.max(0, Math.min(100, riskScore));

    let decision = 'approve';
    if (riskScore >= (cfg.riskEngine.blockThreshold || 75)) {
        decision = 'block';
    } else if (riskScore >= (cfg.riskEngine.reviewThreshold || 40)) {
        decision = 'review';
    }

    return {
        ok: true,
        decision,
        riskScore,
        reasons,
        networkHash,
        networkSubnetHash,
    };
}

async function applyVerificationDecision(guild, member, evalResult) {
    const store = getGuildVerificationStore(guild.id);
    const cfg = store.config;
    const { decision, riskScore, reasons, networkHash, networkSubnetHash } = evalResult;

    if (cfg.alternativeAccounts.checkNetworkHash) {
        if (networkHash) {
            store.networkHashes = store.networkHashes.filter((h) => h.userId !== member.id);
            store.networkHashes.push({
                hash: networkHash,
                subnetHash: networkSubnetHash || null,
                userId: member.id,
                banned: false,
                createdAt: Date.now(),
            });
        }
    }

    if (cfg.alternativeAccounts.checkNameSimilarity) {
        store.recentNames = (store.recentNames || []).filter((item) => item.userId !== member.id);
        store.recentNames.push({
            userId: member.id,
            username: member.user.username,
            timestamp: Date.now(),
        });
        store.recentNames = store.recentNames.slice(-200);
    }

    if (decision === 'approve') {
        const grantRes = await grantVerifiedRoles(guild, member.id, `Riesgo bajo (${riskScore}/100)`);
        if (!grantRes.ok) {
            return { ok: false, message: grantRes.error };
        }

        store.stats.totalApproved += 1;
        delete store.manualReviews[member.id];

        appendVerificationLog(guild.id, {
            userId: member.id,
            userTag: member.user.tag,
            outcome: 'approved',
            riskScore,
            reasons,
        });

        await sendVerificationAuditLog(guild, '✅ Verificación Aprobada', 0x57f287, [
            { name: '👤 Usuario', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
            { name: '📊 Riesgo', value: `\`${riskScore} / 100\``, inline: true },
            { name: '📝 Notas', value: reasons.join('\n') || 'Sin señales de riesgo.', inline: false },
        ]);

        return {
            ok: true,
            status: 'approved',
            message: '¡Verificación completada! Ya tienes acceso al servidor.',
        };
    }

    if (decision === 'review') {
        store.stats.totalManualReviews += 1;
        const reviewEntry = {
            userId: member.id,
            userTag: member.user.tag,
            riskScore,
            reasons: reasons.length > 0 ? reasons : ['Puntuación intermedia de riesgo.'],
            encryptedMeta: cfg.advanced.encryptStoredNotes
                ? encryptSensitiveText(`Joined: ${member.joinedTimestamp || 'N/A'}`)
                : null,
            createdAt: Date.now(),
        };
        store.manualReviews[member.id] = reviewEntry;

        appendVerificationLog(guild.id, {
            userId: member.id,
            userTag: member.user.tag,
            outcome: 'review',
            riskScore,
            reasons: reviewEntry.reasons,
        });

        await sendManualReviewNotification(guild, member, reviewEntry);

        return {
            ok: true,
            status: 'review',
            message: 'Tu verificación pasó a revisión manual por el Staff. Te avisaremos pronto.',
        };
    }

    // decision === 'block'
    store.stats.totalBlocked += 1;
    const attemptEntry = store.userAttempts[member.id] || { count: 1, windowStart: Date.now(), totalFails: 0 };
    attemptEntry.totalFails += 1;
    store.userAttempts[member.id] = attemptEntry;

    const sanction = cfg.verificationRules.sanctionAction || 'deny';
    const botMember = guild.members.me;

    if (sanction === 'kick' && botMember?.permissions.has(PermissionFlagsBits.KickMembers) && member.kickable) {
        await member.kick(`[Verificación Anti-Alt] Riesgo alto (${riskScore}/100)`).catch(() => null);
    } else if (sanction === 'ban' && botMember?.permissions.has(PermissionFlagsBits.BanMembers) && member.bannable) {
        await member.ban({ reason: `[Verificación Anti-Alt] Riesgo alto (${riskScore}/100)` }).catch(() => null);
    } else if (sanction === 'timeout' && botMember?.permissions.has(PermissionFlagsBits.ModerateMembers) && member.moderatable) {
        const ms = Math.max(1, Number(cfg.verificationRules.timeoutMinutes) || 60) * 60_000;
        await member.timeout(Math.min(28 * 86_400_000, ms), `[Verificación] Riesgo alto (${riskScore}/100)`).catch(() => null);
    }

    appendVerificationLog(guild.id, {
        userId: member.id,
        userTag: member.user.tag,
        outcome: 'blocked',
        riskScore,
        reasons,
    });

    await sendVerificationAuditLog(guild, '🔴 Verificación Bloqueada (Alto Riesgo)', 0xed4245, [
        { name: '👤 Usuario', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
        { name: '📊 Riesgo', value: `\`${riskScore} / 100\``, inline: true },
        { name: '⚡ Sanción', value: `\`${sanction}\``, inline: true },
        { name: '🚨 Motivos', value: reasons.join('\n') || 'Umbral de riesgo superado.', inline: false },
    ]);

    return {
        ok: true,
        status: 'blocked',
        message: 'No superaste los controles de seguridad de verificación.',
    };
}

module.exports = {
    getVerificationCapabilities,
    createVerifyToken,
    verifySignedToken,
    registerActiveSession,
    createSvgCaptchaChallenge,
    getSvgCaptchaById,
    verifySvgCaptchaAnswer,
    verifyTurnstileResponse,
    storeOAuthResult,
    getOAuthResult,
    recordRecentBanForAntiAlt,
    buildVerificationPanelPayload,
    assignUnverifiedRoleOnJoin,
    grantVerifiedRoles,
    sendVerificationAuditLog,
    evaluateVerificationSubmission,
    applyVerificationDecision,
};