const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { getGuildTicketStore, saveTicketsStore } = require('../utils/tickets');

function formatRuleSummary(rule) {
    const yn = (val) => (val ? '✅' : '❌');
    return (
        `• Ver nuevos tickets: ${yn(rule.accessTickets)}\n` +
        `• Reclamar tickets: ${yn(rule.claim)}\n` +
        `• Cerrar tickets: ${yn(rule.close)}\n` +
        `• Añadir/quitar usuarios y roles: ${yn(rule.manageMembers)}\n` +
        `• Administrar y enviar paneles: ${yn(rule.managePanels)}`
    );
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('panel-mods')
        .setDescription('Configura exactamente qué pueden hacer los moderadores o roles en los tickets y paneles.')
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('Asigna permisos específicos de paneles/tickets a un rol o miembro.')
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol de Staff/Moderación a configurar').setRequired(false)
                )
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Miembro específico a configurar').setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('acceso_tickets').setDescription('¿Puede ver los tickets nuevos al crearse?').setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('reclamar').setDescription('¿Puede pulsar el botón Reclamar Ticket?').setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('cerrar').setDescription('¿Puede cerrar tickets (botón o /ticket cerrar)?').setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('gestionar_miembros').setDescription('¿Puede añadir/quitar usuarios y roles en tickets?').setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('gestionar_paneles').setDescription('¿Puede configurar categorías y enviar paneles de tickets?').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('quitar')
                .setDescription('Elimina las reglas personalizadas de un rol o miembro en /panel-mods.')
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol a quitar').setRequired(false)
                )
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a quitar').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('ver').setDescription('Muestra qué puede hacer cada rol o miembro en los paneles y tickets.')
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Solo un Administrador puede configurar `/panel-mods`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const store = getGuildTicketStore(interaction.guildId);

        if (subcommand === 'configurar') {
            const role = interaction.options.getRole('rol');
            const user = interaction.options.getUser('usuario');

            if (!role && !user) {
                return interaction.reply({
                    content: '❌ Debes seleccionar al menos un `rol` o un `usuario` para configurar.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (role && role.id === interaction.guild.roles.everyone.id) {
                return interaction.reply({
                    content: '❌ Por seguridad no puedes dar permisos de moderador de tickets a `@everyone`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const accessTickets = interaction.options.getBoolean('acceso_tickets');
            const claim = interaction.options.getBoolean('reclamar');
            const close = interaction.options.getBoolean('cerrar');
            const manageMembers = interaction.options.getBoolean('gestionar_miembros');
            const managePanels = interaction.options.getBoolean('gestionar_paneles');

            const buildUpdatedRule = (existing) => {
                const base = existing || {
                    accessTickets: true,
                    claim: true,
                    close: true,
                    manageMembers: false,
                    managePanels: false,
                };

                return {
                    accessTickets: accessTickets !== null ? accessTickets : base.accessTickets,
                    claim: claim !== null ? claim : base.claim,
                    close: close !== null ? close : base.close,
                    manageMembers: manageMembers !== null ? manageMembers : base.manageMembers,
                    managePanels: managePanels !== null ? managePanels : base.managePanels,
                };
            };

            const updatedTargets = [];

            if (role) {
                const newRule = buildUpdatedRule(store.config.modPermissions.roles[role.id]);
                store.config.modPermissions.roles[role.id] = newRule;
                updatedTargets.push({ label: `Rol ${role}`, rule: newRule });
            }

            if (user) {
                const newRule = buildUpdatedRule(store.config.modPermissions.users[user.id]);
                store.config.modPermissions.users[user.id] = newRule;
                updatedTargets.push({ label: `Usuario ${user}`, rule: newRule });
            }

            saveTicketsStore();

            const embed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle('✅ Permisos de Paneles Actualizados')
                .setTimestamp();

            for (const target of updatedTargets) {
                embed.addFields({
                    name: target.label,
                    value: formatRuleSummary(target.rule),
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'quitar') {
            const role = interaction.options.getRole('rol');
            const user = interaction.options.getUser('usuario');

            if (!role && !user) {
                return interaction.reply({
                    content: '❌ Debes seleccionar un `rol` o un `usuario` para quitar.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            let removed = false;

            if (role && store.config.modPermissions.roles[role.id]) {
                delete store.config.modPermissions.roles[role.id];
                removed = true;
            }

            if (user && store.config.modPermissions.users[user.id]) {
                delete store.config.modPermissions.users[user.id];
                removed = true;
            }

            if (!removed) {
                return interaction.reply({
                    content: '⚠️ Ese rol o usuario no tenía permisos configurados en `/panel-mods`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            saveTicketsStore();
            return interaction.reply({
                content: '🗑️ Permisos personalizados eliminados en `/panel-mods`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'ver') {
            const rolesEntries = Object.entries(store.config.modPermissions.roles || {});
            const usersEntries = Object.entries(store.config.modPermissions.users || {});

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('🛡️ Permisos de Moderadores en Paneles y Tickets')
                .setDescription(
                    'Los usuarios normales **nunca** pueden cerrar tickets. Los Administradores siempre tienen acceso total.'
                )
                .setTimestamp();

            if (rolesEntries.length === 0 && usersEntries.length === 0) {
                embed.addFields({
                    name: 'ℹ️ Sin reglas personalizadas',
                    value:
                        'Aún no configuraste `/panel-mods configurar`. Actualmente los roles en `rol_soporte` pueden reclamar, cerrar y añadir/quitar miembros por defecto.',
                    inline: false,
                });
            } else {
                for (const [roleId, rule] of rolesEntries) {
                    embed.addFields({
                        name: `🎭 Rol: <@&${roleId}>`,
                        value: formatRuleSummary(rule),
                        inline: false,
                    });
                }

                for (const [userId, rule] of usersEntries) {
                    embed.addFields({
                        name: `👤 Miembro: <@${userId}>`,
                        value: formatRuleSummary(rule),
                        inline: false,
                    });
                }
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};