(() => {
    const SECTIONS = [
        { key: 'salas_sala', categoryKey: 'salas', label: '🎙️ Salas (Interno)' },
        { key: 'salas_general', categoryKey: 'salas', label: '🎛️ Salas (Panel General)' },
        { key: 'xp_rank', categoryKey: 'xp', label: '🛸 Perfil /rank y /level' },
        { key: 'xp_top', categoryKey: 'xp', label: '🌌 Ranking /top' },
        { key: 'tickets', categoryKey: 'tickets', label: '🎫 Tickets y Postulaciones' },
        { key: 'comunidad', categoryKey: 'comunidad', label: '💡 Sugerencias y Bienvenida' },
        { key: 'moderacion', categoryKey: 'moderacion', label: '⚖️ Sanciones y DMs' },
        { key: 'inteligencia', categoryKey: 'inteligencia', label: '🌟 Logros e Historia' },
    ];

    const state = {
        activeSection: 'salas_sala',
        slots: [],
        slotMap: new Map(),
        customEmojis: {},
        guildEmojis: [],
        ticketPreview: null,
        editingKey: null,
        loadedGuildId: null,
        alertTimer: null,
    };

    const sectionTabsEl = document.getElementById('emojiSectionTabs');
    const stageEl = document.getElementById('emojiVisualStage');
    const statsSubEl = document.getElementById('emojiStatsSubtitle');
    const pickerDialog = document.getElementById('emojiPickerDialog');
    const epTitle = document.getElementById('epTitle');
    const epSubtitle = document.getElementById('epSubtitle');
    const epSearch = document.getElementById('epSearchInput');
    const epGrid = document.getElementById('epGuildGrid');
    const epManualInput = document.getElementById('epManualInput');

    if (!sectionTabsEl || !stageEl || !pickerDialog) return;

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function getActiveGuildId() {
        return document.getElementById('guildSelect')?.value || '';
    }

    function showToast(type, message) {
        const dashAlert = document.getElementById('dashAlert');
        if (!dashAlert) return;
        if (state.alertTimer) clearTimeout(state.alertTimer);

        dashAlert.textContent = message;
        dashAlert.className = `alert-box ${type === 'ok' ? 'alert-ok' : 'alert-err'}`;
        state.alertTimer = setTimeout(() => {
            dashAlert.classList.add('hidden');
            state.alertTimer = null;
        }, 4200);
    }

    async function emojiApi(url, method = 'GET', body = null) {
        const opts = { method, headers: {} };
        if (body !== null) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        const res = await fetch(url, opts);
        const data = await res.json();
        if (!res.ok || !data.ok) {
            throw new Error(data.error || 'Error procesando emojis.');
        }
        return data;
    }

    function renderEmojiContent(raw) {
        const match = String(raw || '').match(/^<(a?):([a-zA-Z0-9_]{2,32}):(\d{15,22})>$/);
        if (match) {
            const [, anim, name, id] = match;
            const ext = anim ? 'gif' : 'webp';
            const url = `https://cdn.discordapp.com/emojis/${id}.${ext}?size=64&quality=lossless`;
            return `<img class="dc-emoji-img" src="${url}" alt=":${escHtml(name)}:" />`;
        }
        return escHtml(raw);
    }

    function formatDiscordText(rawText) {
        const normalized = String(rawText || '').replace(/\\n/g, '\n');
        const lines = normalized.split('\n');

        return lines
            .map((line) => {
                let safe = escHtml(line)
                    .replace(/\{user\}/gi, '<strong>@Usuario</strong>')
                    .replace(/&lt;(a?):([a-zA-Z0-9_]{2,32}):(\d{15,22})&gt;/g, (_, anim, name, id) => {
                        const ext = anim ? 'gif' : 'webp';
                        return `<img class="dc-emoji-img" src="https://cdn.discordapp.com/emojis/${id}.${ext}?size=64&quality=lossless" alt=":${name}:" />`;
                    })
                    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
                    .replace(/\*([^*]+)\*/g, '<em>$1</em>');

                if (/^###\s+/.test(safe)) {
                    return `<div style="font-size:0.95rem;font-weight:700;color:#f2f3f5;margin:0.25rem 0 0.1rem;">${safe.replace(/^###\s+/, '')}</div>`;
                }
                if (/^##\s+/.test(safe)) {
                    return `<div style="font-size:1.03rem;font-weight:700;color:#f2f3f5;margin:0.3rem 0 0.12rem;">${safe.replace(/^##\s+/, '')}</div>`;
                }
                if (/^#\s+/.test(safe)) {
                    return `<div style="font-size:1.12rem;font-weight:800;color:#f2f3f5;margin:0.3rem 0 0.15rem;">${safe.replace(/^#\s+/, '')}</div>`;
                }
                return safe === '' ? '<div style="height:0.45rem;"></div>' : `<div>${safe}</div>`;
            })
            .join('');
    }

    function chip(slotKey) {
        const meta = state.slotMap.get(slotKey);
        const isCustom = Object.prototype.hasOwnProperty.call(state.customEmojis, slotKey);
        const raw = isCustom ? state.customEmojis[slotKey] : (meta?.defaultEmoji || '✨');
        const label = meta ? meta.label : slotKey;
        const customClass = isCustom ? ' is-custom' : '';

        return (
            `<button type="button" class="emoji-slot-chip${customClass}" ` +
            `data-emoji-slot="${escHtml(slotKey)}" ` +
            `title="Clic para cambiar: ${escHtml(label)}">${renderEmojiContent(raw)}</button>`
        );
    }

    function catChip(cat) {
        const raw = cat.emoji || '🎫';
        const isCustom = /^<a?:/.test(raw);
        const customClass = isCustom ? ' is-custom' : '';
        return (
            `<button type="button" class="emoji-slot-chip${customClass}" ` +
            `data-emoji-slot="tk_cat:${escHtml(cat.key)}" ` +
            `title="Clic para cambiar emoji de categoría: ${escHtml(cat.label)}">${renderEmojiContent(raw)}</button>`
        );
    }

    function botHeader(timeText = 'hoy a las 14:30') {
        return (
            `<div class="dc-author-line">` +
            `<span class="dc-bot-name">Nébula Oficial</span>` +
            `<span class="dc-app-tag">APP</span>` +
            `<span class="dc-time">${escHtml(timeText)}</span>` +
            `</div>`
        );
    }

    function dcMsg(contentHtml, bodyHtml) {
        const avatarSrc = document.getElementById('botAvatar')?.src || 'https://cdn.discordapp.com/embed/avatars/0.png';
        return (
            `<div class="dc-msg-row">` +
            `<img class="dc-avatar" src="${escHtml(avatarSrc)}" alt="Bot" />` +
            `<div class="dc-msg-body">` +
            botHeader() +
            (contentHtml ? `<div class="dc-content-text">${contentHtml}</div>` : '') +
            bodyHtml +
            `</div></div>`
        );
    }

    function renderTicketsSection() {
        const tp = state.ticketPreview || {
            panelTitle: '🎫 Centro de Soporte — Nébula Eterna',
            panelDescription: 'Selecciona una categoría para abrir un ticket privado.',
            categories: [],
        };

        const rawTitle = tp.panelTitle || '🎫 Centro de Soporte — Nébula Eterna';
        const panelTitleHtml = rawTitle.startsWith('🎫 ')
            ? `${chip('tk.ticket')} ${escHtml(rawTitle.slice(3))}`
            : formatDiscordText(rawTitle);

        const catMenuHtml = tp.categories.length > 0
            ? tp.categories.map((c) => (
                `<span class="dc-select-opt">${catChip(c)} ${escHtml(c.label)}</span>`
            )).join('')
            : '<small>Sin categorías configuradas.</small>';

        let html = dcMsg(
            '',
            `<div class="dc-embed" style="border-left-color:#5865f2;">` +
            `<div class="dc-embed-title">${panelTitleHtml}</div>` +
            `<div class="dc-embed-desc">${formatDiscordText(tp.panelDescription)}</div>` +
            `<div class="dc-embed-footer">Nébula Eterna • Atención Privada</div>` +
            `</div>` +
            `<div class="dc-components">` +
            `<div class="dc-select-preview">Menú de categorías del panel (clic en un emoji para editar el de esa categoría):</div>` +
            `<div class="dc-select-options">${catMenuHtml}</div>` +
            `</div>`
        );

        for (const cat of tp.categories) {
            const welcomeText = cat.welcomeMessage || `Hola {user}, has abierto un ticket en **${cat.label}**.`;
            html += dcMsg(
                `<strong>@Usuario</strong> <small style="color:#949ba4;">(Ticket interno: #🔴┆${escHtml(cat.key)}-usuario)</small>`,
                `<div class="dc-embed" style="border-left-color:#ed4245;">` +
                `<div class="dc-embed-title">${chip('tk.ticket')} Ticket — ${escHtml(cat.label)}</div>` +
                `<div class="dc-embed-desc">${formatDiscordText(welcomeText)}</div>` +
                `<div class="dc-fields">` +
                `<div class="dc-field"><div class="dc-field-name">${chip('tk.category')} Categoría</div><div class="dc-field-val">${catChip(cat)} ${escHtml(cat.label)}</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('tk.creator')} Creado por</div><div class="dc-field-val">Usuario#0001</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('tk.status')} Estado</div><div class="dc-field-val">${chip('tk.pending')} Pendiente / ${chip('tk.claimed')} En atención</div></div>` +
                `</div>` +
                `<div class="dc-embed-footer">Usa los botones de abajo para gestionar este ticket.</div>` +
                `</div>` +
                `<div class="dc-components"><div class="dc-btn-row">` +
                `<span class="dc-btn primary">${chip('tk.btn_claim')} Reclamar Ticket</span>` +
                `<span class="dc-btn danger">${chip('tk.btn_close')} Cerrar Ticket</span>` +
                `</div></div>`
            );
        }

        html += dcMsg(
            '',
            `<div class="dc-embed" style="border-left-color:#5865f2;">` +
            `<div class="dc-embed-title">${chip('app.interview')} Postulación Completada — Candidato</div>` +
            `<div class="dc-embed-desc">Entrevista de 14 preguntas lista para revisión del Staff.</div>` +
            `</div>` +
            `<div class="dc-components"><div class="dc-btn-row">` +
            `<span class="dc-btn primary">${chip('app.analyze')} Ver Análisis Privado</span>` +
            `<span class="dc-btn success">${chip('app.accept')} Aprobar Postulación</span>` +
            `<span class="dc-btn danger">${chip('app.reject')} Rechazar Postulación</span>` +
            `</div></div>`
        );

        return html;
    }

    function renderSectionPreview(sectionKey) {
        if (sectionKey === 'salas_sala') {
            return dcMsg(
                `${chip('vr.panel_title')} <strong>@Fabricio</strong>, tu sala temporal ha sido creada correctamente. Puedes configurarla <strong>aquí mismo</strong> usando los controles de abajo.`,
                `<div class="dc-embed" style="border-left-color:#5865f2;">` +
                `<div class="dc-embed-title">${chip('vr.panel_title')} Panel de Sala Temporal — Nébula Eterna</div>` +
                `<div class="dc-embed-desc">` +
                `Esta sala privada se <strong>eliminará automáticamente</strong> cuando todos salgan.<br>` +
                `${chip('vr.bonus')} <strong>Bonus de Sala Llena:</strong> Con <strong>5+ usuarios activos</strong>, todos ganan <strong>+25 % XP</strong>.` +
                `</div>` +
                `<div class="dc-fields">` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.owner')} Dueño</div><div class="dc-field-val">@Fabricio</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.theme')} Temática</div><div class="dc-field-val">${chip('vr.theme_charla')} Charla</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.lock_state')} Estado</div><div class="dc-field-val">${chip('vr.open_dot')} Abierta / ${chip('vr.closed_dot')} Cerrada</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.limit')} Límite</div><div class="dc-field-val"><code>Ilimitado</code></div></div>` +
                `</div>` +
                `<div class="dc-embed-footer">Solo el dueño de la sala (o Admins) puede usar estos controles.</div>` +
                `</div>` +
                `<div class="dc-components">` +
                `<div class="dc-btn-row">` +
                `<span class="dc-btn danger">${chip('vr.btn_lock')} Cerrar Sala</span>` +
                `<span class="dc-btn success">${chip('vr.btn_unlock')} Abrir Sala</span>` +
                `<span class="dc-btn primary">${chip('vr.btn_rename')} Renombrar</span>` +
                `<span class="dc-btn secondary">${chip('vr.limit')} Límite</span>` +
                `<span class="dc-btn secondary">${chip('vr.btn_kick')} Expulsar</span>` +
                `<span class="dc-btn secondary">${chip('vr.btn_permit')} Permitir</span>` +
                `</div>` +
                `<div class="dc-select-preview">Menú de Temáticas:</div>` +
                `<div class="dc-select-options">` +
                `<span class="dc-select-opt">${chip('vr.theme_charla')} Charla</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_gaming')} Gaming</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_estudio')} Estudio</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_musica')} Música</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_cine')} Cine / Streams</span>` +
                `</div>` +
                `</div>`
            );
        }

        if (sectionKey === 'salas_general') {
            return dcMsg(
                '',
                `<div class="dc-embed" style="border-left-color:#5865f2;">` +
                `<div class="dc-embed-title">${chip('vr.general_title')} Panel General de Salas Temporales — Nébula Eterna</div>` +
                `<div class="dc-embed-desc">` +
                `Conéctate a <strong>#➕┆Crear Sala</strong> para crear tu sala privada y configúrala desde aquí.<br><br>` +
                `<strong>Control Inteligente:</strong> Cada botón detecta la sala donde estás conectado y aplica los cambios únicamente a tu sala.<br>` +
                `${chip('vr.bonus')} <strong>Bonus de Sala Llena:</strong> Con <strong>5+ usuarios activos</strong>, todos ganan <strong>+25 % XP</strong>.` +
                `</div>` +
                `<div class="dc-fields">` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.btn_toggle')} Abrir / Cerrar</div><div class="dc-field-val">Bloquea o abre la entrada a tu sala</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.btn_rename')} Renombrar / ${chip('vr.limit')} Límite</div><div class="dc-field-val">Cambia el nombre o máximo de personas</div></div>` +
                `<div class="dc-field"><div class="dc-field-name">${chip('vr.btn_kick')} Expulsar / ${chip('vr.btn_permit')} Permitir</div><div class="dc-field-val">Gestiona quién puede entrar a tu sala</div></div>` +
                `</div>` +
                `<div class="dc-embed-footer">Solo afecta la sala donde estás conectado • Exclusivo para el dueño o Admins</div>` +
                `</div>` +
                `<div class="dc-components">` +
                `<div class="dc-btn-row">` +
                `<span class="dc-btn primary">${chip('vr.btn_toggle')} Abrir / Cerrar</span>` +
                `<span class="dc-btn secondary">${chip('vr.btn_rename')} Renombrar</span>` +
                `<span class="dc-btn secondary">${chip('vr.limit')} Límite</span>` +
                `<span class="dc-btn danger">${chip('vr.btn_kick')} Expulsar</span>` +
                `<span class="dc-btn success">${chip('vr.btn_permit')} Permitir</span>` +
                `</div>` +
                `<div class="dc-select-options">` +
                `<span class="dc-select-opt">${chip('vr.theme_charla')} Charla</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_gaming')} Gaming</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_estudio')} Estudio</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_musica')} Música</span>` +
                `<span class="dc-select-opt">${chip('vr.theme_cine')} Cine / Streams</span>` +
                `</div>` +
                `</div>`
            );
        }

        if (sectionKey === 'xp_rank') {
            return (
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#9b59b6;">` +
                    `<div class="dc-embed-title">${chip('xp.rank_title')} Fabricio <small style="color:#949ba4;font-weight:400;">(/rank)</small></div>` +
                    `<div class="dc-embed-desc"><strong>Usuario:</strong> <code>@fabricio</code><br><strong>Rango Cósmico:</strong> <code>Navegante de Nebulosa</code></div>` +
                    `<div class="dc-fields">` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.level')} Nivel Actual</div><div class="dc-field-val"><code>Nivel 18</code></div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.rank_pos')} Posición Global</div><div class="dc-field-val"><code>#3 / 214</code></div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.activity')} Actividad</div><div class="dc-field-val">${chip('xp.messages')} <code>1.240</code> msgs | ${chip('xp.voice')} <code>14h 20m</code></div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('xp.bolt')} Experiencia</div><div class="dc-field-val"><strong>Nivel:</strong> <code>640 / 1.150 XP</code><br><strong>Total:</strong> <code>18.420 XP</code></div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('xp.activity')} Progreso Galáctico (56%)</div><div class="dc-field-val"><code>▰▰▰▰▰▰▰▰▱▱▱▱▱▱▱</code></div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.joined')} Ingreso</div><div class="dc-field-val">hace 4 meses</div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.multiplier')} Multiplicador</div><div class="dc-field-val"><code>x1.5</code></div></div>` +
                    `</div>` +
                    `<div class="dc-embed-footer">Nébula Eterna • Sistema de Progresión Cósmica</div>` +
                    `</div>`
                ) +
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#00cec9;">` +
                    `<div class="dc-embed-title">${chip('xp.level')} Nivel Estelar de Fabricio <small style="color:#949ba4;font-weight:400;">(/level ver)</small></div>` +
                    `<div class="dc-fields">` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.level')} Nivel</div><div class="dc-field-val"><code>Nivel 18</code></div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.rank_title')} Rango</div><div class="dc-field-val">Navegante de Nebulosa</div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('xp.activity')} Progreso hacia Nivel 19 (56%)</div><div class="dc-field-val"><code>▰▰▰▰▰▰▰▰▱▱▱▱▱▱</code><br><code>640 / 1.150 XP</code></div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('xp.reward')} Próxima Recompensa</div><div class="dc-field-val">Nivel <strong>20</strong> → <strong>@Comandante</strong></div></div>` +
                    `</div>` +
                    `<div class="dc-embed-footer">Nébula Eterna • Usa /level tabla para ver la XP de cada nivel</div>` +
                    `</div>`
                ) +
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#5865f2;">` +
                    `<div class="dc-embed-title">${chip('xp.table')} Tabla de Experiencia por Niveles — Nébula Eterna <small style="color:#949ba4;font-weight:400;">(/level tabla)</small></div>` +
                    `<div class="dc-embed-desc">` +
                    `<strong>Nivel 19</strong> — Tramo: <code>+1.200 XP</code> | Total: <code>19.620 XP</code><br>` +
                    `<strong>Nivel 20</strong> — Tramo: <code>+1.300 XP</code> | Total: <code>20.920 XP</code> • ${chip('xp.reward')} <strong>@Comandante</strong>` +
                    `</div>` +
                    `<div class="dc-embed-footer">Nébula Eterna • Niveles 16-30 • Página 2 de 34</div>` +
                    `</div>`
                ) +
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#f1c40f;">` +
                    `<div class="dc-embed-title">${chip('xp.reward')} ¡Nueva Recompensa de Rol Desbloqueada! — Nébula Eterna</div>` +
                    `<div class="dc-embed-desc">¡Felicidades <strong>@Fabricio</strong>! Alcanzaste el <strong>Nivel 20</strong> y obtuviste el rol <strong>@Comandante</strong>.</div>` +
                    `</div>`
                )
            );
        }

        if (sectionKey === 'xp_top') {
            return dcMsg(
                '',
                `<div class="dc-embed" style="border-left-color:#5865f2;">` +
                `<div class="dc-embed-title">${chip('xp.lb_global')} Clasificación Global de XP — Nébula Eterna</div>` +
                `<div class="dc-embed-desc">` +
                `${chip('xp.medal_1')} <strong>@Usuario1</strong> — Nivel <strong>34</strong> • <code>52.100 XP</code><br>` +
                `${chip('xp.medal_2')} <strong>@Usuario2</strong> — Nivel <strong>29</strong> • <code>41.800 XP</code><br>` +
                `${chip('xp.medal_3')} <strong>@Usuario3</strong> — Nivel <strong>25</strong> • <code>33.450 XP</code><br>` +
                `<code>#4</code> <strong>@Usuario4</strong> — Nivel <strong>21</strong> • <code>24.900 XP</code>` +
                `</div>` +
                `<div class="dc-embed-footer">Nébula Eterna • Página 1 de 12 • 120 usuario(s) clasificados</div>` +
                `</div>` +
                `<div class="dc-components">` +
                `<div class="dc-select-preview">Selector de tipo de ranking (/top y /leaderboard):</div>` +
                `<div class="dc-select-options">` +
                `<span class="dc-select-opt">${chip('xp.lb_global')} Global (XP Total)</span>` +
                `<span class="dc-select-opt">${chip('xp.rank_title')} Por Niveles</span>` +
                `<span class="dc-select-opt">${chip('xp.lb_weekly')} Ranking Semanal</span>` +
                `<span class="dc-select-opt">${chip('xp.lb_monthly')} Ranking Mensual</span>` +
                `</div>` +
                `</div>`
            );
        }

        if (sectionKey === 'tickets') {
            return renderTicketsSection();
        }

        if (sectionKey === 'comunidad') {
            return (
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#f1c40f;">` +
                    `<div class="dc-embed-title">${chip('sug.title')} Sugerencia #14 — Nébula Eterna</div>` +
                    `<div class="dc-embed-desc">Añadir eventos nocturnos los viernes en las salas de voz temporales.</div>` +
                    `<div class="dc-fields">` +
                    `<div class="dc-field"><div class="dc-field-name">📌 Estado</div><div class="dc-field-val">${chip('sug.pending')} En revisión / ${chip('sug.approved')} Aprobada / ${chip('sug.rejected')} Rechazada / ${chip('sug.implemented')} Implementada</div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('tk.creator')} Autor</div><div class="dc-field-val">@Fabricio</div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('xp.activity')} Votación</div><div class="dc-field-val">${chip('sug.up')} <strong>18</strong> | ${chip('sug.down')} <strong>2</strong></div></div>` +
                    `</div>` +
                    `</div>` +
                    `<div class="dc-components"><div class="dc-btn-row">` +
                    `<span class="dc-btn success">${chip('sug.up')} A favor (18)</span>` +
                    `<span class="dc-btn danger">${chip('sug.down')} En contra (2)</span>` +
                    `</div></div>`
                ) +
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#5865f2;">` +
                    `<div class="dc-embed-title">${chip('com.welcome')} ¡Bienvenido/a a Nébula Eterna!</div>` +
                    `<div class="dc-embed-desc">` +
                    `Despedida por defecto: ${chip('com.goodbye')} <strong>Alguien abandonó Nébula Eterna</strong><br>` +
                    `Panel de Autorol por defecto: ${chip('com.autorol')} <strong>Notificaciones</strong>` +
                    `</div></div>`
                )
            );
        }

        if (sectionKey === 'moderacion') {
            return (
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#ed4245;">` +
                    `<div class="dc-embed-title">${chip('mod.dm_title')} Notificación de Moderación — Nébula Eterna</div>` +
                    `<div class="dc-embed-desc">Has recibido una sanción en el servidor <strong>Nébula Eterna</strong>.</div>` +
                    `<div class="dc-fields">` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('mod.sanction')} Sanción recibida</div><div class="dc-field-val">Baneo Permanente</div></div>` +
                    `<div class="dc-field"><div class="dc-field-name">${chip('mod.duration')} Duración</div><div class="dc-field-val">1 hora</div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('mod.reason')} Razón</div><div class="dc-field-val">Incumplimiento de normas.</div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('mod.link')} Formulario de Apelación</div><div class="dc-field-val">Si consideras que fue un error, puedes enviar tu apelación aquí:<br><span style="color:#00a8fc;">https://tu-formulario.netlify.app/</span></div></div>` +
                    `<div class="dc-field full"><div class="dc-field-name">${chip('mod.rejoin')} Regreso a Nébula Eterna</div><div class="dc-field-val">` +
                    `Si tu apelación es aceptada, podrás regresar a <strong>Nébula Eterna</strong> mediante este enlace:<br><span style="color:#00a8fc;">https://discord.gg/Zxrp2jskjY</span><br><br>` +
                    `${chip('mod.warn')} <strong>Aviso:</strong> Deberás estar pendiente y revisar este enlace constantemente.<br><br>` +
                    `${chip('mod.lock')} <strong>Importante:</strong> Solo podrás regresar cuando tu apelación haya sido aprobada.` +
                    `</div></div>` +
                    `</div>` +
                    `<div class="dc-embed-footer">ID del servidor: 1436570753083510948 • hoy a las 14:30</div>` +
                    `</div>` +
                    `<div class="dc-components"><div class="dc-btn-row">` +
                    `<span class="dc-btn secondary">${chip('mod.appeal')} Apelar Baneo 🔗</span>` +
                    `<span class="dc-btn secondary">${chip('mod.link')} Enlace a Nébula Eterna 🔗</span>` +
                    `</div></div>`
                ) +
                dcMsg(
                    '',
                    `<div class="dc-embed" style="border-left-color:#57f287;">` +
                    `<div class="dc-embed-title">Avisos en #sanciones, Canales y Logs</div>` +
                    `<div class="dc-embed-desc">` +
                    `${chip('sec.success')} <strong>Usuario ha sido baneado / expulsado / advertido.</strong><br>` +
                    `${chip('mod.lock')} <strong>Canal cerrado.</strong> &nbsp;|&nbsp; ${chip('mod.unlock')} <strong>Canal desbloqueado.</strong><br><br>` +
                    `Logs internos: ${chip('mod.ban')} Ban &nbsp; ${chip('mod.unban')} Unban &nbsp; ${chip('mod.kick')} Kick &nbsp; ${chip('mod.timeout')} Timeout &nbsp; ${chip('mod.warn')} Warn &nbsp; ${chip('mod.clear')} Clear &nbsp; ${chip('sec.automod')} AutoMod &nbsp; ${chip('sec.antiraid')} AntiRaid` +
                    `</div></div>`
                )
            );
        }

        // inteligencia
        return dcMsg(
            '',
            `<div class="dc-embed" style="border-left-color:#9b59b6;">` +
            `<div class="dc-embed-title">${chip('int.logros_profile')} Perfil Evolutivo, Historia y Sistema</div>` +
            `<div class="dc-fields">` +
            `<div class="dc-field"><div class="dc-field-name">${chip('int.streak')} Racha</div><div class="dc-field-val"><code>12 día(s)</code></div></div>` +
            `<div class="dc-field"><div class="dc-field-name">${chip('int.badges')} Logros</div><div class="dc-field-val"><code>8 / 12</code></div></div>` +
            `<div class="dc-field"><div class="dc-field-name">${chip('int.catalog')} Catálogo</div><div class="dc-field-val">/logros catalogo</div></div>` +
            `<div class="dc-field full"><div class="dc-field-name">Otros módulos del bot</div><div class="dc-field-val">` +
            `${chip('int.history')} Memoria Evolutiva (/historia) &nbsp;•&nbsp; ` +
            `${chip('int.brain')} Nébula Intelligence &nbsp;•&nbsp; ` +
            `${chip('int.stats')} Estadísticas &nbsp;•&nbsp; ` +
            `${chip('int.backup')} Backups &nbsp;•&nbsp; ` +
            `${chip('int.announce')} Anuncios` +
            `</div></div>` +
            `</div></div>`
        );
    }

    function renderSectionTabs() {
        sectionTabsEl.innerHTML = '';
        for (const sec of SECTIONS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = sec.key === state.activeSection
                ? 'mini-btn tab-btn active'
                : 'mini-btn tab-btn outline secondary';
            btn.textContent = sec.label;
            btn.onclick = () => {
                state.activeSection = sec.key;
                renderAll();
            };
            sectionTabsEl.appendChild(btn);
        }
    }

    function renderStage() {
        stageEl.innerHTML = renderSectionPreview(state.activeSection);
        const totalCustomized = Object.keys(state.customEmojis).length;
        statsSubEl.textContent =
            `Emojis del servidor disponibles: ${state.guildEmojis.length} • Personalizados activos: ${totalCustomized} • Haz clic en cualquier emoji resaltado dentro del Embed.`;
    }

    function renderAll() {
        renderSectionTabs();
        renderStage();
    }

    function renderPickerGrid(filterText = '') {
        const q = filterText.trim().toLowerCase();
        const filtered = state.guildEmojis.filter((em) => !q || em.name.toLowerCase().includes(q));

        if (filtered.length === 0) {
            epGrid.innerHTML = state.guildEmojis.length === 0
                ? '<small>Este servidor no tiene emojis personalizados subidos.</small>'
                : '<small>No se encontraron emojis con ese nombre.</small>';
            return;
        }

        epGrid.innerHTML = '';
        for (const em of filtered) {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'emoji-tile';
            tile.title = `:${em.name}:`;
            tile.innerHTML = `<img src="${em.url}" alt=":${escHtml(em.name)}:" /><span>:${escHtml(em.name)}:</span>`;
            tile.onclick = () => saveSlotEmoji(state.editingKey, em.tag, false);
            epGrid.appendChild(tile);
        }
    }

    function openPickerForSlot(slotKey) {
        if (slotKey.startsWith('tk_cat:')) {
            const catKey = slotKey.slice('tk_cat:'.length);
            const cat = state.ticketPreview?.categories?.find((c) => c.key === catKey);
            if (!cat) return;

            state.editingKey = slotKey;
            epTitle.textContent = `Cambiar emoji de categoría: ${cat.label}`;
            epSubtitle.textContent = `Actual: ${cat.emoji || '🎫'}`;
            epSearch.value = '';
            epManualInput.value = '';
            renderPickerGrid('');

            if (typeof pickerDialog.showModal === 'function') {
                pickerDialog.showModal();
            } else {
                pickerDialog.setAttribute('open', 'open');
            }
            return;
        }

        const meta = state.slotMap.get(slotKey);
        if (!meta) return;

        state.editingKey = slotKey;
        const currentVal = state.customEmojis[slotKey] || meta.defaultEmoji;

        epTitle.textContent = `Cambiar: ${meta.label}`;
        epSubtitle.textContent = `Actual: ${currentVal} • Predeterminado: ${meta.defaultEmoji}`;
        epSearch.value = '';
        epManualInput.value = '';
        renderPickerGrid('');

        if (typeof pickerDialog.showModal === 'function') {
            pickerDialog.showModal();
        } else {
            pickerDialog.setAttribute('open', 'open');
        }
    }

    function closePicker() {
        state.editingKey = null;
        if (typeof pickerDialog.close === 'function' && pickerDialog.open) {
            pickerDialog.close();
        } else {
            pickerDialog.removeAttribute('open');
        }
    }

    async function saveSlotEmoji(key, value, reset = false) {
        const guildId = getActiveGuildId();
        if (!guildId || !key) return;

        try {
            const data = await emojiApi('/api/emojis/update', 'POST', {
                guildId,
                key,
                value,
                reset,
            });
            state.customEmojis = data.customEmojis || {};
            if (data.ticketPreview) state.ticketPreview = data.ticketPreview;
            closePicker();
            renderStage();
            showToast('ok', reset ? 'Emoji restaurado al predeterminado.' : 'Emoji actualizado en el bot.');
        } catch (err) {
            showToast('err', err.message);
        }
    }

    async function loadEmojisState(force = false) {
        const guildId = getActiveGuildId();
        if (!guildId) return;
        if (!force && state.loadedGuildId === guildId && state.slots.length > 0) {
            renderAll();
            return;
        }

        stageEl.innerHTML = '<small>Cargando vista previa y emojis del servidor...</small>';
        try {
            const data = await emojiApi(`/api/emojis/state?guildId=${encodeURIComponent(guildId)}`);
            state.slots = data.slots || [];
            state.slotMap = new Map(state.slots.map((s) => [s.key, s]));
            state.customEmojis = data.customEmojis || {};
            state.guildEmojis = data.guildEmojis || [];
            state.ticketPreview = data.ticketPreview || null;
            state.loadedGuildId = guildId;
            renderAll();
        } catch (err) {
            stageEl.innerHTML = `<small>❌ ${escHtml(err.message)}</small>`;
        }
    }

    stageEl.addEventListener('click', (e) => {
        const chipBtn = e.target.closest('[data-emoji-slot]');
        if (!chipBtn) return;
        openPickerForSlot(chipBtn.dataset.emojiSlot);
    });

    epSearch.addEventListener('input', () => renderPickerGrid(epSearch.value));

    document.getElementById('epCloseBtn')?.addEventListener('click', closePicker);
    pickerDialog.addEventListener('click', (e) => {
        if (e.target === pickerDialog) closePicker();
    });

    document.getElementById('epCustomForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!state.editingKey) return;
        saveSlotEmoji(state.editingKey, epManualInput.value, false);
    });

    document.getElementById('epResetSlotBtn')?.addEventListener('click', () => {
        if (!state.editingKey) return;
        saveSlotEmoji(state.editingKey, null, true);
    });

    document.getElementById('emojiReloadBtn')?.addEventListener('click', () => {
        loadEmojisState(true).then(() => showToast('ok', 'Emojis del servidor recargados.'));
    });

    document.getElementById('emojiResetSectionBtn')?.addEventListener('click', async () => {
        const guildId = getActiveGuildId();
        const sec = SECTIONS.find((s) => s.key === state.activeSection);
        if (!guildId || !sec) return;
        if (!window.confirm(`¿Restaurar todos los emojis del apartado "${sec.label}" a los predeterminados?`)) return;

        try {
            const data = await emojiApi('/api/emojis/reset', 'POST', {
                guildId,
                categoryKey: sec.categoryKey,
            });
            state.customEmojis = data.customEmojis || {};
            if (data.ticketPreview) state.ticketPreview = data.ticketPreview;
            renderStage();
            showToast('ok', 'Emojis del apartado restaurados.');
        } catch (err) {
            showToast('err', err.message);
        }
    });

    document.getElementById('emojiResetAllBtn')?.addEventListener('click', async () => {
        const guildId = getActiveGuildId();
        if (!guildId) return;
        if (!window.confirm('¿Restaurar TODOS los emojis personalizados del bot en este servidor?')) return;

        try {
            const data = await emojiApi('/api/emojis/reset', 'POST', {
                guildId,
                all: true,
            });
            state.customEmojis = data.customEmojis || {};
            if (data.ticketPreview) state.ticketPreview = data.ticketPreview;
            renderStage();
            showToast('ok', 'Todos los emojis restaurados.');
        } catch (err) {
            showToast('err', err.message);
        }
    });

    document.querySelector('[data-tab="tabEmojis"]')?.addEventListener('click', () => {
        loadEmojisState(true);
    });

    document.getElementById('guildSelect')?.addEventListener('change', () => {
        state.loadedGuildId = null;
        if (!document.getElementById('tabEmojis')?.classList.contains('hidden')) {
            loadEmojisState(true);
        }
    });

    document.getElementById('refreshBtn')?.addEventListener('click', () => {
        state.loadedGuildId = null;
        if (!document.getElementById('tabEmojis')?.classList.contains('hidden')) {
            loadEmojisState(true);
        }
    });
})();