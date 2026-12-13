const crypto = require('node:crypto');
const { PermissionFlagsBits } = require('discord.js');
const {
    getGuildVerificationStore,
    saveVerificationStore,
    appendVerificationLog,
} = require('./verificationStore');
const {
    getVerificationCapabilities,
    verifySignedToken,
    registerActiveSession,
    createSvgCaptchaChallenge,
    getSvgCaptchaById,
    verifySvgCaptchaAnswer,
    verifyTurnstileResponse,
    storeOAuthResult,
    getOAuthResult,
    buildVerificationPanelPayload,
    grantVerifiedRoles,
    sendVerificationAuditLog,
    evaluateVerificationSubmission,
    applyVerificationDecision,
} = require('./verificationEngine');

const csrfCookieMap = new Map();
const portalRateMap = new Map();

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function getClientIp(req) {
    const headerCandidates = [
        'cf-connecting-ip',
        'true-client-ip',
        'fly-client-ip',
        'x-real-ip',
    ];

    if (process.env.DASHBOARD_TRUST_PROXY === 'true') {
        for (const headerName of headerCandidates) {
            const value = req.headers[headerName];
            if (typeof value === 'string' && value.trim()) {
                return normalizeClientIp(value.split(',')[0].trim());
            }
        }
        const forwarded = req.headers['x-forwarded-for'];
        if (typeof forwarded === 'string' && forwarded.trim()) {
            return normalizeClientIp(forwarded.split(',')[0].trim());
        }
    }
    return normalizeClientIp(req.ip || req.socket?.remoteAddress || 'unknown');
}

function normalizeClientIp(ip) {
    let value = String(ip || '').trim().slice(0, 128);
    if (value.startsWith('::ffff:')) value = value.slice(7);
    if (value.includes('%')) value = value.slice(0, value.indexOf('%'));
    return value;
}

function checkPortalRateLimit(ip, maxPerMinute = 20) {
    const now = Date.now();
    if (portalRateMap.size > 500) {
        for (const [k, v] of portalRateMap.entries()) {
            if (now - v.start > 120_000) portalRateMap.delete(k);
        }
    }

    let entry = portalRateMap.get(ip);
    if (!entry || now - entry.start > 60_000) {
        entry = { start: now, count: 0 };
        portalRateMap.set(ip, entry);
    }
    entry.count += 1;
    return entry.count <= maxPerMinute;
}

function registerVerificationRoutes(app, client, requireAuth) {
    app.use('/verify', (req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data:; connect-src 'self'; frame-src https://challenges.cloudflare.com"
        );
        next();
    });
    // ============================================================
    // 1. PORTAL PÚBLICO DE VERIFICACIÓN (/verify)
    // ============================================================
    app.get('/verify', async (req, res) => {
        const ip = getClientIp(req);
        if (!checkPortalRateLimit(ip, 30)) {
            return res.status(429).send('Demasiadas solicitudes. Espera un minuto.');
        }

        const rawToken = String(req.query.token || '');
        const decoded = verifySignedToken(rawToken);

        if (!decoded || decoded.expired) {
            return res.status(400).send(`<!DOCTYPE html><html lang="es" data-theme="dark"><head><meta charset="UTF-8"><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css"><title>Enlace Expirado</title></head><body><main class="container" style="max-width:520px;margin-top:4rem;"><article><h3>⏳ Enlace de verificación inválido o expirado</h3><p>Regresa a Discord y vuelve a pulsar el botón <strong>VERIFICAR</strong> para generar un enlace nuevo.</p></article></main></body></html>`);
        }

        const guild = client.guilds.cache.get(decoded.guildId);
        if (!guild) return res.status(404).send('Servidor no disponible.');

        const store = getGuildVerificationStore(guild.id);
        const cfg = store.config;

        if (!cfg.enabled) {
            return res.status(403).send('El sistema de verificación está desactivado en este servidor.');
        }

        const sessionOk = registerActiveSession(
            guild.id,
            decoded.userId,
            decoded.nonce,
            cfg.deviceSecurity.maxConcurrentSessionsPerUser
        );
        if (!sessionOk) {
            return res.status(429).send('Tienes demasiadas pestañas de verificación activas al mismo tiempo. Cierra las anteriores e intenta de nuevo.');
        }

        const caps = getVerificationCapabilities();
        const oauthUser = getOAuthResult(decoded.nonce);
        const needsOAuthFirst = cfg.accountSecurity.useOAuth2 && caps.oauth2Ready && !oauthUser;

        // Generar CSRF token ligado al nonce
        const csrfToken = crypto.randomBytes(24).toString('hex');
        csrfCookieMap.set(decoded.nonce, { csrfToken, exp: Date.now() + 10 * 60_000 });
        if (csrfCookieMap.size > 500) {
            const now = Date.now();
            for (const [k, v] of csrfCookieMap.entries()) {
                if (now > v.exp) csrfCookieMap.delete(k);
            }
        }

        let captchaHtml = '';
        let challengeId = '';
        if (!needsOAuthFirst) {
            if (cfg.browserSecurity.captchaMode === 'turnstile' && caps.turnstileReady) {
                captchaHtml = `
                    <div class="cf-turnstile" data-sitekey="${escapeHtml(caps.turnstileSiteKey)}" data-theme="dark" style="margin: 1rem 0;"></div>
                    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
                `;
            } else if (cfg.browserSecurity.captchaMode !== 'off') {
                const svgCap = createSvgCaptchaChallenge();
                challengeId = svgCap.challengeId;
                captchaHtml = `
                    <div style="margin: 1rem 0;">
                        <img src="/verify/captcha/${challengeId}.svg" alt="CAPTCHA" style="border-radius:8px; border:1px solid #3f4147; display:block; margin-bottom:0.5rem;" />
                        <input type="text" id="captchaAnswer" placeholder="Escribe los 5 caracteres de la imagen" maxlength="10" required autocomplete="off" />
                    </div>
                `;
            }
        }

        const consentBlock = cfg.advanced.requireConsent
            ? `<label style="font-size:0.86rem; margin: 0.75rem 0;">
                   <input type="checkbox" id="consentCheck" required />
                   ${escapeHtml(cfg.advanced.consentText)}
               </label>`
            : '';

        const honeypotField = cfg.browserSecurity.honeypotEnabled
            ? `<div style="position:absolute;left:-9999px;opacity:0;height:0;overflow:hidden;" aria-hidden="true">
                   <label>Website<input type="text" id="hpField" name="website_hp" tabindex="-1" autocomplete="off" /></label>
               </div>`
            : '';

        const oauthSection = needsOAuthFirst
            ? `<a href="/verify/oauth/start?token=${encodeURIComponent(rawToken)}" role="button" style="width:100%; background:#5865f2; border:none;">🔗 Continuar con Discord OAuth2</a>`
            : `
                ${oauthUser ? `<p style="color:#57f287; font-size:0.9rem;">✅ Cuenta verificada por OAuth2: <strong>${escapeHtml(oauthUser.username)}</strong></p>` : ''}
                <form id="verifyForm">
                    ${honeypotField}
                    ${captchaHtml}
                    ${consentBlock}
                    <button type="submit" id="submitVerifyBtn">✅ Completar Verificación</button>
                </form>
                <div id="verifyResult" style="margin-top:1rem;"></div>
            `;

        res.send(`<!DOCTYPE html>
<html lang="es" data-theme="dark">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Verificación — ${escapeHtml(guild.name)}</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" />
    <style>
        body { background: radial-gradient(circle at 20% 20%, rgba(88,101,242,0.18), transparent 45%), #111218; min-height: 100vh; display:flex; align-items:center; justify-content:center; padding: 1.5rem; }
        .card { width: 100%; max-width: 500px; }
    </style>
</head>
<body>
    <main class="card">
        <article>
            <header>
                <h3 style="margin-bottom:0.2rem;">🛡️ Verificación de Seguridad — ${escapeHtml(guild.name)}</h3>
                <small>Sistema Anti-Alt y Protección de Nébula Oficial</small>
            </header>
            ${oauthSection}
        </article>
    </main>
    <script>
        const form = document.getElementById('verifyForm');
        if (form) {
            const openedAt = Date.now();
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const btn = document.getElementById('submitVerifyBtn');
                const resultBox = document.getElementById('verifyResult');
                btn.disabled = true;
                btn.textContent = 'Verificando...';

                const turnstileInput = document.querySelector('input[name="cf-turnstile-response"]');
                const payload = {
                    token: ${JSON.stringify(rawToken)},
                    csrfToken: ${JSON.stringify(csrfToken)},
                    challengeId: ${JSON.stringify(challengeId)},
                    captchaAnswer: document.getElementById('captchaAnswer')?.value || '',
                    turnstileToken: turnstileInput ? turnstileInput.value : '',
                    honeypot: document.getElementById('hpField')?.value || '',
                    consentAccepted: document.getElementById('consentCheck') ? document.getElementById('consentCheck').checked : true,
                    webdriver: Boolean(navigator.webdriver),
                    elapsedMs: Date.now() - openedAt
                };

                try {
                    const res = await fetch('/verify/submit', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                    const data = await res.json();
                    if (data.ok && data.status === 'approved') {
                        resultBox.innerHTML = '<div style="padding:1rem;border-radius:8px;background:rgba(35,165,90,0.18);border:1px solid #23a55a;color:#b7f5cf;">✅ ' + data.message + ' Puedes cerrar esta ventana y volver a Discord.</div>';
                        form.remove();
                    } else if (data.ok && data.status === 'review') {
                        resultBox.innerHTML = '<div style="padding:1rem;border-radius:8px;background:rgba(241,196,15,0.18);border:1px solid #f1c40f;color:#fceca6;">🟡 ' + data.message + '</div>';
                        form.remove();
                    } else {
                        resultBox.innerHTML = '<div style="padding:1rem;border-radius:8px;background:rgba(242,63,66,0.18);border:1px solid #f23f42;color:#f9bcbc;">❌ ' + (data.message || data.error || 'Error verificando.') + '</div>';
                        btn.disabled = false;
                        btn.textContent = '✅ Completar Verificación';
                    }
                } catch {
                    resultBox.innerHTML = '<div style="color:#f9bcbc;">❌ Error de red. Recarga la página.</div>';
                    btn.disabled = false;
                    btn.textContent = '✅ Completar Verificación';
                }
            });
        }
    </script>
</body>
</html>`);
    });

    app.get('/verify/captcha/:id.svg', (req, res) => {
        const challengeId = String(req.params.id || '');
        const item = getSvgCaptchaById(challengeId);
        if (!item) return res.status(404).send('Not found');

        const charsSvg = item.answer
            .split('')
            .map((ch, idx) => {
                const x = 22 + idx * 34;
                const y = 38 + (idx % 2 === 0 ? -3 : 4);
                const colors = ['#f2f3f5', '#7c5cff', '#00cec9', '#f1c40f', '#ff7675'];
                return `<text x="${x}" y="${y}" fill="${colors[idx % colors.length]}" font-family="monospace" font-size="26" font-weight="bold">${escapeHtml(ch)}</text>`;
            })
            .join('');

        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60" viewBox="0 0 200 60">
            <rect width="200" height="60" rx="8" fill="#181920"/>
            <line x1="10" y1="15" x2="190" y2="45" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
            <line x1="15" y1="48" x2="185" y2="14" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
            ${charsSvg}
        </svg>`;

        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'no-store');
        res.send(svg);
    });

    // OAuth2 Inicio y Callback
    app.get('/verify/oauth/start', (req, res) => {
        const rawToken = String(req.query.token || '');
        const decoded = verifySignedToken(rawToken);
        if (!decoded || decoded.expired) {
            return res.status(400).send('Enlace expirado. Vuelve a pulsar VERIFICAR en Discord.');
        }

        const caps = getVerificationCapabilities();
        if (!caps.oauth2Ready) {
            return res.status(503).send('Discord OAuth2 no está configurado en Entorno.');
        }

        const store = getGuildVerificationStore(decoded.guildId);
        const scope = store.config.accountSecurity.blockDisposableEmail ? 'identify email' : 'identify';

        const url = new URL('https://discord.com/api/oauth2/authorize');
        url.searchParams.set('client_id', process.env.CLIENT_ID);
        url.searchParams.set('redirect_uri', caps.oauthRedirectUri);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', scope);
        url.searchParams.set('state', rawToken);

        res.redirect(url.toString());
    });

    app.get('/verify/callback', async (req, res) => {
        const code = String(req.query.code || '');
        const stateToken = String(req.query.state || '');
        const decoded = verifySignedToken(stateToken);

        if (!code || !decoded || decoded.expired) {
            return res.status(400).send('Sesión OAuth2 expirada o inválida.');
        }

        const caps = getVerificationCapabilities();
        const clientSecret = process.env.DISCORD_CLIENT_SECRET || process.env.CLIENT_SECRET;
        if (!caps.oauth2Ready || !clientSecret) {
            return res.status(503).send('Falta DISCORD_CLIENT_SECRET.');
        }

        try {
            const body = new URLSearchParams({
                client_id: process.env.CLIENT_ID,
                client_secret: clientSecret,
                grant_type: 'authorization_code',
                code,
                redirect_uri: caps.oauthRedirectUri,
            });

            const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body,
            });
            const tokenJson = await tokenRes.json();
            if (!tokenJson.access_token) {
                return res.status(400).send('No se pudo validar el código OAuth2 con Discord.');
            }

            const userRes = await fetch('https://discord.com/api/users/@me', {
                headers: { Authorization: `Bearer ${tokenJson.access_token}` },
            });
            const oauthUser = await userRes.json();

            if (!oauthUser || oauthUser.id !== decoded.userId) {
                return res.status(403).send('La cuenta de Discord autenticada en el navegador no coincide con la cuenta que abrió el enlace en Discord.');
            }

            storeOAuthResult(decoded.nonce, {
                id: oauthUser.id,
                username: oauthUser.username,
                mfa_enabled: Boolean(oauthUser.mfa_enabled),
                email: oauthUser.email || null,
                verified: Boolean(oauthUser.verified),
            });

            res.redirect(`/verify?token=${encodeURIComponent(stateToken)}&oauth=ok`);
        } catch (err) {
            console.error('❌ Error en /verify/callback:', err);
            res.status(500).send('Error interno procesando Discord OAuth2.');
        }
    });

    // Envío del formulario web de verificación
    app.post('/verify/submit', async (req, res) => {
        const ip = getClientIp(req);
        if (!checkPortalRateLimit(ip, 15)) {
            return res.status(429).json({ ok: false, error: 'Demasiados intentos desde tu red. Espera un minuto.' });
        }

        const {
            token,
            csrfToken,
            challengeId,
            captchaAnswer,
            turnstileToken,
            honeypot,
            consentAccepted,
            webdriver,
            elapsedMs,
        } = req.body || {};

        const decoded = verifySignedToken(token);
        if (!decoded || decoded.expired) {
            return res.status(400).json({ ok: false, error: 'Enlace expirado. Solicita uno nuevo en Discord.' });
        }

        const guild = client.guilds.cache.get(decoded.guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no disponible.' });

        const store = getGuildVerificationStore(guild.id);
        const cfg = store.config;

        if (!cfg.enabled) {
            return res.status(403).json({ ok: false, error: 'La verificación está desactivada.' });
        }

        // Validación CSRF estricta
        if (cfg.browserSecurity.csrfStrict) {
            const csrfEntry = csrfCookieMap.get(decoded.nonce);
            if (!csrfEntry || Date.now() > csrfEntry.exp || csrfEntry.csrfToken !== csrfToken) {
                return res.status(403).json({ ok: false, error: 'Token CSRF inválido. Recarga la página.' });
            }
            csrfCookieMap.delete(decoded.nonce);
        }

        if (cfg.advanced.requireConsent && !consentAccepted) {
            return res.status(400).json({ ok: false, error: 'Debes aceptar el aviso de consentimiento para continuar.' });
        }

        // Validar CAPTCHA
        const caps = getVerificationCapabilities();
        if (cfg.browserSecurity.captchaMode === 'turnstile' && caps.turnstileReady) {
            const tsRes = await verifyTurnstileResponse(turnstileToken, ip);
            if (!tsRes.ok) return res.status(400).json({ ok: false, error: tsRes.reason });
        } else if (cfg.browserSecurity.captchaMode !== 'off') {
            const svgRes = verifySvgCaptchaAnswer(challengeId, captchaAnswer);
            if (!svgRes.ok) return res.status(400).json({ ok: false, error: svgRes.reason });
        }

        const member = await guild.members.fetch(decoded.userId).catch(() => null);
        if (!member) {
            return res.status(404).json({ ok: false, error: 'No te encuentras dentro del servidor.' });
        }

        const oauthUser = getOAuthResult(decoded.nonce);
        if (cfg.accountSecurity.useOAuth2 && caps.oauth2Ready && !oauthUser) {
            return res.status(400).json({ ok: false, error: 'Debes completar primero el inicio con Discord OAuth2.' });
        }

        const evalResult = await evaluateVerificationSubmission({
            guild,
            member,
            ip,
            userAgent: req.headers['user-agent'] || '',
            acceptLanguage: req.headers['accept-language'] || '',
            oauthUser,
            honeypotValue: honeypot,
            webdriverDetected: Boolean(webdriver),
            elapsedMs: Number(elapsedMs),
        });

        if (!evalResult.ok) {
            return res.status(429).json({ ok: false, error: evalResult.message });
        }

        const outcome = await applyVerificationDecision(guild, member, evalResult);
        return res.json(outcome);
    });

    // ============================================================
    // 2. API ADMINISTRATIVA PARA EL DASHBOARD (/api/verification/*)
    // ============================================================
    app.get('/api/verification/state', requireAuth, (req, res) => {
        const { guildId } = req.query;
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        const store = getGuildVerificationStore(guildId);
        const caps = getVerificationCapabilities();

        res.json({
            ok: true,
            capabilities: caps,
            config: store.config,
            stats: store.stats,
            networkHashCount: (store.networkHashes || []).length,
            recentNameCount: (store.recentNames || []).length,
            whitelist: store.whitelist,
            blacklist: store.blacklist,
            manualReviews: Object.values(store.manualReviews || {}),
            logs: (store.logs || []).slice(0, 60),
        });
    });

    app.post('/api/verification/config', requireAuth, (req, res) => {
        const { guildId, config } = req.body || {};
        if (!client.guilds.cache.has(guildId) || !config) {
            return res.status(400).json({ ok: false, error: 'Datos inválidos.' });
        }

        const store = getGuildVerificationStore(guildId);
        const c = store.config;

        c.enabled = Boolean(config.enabled);
        c.verificationChannelId = config.verificationChannelId || null;
        c.unverifiedRoleId = config.unverifiedRoleId || null;
        c.verifiedRoleId = config.verifiedRoleId || null;
        c.logsChannelId = config.logsChannelId || null;
        c.reviewChannelId = config.reviewChannelId || null;

        if (config.panelEmbed) {
            c.panelEmbed.title = String(config.panelEmbed.title || 'VERIFICACIÓN REQUERIDA').slice(0, 256);
            c.panelEmbed.description = String(config.panelEmbed.description || '').slice(0, 3500);
            c.panelEmbed.thumbnailUrl = config.panelEmbed.thumbnailUrl || null;
            c.panelEmbed.imageUrl = config.panelEmbed.imageUrl || null;
            c.panelEmbed.footerText = String(config.panelEmbed.footerText || '').slice(0, 200);
            c.panelEmbed.buttonLabel = String(config.panelEmbed.buttonLabel || 'VERIFICAR').slice(0, 80);
            const hex = String(config.panelEmbed.color || '').match(/^#?([0-9a-f]{6})$/i);
            if (hex) c.panelEmbed.color = Number.parseInt(hex[1], 16);
        }

        if (config.accountSecurity) {
            c.accountSecurity.minAccountAgeDays = Math.max(0, Math.min(365, Number(config.accountSecurity.minAccountAgeDays) || 0));
            c.accountSecurity.requireAvatar = Boolean(config.accountSecurity.requireAvatar);
            c.accountSecurity.requireMfaOAuth = Boolean(config.accountSecurity.requireMfaOAuth);
            c.accountSecurity.blockDisposableEmail = Boolean(config.accountSecurity.blockDisposableEmail);
            c.accountSecurity.useOAuth2 = Boolean(config.accountSecurity.useOAuth2);
        }

        if (config.alternativeAccounts) {
            c.alternativeAccounts.enabled = Boolean(config.alternativeAccounts.enabled);
            c.alternativeAccounts.checkNetworkHash = Boolean(config.alternativeAccounts.checkNetworkHash);
            c.alternativeAccounts.checkNameSimilarity = Boolean(config.alternativeAccounts.checkNameSimilarity);
            c.alternativeAccounts.nameSimilarityThreshold = Math.max(0.5, Math.min(0.99, Number(config.alternativeAccounts.nameSimilarityThreshold) || 0.8));
            c.alternativeAccounts.checkPostBanJoinWindowMinutes = Math.max(5, Math.min(1440, Number(config.alternativeAccounts.checkPostBanJoinWindowMinutes) || 60));
            c.alternativeAccounts.networkHashRetentionHours = Math.max(1, Math.min(720, Number(config.alternativeAccounts.networkHashRetentionHours) || 72));
        }

        if (config.networkIntel) {
            c.networkIntel.blockVpnProxy = Boolean(config.networkIntel.blockVpnProxy);
            if (['disabled', 'blacklist', 'whitelist'].includes(config.networkIntel.geoblockMode)) {
                c.networkIntel.geoblockMode = config.networkIntel.geoblockMode;
            }
            if (typeof config.networkIntel.countriesText === 'string') {
                c.networkIntel.countries = config.networkIntel.countriesText
                    .split(',')
                    .map((s) => s.trim().toUpperCase())
                    .filter((s) => /^[A-Z]{2}$/.test(s));
            }
        }

        if (config.browserSecurity) {
            if (['svg', 'turnstile', 'off'].includes(config.browserSecurity.captchaMode)) {
                c.browserSecurity.captchaMode = config.browserSecurity.captchaMode;
            }
            c.browserSecurity.honeypotEnabled = Boolean(config.browserSecurity.honeypotEnabled);
            c.browserSecurity.automationChecksEnabled = Boolean(config.browserSecurity.automationChecksEnabled);
            c.browserSecurity.minSubmitSeconds = Math.max(0, Math.min(30, Number(config.browserSecurity.minSubmitSeconds) || 2));
            c.browserSecurity.csrfStrict = Boolean(config.browserSecurity.csrfStrict);
        }

        if (config.deviceSecurity) {
            c.deviceSecurity.blockKnownHeadless = Boolean(config.deviceSecurity.blockKnownHeadless);
            c.deviceSecurity.requireAcceptLanguage = Boolean(config.deviceSecurity.requireAcceptLanguage);
            c.deviceSecurity.maxConcurrentSessionsPerUser = Math.max(1, Math.min(10, Number(config.deviceSecurity.maxConcurrentSessionsPerUser) || 2));
        }

        if (config.verificationRules) {
            c.verificationRules.maxAttemptsPerWindow = Math.max(1, Math.min(20, Number(config.verificationRules.maxAttemptsPerWindow) || 3));
            c.verificationRules.attemptWindowMinutes = Math.max(1, Math.min(120, Number(config.verificationRules.attemptWindowMinutes) || 15));
            c.verificationRules.linkExpiryMinutes = Math.max(1, Math.min(30, Number(config.verificationRules.linkExpiryMinutes) || 5));
            if (['deny', 'kick', 'timeout', 'ban'].includes(config.verificationRules.sanctionAction)) {
                c.verificationRules.sanctionAction = config.verificationRules.sanctionAction;
            }
            c.verificationRules.timeoutMinutes = Math.max(1, Math.min(40320, Number(config.verificationRules.timeoutMinutes) || 60));
            c.verificationRules.deferWelcomeAutorole = Boolean(config.verificationRules.deferWelcomeAutorole);
        }

        if (config.riskEngine) {
            c.riskEngine.reviewThreshold = Math.max(10, Math.min(95, Number(config.riskEngine.reviewThreshold) || 40));
            c.riskEngine.blockThreshold = Math.max(c.riskEngine.reviewThreshold + 5, Math.min(100, Number(config.riskEngine.blockThreshold) || 75));
            if (config.riskEngine.weights) {
                for (const key of Object.keys(c.riskEngine.weights)) {
                    if (typeof config.riskEngine.weights[key] !== 'undefined') {
                        c.riskEngine.weights[key] = Math.max(0, Math.min(100, Number(config.riskEngine.weights[key]) || 0));
                    }
                }
            }
        }

        if (config.advanced) {
            c.advanced.requireConsent = Boolean(config.advanced.requireConsent);
            if (config.advanced.consentText) {
                c.advanced.consentText = String(config.advanced.consentText).slice(0, 600);
            }
            c.advanced.logRetentionDays = Math.max(1, Math.min(365, Number(config.advanced.logRetentionDays) || 30));
            c.advanced.maxLogsStored = Math.max(50, Math.min(1000, Number(config.advanced.maxLogsStored) || 400));
            c.advanced.encryptStoredNotes = Boolean(config.advanced.encryptStoredNotes);
        }

        saveVerificationStore(guildId);
        res.json({ ok: true });
    });

    app.post('/api/verification/list', requireAuth, (req, res) => {
        const { guildId, listType, action, userId } = req.body || {};
        if (!client.guilds.cache.has(guildId)) {
            return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });
        }

        const cleanId = String(userId || '').replace(/\D/g, '');
        if (!cleanId) return res.status(400).json({ ok: false, error: 'ID de usuario inválida.' });

        const store = getGuildVerificationStore(guildId);
        const arr = listType === 'blacklist' ? store.blacklist : store.whitelist;

        if (action === 'remove') {
            const idx = arr.indexOf(cleanId);
            if (idx !== -1) arr.splice(idx, 1);
        } else if (!arr.includes(cleanId)) {
            arr.push(cleanId);
        }

        saveVerificationStore(guildId);
        res.json({ ok: true });
    });

    app.post('/api/verification/review', requireAuth, async (req, res) => {
        const { guildId, userId, action } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const store = getGuildVerificationStore(guildId);
        const review = store.manualReviews[userId];
        if (!review) return res.status(404).json({ ok: false, error: 'Revisión no encontrada.' });

        const member = await guild.members.fetch(userId).catch(() => null);

        if (action === 'approve') {
            if (member) {
                await grantVerifiedRoles(guild, userId, 'Aprobada manualmente desde Panel Web');
            }
            store.stats.totalManualApproved += 1;
            delete store.manualReviews[userId];
            appendVerificationLog(guildId, {
                userId,
                userTag: review.userTag,
                outcome: 'manual_approved',
                riskScore: review.riskScore,
                reasons: ['Aprobada manualmente desde el Panel Web.'],
            });
            await sendVerificationAuditLog(guild, '✅ Revisión Manual Aprobada', 0x57f287, [
                { name: '👤 Usuario', value: `${review.userTag} (\`${userId}\`)`, inline: true },
                { name: '🛡️ Revisado por', value: 'Panel Web Privado', inline: true },
            ]);
        } else {
            if (action === 'kick' && member?.kickable) {
                await member.kick('[Verificación] Rechazada en revisión manual').catch(() => null);
            } else if (action === 'ban' && member?.bannable) {
                await member.ban({ reason: '[Verificación] Rechazada en revisión manual' }).catch(() => null);
            }
            store.stats.totalBlocked += 1;
            delete store.manualReviews[userId];
            appendVerificationLog(guildId, {
                userId,
                userTag: review.userTag,
                outcome: 'manual_rejected',
                riskScore: review.riskScore,
                reasons: [`Rechazada manualmente (${action}).`],
            });
        }

        saveVerificationStore(guildId);
        res.json({ ok: true });
    });

    app.post('/api/verification/send-panel', requireAuth, async (req, res) => {
        const { guildId, channelId } = req.body || {};
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(404).json({ ok: false, error: 'Servidor no encontrado.' });

        const store = getGuildVerificationStore(guildId);
        const destId = channelId || store.config.verificationChannelId;
        if (!destId) return res.status(400).json({ ok: false, error: 'Elige un canal para enviar el panel.' });

        const ch = await guild.channels.fetch(destId).catch(() => null);
        if (!ch || !ch.isTextBased()) return res.status(404).json({ ok: false, error: 'Canal no encontrado.' });

        const perms = ch.permissionsFor(guild.members.me);
        if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
            return res.status(403).json({ ok: false, error: 'Sin permisos suficientes en ese canal.' });
        }

        const payload = buildVerificationPanelPayload(guild, store);
        await ch.send(payload);
        res.json({ ok: true });
    });
}

module.exports = {
    registerVerificationRoutes,
};