const loginView = document.getElementById('loginView');
const dashView = document.getElementById('dashView');
const loginAlert = document.getElementById('loginAlert');
const dashAlert = document.getElementById('dashAlert');

let currentGuildId = '';
let latestGuildState = null;
let dashboardAuth = null;
let dashboardOAuthEnabled = false;
let commandCatalog = null;
let editingAnnouncementName = null;
let notificationTimer = null;

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function notify(type, text) {
    if (notificationTimer) clearTimeout(notificationTimer);

    dashAlert.textContent = text;
    dashAlert.className = `alert-box ${type === 'ok' ? 'alert-ok' : 'alert-err'}`;
    dashAlert.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    notificationTimer = setTimeout(() => {
        dashAlert.classList.add('hidden');
        notificationTimer = null;
    }, 4500);
}

async function apiJson(url, method = 'GET', body = null) {
    const opts = { method, headers: {} };
    if (body !== null) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    if (res.status === 401 && url !== '/api/login') {
        dashboardAuth = null;
        dashView.classList.add('hidden');
        loginView.classList.remove('hidden');
        throw new Error('Sesión expirada.');
    }
    const data = await res.json();
    if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Error en la operación.');
    }
    return data;
}

function fmtUptime(secs) {
    const d = Math.floor(secs / 86400);
    const h = Math.floor((secs % 86400) / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
}
function formatNumber(value) {
    return new Intl.NumberFormat('es-ES').format(Number(value) || 0);
}
function fillSelect(selectEl, items, selectedVal, emptyLabel = '-- Ninguno --', prefix = '') {
    selectEl.innerHTML = `<option value="">${esc(emptyLabel)}</option>`;
    for (const item of items) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = `${prefix}${item.name}`;
        selectEl.appendChild(opt);
    }
    selectEl.value = selectedVal || '';
}

function fillMultiSelect(selectEl, items, selectedIds = [], prefix = '') {
    const selectedSet = new Set(selectedIds || []);
    selectEl.innerHTML = '';
    for (const item of items) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = `${prefix}${item.name}`;
        opt.selected = selectedSet.has(item.id);
        selectEl.appendChild(opt);
    }
}

function getMultiValues(selectEl) {
    return Array.from(selectEl.selectedOptions).map((o) => o.value).filter(Boolean);
}

// Navegación por pestañas
document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => {
            b.classList.remove('active');
            b.classList.add('outline', 'secondary');
        });

        document.querySelectorAll('[data-vf]').forEach((btn) => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('[data-vf]').forEach((b) => {
                    b.classList.remove('active');
                    b.classList.add('outline', 'secondary');
                });
                btn.classList.add('active');
                btn.classList.remove('outline', 'secondary');
                document.querySelectorAll('.vf-panel').forEach((panel) => panel.classList.add('hidden'));
                document.getElementById(btn.dataset.vf).classList.remove('hidden');
            });
        });
        btn.classList.add('active');
        btn.classList.remove('outline', 'secondary');

        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
        document.getElementById(btn.dataset.tab).classList.remove('hidden');
    });
});

function renderCommandInspector() {
    if (!latestGuildState) return;
    const cmdName = document.getElementById('ccCommandSelect').value;
    const cmd = latestGuildState.commands.find((c) => c.name === cmdName);
    if (!cmd) return;

    document.getElementById('ccCurrentMode').textContent =
        cmd.mode === 'whitelist' ? '🔒 Solo autorizados (Whitelist)' : '🌐 Todos salvo restringidos';

    const roleName = (id) => esc(latestGuildState.roles.find((r) => r.id === id)?.name || id);
    document.getElementById('ccRuleSummary').innerHTML =
        `<strong>Roles autorizados:</strong> ${cmd.allowRoles.map(roleName).join(', ') || 'Ninguno'} | ` +
        `<strong>Roles bloqueados:</strong> ${cmd.denyRoles.map(roleName).join(', ') || 'Ninguno'}<br>` +
        `<strong>Usuarios autorizados:</strong> ${cmd.allowUsers.map(esc).join(', ') || 'Ninguno'} | ` +
        `<strong>Usuarios bloqueados:</strong> ${cmd.denyUsers.map(esc).join(', ') || 'Ninguno'}`;
}

function updateEmbedPreview() {
    const title = document.getElementById('esTitle').value.trim();
    const author = document.getElementById('esAuthor').value.trim();
    const desc = document.getElementById('esDesc').value.replace(/\\n/g, '\n').trim();
    const color = document.getElementById('esColor').value.trim();
    const footer = document.getElementById('esFooter').value.trim();
    const preview = document.getElementById('esPreview');

    document.getElementById('esPrevTitle').textContent = title || '(Sin título)';
    document.getElementById('esPrevDesc').textContent = desc || '(Sin descripción)';
    preview.style.borderLeftColor = /^#[0-9a-f]{6}$/i.test(color) ? color : '#5865f2';

    const authorPreview = document.getElementById('esPrevAuthor');
    authorPreview.textContent = author;
    authorPreview.classList.toggle('hidden', !author);

    const footerPreview = document.getElementById('esPrevFooter');
    footerPreview.textContent = footer;
    footerPreview.classList.toggle('hidden', !footer);

    const setPreviewImage = (elementId, value) => {
        const image = document.getElementById(elementId);
        let url;

        try {
            url = new URL(value.trim());
        } catch {
            image.removeAttribute('src');
            image.classList.add('hidden');
            return;
        }

        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            image.removeAttribute('src');
            image.classList.add('hidden');
            return;
        }

        image.onload = () => image.classList.remove('hidden');
        image.onerror = () => image.classList.add('hidden');
        image.src = url.href;
    };

    setPreviewImage('esPrevImage', document.getElementById('esImage').value);
    setPreviewImage('esPrevThumb', document.getElementById('esThumb').value);

    const timestampPreview = document.getElementById('esPrevTimestamp');
    const showTimestamp = document.getElementById('esTimestamp').checked;
    timestampPreview.textContent = showTimestamp
        ? `Fecha de publicación: ${new Date().toLocaleString()}`
        : '';
    timestampPreview.classList.toggle('hidden', !showTimestamp);

    const previewFields = document.getElementById('esPrevFields');
    previewFields.replaceChildren();
    for (const field of getEmbedFields()) {
        const item = document.createElement('div');
        item.className = 'embed-preview-field';

        const name = document.createElement('strong');
        name.textContent = field.name;

        const value = document.createElement('div');
        value.textContent = field.value;

        item.append(name, value);
        previewFields.appendChild(item);
    }

    const previewButtons = document.getElementById('esPrevButtons');
    previewButtons.replaceChildren();
    for (const button of getEmbedButtons()) {
        const item = document.createElement('span');
        item.className = 'embed-preview-button';
        item.textContent = button.label;
        previewButtons.appendChild(item);
    }
}
function getEmbedFields() {
    return Array.from(document.querySelectorAll('.embed-editor-field')).map((row) => ({
        name: row.querySelector('[data-field-name]').value.trim(),
        value: row.querySelector('[data-field-value]').value.trim(),
        inline: row.querySelector('[data-field-inline]').checked,
    })).filter((field) => field.name || field.value);
}

function getEmbedButtons() {
    return Array.from(document.querySelectorAll('.embed-editor-button')).map((row) => ({
        label: row.querySelector('[data-button-label]').value.trim(),
        url: row.querySelector('[data-button-url]').value.trim(),
    })).filter((button) => button.label || button.url);
}

function addEmbedField(field = {}) {
    const list = document.getElementById('esFieldsList');
    if (list.children.length >= 25) return notify('err', 'Discord permite un máximo de 25 campos por embed.');

    const row = document.createElement('div');
    row.className = 'grid embed-editor-row embed-editor-field';

    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 256;
    name.placeholder = 'Nombre del campo';
    name.dataset.fieldName = '';
    name.value = field.name || '';

    const value = document.createElement('textarea');
    value.rows = 2;
    value.maxLength = 1024;
    value.placeholder = 'Valor';
    value.dataset.fieldValue = '';
    value.value = field.value || '';

    const inlineLabel = document.createElement('label');
    const inline = document.createElement('input');
    inline.type = 'checkbox';
    inline.dataset.fieldInline = '';
    inline.checked = Boolean(field.inline);
    inlineLabel.append(inline, document.createTextNode('En línea'));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'mini-btn contrast outline';
    remove.textContent = 'Quitar campo';
    remove.addEventListener('click', () => {
        row.remove();
        updateEmbedPreview();
    });

    row.append(name, value, inlineLabel, remove);
    list.appendChild(row);
    row.addEventListener('input', updateEmbedPreview);
    row.addEventListener('change', updateEmbedPreview);
}

function addEmbedButton(button = {}) {
    const list = document.getElementById('esButtonsList');
    if (list.children.length >= 5) return notify('err', 'Discord permite un máximo de 5 botones por fila.');

    const row = document.createElement('div');
    row.className = 'grid embed-editor-row embed-editor-button';

    const label = document.createElement('input');
    label.type = 'text';
    label.maxLength = 80;
    label.placeholder = 'Texto del botón';
    label.dataset.buttonLabel = '';
    label.value = button.label || '';

    const url = document.createElement('input');
    url.type = 'url';
    url.maxLength = 512;
    url.placeholder = 'URL HTTPS';
    url.dataset.buttonUrl = '';
    url.value = button.url || '';

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'mini-btn contrast outline';
    remove.textContent = 'Quitar botón';
    remove.addEventListener('click', () => {
        row.remove();
        updateEmbedPreview();
    });

    row.append(label, url, remove);
    list.appendChild(row);
    row.addEventListener('input', updateEmbedPreview);
}
async function loadOverview() {
    if (dashboardAuth?.kind === 'discord') {
        return loadMemberCommandDashboard();
    }

    const query = currentGuildId ? `?guildId=${encodeURIComponent(currentGuildId)}` : '';
    const data = await apiJson(`/api/overview${query}`);
    const { bot, guilds, guildState } = data;
    latestGuildState = guildState;

    document.getElementById('botTag').textContent = bot.tag;
    if (bot.avatarUrl) document.getElementById('botAvatar').src = bot.avatarUrl;
    document.getElementById('botStatusText').textContent = bot.online
        ? `🟢 Conectado • ${bot.guildsCount} servidor(es)`
        : '🔴 Desconectado';

    document.getElementById('mPing').textContent = bot.ping >= 0 ? `${bot.ping} ms` : '--';
    document.getElementById('mRam').textContent = `${bot.ramMb} MB`;
    document.getElementById('mDisk').textContent = bot.dataTotalFormatted;
    document.getElementById('mUptime').textContent = fmtUptime(bot.uptimeSeconds);
    document.getElementById('mCommands').textContent = bot.commandsCount;
    document.getElementById('pStatus').value = bot.presenceStatus;
    document.getElementById('pText').value = bot.presenceText;

    const gSelect = document.getElementById('guildSelect');
    gSelect.innerHTML = '';
    for (const g of guilds) {
        const opt = document.createElement('option');
        opt.value = g.id;
        opt.textContent = g.name;
        gSelect.appendChild(opt);
    }

    if (!guildState) return;
    currentGuildId = guildState.id;
    gSelect.value = currentGuildId;

    document.getElementById('mMembers').textContent = guildState.memberCount;
    document.getElementById('mXpUsers').textContent = guildState.xpUsersCount;
    document.getElementById('mTicketsRooms').textContent =
        `${guildState.openTicketsCount} / ${guildState.activeVoiceRoomsCount}`;

    const tm = guildState.todayMetrics;
    document.getElementById('todayMetricsText').textContent =
        `Hoy (${tm.dateKey}): ${tm.messages} msgs • ${tm.voiceMinutes} min voz • +${tm.joins}/-${tm.leaves} miembros • ${tm.automodTriggers} AutoMod`;

    const sendable = guildState.textChannels.filter((c) => c.canSend);
    fillSelect(document.getElementById('msgChannel'), sendable, document.getElementById('msgChannel').value, '-- Selecciona canal --', '#');
    fillSelect(document.getElementById('tkPublishChannel'), sendable, '', '-- Canal para el panel --', '#');
    fillSelect(document.getElementById('arSendChannel'), sendable, '', '-- Canal para autoroles --', '#');
    fillSelect(document.getElementById('annChannel'), sendable, '', '-- Canal --', '#');
    fillSelect(document.getElementById('embTargetChannel'), sendable, document.getElementById('embTargetChannel').value, '-- Canal para enviar --', '#');

    // Tab 2: Moderación & Seguridad
    fillSelect(document.getElementById('cfgLogChannel'), guildState.textChannels, guildState.moderationConfig.logChannelId, '-- Desactivado --', '#');
    fillSelect(document.getElementById('cfgSanctionsChannel'), guildState.textChannels, guildState.moderationConfig.sanctionsChannelId, '-- Canal del comando --', '#');
    fillSelect(document.getElementById('cfgMuteRole'), guildState.roles, guildState.moderationConfig.muteRoleId, '-- Ninguno --', '@');
    document.getElementById('cfgAppealUrl').value = guildState.moderationConfig.appealUrl;
    document.getElementById('cfgRejoinInviteUrl').value = guildState.moderationConfig.rejoinInviteUrl;

    const am = guildState.securityConfig.automod;
    document.getElementById('amEnabled').checked = am.enabled;
    document.getElementById('amInvites').checked = am.blockInvites;
    document.getElementById('amLinks').checked = am.blockLinks;
    document.getElementById('amFlood').checked = am.antiFlood;
    document.getElementById('amMaxMentions').value = am.maxMentions;
    document.getElementById('amFloodMsgs').value = am.floodMaxMessages;
    document.getElementById('amFloodSecs').value = am.floodWindowSeconds;
    document.getElementById('amTimeoutSecs').value = am.timeoutSeconds;
    document.getElementById('amBlockedWords').value = (am.blockedWords || []).join(', ');
    fillMultiSelect(document.getElementById('amExemptRoles'), guildState.roles, am.exemptRoles, '@');
    fillMultiSelect(document.getElementById('amExemptChannels'), guildState.textChannels, am.exemptChannels, '#');

    const ar = guildState.securityConfig.antiraid;
    document.getElementById('arEnabled').checked = ar.enabled;
    document.getElementById('arRaidModeActive').checked = guildState.securityConfig.raidModeActive;
    document.getElementById('arMaxJoins').value = ar.maxJoins;
    document.getElementById('arWindowSecs').value = ar.windowSeconds;
    document.getElementById('arMinAgeDays').value = ar.minAccountAgeDays;
    document.getElementById('arAction').value = ar.action;
    fillSelect(document.getElementById('arAlertChannel'), guildState.textChannels, ar.alertChannelId, '-- Usar #logs --', '#');
    fillMultiSelect(document.getElementById('arLockChannels'), guildState.textChannels, ar.lockChannelIds, '#');

    // Tab 3: XP & Salas
    const xp = guildState.xpConfig;
    document.getElementById('xpEnabled').checked = xp.enabled;
    document.getElementById('xpMin').value = xp.minXp;
    document.getElementById('xpMax').value = xp.maxXp;
    document.getElementById('xpCooldown').value = xp.cooldownSeconds;
    document.getElementById('xpChannelMode').value = xp.channelMode;
    document.getElementById('xpFormulaType').value = xp.formula.type;
    document.getElementById('xpFormulaBase').value = xp.formula.baseXp;
    document.getElementById('xpFormulaLinear').value = xp.formula.linear;
    document.getElementById('xpFormulaExp').value = xp.formula.exponent;
    document.getElementById('xpLevelUpEnabled').checked = xp.levelUp.enabled;
    fillSelect(document.getElementById('xpLevelUpChannel'), guildState.textChannels, xp.levelUp.channelId, '-- Canal donde ocurrió --', '#');
    document.getElementById('xpLevelUpMessage').value = xp.levelUp.message || '';

    document.getElementById('vXpEnabled').checked = xp.voice.enabled;
    document.getElementById('vXpMin').value = xp.voice.minXp;
    document.getElementById('vXpMax').value = xp.voice.maxXp;
    document.getElementById('vXpInterval').value = xp.voice.intervalSeconds;
    document.getElementById('vXpMinHumans').value = xp.voice.minHumanMembers;
    document.getElementById('vXpIgnoreDeaf').checked = xp.voice.ignoreDeafened;
    document.getElementById('vXpIgnoreMute').checked = xp.voice.ignoreMuted;
    document.getElementById('vXpIgnoreAfk').checked = xp.voice.ignoreAfkChannel;

    const allTextAndVoice = [
        ...guildState.textChannels.map((c) => ({ id: c.id, name: `#${c.name}` })),
        ...guildState.voiceChannels.map((c) => ({ id: c.id, name: `🔊 ${c.name}` })),
    ];
    fillSelect(document.getElementById('xpChPicker'), allTextAndVoice, '', '-- Elige canal --', '');

    const chName = (id) => {
        const t = guildState.textChannels.find((c) => c.id === id);
        if (t) return `#${t.name}`;
        const v = guildState.voiceChannels.find((c) => c.id === id);
        return v ? `🔊${v.name}` : id;
    };
    document.getElementById('xpChannelsSummary').innerHTML =
        `<strong>Excluidos:</strong> ${(xp.excludedChannels || []).map(chName).map(esc).join(', ') || 'Ninguno'}<br>` +
        `<strong>Habilitados:</strong> ${(xp.enabledChannels || []).map(chName).map(esc).join(', ') || 'Ninguno'}`;
            fillSelect(document.getElementById('rwRole'), guildState.roles, '', '-- Rol --', '@');
    fillSelect(document.getElementById('multRole'), guildState.roles, '', '-- Rol --', '@');

    const rwBox = document.getElementById('rewardsList');
    rwBox.innerHTML = '';
    const rwEntries = Object.entries(xp.rewards || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
    if (rwEntries.length === 0) rwBox.innerHTML = '<small>Sin recompensas configuradas.</small>';
    for (const [lvl, rData] of rwEntries) {
        const rName = guildState.roles.find((r) => r.id === rData.roleId)?.name || rData.roleId;
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span>Nivel <strong>${esc(lvl)}</strong> → @${esc(rName)} ${rData.title ? `(${esc(rData.title)})` : ''}</span>`;
        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Quitar';
        del.onclick = async () => {
            if (!window.confirm(`¿Eliminar la recompensa del nivel ${lvl}?`)) return;

            try {
                await apiJson('/api/xp/rewards', 'POST', {
                    guildId: currentGuildId,
                    action: 'delete',
                    level: lvl,
                });
            } catch (error) {
                notify('err', error.message);
                return;
            }

            notify('ok', `Recompensa Nivel ${lvl} eliminada.`);
            loadOverview().catch((error) =>
                notify('err', `Recompensa eliminada, pero no se pudo actualizar el panel: ${error.message}`)
            );
        };
        row.appendChild(del);
        rwBox.appendChild(row);
    }

    const multBox = document.getElementById('multipliersList');
    multBox.innerHTML = '';
    const multEntries = Object.entries(xp.roleMultipliers || {});
    if (multEntries.length === 0) multBox.innerHTML = '<small>Sin multiplicadores.</small>';
    for (const [roleId, val] of multEntries) {
        const rName = guildState.roles.find((r) => r.id === roleId)?.name || roleId;
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span>@${esc(rName)} → <strong>x${esc(val)} XP</strong></span>`;
        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Quitar';
        del.onclick = async () => {
            if (!window.confirm(`¿Eliminar el multiplicador del rol ${rName}?`)) return;

            try {
                await apiJson('/api/xp/multipliers', 'POST', {
                    guildId: currentGuildId,
                    action: 'delete',
                    roleId,
                });
            } catch (error) {
                notify('err', error.message);
                return;
            }

            notify('ok', 'Multiplicador eliminado.');
            loadOverview().catch((error) =>
                notify('err', `Multiplicador eliminado, pero no se pudo actualizar el panel: ${error.message}`)
            );
        };
        row.appendChild(del);
        multBox.appendChild(row);
    }

    // Tab 4: Tickets, Postulaciones & Salas
    const tk = guildState.ticketsConfig;
    fillSelect(document.getElementById('tkCategory'), guildState.categories, tk.categoryId, '-- Sin categoría --', '📁 ');
    fillSelect(document.getElementById('tkLogsChannel'), guildState.textChannels, tk.logsChannelId, '-- Usar #logs --', '#');
    document.getElementById('tkMaxOpen').value = tk.maxOpenPerUser;
    document.getElementById('tkPanelTitle').value = tk.panelTitle || '';
    document.getElementById('tkPanelDesc').value = tk.panelDescription || '';

    const apps = guildState.applicationsConfig;
    fillSelect(document.getElementById('appTrialRole'), guildState.roles, apps.trialRoleId, '-- Ninguno --', '@');
    fillSelect(document.getElementById('appReviewChannel'), guildState.textChannels, apps.reviewChannelId, '-- Usar #logs --', '#');
    document.getElementById('appMinLevel').value = apps.minLevel;
    document.getElementById('appMinDays').value = apps.minServerDays;

    fillSelect(document.getElementById('tkCatRole'), guildState.roles, '', '-- Rol específico (opc) --', '@');
    fillSelect(document.getElementById('pmRolePicker'), guildState.roles, '', '-- Rol --', '@');

    const vr = guildState.voiceRoomsConfig;
    document.getElementById('vrEnabled').checked = vr.enabled;
    fillSelect(document.getElementById('vrCreatorChannel'), guildState.voiceChannels, vr.creatorChannelId, '-- Canal creador --', '🔊 ');
    fillSelect(document.getElementById('vrCategory'), guildState.categories, vr.categoryId, '-- Automática --', '📁 ');
    document.getElementById('vrDefaultLimit').value = vr.defaultLimit;
    document.getElementById('vrFullRoomMin').value = vr.fullRoomMinUsers;

    // Tab 5: Bienvenidas, Sugerencias, Backups
    const wel = guildState.communityConfig.welcome;
    const bye = guildState.communityConfig.goodbye;
    document.getElementById('welEnabled').checked = wel.enabled;
    fillSelect(document.getElementById('welChannel'), guildState.textChannels, wel.channelId, '-- Sin canal --', '#');
    fillSelect(document.getElementById('welAutorole'), guildState.roles, wel.autoroleId, '-- Ninguno --', '@');
    document.getElementById('welTitle').value = wel.title || '';
    document.getElementById('welDesc').value = wel.description || '';
    document.getElementById('byeEnabled').checked = bye.enabled;
    fillSelect(document.getElementById('byeChannel'), guildState.textChannels, bye.channelId, '-- Sin canal --', '#');
    document.getElementById('byeTitle').value = bye.title || '';
    document.getElementById('byeDesc').value = bye.description || '';

    const sug = guildState.suggestionsConfig;
    fillSelect(document.getElementById('sugChannel'), guildState.textChannels, sug.channelId, '-- Sin canal --', '#');
    document.getElementById('sugXp').value = sug.xpRewardOnApprove;
    document.getElementById('sugThread').checked = sug.threadEnabled;

    const bk = guildState.backupConfig;
    document.getElementById('bkEnabled').checked = bk.enabled;
    fillSelect(document.getElementById('bkChannel'), guildState.textChannels, bk.channelId, '-- Sin canal --', '#');
    document.getElementById('bkInterval').value = bk.intervalLabel ? bk.intervalLabel.replace(' horas', 'h').replace(' días', 'd').replace(' día', 'd') : '24h';

    fillSelect(document.getElementById('arRoleSelect'), guildState.roles, '', '-- Selecciona un rol --', '@');

    // Tab 6: Nébula Intelligence
    const intel = guildState.intelligenceConfig;
    document.getElementById('intTz').value = intel.timezoneOffset;
    document.getElementById('intDropPct').value = intel.channelDropThresholdPercent;
    fillSelect(document.getElementById('intAlertChannel'), guildState.textChannels, intel.alertChannelId, '-- Usar #logs --', '#');
    document.getElementById('intWeekly').checked = intel.weeklyReportEnabled;

    // Tab 7: Comandos, Anuncios, Embeds
    const ccSelect = document.getElementById('ccCommandSelect');
    const prevCmd = ccSelect.value;
    ccSelect.innerHTML = '';
    for (const cmd of guildState.commands) {
        const opt = document.createElement('option');
        opt.value = cmd.name;
        opt.textContent = `/${cmd.name} ${cmd.hasCustom ? '⚙️' : ''}`;
        ccSelect.appendChild(opt);
    }
    if (prevCmd && guildState.commands.some((c) => c.name === prevCmd)) ccSelect.value = prevCmd;
    fillSelect(document.getElementById('ccRolePicker'), guildState.roles, '', '-- Rol --', '@');
    renderCommandInspector();

    const annList = document.getElementById('announcementsList');
    annList.innerHTML = '';
    if (guildState.announcements.length === 0) annList.innerHTML = '<small>Sin anuncios.</small>';
    for (const ann of guildState.announcements) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span>${ann.enabled ? '🟢' : '⏸️'} <strong>${esc(ann.name)}</strong> (cada ${esc(ann.intervalLabel)})</span>`;
        const btns = document.createElement('div');
        btns.style.display = 'flex';
        btns.style.gap = '0.3rem';

        const editB = document.createElement('button');
        editB.className = 'mini-btn secondary outline';
        editB.textContent = 'Editar';
        editB.onclick = () => {
            editingAnnouncementName = ann.name;
            document.getElementById('annName').value = ann.name;
            document.getElementById('annName').readOnly = true;
            document.getElementById('annChannel').value = ann.channelId || '';
            document.getElementById('annInterval').value = ann.intervalValue || '24h';
            document.getElementById('annTitle').value = ann.title || '';
            document.getElementById('annDesc').value = ann.description || '';
            document.getElementById('annColor').value = `#${Number(ann.color || 0x5865f2).toString(16).padStart(6, '0')}`;
            document.getElementById('annSubmitBtn').textContent = 'Guardar cambios';
            document.getElementById('annCancelEditBtn').classList.remove('hidden');
            document.getElementById('createAnnForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
        };

        const testB = document.createElement('button');
        testB.className = 'mini-btn secondary outline';
        testB.textContent = 'Probar';
        testB.onclick = async () => {
            if (!window.confirm(`¿Publicar una prueba del anuncio "${ann.name}" ahora?`)) return;

            try {
                await apiJson('/api/announcements/test', 'POST', {
                    guildId: currentGuildId,
                    name: ann.name,
                });
                notify('ok', `Anuncio "${ann.name}" enviado de prueba.`);
            } catch (error) {
                notify('err', error.message);
            }
        };

        const tog = document.createElement('button');
        tog.className = 'mini-btn outline';
        tog.textContent = ann.enabled ? 'Pausar' : 'Reanudar';
        tog.onclick = async () => {
            const enabled = !ann.enabled;
            const action = enabled ? 'reanudar' : 'pausar';

            if (!window.confirm(`¿${action} el anuncio "${ann.name}"?`)) return;

            try {
                await apiJson('/api/announcements/toggle', 'POST', {
                    guildId: currentGuildId,
                    name: ann.name,
                    enabled,
                });
                notify('ok', `Anuncio "${ann.name}" ${enabled ? 'reanudado' : 'pausado'}.`);
                await loadOverview();
            } catch (error) {
                notify('err', error.message);
            }
        };

        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Borrar';
        del.onclick = async () => {
            if (!window.confirm(`¿Eliminar el anuncio "${ann.name}"? Esta acción no se puede deshacer.`)) return;

            try {
                await apiJson('/api/announcements/delete', 'POST', {
                    guildId: currentGuildId,
                    name: ann.name,
                });
                notify('ok', `Anuncio "${ann.name}" eliminado.`);
                await loadOverview();
            } catch (error) {
                notify('err', error.message);
            }
        };

        btns.append(editB, testB, tog, del);
        row.appendChild(btns);
        annList.appendChild(row);
    }

    const embList = document.getElementById('embedsList');
    embList.innerHTML = '';
    if (guildState.savedEmbeds.length === 0) embList.innerHTML = '<small>Sin Embeds guardados.</small>';
    for (const emb of guildState.savedEmbeds) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><code>${esc(emb.name)}</code> — ${esc(emb.title)}</span>`;
        const btns = document.createElement('div');
        btns.style.display = 'flex';
        btns.style.gap = '0.3rem';

        const loadBtn = document.createElement('button');
        loadBtn.className = 'mini-btn secondary outline';
        loadBtn.textContent = 'Editar';
        loadBtn.onclick = async () => {
            try {
                const res = await apiJson(`/api/embeds/get?guildId=${encodeURIComponent(currentGuildId)}&name=${encodeURIComponent(emb.name)}`);
                const e = res.embed;
                document.getElementById('esName').value = e.name || '';
                document.getElementById('esTitle').value = e.title || '';
                document.getElementById('esDesc').value = e.description || '';
                document.getElementById('esAuthor').value = e.author || '';
                document.getElementById('esFooter').value = e.footer || '';
                document.getElementById('esImage').value = e.image || '';
                document.getElementById('esThumb').value = e.thumbnail || '';
                document.getElementById('esColor').value = typeof e.color === 'number'
                    ? `#${e.color.toString(16).padStart(6, '0')}`
                    : '#5865f2';
                document.getElementById('esTimestamp').checked = Boolean(e.timestamp);
                document.getElementById('esFieldsList').replaceChildren();
                document.getElementById('esButtonsList').replaceChildren();
                (e.fields || []).forEach(addEmbedField);
                (e.buttons || []).forEach(addEmbedButton);
                updateEmbedPreview();
                notify('ok', `Embed "${e.name}" cargado en el editor.`);
            } catch (error) {
                notify('err', error.message);
            }
        };

        const sendBtn = document.createElement('button');
        sendBtn.className = 'mini-btn outline';
        sendBtn.textContent = 'Enviar';
        sendBtn.onclick = async () => {
            const chId = document.getElementById('embTargetChannel').value;
            if (!chId) return notify('err', 'Selecciona un canal destino arriba.');

            try {
                await apiJson('/api/embeds/send', 'POST', {
                    guildId: currentGuildId,
                    name: emb.name,
                    channelId: chId,
                });
                notify('ok', `Embed "${emb.name}" enviado.`);
            } catch (error) {
                notify('err', error.message);
            }
        };

        const delBtn = document.createElement('button');
        delBtn.className = 'mini-btn contrast outline';
        delBtn.textContent = 'Borrar';
        delBtn.onclick = async () => {
            if (!window.confirm(`¿Eliminar el embed "${emb.name}"? Esta acción no se puede deshacer.`)) return;

            try {
                await apiJson('/api/embeds/delete', 'POST', { guildId: currentGuildId, name: emb.name });
                notify('ok', `Embed "${emb.name}" eliminado.`);
                await loadOverview();
            } catch (error) {
                notify('err', error.message);
            }
        };

        btns.append(loadBtn, sendBtn, delBtn);
        row.appendChild(btns);
        embList.appendChild(row);
    }

     // Cargar secciones secundarias en paralelo
    const secondaryResults = await Promise.allSettled([
        loadTicketsDetails(),
        loadAutoroles(),
        loadCommunityInsights(),
        loadXpUsers(),
        loadAiSettings(),
        loadVerificationState(),
    ]);
    if (secondaryResults.some((result) => result.status === 'rejected')) {
        notify('err', 'El resumen cargó, pero no se pudieron actualizar todos los módulos. Revisa la conexión y sincroniza de nuevo.');
        return false;
    }
    return true;
}

async function loadVerificationState() {
    if (!currentGuildId) return;
    const data = await apiJson(`/api/verification/state?guildId=${encodeURIComponent(currentGuildId)}`);
    const c = data.config;
    const stats = data.stats || {};

    document.getElementById('vfAttempts').textContent = stats.totalAttempts || 0;
    document.getElementById('vfApproved').textContent = stats.totalApproved || 0;
    document.getElementById('vfReviews').textContent = (data.manualReviews || []).length;
    document.getElementById('vfBlocked').textContent = stats.totalBlocked || 0;
    document.getElementById('vfNetworks').textContent = data.networkHashCount || 0;
    document.getElementById('vfNames').textContent = data.recentNameCount || 0;

    if (latestGuildState) {
        fillSelect(document.getElementById('vfVerificationChannel'), latestGuildState.textChannels, c.verificationChannelId, '-- Ninguno --', '#');
        fillSelect(document.getElementById('vfLogsChannel'), latestGuildState.textChannels, c.logsChannelId, '-- Ninguno --', '#');
        fillSelect(document.getElementById('vfReviewChannel'), latestGuildState.textChannels, c.reviewChannelId, '-- Ninguno --', '#');
        fillSelect(document.getElementById('vfUnverifiedRole'), latestGuildState.roles, c.unverifiedRoleId, '-- Ninguno --', '@');
        fillSelect(document.getElementById('vfVerifiedRole'), latestGuildState.roles, c.verifiedRoleId, '-- Ninguno --', '@');
    }

    document.getElementById('vfEnabled').checked = c.enabled;
    document.getElementById('vfPanelTitle').value = c.panelEmbed?.title || 'VERIFICACIÓN REQUERIDA';
    document.getElementById('vfPanelDescription').value = c.panelEmbed?.description || '';
    document.getElementById('vfPanelButton').value = c.panelEmbed?.buttonLabel || 'VERIFICAR';
    document.getElementById('vfPanelFooter').value = c.panelEmbed?.footerText || '';
    document.getElementById('vfPanelThumbnail').value = c.panelEmbed?.thumbnailUrl || '';
    document.getElementById('vfPanelImage').value = c.panelEmbed?.imageUrl || '';
    const panelColor = Number.isFinite(c.panelEmbed?.color)
        ? `#${c.panelEmbed.color.toString(16).padStart(6, '0')}`
        : '#00a8ff';
    document.getElementById('vfPanelColor').value = panelColor;
    document.getElementById('vfMinAge').value = c.accountSecurity.minAccountAgeDays;
    document.getElementById('vfRequireAvatar').checked = c.accountSecurity.requireAvatar;
    document.getElementById('vfRequireMfa').checked = c.accountSecurity.requireMfaOAuth;
    document.getElementById('vfDisposable').checked = c.accountSecurity.blockDisposableEmail;
    document.getElementById('vfOauth').checked = c.accountSecurity.useOAuth2;
    document.getElementById('vfAltEnabled').checked = c.alternativeAccounts.enabled;
    document.getElementById('vfAltNetwork').checked = c.alternativeAccounts.checkNetworkHash;
    document.getElementById('vfAltName').checked = c.alternativeAccounts.checkNameSimilarity;
    document.getElementById('vfAltThreshold').value = c.alternativeAccounts.nameSimilarityThreshold;
    document.getElementById('vfAltBanWindow').value = c.alternativeAccounts.checkPostBanJoinWindowMinutes;
    document.getElementById('vfAltRetention').value = c.alternativeAccounts.networkHashRetentionHours;
    document.getElementById('vfVpn').checked = c.networkIntel.blockVpnProxy;
    document.getElementById('vfGeoMode').value = c.networkIntel.geoblockMode;
    document.getElementById('vfCountries').value = (c.networkIntel.countries || []).join(', ');
    document.getElementById('vfCaptcha').value = c.browserSecurity.captchaMode;
    document.getElementById('vfHoneypot').checked = c.browserSecurity.honeypotEnabled;
    document.getElementById('vfAutomation').checked = c.browserSecurity.automationChecksEnabled;
    document.getElementById('vfCsrf').checked = c.browserSecurity.csrfStrict;
    document.getElementById('vfMinSubmit').value = c.browserSecurity.minSubmitSeconds;
    document.getElementById('vfHeadless').checked = c.deviceSecurity.blockKnownHeadless;
    document.getElementById('vfLanguage').checked = c.deviceSecurity.requireAcceptLanguage;
    document.getElementById('vfSessions').value = c.deviceSecurity.maxConcurrentSessionsPerUser;
    document.getElementById('vfMaxAttempts').value = c.verificationRules.maxAttemptsPerWindow;
    document.getElementById('vfAttemptWindow').value = c.verificationRules.attemptWindowMinutes;
    document.getElementById('vfLinkExpiry').value = c.verificationRules.linkExpiryMinutes;
    document.getElementById('vfSanction').value = c.verificationRules.sanctionAction;
    document.getElementById('vfTimeout').value = c.verificationRules.timeoutMinutes;
    document.getElementById('vfDeferAutorole').checked = c.verificationRules.deferWelcomeAutorole;
    document.getElementById('vfReviewThreshold').value = c.riskEngine.reviewThreshold;
    document.getElementById('vfBlockThreshold').value = c.riskEngine.blockThreshold;
    document.getElementById('vfConsentRequired').checked = c.advanced.requireConsent;
    document.getElementById('vfConsentText').value = c.advanced.consentText;
    document.getElementById('vfLogRetention').value = c.advanced.logRetentionDays;
    document.getElementById('vfMaxLogs').value = c.advanced.maxLogsStored;
    document.getElementById('vfEncryptNotes').checked = c.advanced.encryptStoredNotes;

    document.getElementById('vfProviderStatus').textContent =
        `VPN/Proxy: ${data.capabilities.vpnProviderReady ? `configurado (${data.capabilities.vpnProviderName})` : 'sin IP_INTEL_API_KEY'} | ` +
        `OAuth2: ${data.capabilities.oauth2Ready ? 'configurado' : 'sin secreto'} | ` +
        `Turnstile: ${data.capabilities.turnstileReady ? 'configurado' : 'sin claves'}`;

    const weights = document.getElementById('vfWeights');
    weights.innerHTML = '';
    for (const [key, value] of Object.entries(c.riskEngine.weights)) {
        const row = document.createElement('label');
        row.textContent = `${key}: `;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.max = '100';
        input.value = value;
        input.dataset.weight = key;
        row.appendChild(input);
        weights.appendChild(row);
    }

    const manual = document.getElementById('vfManualList');
    manual.innerHTML = '';
    for (const review of data.manualReviews || []) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(review.userTag)}</strong> | ${esc(review.riskScore)}/100</span>`;
        for (const action of ['approve', 'kick', 'ban']) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mini-btn';
            btn.textContent = action === 'approve' ? 'Aprobar' : action;
            btn.onclick = () => resolveVerificationReview(review.userId, action);
            row.appendChild(btn);
        }
        manual.appendChild(row);
    }

    const whitelist = document.getElementById('vfWhitelist');
    const blacklist = document.getElementById('vfBlacklist');
    whitelist.innerHTML = '';
    blacklist.innerHTML = '';
    for (const id of data.whitelist || []) whitelist.appendChild(makeVerificationListRow(id, 'whitelist'));
    for (const id of data.blacklist || []) blacklist.appendChild(makeVerificationListRow(id, 'blacklist'));

    const logs = document.getElementById('vfLogList');
    logs.innerHTML = '';
    for (const log of data.logs || []) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(log.outcome)}</strong> | ${esc(log.userTag)} | Riesgo ${esc(log.riskScore)}</span><small>${esc(new Date(log.timestamp).toLocaleString())}</small>`;
        logs.appendChild(row);
    }
}

function makeVerificationListRow(userId, listType) {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<span><code>${esc(userId)}</code></span>`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'mini-btn contrast outline';
    remove.textContent = 'Quitar';
    remove.onclick = () => changeVerificationList(listType, 'remove', userId);
    row.appendChild(remove);
    return row;
}

async function changeVerificationList(listType, action, userId) {
    await apiJson('/api/verification/list', 'POST', { guildId: currentGuildId, listType, action, userId });
    notify('ok', 'Lista actualizada.');
    await loadVerificationState();
}

async function resolveVerificationReview(userId, action) {
    await apiJson('/api/verification/review', 'POST', { guildId: currentGuildId, userId, action });
    notify('ok', action === 'approve' ? 'Verificación aprobada.' : 'Revisión rechazada.');
    await loadVerificationState();
}

async function saveVerificationConfig() {
    const weights = {};
    document.querySelectorAll('#vfWeights [data-weight]').forEach((input) => {
        weights[input.dataset.weight] = Number(input.value);
    });
    const config = {
        enabled: document.getElementById('vfEnabled').checked,
        verificationChannelId: document.getElementById('vfVerificationChannel').value || null,
        unverifiedRoleId: document.getElementById('vfUnverifiedRole').value || null,
        verifiedRoleId: document.getElementById('vfVerifiedRole').value || null,
        logsChannelId: document.getElementById('vfLogsChannel').value || null,
        reviewChannelId: document.getElementById('vfReviewChannel').value || null,
        panelEmbed: {
            title: document.getElementById('vfPanelTitle').value,
            description: document.getElementById('vfPanelDescription').value,
            buttonLabel: document.getElementById('vfPanelButton').value,
            color: document.getElementById('vfPanelColor').value,
            footerText: document.getElementById('vfPanelFooter').value,
            thumbnailUrl: document.getElementById('vfPanelThumbnail').value.trim() || null,
            imageUrl: document.getElementById('vfPanelImage').value.trim() || null,
        },
        accountSecurity: {
            minAccountAgeDays: Number(document.getElementById('vfMinAge').value),
            requireAvatar: document.getElementById('vfRequireAvatar').checked,
            requireMfaOAuth: document.getElementById('vfRequireMfa').checked,
            blockDisposableEmail: document.getElementById('vfDisposable').checked,
            useOAuth2: document.getElementById('vfOauth').checked,
        },
        alternativeAccounts: {
            enabled: document.getElementById('vfAltEnabled').checked,
            checkNetworkHash: document.getElementById('vfAltNetwork').checked,
            checkNameSimilarity: document.getElementById('vfAltName').checked,
            nameSimilarityThreshold: Number(document.getElementById('vfAltThreshold').value),
            checkPostBanJoinWindowMinutes: Number(document.getElementById('vfAltBanWindow').value),
            networkHashRetentionHours: Number(document.getElementById('vfAltRetention').value),
        },
        networkIntel: {
            blockVpnProxy: document.getElementById('vfVpn').checked,
            geoblockMode: document.getElementById('vfGeoMode').value,
            countriesText: document.getElementById('vfCountries').value,
        },
        browserSecurity: {
            captchaMode: document.getElementById('vfCaptcha').value,
            honeypotEnabled: document.getElementById('vfHoneypot').checked,
            automationChecksEnabled: document.getElementById('vfAutomation').checked,
            csrfStrict: document.getElementById('vfCsrf').checked,
            minSubmitSeconds: Number(document.getElementById('vfMinSubmit').value),
        },
        deviceSecurity: {
            blockKnownHeadless: document.getElementById('vfHeadless').checked,
            requireAcceptLanguage: document.getElementById('vfLanguage').checked,
            maxConcurrentSessionsPerUser: Number(document.getElementById('vfSessions').value),
        },
        verificationRules: {
            maxAttemptsPerWindow: Number(document.getElementById('vfMaxAttempts').value),
            attemptWindowMinutes: Number(document.getElementById('vfAttemptWindow').value),
            linkExpiryMinutes: Number(document.getElementById('vfLinkExpiry').value),
            sanctionAction: document.getElementById('vfSanction').value,
            timeoutMinutes: Number(document.getElementById('vfTimeout').value),
            deferWelcomeAutorole: document.getElementById('vfDeferAutorole').checked,
        },
        riskEngine: {
            reviewThreshold: Number(document.getElementById('vfReviewThreshold').value),
            blockThreshold: Number(document.getElementById('vfBlockThreshold').value),
            weights,
        },
        advanced: {
            requireConsent: document.getElementById('vfConsentRequired').checked,
            consentText: document.getElementById('vfConsentText').value,
            logRetentionDays: Number(document.getElementById('vfLogRetention').value),
            maxLogsStored: Number(document.getElementById('vfMaxLogs').value),
            encryptStoredNotes: document.getElementById('vfEncryptNotes').checked,
        },
    };
    await apiJson('/api/verification/config', 'POST', { guildId: currentGuildId, config });
    notify('ok', 'Configuración de verificación guardada.');
    await loadVerificationState();
}

async function loadAiSettings() {
    const data = await apiJson('/api/ai/config');
    const ai = data.ai;
    document.getElementById('aiEnabled').checked = ai.enabled;
    document.getElementById('aiAllowProjectContext').checked = ai.allowProjectContext;
    document.getElementById('aiModel').value = ai.model;
    document.getElementById('aiDailyLimit').value = ai.dailyLimitPerUser;
    document.getElementById('aiAdditionalInstructions').value = ai.additionalInstructions;
    document.getElementById('aiOwnerIds').value = ai.ownerIds.join(', ');
    document.getElementById('aiOwnerIds').disabled = ai.ownerIdsLocked;
    document.getElementById('aiOwnerIdsHelp').textContent = ai.ownerIdsLocked
        ? 'Los permisos están fijados por IA_OWNER_IDS en el entorno y no se pueden cambiar desde el dashboard.'
        : 'Si no se indica ningún ID, solo los administradores de Discord pueden usar los modos bot/dev.';
    document.getElementById('aiProviderStatus').textContent = ai.apiKeyConfigured
    ? `Clave de ${ai.provider} configurada · modelo ${ai.model}`
    : `Falta GEMINI_API_KEY en el entorno para usar ${ai.provider}.`;
    document.getElementById('aiRequestsToday').textContent = formatNumber(ai.usage.totalRequests);
    document.getElementById('aiTokensToday').textContent =
        `${formatNumber(ai.usage.inputTokens)} / ${formatNumber(ai.usage.outputTokens)}`;
    document.getElementById('aiModesToday').textContent =
        Object.entries(ai.usage.byMode).map(([mode, count]) => `${mode}: ${formatNumber(count)}`).join(' · ') || 'Sin consultas';
}
async function loadModerationLive() {
    if (!currentGuildId) return;
    const data = await apiJson(`/api/moderation/live?guildId=${encodeURIComponent(currentGuildId)}`);

    const bansBox = document.getElementById('liveBansList');
    bansBox.innerHTML = data.bans.length === 0 ? '<small>No hay usuarios baneados.</small>' : '';
    for (const b of data.bans) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(b.tag)}</strong><br><small>${esc(b.reason)}</small></span>`;
        const btn = document.createElement('button');
        btn.className = 'mini-btn outline';
        btn.textContent = 'Desbanear';
        btn.onclick = async () => {
            if (!window.confirm(`¿Desbanear a "${b.tag}"?`)) return;

            try {
                await apiJson('/api/moderation/unban', 'POST', { guildId: currentGuildId, userId: b.userId });
                notify('ok', `${b.tag} desbaneado y notificado.`);
                await loadModerationLive();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(btn);
        bansBox.appendChild(row);
    }

    const mutesBox = document.getElementById('liveMutesList');
    mutesBox.innerHTML = data.activeMutes.length === 0 ? '<small>Sin mutes activos.</small>' : '';
    for (const m of data.activeMutes) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(m.tag)}</strong><br><small>Expira: ${new Date(m.expiresAt).toLocaleString()}</small></span>`;
        const btn = document.createElement('button');
        btn.className = 'mini-btn outline';
        btn.textContent = 'Quitar Mute';
        btn.onclick = async () => {
            if (!window.confirm(`¿Retirar el mute de "${m.tag}"?`)) return;

            try {
                await apiJson('/api/moderation/unmute', 'POST', { guildId: currentGuildId, userId: m.userId });
                notify('ok', 'Mute retirado.');
                await loadModerationLive();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(btn);
        mutesBox.appendChild(row);
    }

    const warnsBox = document.getElementById('liveWarnsList');
    warnsBox.innerHTML = data.warningsSummary.length === 0 ? '<small>Sin advertencias registradas.</small>' : '';
    for (const w of data.warningsSummary) {
        const row = document.createElement('div');
        row.className = 'item-row';
        const latest = w.items[0];
        row.innerHTML = `<span><strong>${esc(w.tag)}</strong> (${w.count})<br><small>Último #${latest.id}: ${esc(latest.reason)}</small></span>`;
        const btn = document.createElement('button');
        btn.className = 'mini-btn contrast outline';
        btn.textContent = 'Limpiar';
        btn.onclick = async () => {
            if (!window.confirm(`¿Eliminar todas las advertencias de "${w.tag}"? Esta acción no se puede deshacer.`)) return;

            try {
                await apiJson('/api/moderation/warn-remove', 'POST', { guildId: currentGuildId, userId: w.userId, all: true });
                notify('ok', `Warns de ${w.tag} limpiados.`);
                await loadModerationLive();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(btn);
        warnsBox.appendChild(row);
    }
}

async function loadXpUsers() {
    if (!currentGuildId) return;
    const q = document.getElementById('xpUserSearch').value.trim();
    const data = await apiJson(`/api/xp/users?guildId=${encodeURIComponent(currentGuildId)}&query=${encodeURIComponent(q)}`);
    const box = document.getElementById('xpUsersTable');
    box.innerHTML = data.users.length === 0 ? '<small>No se encontraron usuarios en XP.</small>' : '';
    for (const u of data.users) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(u.username)}</strong> (<code>${esc(u.userId)}</code>) — Nivel <strong>${u.level}</strong> • ${u.totalXp} XP • ${u.messagesCount} msgs • ${u.voiceMinutes}m voz</span>`;
        const pick = document.createElement('button');
        pick.className = 'mini-btn secondary outline';
        pick.textContent = 'Seleccionar';
        pick.onclick = () => {
            document.getElementById('xpmUserId').value = u.userId;
        };
        row.appendChild(pick);
        box.appendChild(row);
    }
}
async function loadTicketsDetails() {
    if (!currentGuildId || !latestGuildState) return;
    const data = await apiJson(`/api/tickets/details?guildId=${encodeURIComponent(currentGuildId)}`);

    const catBox = document.getElementById('tkCategoriesList');
    catBox.innerHTML = data.categories.length === 0 ? '<small>Sin categorías.</small>' : '';
    for (const c of data.categories) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(c.key)}</strong> — ${esc(c.label)}</span>`;
        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Borrar';
        del.onclick = async () => {
            if (!window.confirm(`¿Eliminar la categoría de ticket "${c.key}"? Esta acción no se puede deshacer.`)) return;

            try {
                await apiJson('/api/tickets/category', 'POST', { guildId: currentGuildId, action: 'delete', key: c.key });
                notify('ok', `Categoría "${c.key}" eliminada.`);
                await loadTicketsDetails();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(del);
        catBox.appendChild(row);
    }
        const activeBox = document.getElementById('tkActiveList');
    activeBox.innerHTML = data.activeTickets.length === 0 ? '<small>No hay tickets abiertos.</small>' : '';
    for (const t of data.activeTickets) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span>${t.claimedBy ? '🟢' : '🔴'} <strong>${esc(t.categoryLabel)}</strong> — ${esc(t.ownerTag)}</span>`;
        const closeBtn = document.createElement('button');
        closeBtn.className = 'mini-btn contrast outline';
        closeBtn.textContent = 'Cerrar';
        closeBtn.onclick = async () => {
            if (!window.confirm(`¿Cerrar el ticket de "${t.ownerTag}" y generar su transcripción?`)) return;

            try {
                await apiJson('/api/tickets/close', 'POST', {
                    guildId: currentGuildId,
                    channelId: t.channelId,
                    reason: 'Cerrado desde Panel Web',
                });
                notify('ok', 'Ticket cerrado con transcripción.');
                await loadOverview();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(closeBtn);
        activeBox.appendChild(row);
    }

    const pmBox = document.getElementById('pmList');
    pmBox.innerHTML = '';
    const roleName = (id) => latestGuildState.roles.find((r) => r.id === id)?.name || id;
    const roleEntries = Object.entries(data.modPermissions.roles || {});
    const userEntries = Object.entries(data.modPermissions.users || {});
    if (roleEntries.length === 0 && userEntries.length === 0) {
        pmBox.innerHTML = '<small>Sin reglas en /panel-mods todavía.</small>';
    }
    const renderPmRow = (type, id, rule) => {
        const row = document.createElement('div');
        row.className = 'item-row';
        const label = type === 'role' ? `@${roleName(id)}` : `ID:${id}`;
        const flags = [
            rule.accessTickets ? 'Ver' : '',
            rule.claim ? 'Reclamar' : '',
            rule.close ? 'Cerrar' : '',
            rule.manageMembers ? 'Miembros' : '',
            rule.managePanels ? 'Paneles' : '',
        ].filter(Boolean).join(', ');
        row.innerHTML = `<span><strong>${esc(label)}</strong>: ${esc(flags || 'Ninguno')}</span>`;
        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Quitar';
        del.onclick = async () => {
            if (!window.confirm(`¿Quitar los permisos de /panel-mods de "${label}"?`)) return;

            try {
                await apiJson('/api/tickets/panel-mods', 'POST', {
                    guildId: currentGuildId,
                    action: 'delete',
                    targetType: type,
                    targetId: id,
                });
                await loadTicketsDetails();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(del);
        pmBox.appendChild(row);
    };
    for (const [id, r] of roleEntries) renderPmRow('role', id, r);
    for (const [id, r] of userEntries) renderPmRow('user', id, r);
}

async function loadAutoroles() {
    if (!currentGuildId || !latestGuildState) return;
    const data = await apiJson(`/api/autoroles?guildId=${encodeURIComponent(currentGuildId)}`);
    const box = document.getElementById('arPanelsList');
    const sel = document.getElementById('arPanelSelect');
    const prevSel = sel.value;

    box.innerHTML = data.panels.length === 0 ? '<small>No hay paneles de autoroles.</small>' : '';
    sel.innerHTML = '<option value="">-- Selecciona panel --</option>';

    for (const p of data.panels) {
        const opt = document.createElement('option');
        opt.value = p.key;
        opt.textContent = `${p.name} (${p.items.length} roles)`;
        sel.appendChild(opt);

        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><strong>${esc(p.key)}</strong> (${esc(p.style)}) — ${p.items.length} rol(es)</span>`;
        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Borrar';
        del.onclick = async () => {
            if (!window.confirm(`¿Eliminar el panel de autoroles "${p.key}"? Esta acción no se puede deshacer.`)) return;

            try {
                await apiJson('/api/autoroles/panel', 'POST', { guildId: currentGuildId, action: 'delete', name: p.key });
                await loadAutoroles();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(del);
        box.appendChild(row);
    }
    if (prevSel) sel.value = prevSel;
}

async function loadCommunityInsights() {
    if (!currentGuildId || !latestGuildState) return;
    const data = await apiJson(`/api/community/insights?guildId=${encodeURIComponent(currentGuildId)}`);

    // Sugerencias
    const sugBox = document.getElementById('suggestionsList');
    sugBox.innerHTML = data.suggestions.length === 0 ? '<small>Sin sugerencias.</small>' : '';
    for (const s of data.suggestions) {
        const row = document.createElement('div');
        row.className = 'item-row';
        const statusLabel = {
    pending: 'Pendiente',
    approved: 'Aprobada',
    implemented: 'Implementada',
    rejected: 'Rechazada',
}[s.status] || esc(s.status);

const reasonHtml = s.staffReason
    ? `<br><small><strong>Motivo:</strong> ${esc(s.staffReason)}</small>`
    : '';

row.innerHTML = `<span><strong>#${s.id}</strong> [${statusLabel}] 👍${s.up} 👎${s.down}<br><small>${esc(s.text.slice(0, 80))}</small>${reasonHtml}</span>`;
        if (s.status === 'pending') {
            const btns = document.createElement('div');
            btns.style.display = 'flex';
            btns.style.gap = '0.25rem';
            for (const [st, lbl] of [['approved', '✅'], ['implemented', '🟣'], ['rejected', '❌']]) {
                const b = document.createElement('button');
                b.className = 'mini-btn outline';
b.textContent = lbl;

const actionMeta = {
    approved: {
        label: 'Aprobar sugerencia',
        reason: 'aprobar',
    },
    implemented: {
        label: 'Marcar como implementada',
        reason: 'marcar como implementada',
    },
    rejected: {
        label: 'Rechazar sugerencia',
        reason: 'rechazar',
    },
}[st];

b.title = actionMeta.label;
b.setAttribute('aria-label', `${actionMeta.label} #${s.id}`);

b.onclick = async () => {
    const reason = window.prompt(
        `Motivo para ${actionMeta.reason} la sugerencia #${s.id} (opcional):`,
        ''
    );

    if (reason === null) return;

    try {
        await apiJson('/api/suggestions/resolve', 'POST', {
            guildId: currentGuildId,
            id: s.id,
            status: st,
            reason: reason.trim(),
        });
        notify('ok', `Sugerencia #${s.id} actualizada.`);
        loadCommunityInsights();
    } catch (err) {
        notify('err', err.message);
    }
};
                btns.appendChild(b);
            }
            row.appendChild(btns);
        }
        sugBox.appendChild(row);
    }

    // Memoria evolutiva (/historia)
    const histBox = document.getElementById('historyList');
    histBox.innerHTML = data.timeline.length === 0 ? '<small>Sin acontecimientos guardados.</small>' : '';
    for (const ev of data.timeline) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<span><code>${esc(ev.date)}</code> <strong>[${esc(ev.category)}] ${esc(ev.title)}</strong> (#${ev.id})<br><small>${esc(ev.description)}</small></span>`;
        const del = document.createElement('button');
        del.className = 'mini-btn contrast outline';
        del.textContent = 'Borrar';
        del.onclick = async () => {
            if (!window.confirm(`¿Eliminar el hito "${ev.title}" del historial? Esta acción no se puede deshacer.`)) return;

            try {
                await apiJson('/api/history/delete', 'POST', { guildId: currentGuildId, id: ev.id });
                notify('ok', `Hito "${ev.title}" eliminado del historial.`);
                await loadCommunityInsights();
            } catch (error) {
                notify('err', error.message);
            }
        };
        row.appendChild(del);
        histBox.appendChild(row);
    }

    // Nébula Intelligence
    const intel = data.intelligence;
    const alertsBox = document.getElementById('intelAlertsBox');
    alertsBox.innerHTML =
        '<strong>🚨 Alertas Activas:</strong><br>' +
        (intel.alerts.length > 0
            ? intel.alerts.map((a) => `• ${esc(a.severity)} <strong>${esc(a.title)}</strong>: ${esc(a.detail)}`).join('<br>')
            : '✅ Sin anomalías críticas.') +
        '<br><br><strong>💡 Recomendaciones:</strong><br>' +
        (intel.recommendations.map((r) => `• ${esc(r)}`).join('<br>') || 'Sin recomendaciones aún.');

    const pred = intel.predictions;
    document.getElementById('intelPredictionsBox').innerHTML =
        `<strong>🔮 Predicciones (Confianza: ${esc(pred.confidence)} | ${pred.daysWithData}d analizados):</strong><br>` +
        `• Mensajes: ${esc(pred.messages.trend)} | ~${pred.messages.next7d} (7d) | ~${pred.messages.next30d} (30d)<br>` +
        `• Voz: ${esc(pred.voice.trend)} | ~${pred.voice.next7dMinutes}m (7d) | ~${pred.voice.next30dMinutes}m (30d)<br>` +
        `• Miembros neto: ${esc(pred.members.trend)} | ${pred.members.next7dNet >= 0 ? '+' : ''}${pred.members.next7dNet} (7d) | ${pred.members.next30dNet >= 0 ? '+' : ''}${pred.members.next30dNet} (30d)`;

    const chHealth = intel.channelHealth;
    document.getElementById('intelChannelsBox').innerHTML =
        '<strong>🔥 Top Canales (7d):</strong> ' +
        (chHealth.topActive.slice(0, 5).map((c) => `#${esc(c.name)} (${c.last7})`).join(', ') || 'Sin datos') +
        '<br><strong>📉 Canales en caída:</strong> ' +
        (chHealth.decliningChannels.map((c) => `#${esc(c.name)} (${c.changePercent}%)`).join(', ') || 'Ninguno');

    const hm = intel.heatmap;
    const hmLines = [];
    for (let h = 0; h < 24; h += 1) {
        const val = hm.hourTotals[h];
        const bars = Math.round((val / hm.maxHourVal) * 12);
        hmLines.push(`${String(h).padStart(2, '0')}:00 ${'█'.repeat(bars)}${'░'.repeat(12 - bars)} ${val}`);
    }
    document.getElementById('intelHeatmapPre').textContent = hmLines.join('\n');

    // Salas activas & temáticas
    const themes = intel.voiceThemes;
    const roomsCount = latestGuildState.activeVoiceRooms?.length || 0;
    document.getElementById('vrActiveAndThemes').innerHTML =
        `<strong>Salas temporales abiertas ahora:</strong> ${roomsCount}<br>` +
        `<strong>Temáticas (30d, ${themes.totalMinutes} min):</strong> ` +
        (themes.items.map((t) => `${esc(t.theme)} (${t.minutes}m / ${t.percent}%)`).join(' • ') || 'Sin datos aún');
}
function configureDashboardAuth(auth, oauthEnabled = dashboardOAuthEnabled) {
    dashboardAuth = auth;
    dashboardOAuthEnabled = oauthEnabled;
    document.getElementById('discordLoginBtn').classList.toggle('hidden', !oauthEnabled);
    document.getElementById('discordLoginHelp').classList.toggle('hidden', !oauthEnabled);

    const memberMode = auth?.kind === 'discord';
    const commandTab = document.getElementById('dashCommandTab');
    commandTab.classList.toggle('hidden', !memberMode);
    document.querySelectorAll('.tabs-nav .tab-btn').forEach((button) => {
        if (button.id !== 'dashCommandTab') button.classList.toggle('hidden', memberMode);
    });

    if (memberMode) {
        document.querySelectorAll('.tab-panel').forEach((panel) => {
            panel.classList.toggle('hidden', panel.id !== 'tabCommands');
        });
        document.querySelectorAll('.tab-btn').forEach((button) => {
            button.classList.remove('active');
            button.classList.add('outline', 'secondary');
        });
        commandTab.classList.add('active');
        commandTab.classList.remove('outline', 'secondary');
        document.getElementById('tabCommands').classList.remove('hidden');
    } else {
        document.querySelectorAll('.tab-panel').forEach((panel) => {
            panel.classList.toggle('hidden', panel.id !== 'tabResumen');
        });
        document.querySelectorAll('.tabs-nav .tab-btn').forEach((button) => {
            button.classList.remove('active');
            button.classList.add('outline', 'secondary');
        });
        const summaryTab = document.querySelector('.tabs-nav .tab-btn[data-tab="tabResumen"]');
        summaryTab?.classList.add('active');
        summaryTab?.classList.remove('outline', 'secondary');
        commandTab.classList.add('hidden');
    }
}

function fillOptions(select, items, placeholder, selectedValue = '') {
    select.replaceChildren();
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = placeholder;
    select.appendChild(empty);
    for (const item of items) {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        select.appendChild(option);
    }
    select.value = selectedValue;
}

async function loadMemberCommandDashboard() {
    const query = currentGuildId ? `?guildId=${encodeURIComponent(currentGuildId)}` : '';
    const data = await apiJson(`/api/commands/catalog${query}`);
    commandCatalog = data;
    latestGuildState = data.guildState;

    document.getElementById('botTag').textContent = data.user?.username || 'Discord';
    document.getElementById('botStatusText').textContent = 'Sesión de miembro • permisos comprobados por servidor';
    if (data.user?.avatar && data.user?.id) {
        document.getElementById('botAvatar').src =
            `https://cdn.discordapp.com/avatars/${encodeURIComponent(data.user.id)}/${encodeURIComponent(data.user.avatar)}.png?size=128`;
    } else {
        document.getElementById('botAvatar').src = 'https://cdn.discordapp.com/embed/avatars/0.png';
    }

    const guildSelect = document.getElementById('guildSelect');
    guildSelect.replaceChildren();
    for (const guild of data.guilds) {
        const option = document.createElement('option');
        option.value = guild.id;
        option.textContent = guild.name;
        guildSelect.appendChild(option);
    }

    if (!data.guildState) {
        currentGuildId = '';
        document.getElementById('commandUserLabel').textContent =
            'No se encontró un servidor donde estén tanto tu cuenta como el bot.';
        document.getElementById('slashCommandSelect').replaceChildren();
        document.getElementById('slashOptionFields').replaceChildren();
        document.getElementById('slashCommandResult').replaceChildren();
        return;
    }

    currentGuildId = data.guildState.id;
    guildSelect.value = currentGuildId;
    document.getElementById('commandUserLabel').textContent =
        `${data.user?.username || 'Miembro'} • ${data.guildState.name}`;
    renderSlashCommandCatalog(data.commands, data.guildState);
}

function renderSlashCommandCatalog(commands, guildState) {
    const select = document.getElementById('slashCommandSelect');
    const selectedName = select.value;
    select.replaceChildren();
    for (const command of commands) {
        const option = document.createElement('option');
        option.value = command.name;
        option.textContent = `/${command.name} — ${command.description || ''}`;
        select.appendChild(option);
    }
    if (commands.some((command) => command.name === selectedName)) select.value = selectedName;

    fillOptions(
        document.getElementById('slashContextChannel'),
        guildState.channels.filter((channel) => channel.canSendContext).map((channel) => ({
            value: channel.id,
            label: `${channel.type === 2 || channel.type === 13 ? '🔊 ' : '#'}${channel.name}`,
        })),
        '-- Sin canal de contexto --',
        guildState.channels.find((channel) => channel.canSendContext)?.id || ''
    );
    renderSlashCommandForm();
}

function getSelectedSlashOptions() {
    const command = commandCatalog?.commands?.find(
        (item) => item.name === document.getElementById('slashCommandSelect').value
    );
    if (!command) return [];
    const rootOptions = command.options || [];
    const groups = rootOptions.filter((option) => option.type === 2);
    if (groups.length) {
        const group = groups.find((option) => option.name === document.getElementById('slashGroupSelect').value);
        const subcommand = group?.options?.find(
            (option) => option.name === document.getElementById('slashSubcommandSelect').value
        );
        return subcommand?.options || [];
    }
    const subcommands = rootOptions.filter((option) => option.type === 1);
    if (subcommands.length) {
        const subcommand = subcommands.find(
            (option) => option.name === document.getElementById('slashSubcommandSelect').value
        );
        return subcommand?.options || [];
    }
    return rootOptions;
}

function renderSlashCommandForm() {
    const command = commandCatalog?.commands?.find(
        (item) => item.name === document.getElementById('slashCommandSelect').value
    );
    const groupWrap = document.getElementById('slashGroupWrap');
    const subcommandWrap = document.getElementById('slashSubcommandWrap');
    const groupSelect = document.getElementById('slashGroupSelect');
    const subcommandSelect = document.getElementById('slashSubcommandSelect');
    if (!command) {
        groupWrap.classList.add('hidden');
        subcommandWrap.classList.add('hidden');
        document.getElementById('slashOptionFields').replaceChildren();
        return;
    }

    const rootOptions = command.options || [];
    const groups = rootOptions.filter((option) => option.type === 2);
    const subcommands = rootOptions.filter((option) => option.type === 1);
    if (groups.length) {
        groupWrap.classList.remove('hidden');
        fillOptions(groupSelect, groups.map((group) => ({ value: group.name, label: group.name })),
            '-- Selecciona grupo --', groupSelect.value);
        const currentGroup = groups.find((group) => group.name === groupSelect.value) || groups[0];
        groupSelect.value = currentGroup.name;
        const groupSubs = (currentGroup.options || []).filter((option) => option.type === 1);
        subcommandWrap.classList.remove('hidden');
        fillOptions(subcommandSelect, groupSubs.map((sub) => ({ value: sub.name, label: `${sub.name} — ${sub.description || ''}` })),
            '-- Selecciona subcomando --', subcommandSelect.value);
        if (!groupSubs.some((sub) => sub.name === subcommandSelect.value)) {
            subcommandSelect.value = groupSubs[0]?.name || '';
        }
    } else if (subcommands.length) {
        groupWrap.classList.add('hidden');
        subcommandWrap.classList.remove('hidden');
        fillOptions(subcommandSelect, subcommands.map((sub) => ({ value: sub.name, label: `${sub.name} — ${sub.description || ''}` })),
            '-- Selecciona subcomando --', subcommandSelect.value);
        if (!subcommands.some((sub) => sub.name === subcommandSelect.value)) {
            subcommandSelect.value = subcommands[0]?.name || '';
        }
    } else {
        groupWrap.classList.add('hidden');
        subcommandWrap.classList.add('hidden');
    }

    renderSlashOptionFields(getSelectedSlashOptions());
}

function renderSlashOptionFields(options) {
    const container = document.getElementById('slashOptionFields');
    container.replaceChildren();
    const channels = commandCatalog?.guildState?.channels || [];
    const roles = commandCatalog?.guildState?.roles || [];

    for (const option of options) {
        const label = document.createElement('label');
        label.textContent = `${option.name}${option.required ? ' *' : ''}${option.description ? ` — ${option.description}` : ''}`;
        let input;
        if (option.type === 5) {
            input = document.createElement('select');
            fillOptions(input, [
                { value: 'true', label: 'Sí' },
                { value: 'false', label: 'No' },
            ], option.required ? '-- Selecciona --' : '-- Sin cambio --');
        } else if (option.type === 7 || option.type === 8 || (option.type === 3 && option.choices?.length)) {
            input = document.createElement('select');
            let items;
            if (option.type === 7) {
                items = channels
                    .filter((channel) => !option.channel_types?.length || option.channel_types.includes(channel.type))
                    .map((channel) => ({
                        value: channel.id,
                        label: `${channel.type === 2 || channel.type === 13 ? '🔊 ' : '#'}${channel.name}`,
                    }));
            } else if (option.type === 8) {
                items = roles.map((role) => ({
                    value: role.id,
                    label: `${role.everyone ? '@everyone' : '@'}${role.name}${role.managed ? ' (administrado)' : ''}`,
                }));
            } else {
                items = option.choices.map((choice) => ({
                    value: String(choice.value),
                    label: choice.name,
                }));
            }
            fillOptions(input, items, option.required ? '-- Selecciona --' : '-- Sin cambio --');
        } else {
            input = document.createElement('input');
            if (option.type === 4 || option.type === 10) {
                input.type = 'number';
                input.step = option.type === 4 ? '1' : 'any';
                if (option.min_value !== undefined) input.min = option.min_value;
                if (option.max_value !== undefined) input.max = option.max_value;
            } else {
                input.type = 'text';
                if (option.max_length !== undefined) input.maxLength = option.max_length;
                if (option.min_length !== undefined) input.minLength = option.min_length;
                if (option.type === 6 || option.type === 9) input.placeholder = 'ID de Discord';
            }
        }
        input.dataset.slashOption = option.name;
        input.dataset.slashType = String(option.type);
        input.required = Boolean(option.required);
        label.appendChild(input);
        container.appendChild(label);
    }
}

function collectSlashCommandValues() {
    const values = {};
    for (const input of document.querySelectorAll('[data-slash-option]')) {
        if (input.value === '') continue;
        const type = Number(input.dataset.slashType);
        if (type === 4 || type === 10) values[input.dataset.slashOption] = Number(input.value);
        else values[input.dataset.slashOption] = input.value;
    }
    return values;
}

function needsSlashConfirmation(commandName, selection) {
    if (commandName === 'configurar-comando') return false;
    if (commandName === 'quitar-anuncio' && !selection.values.nombre) return false;
    const action = [
        commandName,
        selection.subcommandGroup,
        selection.subcommand,
        selection.values.accion,
    ]
        .filter(Boolean)
        .join('-')
        .toLowerCase();
    return /(^|[-_])(ban|kick|timeout|unban|unwarn|clear|delete|remove|eliminar|quitar|reset|limpiar|cerrar|lock|unlock|desactivar|unexclude|disable)([-_]|$)/.test(action);
}

function appendEmbed(parent, embed) {
    const card = document.createElement('article');
    card.className = 'embed-preview-box';
    if (Number.isInteger(embed.color)) {
        card.style.borderLeftColor = `#${embed.color.toString(16).padStart(6, '0')}`;
    }
    if (embed.author?.name) {
        const author = document.createElement('small');
        author.textContent = embed.author.name;
        card.appendChild(author);
    }
    if (embed.title) {
        const title = document.createElement('h5');
        title.textContent = embed.title;
        card.appendChild(title);
    }
    if (embed.description) {
        const description = document.createElement('p');
        description.textContent = embed.description;
        card.appendChild(description);
    }
    for (const field of embed.fields || []) {
        const row = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = field.name;
        const value = document.createElement('p');
        value.textContent = field.value;
        row.append(name, value);
        card.appendChild(row);
    }
    if (embed.image?.url) {
        try {
            const imageUrl = new URL(embed.image.url);
            if (['https:', 'http:'].includes(imageUrl.protocol)) {
                const image = document.createElement('img');
                image.src = imageUrl.href;
                image.alt = 'Imagen del embed';
                image.loading = 'lazy';
                image.style.maxWidth = '100%';
                card.appendChild(image);
            }
        } catch { /* Invalid embed images are omitted from the preview. */ }
    }
    if (embed.footer?.text) {
        const footer = document.createElement('small');
        footer.textContent = embed.footer.text;
        card.appendChild(footer);
    }
    parent.appendChild(card);
}

function appendCommandComponents(parent, rows, collectorId) {
    for (const row of rows || []) {
        const rowNode = document.createElement('div');
        rowNode.className = 'grid';
        for (const component of row.components || []) {
            if (component.type === 2) {
                if (component.style === 5 && component.url) {
                    try {
                        const url = new URL(component.url);
                        if (!['https:', 'http:'].includes(url.protocol)) continue;
                        const link = document.createElement('a');
                        link.href = url.href;
                        link.target = '_blank';
                        link.rel = 'noopener noreferrer';
                        link.textContent = component.label || 'Abrir enlace';
                        link.className = 'button secondary';
                        rowNode.appendChild(link);
                    } catch { /* Invalid links are not rendered. */ }
                    continue;
                }
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = component.label || 'Continuar';
                button.disabled = Boolean(component.disabled) || !collectorId;
                button.className = component.style === 4 ? 'contrast' : 'secondary';
                button.addEventListener('click', () => sendCommandComponent(collectorId, component.custom_id, []));
                rowNode.appendChild(button);
                continue;
            }

            if (component.type === 3) {
                const select = document.createElement('select');
                const isMulti = Number(component.max_values) > 1;
                select.multiple = isMulti;
                select.required = Number(component.min_values) > 0;
                if (component.placeholder) {
                    const placeholder = document.createElement('option');
                    placeholder.value = '';
                    placeholder.textContent = component.placeholder;
                    select.appendChild(placeholder);
                }
                for (const item of component.options || []) {
                    const option = document.createElement('option');
                    option.value = item.value;
                    option.textContent = item.label;
                    select.appendChild(option);
                }
                rowNode.appendChild(select);
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Aplicar selección';
                button.className = 'secondary';
                button.disabled = !collectorId;
                button.addEventListener('click', () => {
                    const selected = Array.from(select.selectedOptions).map((option) => option.value).filter(Boolean);
                    if (selected.length < Number(component.min_values || 0)) {
                        notify('err', 'Selecciona al menos una opción.');
                        return;
                    }
                    sendCommandComponent(collectorId, component.custom_id, selected);
                });
                rowNode.appendChild(button);
                continue;
            }

            if ([5, 6, 7, 8].includes(component.type)) {
                const input = document.createElement('input');
                input.type = 'text';
                input.placeholder = 'ID(s) de Discord separados por coma';
                rowNode.appendChild(input);
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Aplicar selección';
                button.className = 'secondary';
                button.disabled = !collectorId;
                button.addEventListener('click', () => {
                    const selected = input.value.split(',').map((value) => value.trim()).filter(Boolean);
                    if (!selected.length) {
                        notify('err', 'Introduce al menos un ID de Discord.');
                        return;
                    }
                    sendCommandComponent(collectorId, component.custom_id, selected);
                });
                rowNode.appendChild(button);
            }
        }
        parent.appendChild(rowNode);
    }
}

function renderSlashCommandResult(result) {
    const container = document.getElementById('slashCommandResult');
    container.replaceChildren();
    const messages = Array.isArray(result.messages) ? result.messages : [];
    if (!messages.length) {
        const note = document.createElement('p');
        note.textContent = 'Comando ejecutado. No generó una respuesta visible.';
        container.appendChild(note);
    }
    for (const message of messages) {
        if (!message) continue;
        const messageBox = document.createElement('article');
        if (message.content) {
            const content = document.createElement('p');
            content.textContent = message.content;
            content.style.whiteSpace = 'pre-wrap';
            messageBox.appendChild(content);
        }
        for (const embed of message.embeds || []) appendEmbed(messageBox, embed);
        for (const file of message.files || []) {
            const base64 = file.attachment?.base64;
            if (base64 && !file.attachment?.omitted) {
                const link = document.createElement('a');
                link.href = `data:application/octet-stream;base64,${base64}`;
                link.download = file.name || 'archivo.txt';
                link.textContent = `Descargar ${link.download}`;
                messageBox.appendChild(link);
            }
        }
        appendCommandComponents(messageBox, message.components, result.collectorId);
        container.appendChild(messageBox);
    }
}

async function sendCommandComponent(collectorId, customId, values) {
    try {
        const result = await apiJson('/api/commands/components', 'POST', {
            guildId: currentGuildId,
            collectorId,
            customId,
            values,
        });
        renderSlashCommandResult(result);
    } catch (error) {
        notify('err', error.message);
    }
}

// === EVENT LISTENERS ===
document.getElementById('guildSelect').addEventListener('change', (e) => {
    currentGuildId = e.target.value;
    loadOverview();
});
document.getElementById('slashCommandSelect').addEventListener('change', renderSlashCommandForm);
document.getElementById('slashGroupSelect').addEventListener('change', renderSlashCommandForm);
document.getElementById('slashSubcommandSelect').addEventListener('change', () => {
    renderSlashOptionFields(getSelectedSlashOptions());
});
document.getElementById('slashCommandForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const commandName = document.getElementById('slashCommandSelect').value;
    if (!currentGuildId || !commandName) {
        notify('err', 'Selecciona un servidor y un comando.');
        return;
    }

    const button = document.getElementById('slashRunButton');
    const previousLabel = button.textContent;
    const selection = {
        subcommandGroup: document.getElementById('slashGroupWrap').classList.contains('hidden')
            ? null
            : document.getElementById('slashGroupSelect').value,
        subcommand: document.getElementById('slashSubcommandWrap').classList.contains('hidden')
            ? null
            : document.getElementById('slashSubcommandSelect').value,
        values: collectSlashCommandValues(),
    };
    const confirmationRequired = needsSlashConfirmation(commandName, selection);
    if (confirmationRequired) {
        const action = [selection.subcommandGroup, selection.subcommand].filter(Boolean).join(' ');
        const guildName = commandCatalog?.guildState?.name || 'este servidor';
        const label = `/${commandName}${action ? ` ${action}` : ''}`;
        if (!window.confirm(`¿Confirmas ejecutar ${label} en ${guildName}? Esta acción puede modificar o eliminar datos del servidor.`)) {
            return;
        }
    }

    button.disabled = true;
    button.textContent = 'Ejecutando...';
    document.getElementById('slashCommandResult').replaceChildren();
    try {
        const result = await apiJson('/api/commands/execute', 'POST', {
            guildId: currentGuildId,
            commandName,
            channelId: document.getElementById('slashContextChannel').value || null,
            selection,
            confirmed: confirmationRequired,
        });
        renderSlashCommandResult(result);
    } catch (error) {
        notify('err', error.message);
    } finally {
        button.disabled = false;
        button.textContent = previousLabel;
    }
});

document.getElementById('discordLoginBtn').addEventListener('click', () => {
    window.location.assign('/api/auth/discord');
});
const refreshBtn = document.getElementById('refreshBtn');

refreshBtn.addEventListener('click', async () => {
    const originalText = refreshBtn.textContent;
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'Sincronizando...';

    try {
        await loadOverview();
        notify('ok', 'Panel sincronizado.');
    } catch (error) {
        notify('err', error.message);
    } finally {
        refreshBtn.disabled = false;
        refreshBtn.textContent = originalText;
    }
});
document.getElementById('logoutBtn').addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' });
    dashboardAuth = null;
    currentGuildId = '';
    dashView.classList.add('hidden');
    loginView.classList.remove('hidden');
});

document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    loginAlert.classList.add('hidden');
    try {
        const data = await apiJson('/api/login', 'POST', { password: document.getElementById('loginPassword').value });
        configureDashboardAuth(data.auth || { kind: 'master' });
        document.getElementById('loginPassword').value = '';
        loginView.classList.add('hidden');
        dashView.classList.remove('hidden');
        await loadOverview();
    } catch (err) {
        loginAlert.textContent = err.message;
        loginAlert.classList.remove('hidden');
    }
});

document.getElementById('presenceForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/presence', 'POST', {
            status: document.getElementById('pStatus').value,
            type: document.getElementById('pType').value,
            text: document.getElementById('pText').value,
        });
        notify('ok', 'Presencia actualizada en Discord.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('msgAsEmbed').addEventListener('change', (e) => {
    document.getElementById('embedExtras').classList.toggle('hidden', !e.target.checked);
});

document.getElementById('msgForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/send-message', 'POST', {
            channelId: document.getElementById('msgChannel').value,
            asEmbed: document.getElementById('msgAsEmbed').checked,
            embedTitle: document.getElementById('msgEmbedTitle').value,
            embedColor: document.getElementById('msgEmbedColor').value,
            message: document.getElementById('msgText').value,
        });
        document.getElementById('msgText').value = '';
        notify('ok', 'Mensaje enviado al canal.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('modConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/moderation', 'POST', {
            guildId: currentGuildId,
            logChannelId: document.getElementById('cfgLogChannel').value,
            sanctionsChannelId: document.getElementById('cfgSanctionsChannel').value,
            muteRoleId: document.getElementById('cfgMuteRole').value,
            appealUrl: document.getElementById('cfgAppealUrl').value,
            rejoinInviteUrl: document.getElementById('cfgRejoinInviteUrl').value,
        });
        notify('ok', 'Configuración base de moderación guardada.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('securityConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/security', 'POST', {
            guildId: currentGuildId,
            raidModeActive: document.getElementById('arRaidModeActive').checked,
            automod: {
                enabled: document.getElementById('amEnabled').checked,
                blockInvites: document.getElementById('amInvites').checked,
                blockLinks: document.getElementById('amLinks').checked,
                antiFlood: document.getElementById('amFlood').checked,
                maxMentions: document.getElementById('amMaxMentions').value,
                floodMaxMessages: document.getElementById('amFloodMsgs').value,
                floodWindowSeconds: document.getElementById('amFloodSecs').value,
                timeoutSeconds: document.getElementById('amTimeoutSecs').value,
                blockedWordsText: document.getElementById('amBlockedWords').value,
                exemptRoles: getMultiValues(document.getElementById('amExemptRoles')),
                exemptChannels: getMultiValues(document.getElementById('amExemptChannels')),
            },
            antiraid: {
                enabled: document.getElementById('arEnabled').checked,
                maxJoins: document.getElementById('arMaxJoins').value,
                windowSeconds: document.getElementById('arWindowSecs').value,
                minAccountAgeDays: document.getElementById('arMinAgeDays').value,
                action: document.getElementById('arAction').value,
                alertChannelId: document.getElementById('arAlertChannel').value,
                lockChannelIds: getMultiValues(document.getElementById('arLockChannels')),
            },
        });
        notify('ok', 'AutoMod y Anti-Raid actualizados.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('loadModLiveBtn').addEventListener('click', () => {
    loadModerationLive().then(() => notify('ok', 'Registros en vivo cargados.')).catch((e) => notify('err', e.message));
});

document.getElementById('quickWarnForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/moderation/warn-add', 'POST', {
            guildId: currentGuildId,
            userId: document.getElementById('qwUserId').value,
            reason: document.getElementById('qwReason').value,
        });
        e.target.reset();
        notify('ok', 'Advertencia aplicada y registrada.');
        loadModerationLive();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('xpConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/xp', 'POST', {
            guildId: currentGuildId,
            xp: {
                enabled: document.getElementById('xpEnabled').checked,
                minXp: document.getElementById('xpMin').value,
                maxXp: document.getElementById('xpMax').value,
                cooldownSeconds: document.getElementById('xpCooldown').value,
                channelMode: document.getElementById('xpChannelMode').value,
                formula: {
                    type: document.getElementById('xpFormulaType').value,
                    baseXp: document.getElementById('xpFormulaBase').value,
                    linear: document.getElementById('xpFormulaLinear').value,
                    exponent: document.getElementById('xpFormulaExp').value,
                },
                levelUp: {
                    enabled: document.getElementById('xpLevelUpEnabled').checked,
                    channelId: document.getElementById('xpLevelUpChannel').value,
                    message: document.getElementById('xpLevelUpMessage').value,
                },
                voice: {
                    enabled: document.getElementById('vXpEnabled').checked,
                    minXp: document.getElementById('vXpMin').value,
                    maxXp: document.getElementById('vXpMax').value,
                    intervalSeconds: document.getElementById('vXpInterval').value,
                    minHumanMembers: document.getElementById('vXpMinHumans').value,
                    ignoreDeafened: document.getElementById('vXpIgnoreDeaf').checked,
                    ignoreMuted: document.getElementById('vXpIgnoreMute').checked,
                    ignoreAfkChannel: document.getElementById('vXpIgnoreAfk').checked,
                },
            },
        });
        notify('ok', 'Configuración de XP guardada.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('xpChApplyBtn').addEventListener('click', async () => {
    const channelId = document.getElementById('xpChPicker').value;
    const action = document.getElementById('xpChAction').value;
    if (!channelId) return notify('err', 'Elige un canal primero.');
    try {
        await apiJson('/api/xp/channels', 'POST', { guildId: currentGuildId, action, channelId });
        notify('ok', 'Canales de XP actualizados.');
        loadOverview();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('addRewardForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/xp/rewards', 'POST', {
            guildId: currentGuildId,
            action: 'add',
            level: document.getElementById('rwLevel').value,
            roleId: document.getElementById('rwRole').value,
            title: document.getElementById('rwTitle').value,
        });
        e.target.reset();
        notify('ok', 'Recompensa por nivel guardada.');
        loadOverview();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('addMultForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/xp/multipliers', 'POST', {
            guildId: currentGuildId,
            action: 'add',
            roleId: document.getElementById('multRole').value,
            value: document.getElementById('multValue').value,
        });
        e.target.reset();
        notify('ok', 'Multiplicador guardado.');
        loadOverview();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('xpSearchBtn').addEventListener('click', () => loadXpUsers());
document.getElementById('xpResetAllBtn').addEventListener('click', async () => {
    if (!confirm('¿SEGURO que deseas reiniciar la XP y nivel de TODOS los miembros del servidor?')) return;
    try {
        const res = await apiJson('/api/xp/user-manage', 'POST', { guildId: currentGuildId, action: 'reset_all' });
        notify('ok', res.message);
        loadOverview();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('xpUserManageForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/xp/user-manage', 'POST', {
            guildId: currentGuildId,
            userId: document.getElementById('xpmUserId').value,
            action: document.getElementById('xpmAction').value,
            value: document.getElementById('xpmValue').value,
        });
        notify('ok', res.message);
        loadOverview();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('ticketsConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/systems', 'POST', {
            guildId: currentGuildId,
            tickets: {
                categoryId: document.getElementById('tkCategory').value,
                logsChannelId: document.getElementById('tkLogsChannel').value,
                maxOpenPerUser: document.getElementById('tkMaxOpen').value,
                panelTitle: document.getElementById('tkPanelTitle').value,
                panelDescription: document.getElementById('tkPanelDesc').value,
            },
            applications: {
                trialRoleId: document.getElementById('appTrialRole').value,
                reviewChannelId: document.getElementById('appReviewChannel').value,
                minLevel: document.getElementById('appMinLevel').value,
                minServerDays: document.getElementById('appMinDays').value,
            },
        });
        notify('ok', 'Configuración de Tickets y Postulaciones guardada.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('tkPublishBtn').addEventListener('click', async () => {
    const chId = document.getElementById('tkPublishChannel').value;
    if (!chId) return notify('err', 'Selecciona un canal para publicar el panel.');
    try {
        await apiJson('/api/tickets/send-panel', 'POST', { guildId: currentGuildId, channelId: chId });
        notify('ok', 'Panel de Tickets publicado en Discord.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('tkAddCatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/tickets/category', 'POST', {
            guildId: currentGuildId,
            action: 'upsert',
            key: document.getElementById('tkCatKey').value,
            label: document.getElementById('tkCatLabel').value,
            emoji: document.getElementById('tkCatEmoji').value,
            description: document.getElementById('tkCatDesc').value,
            roleId: document.getElementById('tkCatRole').value,
            welcomeMessage: document.getElementById('tkCatWelcome').value,
        });
        e.target.reset();
        notify('ok', 'Categoría de ticket guardada.');
        loadTicketsDetails();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('pmTargetType').addEventListener('change', (e) => {
    const isUser = e.target.value === 'user';
    document.getElementById('pmRolePicker').classList.toggle('hidden', isUser);
    document.getElementById('pmUserId').classList.toggle('hidden', !isUser);
});

document.getElementById('pmForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const targetType = document.getElementById('pmTargetType').value;
    const targetId = targetType === 'role'
        ? document.getElementById('pmRolePicker').value
        : document.getElementById('pmUserId').value;
    try {
        await apiJson('/api/tickets/panel-mods', 'POST', {
            guildId: currentGuildId,
            action: 'upsert',
            targetType,
            targetId,
            rule: {
                accessTickets: document.getElementById('pmAccess').checked,
                claim: document.getElementById('pmClaim').checked,
                close: document.getElementById('pmClose').checked,
                manageMembers: document.getElementById('pmMembers').checked,
                managePanels: document.getElementById('pmPanels').checked,
            },
        });
        notify('ok', 'Permiso de /panel-mods guardado.');
        loadTicketsDetails();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('salasConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/xp', 'POST', {
            guildId: currentGuildId,
            voiceRooms: {
                enabled: document.getElementById('vrEnabled').checked,
                creatorChannelId: document.getElementById('vrCreatorChannel').value,
                categoryId: document.getElementById('vrCategory').value,
                defaultLimit: document.getElementById('vrDefaultLimit').value,
                fullRoomMinUsers: document.getElementById('vrFullRoomMin').value,
            },
        });
        notify('ok', 'Salas de voz temporales guardadas.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('communitySystemsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/systems', 'POST', {
            guildId: currentGuildId,
            community: {
                welcome: {
                    enabled: document.getElementById('welEnabled').checked,
                    channelId: document.getElementById('welChannel').value,
                    autoroleId: document.getElementById('welAutorole').value,
                    title: document.getElementById('welTitle').value,
                    description: document.getElementById('welDesc').value,
                },
                goodbye: {
                    enabled: document.getElementById('byeEnabled').checked,
                    channelId: document.getElementById('byeChannel').value,
                    title: document.getElementById('byeTitle').value,
                    description: document.getElementById('byeDesc').value,
                },
            },
            suggestions: {
                channelId: document.getElementById('sugChannel').value,
                xpRewardOnApprove: document.getElementById('sugXp').value,
                threadEnabled: document.getElementById('sugThread').checked,
            },
            backup: {
                enabled: document.getElementById('bkEnabled').checked,
                channelId: document.getElementById('bkChannel').value,
                interval: document.getElementById('bkInterval').value,
            },
        });
        notify('ok', 'Bienvenidas, Sugerencias y Backups guardados.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('backupNowBtn').addEventListener('click', async () => {
    try {
        const res = await apiJson('/api/backup/run', 'POST', {
            guildId: currentGuildId,
            channelId: document.getElementById('bkChannel').value,
        });
        notify('ok', `Respaldo enviado (${res.fileName}).`);
    } catch (err) { notify('err', err.message); }
});

document.getElementById('arCreatePanelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/autoroles/panel', 'POST', {
            guildId: currentGuildId,
            action: 'upsert',
            name: document.getElementById('arPanelName').value,
            style: document.getElementById('arPanelStyle').value,
            color: document.getElementById('arPanelColor').value,
            title: document.getElementById('arPanelTitle').value,
            description: document.getElementById('arPanelDesc').value,
        });
        e.target.reset();
        notify('ok', 'Panel de autoroles guardado.');
        loadAutoroles();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('arAddRoleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/autoroles/role', 'POST', {
            guildId: currentGuildId,
            panelKey: document.getElementById('arPanelSelect').value,
            roleId: document.getElementById('arRoleSelect').value,
            label: document.getElementById('arRoleLabel').value,
            emoji: document.getElementById('arRoleEmoji').value,
        });
        document.getElementById('arRoleLabel').value = '';
        document.getElementById('arRoleEmoji').value = '';
        notify('ok', 'Rol añadido al panel de autoroles.');
        loadAutoroles();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('arSendBtn').addEventListener('click', async () => {
    const panelKey = document.getElementById('arPanelSelect').value;
    const channelId = document.getElementById('arSendChannel').value;
    if (!panelKey || !channelId) return notify('err', 'Elige un panel y un canal destino.');
    try {
        await apiJson('/api/autoroles/send', 'POST', { guildId: currentGuildId, panelKey, channelId });
        notify('ok', 'Panel de autoroles enviado al canal.');
    } catch (err) { notify('err', err.message); }
});

document.getElementById('intelConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/config/systems', 'POST', {
            guildId: currentGuildId,
            intelligence: {
                timezoneOffset: document.getElementById('intTz').value,
                channelDropThresholdPercent: document.getElementById('intDropPct').value,
                alertChannelId: document.getElementById('intAlertChannel').value,
                weeklyReportEnabled: document.getElementById('intWeekly').checked,
            },
        });
        notify('ok', 'Nébula Intelligence actualizado.');
        loadCommunityInsights();
    } catch (err) { notify('err', err.message); }
});
document.getElementById('aiConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/ai/config', 'POST', {
            enabled: document.getElementById('aiEnabled').checked,
            allowProjectContext: document.getElementById('aiAllowProjectContext').checked,
            model: document.getElementById('aiModel').value,
            dailyLimitPerUser: document.getElementById('aiDailyLimit').value,
            additionalInstructions: document.getElementById('aiAdditionalInstructions').value,
            ownerIds: document.getElementById('aiOwnerIds').value,
        });
        await loadAiSettings();
        notify('ok', 'Configuración del asistente guardada.');
    } catch (error) {
        notify('err', error.message);
    }
});
document.getElementById('historyAddForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/history/add', 'POST', {
            guildId: currentGuildId,
            category: document.getElementById('histCat').value,
            title: document.getElementById('histTitle').value,
            date: document.getElementById('histDate').value,
            description: document.getElementById('histDesc').value,
        });
        e.target.reset();
        notify('ok', 'Hito añadido a la Memoria Evolutiva.');
        loadCommunityInsights();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('ccCommandSelect').addEventListener('change', renderCommandInspector);
document.getElementById('ccTargetType').addEventListener('change', (e) => {
    const isUser = e.target.value === 'user';
    document.getElementById('ccRolePicker').classList.toggle('hidden', isUser);
    document.getElementById('ccUserIdInput').classList.toggle('hidden', !isUser);
});

async function updateCommandMode(action, targetId = null) {
    const cmdName = document.getElementById('ccCommandSelect').value;

    if (!currentGuildId) {
        notify('err', 'Selecciona un servidor antes de cambiar los permisos.');
        return;
    }

    if (!cmdName) {
        notify('err', 'Selecciona un comando primero.');
        return;
    }

    try {
        await apiJson('/api/commands/rule', 'POST', {
            guildId: currentGuildId,
            commandName: cmdName,
            action,
            targetId,
        });
        notify('ok', `Reglas de /${cmdName} actualizadas.`);
        loadOverview();
    } catch (err) {
        notify('err', err.message);
    }
}

document.getElementById('ccModeBlacklist').addEventListener('click', () => updateCommandMode('mode', 'blacklist'));
document.getElementById('ccModeWhitelist').addEventListener('click', () => updateCommandMode('mode', 'whitelist'));
document.getElementById('ccResetBtn').addEventListener('click', () => {
    const commandName = document.getElementById('ccCommandSelect').value;
    if (!commandName) return notify('err', 'Selecciona un comando primero.');

    if (!window.confirm(
        `¿Restablecer los permisos de /${commandName} a la configuración predeterminada? Se eliminarán sus reglas personalizadas.`
    )) return;

    updateCommandMode('reset');
});
document.getElementById('ccRuleForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const form = e.currentTarget;
    if (form.dataset.submitting === 'true') return;

    const cmdName = document.getElementById('ccCommandSelect').value;
    const action = document.getElementById('ccAction').value;
    const targetType = document.getElementById('ccTargetType').value;
    const targetId = (
        targetType === 'role'
            ? document.getElementById('ccRolePicker').value
            : document.getElementById('ccUserIdInput').value
    ).trim();

    if (!currentGuildId) {
        notify('err', 'Selecciona un servidor antes de guardar una regla.');
        return;
    }

    if (!cmdName) {
        notify('err', 'Selecciona un comando antes de guardar una regla.');
        return;
    }

    if (!targetId) {
        notify('err', targetType === 'role'
            ? 'Selecciona un rol para aplicar la regla.'
            : 'Introduce el ID del usuario para aplicar la regla.');
        return;
    }

    const submitButton = e.submitter;
    form.dataset.submitting = 'true';
    if (submitButton) submitButton.disabled = true;

    try {
        await apiJson('/api/commands/rule', 'POST', {
            guildId: currentGuildId,
            commandName: cmdName,
            action,
            targetType,
            targetId,
        });
        document.getElementById('ccUserIdInput').value = '';
        notify('ok', `Regla aplicada a /${cmdName}.`);
        loadOverview();
    } catch (err) {
        notify('err', err.message);
    } finally {
        form.dataset.submitting = 'false';
        if (submitButton) submitButton.disabled = false;
    }
});

function resetAnnouncementEditor() {
    editingAnnouncementName = null;
    document.getElementById('createAnnForm').reset();
    document.getElementById('annName').readOnly = false;
    document.getElementById('annSubmitBtn').textContent = 'Crear Anuncio';
    document.getElementById('annCancelEditBtn').classList.add('hidden');
}

document.getElementById('annCancelEditBtn').addEventListener('click', resetAnnouncementEditor);

document.getElementById('createAnnForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const isEditing = editingAnnouncementName !== null;
        await apiJson(isEditing ? '/api/announcements/edit' : '/api/announcements/create', 'POST', {
            guildId: currentGuildId,
            name: isEditing ? editingAnnouncementName : document.getElementById('annName').value,
            channelId: document.getElementById('annChannel').value,
            interval: document.getElementById('annInterval').value,
            title: document.getElementById('annTitle').value,
            color: document.getElementById('annColor').value,
            description: document.getElementById('annDesc').value,
        });
        resetAnnouncementEditor();
        notify('ok', isEditing ? 'Anuncio actualizado.' : 'Anuncio programado creado.');
        loadOverview();
    } catch (err) {
        notify('err', err.message);
    }
});

['esTitle', 'esDesc', 'esColor'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateEmbedPreview);
});
document.getElementById('esAddFieldBtn').addEventListener('click', () => addEmbedField());
document.getElementById('esAddButtonBtn').addEventListener('click', () => addEmbedButton());
document.getElementById('embedStudioForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await apiJson('/api/embeds/save', 'POST', {
            guildId: currentGuildId,
            name: document.getElementById('esName').value,
            color: document.getElementById('esColor').value,
            overwrite: document.getElementById('esOverwrite').checked,
            title: document.getElementById('esTitle').value,
            author: document.getElementById('esAuthor').value,
            description: document.getElementById('esDesc').value,
            image: document.getElementById('esImage').value,
            thumbnail: document.getElementById('esThumb').value,
            footer: document.getElementById('esFooter').value,
            timestamp: document.getElementById('esTimestamp').checked,
            fields: getEmbedFields(),
            buttons: getEmbedButtons(),
        });
        notify('ok', 'Embed guardado en el bot.');
        loadOverview();
    } catch (err) { notify('err', err.message); }
});

document.getElementById('vfSave').addEventListener('click', async () => {
   try {
       await saveVerificationConfig();
   } catch (error) {
       notify('err', error.message);
   }
});

document.getElementById('vfSendPanel').addEventListener('click', async () => {
   try {
       await apiJson('/api/verification/send-panel', 'POST', {
           guildId: currentGuildId,
           channelId: document.getElementById('vfVerificationChannel').value || null,
       });
       notify('ok', 'Panel de verificación enviado.');
   } catch (error) {
       notify('err', error.message);
   }
});

async function addVerificationList(listType) {
   const userId = document.getElementById('vfListUser').value.trim();
   if (!userId) return notify('err', 'Introduce el ID del usuario.');
   try {
       await changeVerificationList(listType, 'add', userId);
       document.getElementById('vfListUser').value = '';
   } catch (error) {
       notify('err', error.message);
   }
}

document.getElementById('vfWhitelistAdd').addEventListener('click', () => addVerificationList('whitelist'));
document.getElementById('vfBlacklistAdd').addEventListener('click', () => addVerificationList('blacklist'));

(async () => {
    try {
        const res = await fetch('/api/auth/me');
        const data = await res.json();
        if (data.authenticated) {
            configureDashboardAuth(data.auth, data.oauthEnabled);
            loginView.classList.add('hidden');
            dashView.classList.remove('hidden');
            await loadOverview();
        } else {
            configureDashboardAuth(null, data.oauthEnabled);
            loginView.classList.remove('hidden');
        }
    } catch {
        configureDashboardAuth(null);
        loginView.classList.remove('hidden');
    }
})();