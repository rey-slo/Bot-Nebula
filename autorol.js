const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const { parseEmbedColor } = require('../utils/embeds');
const {
    getGuildCommunityConfig,
    saveGuildCommunityConfig,
    buildAutorolePanelPayload,
} = require('../utils/welcomeAutoroles');

function normalizePanelKey(name) {
    return (name || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('autorol')
        .setDescription('Crea y administra paneles interactivos de autoroles con botones o menús.')
        .addSubcommand((sub) =>
            sub
                .setName('crear-panel')
                .setDescription('Crea un nuevo panel de autoroles.')
                .addStringOption((opt) =>
                    opt.setName('nombre').setDescription('Identificador único (ej: notificaciones, colores, juegos)').setMaxLength(30).setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('estilo')
                        .setDescription('Tipo de interacción del panel')
                        .addChoices(
                            { name: 'Botones interactivos', value: 'buttons' },
                            { name: 'Menú desplegable', value: 'menu' }
                        )
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('titulo').setDescription('Título del Embed del panel').setMaxLength(200).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('descripcion').setDescription('Descripción del panel (usa \\n para saltos)').setMaxLength(2000).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('color').setDescription('Color del Embed (ej: morado, azul, #5865f2)').setMaxLength(20).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('agregar-rol')
                .setDescription('Agrega un rol (botón u opción de menú) a un panel.')
                .addStringOption((opt) =>
                    opt.setName('panel').setDescription('Panel donde agregar el rol').setAutocomplete(true).setRequired(true)
                )
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol a entregar/quitar').setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('etiqueta').setDescription('Texto del botón/opción (por defecto: nombre del rol)').setMaxLength(80).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('emoji').setDescription('Emoji opcional (ej: 🔔 o 🎮)').setMaxLength(30).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('quitar-rol')
                .setDescription('Quita un rol de un panel de autoroles.')
                .addStringOption((opt) =>
                    opt.setName('panel').setDescription('Panel a modificar').setAutocomplete(true).setRequired(true)
                )
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol a eliminar del panel').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('enviar-panel')
                .setDescription('Publica un panel de autoroles en un canal.')
                .addStringOption((opt) =>
                    opt.setName('panel').setDescription('Panel a publicar').setAutocomplete(true).setRequired(true)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde publicar (por defecto: canal actual)')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('eliminar-panel')
                .setDescription('Elimina un panel guardado.')
                .addStringOption((opt) =>
                    opt.setName('panel').setDescription('Panel a eliminar').setAutocomplete(true).setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('lista').setDescription('Lista todos los paneles de autoroles configurados.')
        )
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().trim().toLowerCase();
        const cfg = getGuildCommunityConfig(interaction.guildId);
        const panels = Object.values(cfg.autorolePanels);

        const filtered = panels
            .filter((p) => !focused || p.key.includes(focused) || p.name.toLowerCase().includes(focused))
            .slice(0, 25);

        await interaction.respond(
            filtered.map((p) => ({
                name: `${p.name} (${p.items.length} roles • ${p.style})`.slice(0, 100),
                value: p.key,
            }))
        );
    },

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'autorol', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/autorol`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const cfg = getGuildCommunityConfig(interaction.guildId);

        if (subcommand === 'crear-panel') {
            const rawName = interaction.options.getString('nombre', true).trim();
            const key = normalizePanelKey(rawName);
            const style = interaction.options.getString('estilo', true);
            const title = interaction.options.getString('titulo');
            const description = interaction.options.getString('descripcion');
            const colorInput = interaction.options.getString('color');

            if (!key) {
                return interaction.reply({
                    content: '❌ El nombre del panel debe contener letras o números.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (cfg.autorolePanels[key]) {
                return interaction.reply({
                    content: `❌ Ya existe un panel llamado \`${key}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const parsedColor = parseEmbedColor(colorInput || 'morado');
            if (parsedColor === null) {
                return interaction.reply({ content: '❌ Color inválido.', flags: MessageFlags.Ephemeral });
            }

            cfg.autorolePanels[key] = {
                key,
                name: rawName,
                style,
                title: title ? title.trim() : `✨ ${rawName}`,
                description: description
                    ? description.replace(/\\n/g, '\n').trim()
                    : 'Elige los roles que deseas recibir o quitarte:',
                color: parsedColor,
                items: [],
            };

            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: `✅ Panel **\`${key}\`** creado (${style === 'menu' ? 'Menú desplegable' : 'Botones'}). Ahora agrega roles con \`/autorol agregar-rol\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'agregar-rol') {
            const panelKey = normalizePanelKey(interaction.options.getString('panel', true));
            const role = interaction.options.getRole('rol', true);
            const label = interaction.options.getString('etiqueta')?.trim() || role.name;
            const emoji = interaction.options.getString('emoji')?.trim() || null;

            const panel = cfg.autorolePanels[panelKey];
            if (!panel) {
                return interaction.reply({ content: `❌ No existe el panel \`${panelKey}\`.`, flags: MessageFlags.Ephemeral });
            }

            if (role.id === interaction.guild.roles.everyone.id || role.managed) {
                return interaction.reply({
                    content: '❌ No puedes añadir `@everyone` ni roles administrados por bots.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const botMember = interaction.guild.members.me;
            if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || role.position >= botMember.roles.highest.position) {
                return interaction.reply({
                    content: `❌ Mi rol debe estar por encima de ${role} y tener \`Gestionar Roles\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (panel.items.length >= 25) {
                return interaction.reply({
                    content: '❌ Discord permite máximo 25 roles por panel.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const existingIdx = panel.items.findIndex((i) => i.roleId === role.id);
            const newItem = { roleId: role.id, label: label.slice(0, 80), emoji };

            if (existingIdx !== -1) {
                panel.items[existingIdx] = newItem;
            } else {
                panel.items.push(newItem);
            }

            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: `✅ Rol ${role} agregado al panel \`${panel.key}\` (${panel.items.length}/25).`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'quitar-rol') {
            const panelKey = normalizePanelKey(interaction.options.getString('panel', true));
            const role = interaction.options.getRole('rol', true);
            const panel = cfg.autorolePanels[panelKey];

            if (!panel) {
                return interaction.reply({ content: `❌ No existe el panel \`${panelKey}\`.`, flags: MessageFlags.Ephemeral });
            }

            panel.items = panel.items.filter((i) => i.roleId !== role.id);
            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: `🗑️ Rol ${role} retirado del panel \`${panel.key}\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'enviar-panel') {
            const panelKey = normalizePanelKey(interaction.options.getString('panel', true));
            const targetChannel = interaction.options.getChannel('canal') || interaction.channel;
            const panel = cfg.autorolePanels[panelKey];

            if (!panel) {
                return interaction.reply({ content: `❌ No existe el panel \`${panelKey}\`.`, flags: MessageFlags.Ephemeral });
            }

            if (panel.items.length === 0) {
                return interaction.reply({
                    content: '❌ El panel no tiene roles todavía. Agrega al menos uno con `/autorol agregar-rol`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const botMember = interaction.guild.members.me;
            const perms = targetChannel.permissionsFor(botMember);
            if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
                return interaction.reply({
                    content: `❌ No tengo permisos suficientes en ${targetChannel}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const payload = buildAutorolePanelPayload(interaction.guild, panel);
            await targetChannel.send(payload);

            return interaction.reply({
                content: `✅ Panel \`${panel.key}\` publicado en ${targetChannel}.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'eliminar-panel') {
            const panelKey = normalizePanelKey(interaction.options.getString('panel', true));
            if (!cfg.autorolePanels[panelKey]) {
                return interaction.reply({ content: `❌ No existe el panel \`${panelKey}\`.`, flags: MessageFlags.Ephemeral });
            }

            delete cfg.autorolePanels[panelKey];
            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: `🗑️ Panel \`${panelKey}\` eliminado.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'lista') {
            const panels = Object.values(cfg.autorolePanels);
            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('🎭 Paneles de Autoroles — Nébula Eterna')
                .setTimestamp();

            if (panels.length === 0) {
                embed.setDescription('No hay paneles configurados. Crea uno con `/autorol crear-panel`.');
            } else {
                embed.setDescription(
                    panels
                        .map((p) => `• **\`${p.key}\`** (${p.style}) — \`${p.items.length}\` rol(es)`)
                        .join('\n')
                );
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};