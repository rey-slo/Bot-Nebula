const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    getGuildTicketStore,
    saveTicketsStore,
    parseComponentEmoji,
    hasTicketPermission,
    buildTicketPanelPayload,
    closeTicketChannel,
    resolveTranscriptPublicUrl,
} = require('../utils/tickets');
const {
    getGuildAppsConfig,
    saveGuildAppsConfig,
} = require('../utils/applications');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ticket')
        .setDescription('Sistema profesional de tickets de soporte con transcripciones.')
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('[Admin] Configura categoría, logs, rol de soporte, URL web y textos del panel.')
                .addChannelOption((opt) =>
                    opt
                        .setName('categoria')
                        .setDescription('Categoría de Discord donde se crearán los canales de tickets')
                        .addChannelTypes(ChannelType.GuildCategory)
                        .setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal_logs')
                        .setDescription('Canal donde se enviarán las transcripciones al cerrar')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addRoleOption((opt) =>
                    opt.setName('rol_soporte').setDescription('Agregar un rol con acceso a todos los tickets').setRequired(false)
                )
                .addRoleOption((opt) =>
                    opt.setName('quitar_rol_soporte').setDescription('Quitar un rol de soporte').setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('max_abiertos').setDescription('Máximo de tickets abiertos simultáneos por usuario (1 a 5)').setMinValue(1).setMaxValue(5).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('titulo_panel').setDescription('Título del panel de tickets').setMaxLength(200).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('descripcion_panel').setDescription('Descripción del panel (usa \\n para saltos de línea)').setMaxLength(2000).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('url_web')
                        .setDescription('URL pública de tu Dashboard para el enlace web (ej: https://... o "quitar")')
                        .setMaxLength(300)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('postulaciones-config')
                .setDescription('[Admin] Configura rol de prueba, canal privado de análisis y requisitos de Postulaciones.')
                .addRoleOption((opt) =>
                    opt.setName('rol_prueba').setDescription('Rol que se asigna automáticamente al pulsar Aprobar Postulación').setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal_revision')
                        .setDescription('Canal privado de Staff donde llegarán los análisis y recomendaciones ocultas')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('nivel_minimo').setDescription('Nivel mínimo recomendado en el análisis (0 a 100)').setMinValue(0).setMaxValue(100).setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('dias_minimos').setDescription('Días mínimos en el servidor recomendados en el análisis (0 a 365)').setMinValue(0).setMaxValue(365).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('categoria-agregar')
                .setDescription('[Admin] Agrega o edita una categoría en el menú de tickets.')
                .addStringOption((opt) =>
                    opt.setName('clave').setDescription('Identificador corto (ej: soporte, beneficios, reportes, postulaciones)').setMaxLength(30).setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('nombre').setDescription('Nombre visible de la categoría').setMaxLength(80).setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('descripcion').setDescription('Breve descripción en el menú').setMaxLength(100).setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('emoji').setDescription('Emoji normal o personalizado de Discord (<:nombre:id>)').setMaxLength(100).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('mensaje_bienvenida').setDescription('Mensaje interno al abrir este ticket (usa {user} y \\n)').setMaxLength(1500).setRequired(false)
                )
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol específico que atenderá esta categoría (opcional)').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('categoria-quitar')
                .setDescription('[Admin] Elimina una categoría del menú de tickets.')
                .addStringOption((opt) =>
                    opt.setName('clave').setDescription('Clave de la categoría a quitar').setMaxLength(30).setAutocomplete(true).setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('panel')
                .setDescription('[Admin] Envía el panel interactivo para que los usuarios abran tickets.')
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde publicar el panel (por defecto: canal actual)')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('agregar-usuario')
                .setDescription('[Staff] Añade a un miembro al ticket actual.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a añadir').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('quitar-usuario')
                .setDescription('[Staff] Retira el acceso de un miembro al ticket actual.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a retirar').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('agregar-rol')
                .setDescription('[Staff] Añade un rol para que pueda ver y responder en el ticket actual.')
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol a añadir al ticket').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('quitar-rol')
                .setDescription('[Staff] Retira un rol del ticket actual para que ya no pueda verlo.')
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol a retirar del ticket').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('cerrar')
                .setDescription('[Staff] Cierra el ticket actual especificando obligatoriamente el motivo.')
                .addStringOption((opt) =>
                    opt
                        .setName('motivo')
                        .setDescription('Motivo obligatorio del cierre del ticket')
                        .setMinLength(3)
                        .setMaxLength(300)
                        .setRequired(true)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().trim().toLowerCase();
        const store = getGuildTicketStore(interaction.guildId);
        const categories = Object.values(store.categories);

        const filtered = categories
            .filter((cat) => !focused || cat.key.includes(focused) || cat.label.toLowerCase().includes(focused))
            .slice(0, 25);

        await interaction.respond(
            filtered.map((cat) => ({
                name: `${cat.key} — ${cat.label}`.slice(0, 100),
                value: cat.key,
            }))
        );
    },

    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand();
        const store = getGuildTicketStore(interaction.guildId);

        if (
            subcommand === 'configurar' ||
            subcommand === 'postulaciones-config' ||
            subcommand === 'categoria-agregar' ||
            subcommand === 'categoria-quitar' ||
            subcommand === 'panel'
        ) {
            const canManagePanels =
                hasTicketPermission(interaction.member, store, 'managePanels') ||
                hasCommandPermission(interaction, 'ticket', PermissionFlagsBits.Administrator);

            if (!canManagePanels) {
                return interaction.reply({
                    content: '❌ No tienes autorización para administrar paneles o categorías de tickets.',
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        if (subcommand === 'postulaciones-config') {
            const appsCfg = getGuildAppsConfig(interaction.guildId);
            const trialRole = interaction.options.getRole('rol_prueba');
            const reviewChannel = interaction.options.getChannel('canal_revision');
            const minLevel = interaction.options.getInteger('nivel_minimo');
            const minDays = interaction.options.getInteger('dias_minimos');

            if (trialRole) {
                if (trialRole.id === interaction.guild.roles.everyone.id || trialRole.managed) {
                    return interaction.reply({
                        content: '❌ No puedes usar `@everyone` ni un rol de bot como rol de prueba.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                appsCfg.trialRoleId = trialRole.id;
            }
            if (reviewChannel) {
                appsCfg.reviewChannelId = reviewChannel.id;
            }
            if (minLevel !== null) appsCfg.minLevel = minLevel;
            if (minDays !== null) appsCfg.minServerDays = minDays;

            saveGuildAppsConfig(interaction.guildId, appsCfg);

            return interaction.reply({
                content:
                    `✅ Configuración de **Postulaciones** actualizada:\n` +
                    `• **Rol al aprobar:** ${appsCfg.trialRoleId ? `<@&${appsCfg.trialRoleId}>` : 'Ninguno'}\n` +
                    `• **Canal privado de análisis:** ${appsCfg.reviewChannelId ? `<#${appsCfg.reviewChannelId}>` : 'Usa `/setlogs` (y botón privado en ticket)'}\n` +
                    `• **Nivel mínimo recomendado:** \`${appsCfg.minLevel}\`\n` +
                    `• **Días mínimos en servidor:** \`${appsCfg.minServerDays} día(s)\``,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'configurar') {
            const category = interaction.options.getChannel('categoria');
            const logsChannel = interaction.options.getChannel('canal_logs');
            const addRole = interaction.options.getRole('rol_soporte');
            const removeRole = interaction.options.getRole('quitar_rol_soporte');
            const maxOpen = interaction.options.getInteger('max_abiertos');
            const panelTitle = interaction.options.getString('titulo_panel');
            const panelDesc = interaction.options.getString('descripcion_panel');
            const webUrlInput = interaction.options.getString('url_web');

            if (webUrlInput !== null) {
                const trimmedUrl = webUrlInput.trim();
                if (['quitar', 'ninguna', 'desactivar'].includes(trimmedUrl.toLowerCase())) {
                    store.config.transcriptBaseUrl = null;
                } else {
                    try {
                        const parsed = new URL(trimmedUrl);
                        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                            throw new Error('protocol');
                        }
                        store.config.transcriptBaseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
                    } catch {
                        return interaction.reply({
                            content: '❌ URL inválida. Debe empezar por `https://` o `http://` (ejemplo: `https://tu-dashboard.com`).',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                }
            }

            if (category !== null) store.config.categoryId = category.id;
            if (logsChannel !== null) store.config.logsChannelId = logsChannel.id;
            if (addRole && !store.config.supportRoleIds.includes(addRole.id)) {
                store.config.supportRoleIds.push(addRole.id);
            }
            if (removeRole) {
                store.config.supportRoleIds = store.config.supportRoleIds.filter((id) => id !== removeRole.id);
            }
            if (maxOpen !== null) store.config.maxOpenPerUser = maxOpen;
            if (panelTitle !== null) store.config.panelTitle = panelTitle.trim();
            if (panelDesc !== null) store.config.panelDescription = panelDesc.replace(/\\n/g, '\n').trim();

            saveTicketsStore();

            const activeWebUrl = resolveTranscriptPublicUrl(store);

            return interaction.reply({
                content:
                    `✅ Configuración de tickets guardada:\n` +
                    `• **Categoría:** ${store.config.categoryId ? `<#${store.config.categoryId}>` : 'Sin categoría fija'}\n` +
                    `• **Canal Logs Transcripciones:** ${store.config.logsChannelId ? `<#${store.config.logsChannelId}>` : 'Usa `/setlogs`'}\n` +
                    `• **Roles de Soporte:** ${store.config.supportRoleIds.length > 0 ? store.config.supportRoleIds.map((id) => `<@&${id}>`).join(', ') : 'Solo Admins'}\n` +
                    `• **Máx. abiertos por usuario:** \`${store.config.maxOpenPerUser}\`\n` +
                    `• **URL Web Transcripciones:** ${activeWebUrl ? `\`${activeWebUrl}\`` : 'Sin configurar (usa `url_web:...`)'}`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'categoria-agregar') {
            const key = interaction.options.getString('clave', true).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
            const label = interaction.options.getString('nombre', true).trim();
            const description = interaction.options.getString('descripcion', true).trim();
            const rawEmoji = interaction.options.getString('emoji')?.trim() || null;
            const welcomeMessage = interaction.options.getString('mensaje_bienvenida')?.trim() || null;
            const role = interaction.options.getRole('rol');

            if (!key) {
                return interaction.reply({ content: '❌ Clave inválida.', flags: MessageFlags.Ephemeral });
            }

            if (rawEmoji && !parseComponentEmoji(rawEmoji)) {
                return interaction.reply({
                    content: '❌ Emoji inválido. Usa un emoji estándar (ej: `🎧`) o un emoji personalizado de tu servidor (`<:nombre:id>`).',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!store.categories[key] && Object.keys(store.categories).length >= 25) {
                return interaction.reply({
                    content: '❌ Discord permite máximo 25 categorías en un menú.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const existingWelcome = store.categories[key]?.welcomeMessage || null;

            store.categories[key] = {
                key,
                label,
                emoji: rawEmoji,
                description,
                welcomeMessage: welcomeMessage || existingWelcome,
                roleId: role ? role.id : null,
            };

            saveTicketsStore();

            return interaction.reply({
                content: `✅ Categoría \`${key}\` (**${label}**) guardada correctamente en el menú de tickets.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'categoria-quitar') {
            const key = interaction.options.getString('clave', true).trim().toLowerCase();
            if (!store.categories[key]) {
                return interaction.reply({
                    content: `❌ No existe la categoría \`${key}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            delete store.categories[key];
            saveTicketsStore();

            return interaction.reply({
                content: `🗑️ Categoría \`${key}\` eliminada.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'panel') {
            const targetChannel = interaction.options.getChannel('canal') || interaction.channel;
            const botMember = interaction.guild.members.me;
            const perms = targetChannel.permissionsFor(botMember);

            if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
                return interaction.reply({
                    content: `❌ No tengo permisos suficientes en ${targetChannel}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const payload = buildTicketPanelPayload(interaction.guild, store);
            await targetChannel.send(payload);

            return interaction.reply({
                content: `✅ Panel de tickets publicado en ${targetChannel}.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const activeTicket = store.activeTickets[interaction.channelId];
        if (!activeTicket) {
            return interaction.reply({
                content: '❌ Este comando solo se puede usar dentro de un canal de ticket activo.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'agregar-usuario' || subcommand === 'quitar-usuario') {
            if (!hasTicketPermission(interaction.member, store, 'manageMembers', activeTicket)) {
                return interaction.reply({
                    content: '❌ No tienes permiso para añadir o retirar usuarios en los tickets.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetUser = interaction.options.getUser('usuario', true);

            if (subcommand === 'agregar-usuario') {
                await interaction.channel.permissionOverwrites.edit(targetUser.id, {
                    ViewChannel: true,
                    SendMessages: true,
                    ReadMessageHistory: true,
                    AttachFiles: true,
                    EmbedLinks: true,
                });

                const addedUserEmbed = new EmbedBuilder()
                    .setColor(0x57f287)
                    .setDescription(`✅ **${targetUser} fue añadido a este ticket.**`);

                return interaction.reply({ embeds: [addedUserEmbed] });
            }

            if (targetUser.id === activeTicket.ownerId) {
                return interaction.reply({
                    content: '❌ No puedes retirar al creador del ticket.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (targetUser.id === interaction.client.user.id) {
                return interaction.reply({
                    content: '❌ No puedo retirarme a mí mismo del ticket.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.channel.permissionOverwrites.edit(targetUser.id, {
                ViewChannel: false,
                SendMessages: false,
            });

            const removedUserEmbed = new EmbedBuilder()
                .setColor(0xed4245)
                .setDescription(`🗑️ **Se retiró el acceso de ${targetUser} a este ticket.**`);

            return interaction.reply({ embeds: [removedUserEmbed] });
        }

        if (subcommand === 'agregar-rol' || subcommand === 'quitar-rol') {
            if (!hasTicketPermission(interaction.member, store, 'manageMembers', activeTicket)) {
                return interaction.reply({
                    content: '❌ No tienes permiso para añadir o retirar roles en los tickets.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetRole = interaction.options.getRole('rol', true);

            if (targetRole.id === interaction.guild.roles.everyone.id) {
                return interaction.reply({
                    content: '❌ No puedes modificar `@everyone` con este comando.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'agregar-rol') {
                await interaction.channel.permissionOverwrites.edit(targetRole.id, {
                    ViewChannel: true,
                    SendMessages: true,
                    ReadMessageHistory: true,
                    AttachFiles: true,
                    EmbedLinks: true,
                });

                const addedRoleEmbed = new EmbedBuilder()
                    .setColor(0x57f287)
                    .setDescription(`✅ **El rol ${targetRole} fue añadido a este ticket.**`);

                return interaction.reply({ embeds: [addedRoleEmbed] });
            }

            if (targetRole.permissions.has(PermissionFlagsBits.Administrator)) {
                return interaction.reply({
                    content: '⚠️ Los roles con permiso de **Administrador** en Discord siempre pueden ver todos los canales automáticamente.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.channel.permissionOverwrites.edit(targetRole.id, {
                ViewChannel: false,
                SendMessages: false,
            });

            const removedRoleEmbed = new EmbedBuilder()
                .setColor(0xed4245)
                .setDescription(`🗑️ **El rol ${targetRole} fue retirado y ya no tiene acceso a este ticket.**`);

            return interaction.reply({ embeds: [removedRoleEmbed] });
        }

        if (subcommand === 'cerrar') {
            if (!hasTicketPermission(interaction.member, store, 'close', activeTicket)) {
                return interaction.reply({
                    content: '❌ Solo el equipo de soporte o Staff autorizado puede cerrar tickets.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const reason = interaction.options.getString('motivo', true).trim();
            if (reason.length < 3) {
                return interaction.reply({
                    content: '❌ Debes escribir un motivo válido (mínimo 3 caracteres).',
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.reply({
                content: '⏳ Generando transcripción web y cerrando el ticket...',
                flags: MessageFlags.Ephemeral,
            });

            await closeTicketChannel(interaction.channel, interaction.user, reason);
        }
    },
};