const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const {
    EmbedBuilder,
    PermissionFlagsBits,
    ChannelType,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    AttachmentBuilder,
    MessageFlags,
    parseEmoji,
} = require('discord.js');
const { getLogChannel } = require('./storage');
const { recordTicketMetric } = require('./intelligenceEngine');
const {
    buildApplicationModalStep1,
    saveStep1Answers,
    buildStep2PromptPayload,
} = require('./applications');
const { getTextEmoji, getButtonEmoji } = require('./customEmojis');

const dataDir = path.join(__dirname, '..', 'data');
const ticketsFile = path.join(dataDir, 'tickets.json');
const transcriptsDir = path.join(dataDir, 'transcripts');
const transcriptsIndexFile = path.join(transcriptsDir, 'index.json');
const MAX_STORED_TRANSCRIPTS = 100;

let ticketsCache = null;

function createDefaultCategories() {
    return {
        soporte: {
            key: 'soporte',
            label: 'Soporte',
            emoji: '🎧',
            description: 'Para resolver dudas, consultas o problemas generales relacionados con el servidor.',
            welcomeMessage:
                'Hola {user}, gracias por contactar al equipo de soporte de **Nébula Eterna**.\n\n' +
                'Nuestro equipo revisará tu consulta en breve.',
            roleId: null,
        },
        beneficios: {
            key: 'beneficios',
            label: 'Beneficios',
            emoji: '🎁',
            description: 'Para consultas sobre beneficios, recompensas o ventajas de los rangos y roles del servidor.',
            welcomeMessage:
                'Hola {user}, bienvenido a la sección de **Beneficios** de **Nébula Eterna**.\n\n' +
                'Nuestro equipo revisará tu solicitud en breve.',
            roleId: null,
        },
        reportes: {
            key: 'reportes',
            label: 'Reportes',
            emoji: '🛡️',
            description: 'Para reportar a usuarios o miembros del Staff que incumplan las normas del servidor.',
            welcomeMessage:
                'Hola {user}, has abierto un ticket de **Reportes** en **Nébula Eterna**.\n\n' +
                'Si tienes capturas de pantalla o videos como prueba, puedes enviarlos aquí mismo.',
            roleId: null,
        },
        postulaciones: {
            key: 'postulaciones',
            label: 'Postulaciones',
            emoji: '📜',
            description: 'Para solicitar un puesto dentro del Staff o postularte a otras oportunidades del servidor.',
            welcomeMessage:
                'Hola {user}, gracias por tu interés en postularte para el equipo de **Nébula Eterna**.\n\n' +
                'Completa los **3 pasos de la entrevista** abajo para que nuestro equipo pueda evaluarte.',
            roleId: null,
        },
    };
}

function getCategoryModalFields(categoryKey) {
    if (categoryKey === 'reportes') {
        return [
            {
                id: 'q_report_user',
                label: 'Usuario a reportar.',
                placeholder: 'ID de usuario o el nombre.',
                style: TextInputStyle.Short,
                required: true,
                maxLength: 120,
            },
            {
                id: 'q_report_channel',
                label: 'En que canal fue de voz o de texto.',
                placeholder: 'Especificanos.',
                style: TextInputStyle.Short,
                required: true,
                maxLength: 150,
            },
        ];
    }

    if (categoryKey === 'soporte') {
        return [
            {
                id: 'q_support_query',
                label: 'Consulta al soporte',
                placeholder: 'Cuentanos.',
                style: TextInputStyle.Paragraph,
                required: true,
                maxLength: 1000,
            },
        ];
    }

    if (categoryKey === 'beneficios') {
        return [
            {
                id: 'q_benefits_query',
                label: 'Posibles beneficios',
                placeholder: 'Que quieres obtener.',
                style: TextInputStyle.Paragraph,
                required: false,
                maxLength: 1000,
            },
        ];
    }

    return [
        {
            id: 'q_general_query',
            label: 'Motivo de tu consulta',
            placeholder: 'Cuentanos en qué podemos ayudarte.',
            style: TextInputStyle.Paragraph,
            required: true,
            maxLength: 1000,
        },
    ];
}

function parseComponentEmoji(rawEmoji) {
    if (!rawEmoji || typeof rawEmoji !== 'string') return null;

    const trimmed = rawEmoji.trim();
    if (!trimmed) return null;

    const parsed = parseEmoji(trimmed);
    if (!parsed) return null;

    if (parsed.id) {
        return {
            id: parsed.id,
            name: parsed.name,
            animated: Boolean(parsed.animated),
        };
    }

    if (/^[a-zA-Z0-9_\-\s]+$/.test(trimmed)) {
        return null;
    }

    return parsed.name || trimmed;
}

function ensureTicketsFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(ticketsFile)) {
        writeJsonAtomic(ticketsFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadTickets() {
    ensureTicketsFile();

    if (!ticketsCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(ticketsFile, 'utf8'));
            ticketsCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/tickets.json:', error);
            ticketsCache = { guilds: {} };
        }
    }

    return ticketsCache;
}

function getGuildTicketStore(guildId) {
    const db = loadTickets();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            config: {
                categoryId: null,
                logsChannelId: null,
                transcriptBaseUrl: null,
                supportRoleIds: [],
                modPermissions: {
                    roles: {},
                    users: {},
                },
                maxOpenPerUser: 1,
                panelTitle: '🎫 Centro de Soporte — Nébula Eterna',
                panelDescription:
                    '¿Necesitas ayuda, consultar beneficios, reportar un problema o postularte al equipo?\n' +
                    'Selecciona una categoría en el menú de abajo para abrir un **ticket privado**.',
            },
            nextTicketNumber: 1,
            categories: createDefaultCategories(),
            activeTickets: {},
        };
        writeJsonAtomic(ticketsFile, db);
    }

    const store = db.guilds[guildId];
    store.config = {
        categoryId: null,
        logsChannelId: null,
        transcriptBaseUrl: null,
        supportRoleIds: [],
        modPermissions: {
            roles: {},
            users: {},
        },
        maxOpenPerUser: 1,
        panelTitle: '🎫 Centro de Soporte — Nébula Eterna',
        panelDescription:
            '¿Necesitas ayuda, consultar beneficios, reportar un problema o postularte al equipo?\n' +
            'Selecciona una categoría en el menú de abajo para abrir un **ticket privado**.',
        ...(store.config || {}),
    };
    store.config.supportRoleIds = Array.isArray(store.config.supportRoleIds)
        ? store.config.supportRoleIds
        : [];
    store.config.modPermissions = {
        roles: store.config.modPermissions?.roles && typeof store.config.modPermissions.roles === 'object'
            ? store.config.modPermissions.roles
            : {},
        users: store.config.modPermissions?.users && typeof store.config.modPermissions.users === 'object'
            ? store.config.modPermissions.users
            : {},
    };
    store.categories = store.categories && typeof store.categories === 'object'
        ? store.categories
        : createDefaultCategories();
    store.activeTickets = store.activeTickets && typeof store.activeTickets === 'object'
        ? store.activeTickets
        : {};

    return store;
}

function saveTicketsStore() {
    if (!ticketsCache) return;
    writeJsonAtomic(ticketsFile, ticketsCache);
}

function hasTicketPermission(member, store, action, ticket = null) {
    if (!member) return false;
    if (member.id === member.guild.ownerId) return true;
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;

    const modPerms = store.config.modPermissions || { roles: {}, users: {} };
    const matchedRules = [];

    if (modPerms.users && modPerms.users[member.id]) {
        matchedRules.push(modPerms.users[member.id]);
    }

    if (modPerms.roles) {
        for (const [roleId, rule] of Object.entries(modPerms.roles)) {
            if (member.roles.cache.has(roleId) && rule) {
                matchedRules.push(rule);
            }
        }
    }

    if (matchedRules.length > 0) {
        return matchedRules.some((rule) => Boolean(rule[action]));
    }

    if (action === 'managePanels') {
        return false;
    }

    if (member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return true;
    }

    if (store.config.supportRoleIds.some((roleId) => member.roles.cache.has(roleId))) {
        return true;
    }

    if (ticket && ticket.categoryKey && store.categories[ticket.categoryKey]?.roleId) {
        if (member.roles.cache.has(store.categories[ticket.categoryKey].roleId)) {
            return true;
        }
    }

    return false;
}

function isTicketStaff(member, store, ticket = null) {
    return (
        hasTicketPermission(member, store, 'claim', ticket) ||
        hasTicketPermission(member, store, 'close', ticket) ||
        hasTicketPermission(member, store, 'manageMembers', ticket)
    );
}

function buildTicketPanelPayload(guild, store) {
    const categories = Object.values(store.categories).slice(0, 25);
    const ticketIcon = getTextEmoji(guild, 'tk.ticket');
    const rawTitle = store.config.panelTitle || '🎫 Centro de Soporte — Nébula Eterna';
    const finalTitle = rawTitle.startsWith('🎫 ')
        ? `${ticketIcon} ${rawTitle.slice(3)}`
        : rawTitle;

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(finalTitle)
        .setDescription(store.config.panelDescription)
        .setFooter({ text: 'Nébula Eterna • Atención Privada' })
        .setTimestamp();

    const guildIcon = guild.iconURL();
    if (guildIcon) {
        embed.setThumbnail(guildIcon);
    }

    if (categories.length === 0) {
        embed.addFields({
            name: '⚠️ Sin categorías',
            value: 'El administrador aún no ha configurado categorías de tickets.',
            inline: false,
        });
        return { embeds: [embed], components: [] };
    }

    const menu = new StringSelectMenuBuilder()
        .setCustomId('tk_open')
        .setPlaceholder('Selecciona una categoría para abrir un ticket...')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
            categories.map((cat) => {
                const opt = {
                    label: cat.label.slice(0, 100),
                    value: cat.key,
                    description: (cat.description || 'Abrir ticket privado').slice(0, 100),
                };

                const parsedEmoji = parseComponentEmoji(cat.emoji);
                if (parsedEmoji) {
                    opt.emoji = parsedEmoji;
                }

                return opt;
            })
        );

    const row = new ActionRowBuilder().addComponents(menu);
    return { embeds: [embed], components: [row] };
}

function buildTicketControlRow(claimedBy = null, guild = null) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('tk_claim')
            .setLabel(claimedBy ? 'Reclamado' : 'Reclamar Ticket')
            .setEmoji(getButtonEmoji(guild, 'tk.btn_claim'))
            .setStyle(ButtonStyle.Primary)
            .setDisabled(Boolean(claimedBy)),
        new ButtonBuilder()
            .setCustomId('tk_close')
            .setLabel('Cerrar Ticket')
            .setEmoji(getButtonEmoji(guild, 'tk.btn_close'))
            .setStyle(ButtonStyle.Danger)
    );
}

function buildCategoryWelcomeText(category, userId) {
    if (category.welcomeMessage) {
        return category.welcomeMessage
            .replace(/\\n/g, '\n')
            .replace(/\{user\}/gi, `<@${userId}>`);
    }

    return (
        `Hola <@${userId}>, has abierto un ticket en la categoría **${category.label}**.\n\n` +
        `${category.description || 'Nuestro equipo atenderá tu solicitud en breve.'}`
    );
}

function validateBeforeOpen(interaction, categoryKey) {
    const store = getGuildTicketStore(interaction.guildId);
    const category = store.categories[categoryKey];

    if (!category) {
        return { ok: false, message: '❌ La categoría seleccionada ya no existe.' };
    }

    const botMember = interaction.guild.members.me;
    if (!botMember || !botMember.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
        return {
            ok: false,
            message: '❌ No tengo los permisos `Gestionar Canales` y `Gestionar Roles / Permisos` para crear tu ticket.',
        };
    }

    for (const chId of Object.keys(store.activeTickets)) {
        if (!interaction.guild.channels.cache.has(chId)) {
            delete store.activeTickets[chId];
        }
    }

    const maxOpen = Math.max(1, Number(store.config.maxOpenPerUser) || 1);
    const userOpenCount = Object.values(store.activeTickets).filter(
        (t) => t.ownerId === interaction.user.id
    ).length;

    if (userOpenCount >= maxOpen) {
        const existingChannel = Object.values(store.activeTickets).find(
            (t) => t.ownerId === interaction.user.id
        );
        return {
            ok: false,
            message: `⚠️ Ya tienes el máximo de tickets abiertos (${maxOpen}). Revisa tu ticket actual: <#${existingChannel.channelId}>.`,
        };
    }

    return { ok: true, store, category, botMember };
}

async function createTicketChannel(interaction, categoryKey, modalAnswers = [], isApplicationStep1 = false) {
    const check = validateBeforeOpen(interaction, categoryKey);
    if (!check.ok) {
        return interaction.reply({
            content: check.message,
            flags: MessageFlags.Ephemeral,
        });
    }

    const { store, category, botMember } = check;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const ticketNumber = store.nextTicketNumber || 1;
    store.nextTicketNumber = ticketNumber + 1;

    const cleanCategory = category.key.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20) || 'ticket';
    const cleanUser = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 15) || 'usuario';
    const channelSlug = `${cleanCategory}-${cleanUser}`;
    const channelName = `🔴┆${channelSlug}`;

    const permissionOverwrites = [
        {
            id: interaction.guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel],
        },
        {
            id: interaction.user.id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.EmbedLinks,
            ],
        },
        {
            id: botMember.id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.ManageMessages,
                PermissionFlagsBits.ReadMessageHistory,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.EmbedLinks,
            ],
        },
    ];

    const roleIdsToAllow = new Set(store.config.supportRoleIds);
    if (category.roleId) {
        roleIdsToAllow.add(category.roleId);
    }

    const modRoles = store.config.modPermissions?.roles || {};
    for (const [roleId, rule] of Object.entries(modRoles)) {
        if (rule && rule.accessTickets) {
            roleIdsToAllow.add(roleId);
        }
    }

    const userIdsToAllow = new Set();
    const modUsers = store.config.modPermissions?.users || {};
    for (const [userId, rule] of Object.entries(modUsers)) {
        if (rule && rule.accessTickets && userId !== interaction.user.id) {
            userIdsToAllow.add(userId);
        }
    }

    for (const roleId of roleIdsToAllow) {
        if (interaction.guild.roles.cache.has(roleId)) {
            permissionOverwrites.push({
                id: roleId,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks,
                ],
            });
        }
    }

    for (const userId of userIdsToAllow) {
        permissionOverwrites.push({
            id: userId,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.EmbedLinks,
            ],
        });
    }

    let parentCategory = null;
    if (store.config.categoryId) {
        const fetchedCat = await interaction.guild.channels.fetch(store.config.categoryId).catch(() => null);
        if (fetchedCat && fetchedCat.type === ChannelType.GuildCategory) {
            parentCategory = fetchedCat.id;
        }
    }

    const ticketChannel = await interaction.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: parentCategory,
        topic: `Ticket de ${category.label} | Usuario: ${interaction.user.tag} (${interaction.user.id})`,
        permissionOverwrites,
        reason: `[Tickets] Ticket de ${category.label} abierto por ${interaction.user.tag}`,
    });

    const ticketData = {
        channelId: ticketChannel.id,
        ticketNumber,
        channelSlug,
        ownerId: interaction.user.id,
        ownerTag: interaction.user.tag,
        categoryKey: category.key,
        categoryLabel: category.label,
        claimedBy: null,
        createdAt: Date.now(),
    };

    store.activeTickets[ticketChannel.id] = ticketData;
    saveTicketsStore();
    recordTicketMetric(interaction.guildId);

    const welcomeDescription = buildCategoryWelcomeText(category, interaction.user.id);
    const ticketIcon = getTextEmoji(interaction.guild, 'tk.ticket');
    const catIcon = getTextEmoji(interaction.guild, 'tk.category');
    const creatorIcon = getTextEmoji(interaction.guild, 'tk.creator');
    const statusIcon = getTextEmoji(interaction.guild, 'tk.status');
    const pendingIcon = getTextEmoji(interaction.guild, 'tk.pending');
    const noteIcon = getTextEmoji(interaction.guild, 'mod.reason');
    const displayEmoji = category.emoji || ticketIcon;

    const welcomeEmbed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle(`${ticketIcon} Ticket — ${category.label}`)
        .setDescription(welcomeDescription)
        .addFields(
            { name: `${catIcon} Categoría`, value: `${displayEmoji} ${category.label}`, inline: true },
            { name: `${creatorIcon} Creado por`, value: `${interaction.user.tag}`, inline: true },
            { name: `${statusIcon} Estado`, value: `${pendingIcon} Pendiente de ser reclamado`, inline: true }
        )
        .setFooter({ text: 'Usa los botones de abajo para gestionar este ticket.' })
        .setTimestamp();

    if (!isApplicationStep1) {
        for (const ans of modalAnswers) {
            welcomeEmbed.addFields({
                name: `${noteIcon} ${ans.label}`,
                value: ans.value || 'No especificado.',
                inline: false,
            });
        }
    }

    const mentionRoles = Array.from(roleIdsToAllow)
        .filter((id) => interaction.guild.roles.cache.has(id))
        .map((id) => `<@&${id}>`)
        .join(' ');

    await ticketChannel.send({
        content: `<@${interaction.user.id}>${mentionRoles ? ` ${mentionRoles}` : ''}`,
        embeds: [welcomeEmbed],
        components: [buildTicketControlRow(null, interaction.guild)],
        allowedMentions: {
            users: [interaction.user.id],
            roles: Array.from(roleIdsToAllow),
        },
    });

    if (isApplicationStep1) {
        saveStep1Answers(interaction.guildId, ticketChannel.id, interaction.user.id, interaction);
        const step2Payload = buildStep2PromptPayload(interaction.user.id, interaction.guild);
        await ticketChannel.send(step2Payload);
    }

    await interaction.editReply({
        content: `✅ Tu ticket fue creado correctamente: ${ticketChannel}`,
    });
}

// ============================================================
// ALMACENAMIENTO WEB COMPRIMIDO Y GENERADOR HTML ESTILO DISCORD
// ============================================================

function ensureTranscriptsDir() {
    if (!fs.existsSync(transcriptsDir)) {
        fs.mkdirSync(transcriptsDir, { recursive: true });
    }
    if (!fs.existsSync(transcriptsIndexFile)) {
        writeJsonAtomic(transcriptsIndexFile, { items: {} });
    }
}

function readTranscriptsIndex() {
    ensureTranscriptsDir();
    try {
        const parsed = JSON.parse(fs.readFileSync(transcriptsIndexFile, 'utf8'));
        return parsed && typeof parsed.items === 'object' ? parsed : { items: {} };
    } catch {
        return { items: {} };
    }
}

function saveWebTranscript(guild, channel, ticketData, htmlBuffer) {
    ensureTranscriptsDir();
    const indexDb = readTranscriptsIndex();

    const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const token = crypto.randomBytes(16).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const gzPath = path.join(transcriptsDir, `${id}.html.gz`);
    fs.writeFileSync(gzPath, zlib.gzipSync(htmlBuffer, { level: 9 }));

    indexDb.items[id] = {
        id,
        tokenHash,
        guildId: guild.id,
        channelName: channel.name,
        categoryLabel: ticketData.categoryLabel,
        ticketNumber: ticketData.ticketNumber || null,
        ownerId: ticketData.ownerId,
        createdAt: Date.now(),
    };

    const entries = Object.values(indexDb.items).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (entries.length > MAX_STORED_TRANSCRIPTS) {
        const toRemove = entries.slice(MAX_STORED_TRANSCRIPTS);
        for (const old of toRemove) {
            delete indexDb.items[old.id];
            const oldFile = path.join(transcriptsDir, `${old.id}.html.gz`);
            if (fs.existsSync(oldFile)) {
                fs.unlinkSync(oldFile);
            }
        }
    }

    writeJsonAtomic(transcriptsIndexFile, indexDb);
    return { id, token };
}

function getTranscriptHtmlById(id, providedToken = '', allowBypassAuth = false) {
    if (!id || !/^[a-z0-9-]+$/i.test(id)) return null;

    const indexDb = readTranscriptsIndex();
    const entry = indexDb.items[id];
    if (!entry) return null;

    if (!allowBypassAuth) {
        if (!providedToken || typeof providedToken !== 'string') return null;
        const providedHash = crypto.createHash('sha256').update(providedToken).digest('hex');
        const a = Buffer.from(providedHash, 'utf8');
        const b = Buffer.from(entry.tokenHash, 'utf8');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    }

    const gzPath = path.join(transcriptsDir, `${id}.html.gz`);
    if (!fs.existsSync(gzPath)) return null;

    try {
        return zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8');
    } catch {
        return null;
    }
}

function resolveTranscriptPublicUrl(store) {
    const candidates = [
        store?.config?.transcriptBaseUrl,
        process.env.DASHBOARD_PUBLIC_URL,
        process.env.RENDER_EXTERNAL_URL,
    ];

    for (const raw of candidates) {
        if (!raw || typeof raw !== 'string') continue;
        const trimmed = raw.trim().replace(/\/+$/, '');
        if (/^https?:\/\/.+/i.test(trimmed)) {
            return trimmed;
        }
    }

    if (process.env.DASHBOARD_OAUTH_REDIRECT_URI) {
        try {
            return new URL(process.env.DASHBOARD_OAUTH_REDIRECT_URI).origin;
        } catch {
            // Ignorar si no es válida
        }
    }

    return null;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url) {
    try {
        const parsed = new URL(String(url || '').trim());
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

function formatDiscordTranscriptText(rawText, msg, guild) {
    if (!rawText) return '';

    const emojiPlaceholders = [];
    let safe = escapeHtml(String(rawText));

    safe = safe.replace(/&lt;(a?):([a-zA-Z0-9_]{2,32}):(\d{15,22})&gt;/g, (_, anim, name, id) => {
        const ext = anim ? 'gif' : 'webp';
        const tag = `<img class="dc-emoji" src="https://cdn.discordapp.com/emojis/${id}.${ext}?size=48&amp;quality=lossless" alt=":${escapeHtml(name)}:" title=":${escapeHtml(name)}:" />`;
        const idx = emojiPlaceholders.length;
        emojiPlaceholders.push(tag);
        return `@@DC_EMOJI_${idx}@@`;
    });

    safe = safe.replace(/(https?:\/\/[^\s<]+[^<.,:;"')\]\s])/g, (url) => {
        return `<a class="dc-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
    });

    safe = safe.replace(/&lt;@!?(\d{15,22})&gt;/g, (_, userId) => {
        const mentionedMember = msg?.mentions?.members?.get(userId) || guild?.members?.cache?.get(userId);
        const mentionedUser = msg?.mentions?.users?.get(userId) || guild?.client?.users?.cache?.get(userId);
        const label = mentionedMember?.displayName || mentionedUser?.globalName || mentionedUser?.username || userId;
        return `<span class="dc-mention">@${escapeHtml(label)}</span>`;
    });

    safe = safe.replace(/&lt;@&amp;(\d{15,22})&gt;/g, (_, roleId) => {
        const role = msg?.mentions?.roles?.get(roleId) || guild?.roles?.cache?.get(roleId);
        const label = role ? role.name : roleId;
        return `<span class="dc-mention">@${escapeHtml(label)}</span>`;
    });

    safe = safe.replace(/&lt;#(\d{15,22})&gt;/g, (_, channelId) => {
        const ch = msg?.mentions?.channels?.get(channelId) || guild?.channels?.cache?.get(channelId);
        const label = ch ? ch.name : channelId;
        return `<span class="dc-mention">#${escapeHtml(label)}</span>`;
    });

    safe = safe.replace(/```(?:\w+\n)?([\s\S]*?)```/g, (_, code) => {
        return `<pre class="dc-codeblock">${code.trim()}</pre>`;
    });

    safe = safe.replace(/`([^`\n]+)`/g, '<code class="dc-inline-code">$1</code>');

    const lines = safe.split('\n').map((line) => {
        const formatted = line
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/__([^_]+)__/g, '<u>$1</u>')
            .replace(/~~([^~]+)~~/g, '<s>$1</s>')
            .replace(/\*([^*]+)\*/g, '<em>$1</em>');

        if (/^###\s+/.test(formatted)) {
            return `<div class="dc-h3">${formatted.replace(/^###\s+/, '')}</div>`;
        }
        if (/^##\s+/.test(formatted)) {
            return `<div class="dc-h2">${formatted.replace(/^##\s+/, '')}</div>`;
        }
        if (/^#\s+/.test(formatted)) {
            return `<div class="dc-h1">${formatted.replace(/^#\s+/, '')}</div>`;
        }
        return formatted;
    });

    let result = lines.join('<br>');
    result = result.replace(/@@DC_EMOJI_(\d+)@@/g, (_, idx) => emojiPlaceholders[Number(idx)] || '');
    return result;
}

function renderEmbedHtml(embed, msg, guild) {
    const colorHex = typeof embed.color === 'number'
        ? `#${embed.color.toString(16).padStart(6, '0')}`
        : '#5865f2';

    const authorHtml = embed.author?.name
        ? `<div class="dc-embed-author">` +
          (embed.author.iconURL && isSafeHttpUrl(embed.author.iconURL)
              ? `<img src="${escapeHtml(embed.author.iconURL)}" alt="" />`
              : '') +
          `<span>${escapeHtml(embed.author.name)}</span></div>`
        : '';

    const titleHtml = embed.title
        ? `<div class="dc-embed-title">` +
          (embed.url && isSafeHttpUrl(embed.url)
              ? `<a class="dc-link" href="${escapeHtml(embed.url)}" target="_blank" rel="noopener noreferrer">${formatDiscordTranscriptText(embed.title, msg, guild)}</a>`
              : formatDiscordTranscriptText(embed.title, msg, guild)) +
          `</div>`
        : '';

    const descHtml = embed.description
        ? `<div class="dc-embed-desc">${formatDiscordTranscriptText(embed.description, msg, guild)}</div>`
        : '';

    const fieldsHtml = Array.isArray(embed.fields) && embed.fields.length > 0
        ? `<div class="dc-embed-fields">` +
          embed.fields.map((f) => (
              `<div class="dc-embed-field${f.inline ? '' : ' full'}">` +
              `<div class="dc-embed-field-name">${formatDiscordTranscriptText(f.name, msg, guild)}</div>` +
              `<div class="dc-embed-field-val">${formatDiscordTranscriptText(f.value, msg, guild)}</div>` +
              `</div>`
          )).join('') +
          `</div>`
        : '';

    const thumbHtml = embed.thumbnail?.url && isSafeHttpUrl(embed.thumbnail.url)
        ? `<img class="dc-embed-thumb" src="${escapeHtml(embed.thumbnail.url)}" alt="Miniatura" />`
        : '';

    const imageHtml = embed.image?.url && isSafeHttpUrl(embed.image.url)
        ? `<a href="${escapeHtml(embed.image.url)}" target="_blank" rel="noopener noreferrer"><img class="dc-embed-img" src="${escapeHtml(embed.image.url)}" alt="Imagen del Embed" /></a>`
        : '';

    const footerParts = [];
    if (embed.footer?.text) footerParts.push(escapeHtml(embed.footer.text));
    if (embed.timestamp) footerParts.push(new Date(embed.timestamp).toLocaleString('es-ES'));
    const footerHtml = footerParts.length > 0
        ? `<div class="dc-embed-footer">` +
          (embed.footer?.iconURL && isSafeHttpUrl(embed.footer.iconURL)
              ? `<img src="${escapeHtml(embed.footer.iconURL)}" alt="" />`
              : '') +
          `<span>${footerParts.join(' • ')}</span></div>`
        : '';

    return (
        `<div class="dc-embed" style="border-left-color:${colorHex};">` +
        `<div class="dc-embed-main">` +
        `<div class="dc-embed-content">${authorHtml}${titleHtml}${descHtml}${fieldsHtml}${imageHtml}${footerHtml}</div>` +
        thumbHtml +
        `</div></div>`
    );
}

function renderAttachmentsHtml(msg) {
    if (!msg.attachments || msg.attachments.size === 0) return '';

    const items = [];
    for (const att of msg.attachments.values()) {
        if (!isSafeHttpUrl(att.url)) continue;
        const isImage = (att.contentType && att.contentType.startsWith('image/')) ||
            /\.(png|jpe?g|gif|webp)$/i.test(att.name || '');

        if (isImage) {
            items.push(
                `<div class="dc-att-image-wrap">` +
                `<a href="${escapeHtml(att.url)}" target="_blank" rel="noopener noreferrer">` +
                `<img class="dc-att-img" src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name || 'imagen')}" />` +
                `</a>` +
                `<div class="dc-att-caption">📎 <a class="dc-link" href="${escapeHtml(att.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(att.name || 'imagen')}</a></div>` +
                `</div>`
            );
        } else {
            const sizeKb = att.size ? `${(att.size / 1024).toFixed(1)} KB` : '';
            items.push(
                `<div class="dc-att-file">` +
                `<span>📄</span>` +
                `<a class="dc-link" href="${escapeHtml(att.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(att.name || 'archivo')}</a>` +
                (sizeKb ? `<small>(${sizeKb})</small>` : '') +
                `</div>`
            );
        }
    }

    return items.length > 0 ? `<div class="dc-attachments">${items.join('')}</div>` : '';
}

async function generateTranscriptBuffer(channel, ticketData, closedByUser, reason) {
    const guild = channel.guild;
    const collected = [];
    let lastId = undefined;
    const MAX_MESSAGES = 500;

    while (collected.length < MAX_MESSAGES) {
        const batch = await channel.messages
            .fetch({ limit: 100, ...(lastId ? { before: lastId } : {}) })
            .catch(() => null);

        if (!batch || batch.size === 0) break;

        for (const msg of batch.values()) {
            collected.push(msg);
        }

        lastId = batch.last().id;
        if (batch.size < 100) break;
    }

    collected.reverse();

    const msgById = new Map(collected.map((m) => [m.id, m]));
    const ownerMember = await guild.members.fetch(ticketData.ownerId).catch(() => null);
    const ownerDisplay = ownerMember?.displayName || ticketData.ownerTag || ticketData.ownerId;
    const claimerMember = ticketData.claimedBy
        ? await guild.members.fetch(ticketData.claimedBy).catch(() => null)
        : null;
    const claimerDisplay = claimerMember
        ? `${claimerMember.displayName} (@${claimerMember.user.username})`
        : (ticketData.claimedBy || 'Sin reclamar');

    const guildIconUrl = guild.iconURL({ extension: 'png', size: 128 }) || '';
    const openedDateStr = new Date(ticketData.createdAt || Date.now()).toLocaleString('es-ES');
    const closedDateStr = new Date().toLocaleString('es-ES');

    const messagesHtml = collected.map((msg) => {
        const avatarUrl = msg.author.displayAvatarURL({ extension: 'png', size: 64 });
        const displayName = msg.member?.displayName || msg.author.globalName || msg.author.username;
        const roleColor = msg.member?.displayHexColor && msg.member.displayHexColor !== '#000000'
            ? msg.member.displayHexColor
            : '#f2f3f5';
        const timeStr = new Date(msg.createdTimestamp).toLocaleString('es-ES', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });

        let replyHtml = '';
        if (msg.reference?.messageId) {
            const refMsg = msgById.get(msg.reference.messageId);
            if (refMsg) {
                const refAuthor = refMsg.member?.displayName || refMsg.author.globalName || refMsg.author.username;
                const refPreview = (refMsg.content || (refMsg.embeds.length ? `[Embed: ${refMsg.embeds[0].title || 'Embed'}]` : '[Archivo adjunto]'))
                    .replace(/\s+/g, ' ')
                    .slice(0, 90);
                replyHtml =
                    `<div class="dc-reply">` +
                    `<span class="dc-reply-arrow">↳</span> ` +
                    `<span class="dc-reply-author">@${escapeHtml(refAuthor)}</span> ` +
                    `<span class="dc-reply-text">${escapeHtml(refPreview)}</span>` +
                    `</div>`;
            }
        }

        const contentHtml = msg.content
            ? `<div class="dc-msg-text">${formatDiscordTranscriptText(msg.content, msg, guild)}</div>`
            : '';

        const embedsHtml = msg.embeds && msg.embeds.length > 0
            ? msg.embeds.map((e) => renderEmbedHtml(e, msg, guild)).join('')
            : '';

        const attachmentsHtml = renderAttachmentsHtml(msg);

        const stickersHtml = msg.stickers && msg.stickers.size > 0
            ? `<div class="dc-stickers">${Array.from(msg.stickers.values()).map((s) => `<span class="dc-inline-code">🏷️ Sticker: ${escapeHtml(s.name)}</span>`).join(' ')}</div>`
            : '';

        const componentsNoteHtml = msg.components && msg.components.length > 0
            ? `<div class="dc-comp-pills">${msg.components.flatMap((r) => r.components || []).map((c) => {
                const lbl = c.label || c.placeholder || 'Menú interactivo';
                return `<span class="dc-comp-pill">${escapeHtml(lbl)}</span>`;
            }).join('')}</div>`
            : '';

        return (
            `<div class="dc-msg">` +
            `<img class="dc-avatar" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(displayName)}" />` +
            `<div class="dc-body">` +
            replyHtml +
            `<div class="dc-header">` +
            `<span class="dc-author" style="color:${roleColor};">${escapeHtml(displayName)}</span>` +
            `<span class="dc-username">@${escapeHtml(msg.author.username)}</span>` +
            (msg.author.bot ? `<span class="dc-bot-badge">APP</span>` : '') +
            `<span class="dc-time">${escapeHtml(timeStr)}</span>` +
            `</div>` +
            contentHtml +
            embedsHtml +
            attachmentsHtml +
            stickersHtml +
            componentsNoteHtml +
            `</div>` +
            `</div>`
        );
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Transcripción #${escapeHtml(channel.name)} — ${escapeHtml(guild.name)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 0;
    background: #313338; color: #dbdee1;
    font-family: 'gg sans', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    line-height: 1.45;
  }
  .topbar {
    background: #1e1f22; border-bottom: 1px solid #3f4147;
    padding: 20px 28px;
  }
  .topbar-inner {
    max-width: 1050px; margin: 0 auto;
    display: flex; align-items: center; justify-content: space-between;
    flex-wrap: wrap; gap: 16px;
  }
  .server-id { display: flex; align-items: center; gap: 14px; }
  .server-id img {
    width: 52px; height: 52px; border-radius: 50%; object-fit: cover;
    border: 2px solid #5865f2;
  }
  .server-id h1 { margin: 0; font-size: 1.25rem; color: #f2f3f5; }
  .server-id p { margin: 2px 0 0; font-size: 0.88rem; color: #949ba4; }
  .meta-grid {
    max-width: 1050px; margin: 16px auto 0;
    display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 10px;
  }
  .meta-card {
    background: #2b2d31; border: 1px solid #3f4147;
    border-radius: 8px; padding: 10px 12px; font-size: 0.84rem;
  }
  .meta-card small { display: block; color: #949ba4; font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.03em; }
  .meta-card strong { color: #f2f3f5; }
  .chat-wrap {
    max-width: 1050px; margin: 20px auto 40px; padding: 0 20px;
  }
  .dc-msg {
    display: flex; gap: 14px; padding: 10px 12px; border-radius: 8px;
  }
  .dc-msg:hover { background: rgba(255, 255, 255, 0.025); }
  .dc-avatar {
    width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0;
    margin-top: 2px;
  }
  .dc-body { flex: 1; min-width: 0; }
  .dc-reply {
    font-size: 0.8rem; color: #b5bac1; margin-bottom: 4px;
    padding-left: 8px; border-left: 2px solid #4e5058;
  }
  .dc-reply-author { font-weight: 600; color: #f2f3f5; }
  .dc-header { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; margin-bottom: 3px; }
  .dc-author { font-weight: 600; font-size: 0.96rem; }
  .dc-username { font-size: 0.78rem; color: #949ba4; }
  .dc-bot-badge {
    background: #5865f2; color: #fff; font-size: 0.65rem; font-weight: 700;
    padding: 1px 5px; border-radius: 4px;
  }
  .dc-time { font-size: 0.75rem; color: #949ba4; margin-left: 2px; }
  .dc-msg-text { font-size: 0.94rem; color: #dbdee1; word-break: break-word; }
  .dc-mention {
    background: rgba(88, 101, 242, 0.24); color: #c9cdfb;
    padding: 0 4px; border-radius: 4px; font-weight: 500;
  }
  .dc-link { color: #00a8fc; text-decoration: none; }
  .dc-link:hover { text-decoration: underline; }
  .dc-emoji { width: 21px; height: 21px; object-fit: contain; vertical-align: -4px; }
  .dc-inline-code {
    background: #1e1f22; padding: 2px 5px; border-radius: 4px;
    font-family: Consolas, monospace; font-size: 0.85em;
  }
  .dc-codeblock {
    background: #1e1f22; border: 1px solid #3f4147; border-radius: 6px;
    padding: 10px 12px; font-family: Consolas, monospace; font-size: 0.85rem;
    overflow-x: auto; margin: 6px 0;
  }
  .dc-h1 { font-size: 1.25rem; font-weight: 800; color: #f2f3f5; margin: 6px 0 3px; }
  .dc-h2 { font-size: 1.08rem; font-weight: 700; color: #f2f3f5; margin: 5px 0 2px; }
  .dc-h3 { font-size: 0.98rem; font-weight: 700; color: #f2f3f5; margin: 4px 0 2px; }
  .dc-embed {
    background: #2b2d31; border-left: 4px solid #5865f2; border-radius: 6px;
    padding: 12px 14px; margin-top: 6px; max-width: 620px;
  }
  .dc-embed-main { display: flex; gap: 14px; justify-content: space-between; align-items: flex-start; }
  .dc-embed-content { flex: 1; min-width: 0; }
  .dc-embed-author { display: flex; align-items: center; gap: 6px; font-size: 0.82rem; font-weight: 600; color: #f2f3f5; margin-bottom: 4px; }
  .dc-embed-author img { width: 20px; height: 20px; border-radius: 50%; }
  .dc-embed-title { font-size: 0.98rem; font-weight: 700; color: #f2f3f5; margin-bottom: 6px; }
  .dc-embed-desc { font-size: 0.88rem; color: #dbdee1; margin-bottom: 8px; word-break: break-word; }
  .dc-embed-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 6px; }
  .dc-embed-field.full { grid-column: 1 / -1; }
  .dc-embed-field-name { font-size: 0.82rem; font-weight: 700; color: #f2f3f5; margin-bottom: 2px; }
  .dc-embed-field-val { font-size: 0.85rem; color: #dbdee1; word-break: break-word; }
  .dc-embed-thumb { width: 72px; height: 72px; border-radius: 6px; object-fit: cover; flex-shrink: 0; }
  .dc-embed-img { max-width: 100%; max-height: 320px; border-radius: 6px; margin-top: 10px; display: block; }
  .dc-embed-footer { display: flex; align-items: center; gap: 6px; margin-top: 10px; font-size: 0.75rem; color: #949ba4; }
  .dc-embed-footer img { width: 18px; height: 18px; border-radius: 50%; }
  .dc-attachments { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
  .dc-att-img { max-width: 420px; max-height: 320px; border-radius: 8px; display: block; border: 1px solid #3f4147; }
  .dc-att-caption { font-size: 0.78rem; color: #949ba4; margin-top: 3px; }
  .dc-att-file {
    display: inline-flex; align-items: center; gap: 8px;
    background: #2b2d31; border: 1px solid #3f4147; border-radius: 6px;
    padding: 8px 12px; width: fit-content; font-size: 0.86rem;
  }
  .dc-comp-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .dc-comp-pill {
    background: #4e5058; color: #f2f3f5; font-size: 0.75rem;
    padding: 3px 8px; border-radius: 4px; opacity: 0.85;
  }
  .footer-bar {
    text-align: center; color: #949ba4; font-size: 0.8rem;
    padding: 18px; border-top: 1px solid #3f4147;
  }
  @media (max-width: 650px) {
    .dc-embed-fields { grid-template-columns: 1fr; }
    .dc-att-img { max-width: 100%; }
  }
</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="server-id">
        ${guildIconUrl ? `<img src="${escapeHtml(guildIconUrl)}" alt="Servidor" />` : ''}
        <div>
          <h1>#${escapeHtml(channel.name)} — Transcripción de Ticket</h1>
          <p>${escapeHtml(guild.name)} • Categoría: ${escapeHtml(ticketData.categoryLabel)} • Ticket #${escapeHtml(ticketData.ticketNumber || '?')}</p>
        </div>
      </div>
      <div style="font-size:0.84rem;color:#949ba4;">
        <strong>${collected.length}</strong> mensajes guardados
      </div>
    </div>
    <div class="meta-grid">
      <div class="meta-card"><small>Creado por</small><strong>${escapeHtml(ownerDisplay)}</strong></div>
      <div class="meta-card"><small>Reclamado por</small><strong>${escapeHtml(claimerDisplay)}</strong></div>
      <div class="meta-card"><small>Cerrado por</small><strong>${escapeHtml(closedByUser.tag)}</strong></div>
      <div class="meta-card"><small>Apertura / Cierre</small><strong>${escapeHtml(openedDateStr)} → ${escapeHtml(closedDateStr)}</strong></div>
      <div class="meta-card" style="grid-column: 1 / -1;"><small>Motivo del cierre</small><strong>${escapeHtml(reason)}</strong></div>
    </div>
  </header>

  <main class="chat-wrap">
    ${messagesHtml || '<p style="color:#949ba4;">No se registraron mensajes en este ticket.</p>'}
  </main>

  <footer class="footer-bar">
    Transcripción generada por <strong>Nébula Oficial</strong> • ${escapeHtml(guild.name)}
  </footer>
</body>
</html>`;

    return {
        buffer: Buffer.from(html, 'utf8'),
        messageCount: collected.length,
    };
}

async function closeTicketChannel(channel, closedByUser, reason) {
    const guild = channel.guild;
    const store = getGuildTicketStore(guild.id);
    const ticketData = store.activeTickets[channel.id];

    if (!ticketData) {
        return { ok: false, error: 'Este canal no está registrado como un ticket activo.' };
    }

    const safeSlug = ticketData.channelSlug || `${ticketData.categoryKey}-${ticketData.ownerId}`;
    const transcript = await generateTranscriptBuffer(channel, ticketData, closedByUser, reason);
    const savedWeb = saveWebTranscript(guild, channel, ticketData, transcript.buffer);
    const baseUrl = resolveTranscriptPublicUrl(store);
    const webUrl = baseUrl ? `${baseUrl}/transcripts/${savedWeb.id}?t=${savedWeb.token}` : null;

    const fileName = `transcript-${safeSlug}.html`;

    const closeIcon = getTextEmoji(guild, 'tk.btn_close');
    const catIcon = getTextEmoji(guild, 'tk.category');
    const creatorIcon = getTextEmoji(guild, 'tk.creator');
    const claimIcon = getTextEmoji(guild, 'tk.btn_claim');
    const msgIcon = getTextEmoji(guild, 'xp.messages');
    const reasonIcon = getTextEmoji(guild, 'mod.reason');

    const openedUnix = Math.floor((ticketData.createdAt || Date.now()) / 1000);
    const closedUnix = Math.floor(Date.now() / 1000);

    const summaryEmbed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle(`${closeIcon} Ticket Cerrado — ${channel.name}`)
        .setDescription(
            webUrl
                ? 'Pulsa el botón **Ver Transcripción Web** abajo para abrir toda la conversación directamente en tu navegador (mensajes, embeds, imágenes y menciones).'
                : 'Abre el archivo `.html` adjunto en tu navegador para ver la conversación completa.'
        )
        .addFields(
            { name: '🆔 ID del Ticket', value: `\`#${ticketData.ticketNumber || '?'}\``, inline: true },
            { name: `${catIcon} Categoría`, value: ticketData.categoryLabel, inline: true },
            { name: `${msgIcon} Mensajes`, value: `\`${transcript.messageCount}\``, inline: true },
            { name: `${creatorIcon} Creado por`, value: `<@${ticketData.ownerId}>`, inline: true },
            {
                name: `${claimIcon} Atendido por`,
                value: ticketData.claimedBy ? `<@${ticketData.claimedBy}>` : 'Nadie',
                inline: true,
            },
            { name: `${closeIcon} Cerrado por`, value: `<@${closedByUser.id}>`, inline: true },
            { name: '📅 Apertura', value: `<t:${openedUnix}:F>`, inline: true },
            { name: '📅 Cierre', value: `<t:${closedUnix}:F>`, inline: true },
            { name: `${reasonIcon} Razón`, value: reason, inline: false }
        )
        .setFooter({ text: `${ticketData.categoryLabel} | ${guild.name}` })
        .setTimestamp();

    const guildIcon = guild.iconURL();
    if (guildIcon) {
        summaryEmbed.setThumbnail(guildIcon);
    }

    const components = [];
    if (webUrl) {
        components.push(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setLabel('Ver Transcripción Web')
                    .setStyle(ButtonStyle.Link)
                    .setURL(webUrl)
                    .setEmoji('🔗')
            )
        );
    }

    const targetLogsId = store.config.logsChannelId || getLogChannel(guild.id);
    if (targetLogsId) {
        const logsChannel = await guild.channels.fetch(targetLogsId).catch(() => null);
        if (logsChannel && logsChannel.isTextBased()) {
            const botMember = guild.members.me;
            const perms = logsChannel.permissionsFor(botMember);
            if (
                perms &&
                perms.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks,
                ])
            ) {
                const logAttachment = new AttachmentBuilder(transcript.buffer, { name: fileName });
                await logsChannel
                    .send({
                        content: webUrl ? undefined : 'ℹ️ *Configura `url_web` en `/ticket configurar` (o `DASHBOARD_PUBLIC_URL` en el hosting) para incluir el enlace directo en la web.*',
                        embeds: [summaryEmbed],
                        components,
                        files: [logAttachment],
                    })
                    .catch(() => null);
            }
        }
    }

    const ownerUser = await guild.client.users.fetch(ticketData.ownerId).catch(() => null);
    if (ownerUser) {
        const dmAttachment = new AttachmentBuilder(transcript.buffer, { name: fileName });
        await ownerUser
            .send({
                content: webUrl
                    ? `Tu ticket de **${ticketData.categoryLabel}** en **${guild.name}** ha sido cerrado. Aquí tienes el enlace directo y la copia de seguridad:`
                    : `Tu ticket de **${ticketData.categoryLabel}** en **${guild.name}** ha sido cerrado. Abre el archivo adjunto para consultar la conversación:`,
                embeds: [summaryEmbed],
                components,
                files: [dmAttachment],
            })
            .catch(() => null);
    }

    delete store.activeTickets[channel.id];
    saveTicketsStore();

    await channel.delete(`[Tickets] Cerrado por ${closedByUser.tag}: ${reason}`).catch(() => null);
    return { ok: true, webUrl };
}

async function handleTicketInteraction(interaction) {
    if (!interaction.guild) return;

    if (interaction.isStringSelectMenu() && interaction.customId === 'tk_open') {
        const selectedKey = interaction.values[0];
        const check = validateBeforeOpen(interaction, selectedKey);

        if (!check.ok) {
            return interaction.reply({
                content: check.message,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (selectedKey === 'postulaciones') {
            const appModal1 = buildApplicationModalStep1(interaction.user);
            await interaction.showModal(appModal1);
            return;
        }

        const fields = getCategoryModalFields(selectedKey);
        const modal = new ModalBuilder()
            .setCustomId(`tk_open_modal:${selectedKey}`)
            .setTitle(`Ticket — ${check.category.label}`.slice(0, 45));

        for (const field of fields) {
            const input = new TextInputBuilder()
                .setCustomId(field.id)
                .setLabel(field.label)
                .setPlaceholder(field.placeholder)
                .setStyle(field.style)
                .setRequired(field.required)
                .setMaxLength(field.maxLength);

            modal.addComponents(new ActionRowBuilder().addComponents(input));
        }

        await interaction.showModal(modal);
        return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'app_modal_1') {
        return createTicketChannel(interaction, 'postulaciones', [], true);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('tk_open_modal:')) {
        const categoryKey = interaction.customId.split(':')[1];
        const fields = getCategoryModalFields(categoryKey);

        const answers = fields.map((field) => {
            const rawVal = interaction.fields.getTextInputValue(field.id)?.trim() || '';
            return {
                label: field.label,
                value: rawVal || 'No especificado.',
            };
        });

        return createTicketChannel(interaction, categoryKey, answers, false);
    }

    const store = getGuildTicketStore(interaction.guildId);
    const ticket = store.activeTickets[interaction.channelId];

    if (interaction.isModalSubmit() && interaction.customId === 'tk_close_modal') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        if (!ticket) {
            return interaction.editReply({
                content: '❌ Este ticket ya fue cerrado.',
            });
        }

        if (!hasTicketPermission(interaction.member, store, 'close', ticket)) {
            return interaction.editReply({
                content: '❌ Solo el Staff autorizado puede cerrar tickets.',
            });
        }

        const reason = interaction.fields.getTextInputValue('tk_close_reason').trim();
        if (reason.length < 3) {
            return interaction.editReply({
                content: '❌ Debes escribir un motivo válido (mínimo 3 caracteres) para cerrar el ticket.',
            });
        }

        await interaction.editReply({
            content: '⏳ Generando transcripción web y cerrando el ticket...',
        });

        await closeTicketChannel(interaction.channel, interaction.user, reason);
        return;
    }

    if (!interaction.isButton()) return;

    if (interaction.customId === 'tk_claim') {
        if (!ticket) {
            return interaction.reply({
                content: '❌ Este canal no es un ticket activo.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!hasTicketPermission(interaction.member, store, 'claim', ticket)) {
            return interaction.reply({
                content: '❌ No tienes permiso para reclamar tickets.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (ticket.claimedBy) {
            return interaction.reply({
                content: `⚠️ Este ticket ya fue reclamado por <@${ticket.claimedBy}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        ticket.claimedBy = interaction.user.id;
        saveTicketsStore();

        const claimedIcon = getTextEmoji(interaction.guild, 'tk.claimed');

        const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0]).setColor(0x57f287);
        const fields = updatedEmbed.data.fields || [];
        const statusIdx = fields.findIndex((f) => f.name.includes('Estado'));
        if (statusIdx !== -1) {
            fields[statusIdx].value = `${claimedIcon} En atención por <@${interaction.user.id}>`;
            updatedEmbed.setFields(fields);
        }

        await interaction.update({
            embeds: [updatedEmbed],
            components: [buildTicketControlRow(interaction.user.id, interaction.guild)],
        });

        const slug = ticket.channelSlug || interaction.channel.name.replace(/^🔴[┆-]/, '');
        await interaction.channel.setName(`🟢┆${slug}`).catch(() => null);

        const claimMiniEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setDescription(`${claimedIcon} **Ticket reclamado por <@${interaction.user.id}>.**`);

        await interaction.followUp({
            embeds: [claimMiniEmbed],
        });
        return;
    }

    if (interaction.customId === 'tk_close') {
        if (!ticket) {
            return interaction.reply({
                content: '❌ Este canal no es un ticket activo.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!hasTicketPermission(interaction.member, store, 'close', ticket)) {
            return interaction.reply({
                content: '❌ Solo el equipo de soporte o Staff autorizado puede cerrar este ticket.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const modal = new ModalBuilder()
            .setCustomId('tk_close_modal')
            .setTitle('Cerrar Ticket — Motivo Obligatorio');

        const reasonInput = new TextInputBuilder()
            .setCustomId('tk_close_reason')
            .setLabel('¿Por qué se cierra este ticket?')
            .setPlaceholder('Ej: Duda resuelta / Reporte atendido / Inactividad...')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(3)
            .setMaxLength(300)
            .setRequired(true);

        const row = new ActionRowBuilder().addComponents(reasonInput);
        modal.addComponents(row);

        await interaction.showModal(modal);
    }
}

module.exports = {
    loadTickets,
    getGuildTicketStore,
    saveTicketsStore,
    parseComponentEmoji,
    hasTicketPermission,
    isTicketStaff,
    buildTicketPanelPayload,
    closeTicketChannel,
    getTranscriptHtmlById,
    resolveTranscriptPublicUrl,
    handleTicketInteraction,
};