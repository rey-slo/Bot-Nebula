const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    getCommandPermissions,
    getAllCommandPermissions,
    addCommandPermission,
    removeCommandPermission,
    clearCommandPermissions,
} = require('../utils/storage');

const MANAGEABLE_COMMANDS = [
    { name: '/ban', value: 'ban' },
    { name: '/unban', value: 'unban' },
    { name: '/kick', value: 'kick' },
    { name: '/timeout', value: 'timeout' },
    { name: '/warn', value: 'warn' },
    { name: '/warnings', value: 'warnings' },
    { name: '/unwarn', value: 'unwarn' },
    { name: '/clear', value: 'clear' },
    { name: '/lock', value: 'lock' },
    { name: '/unlock', value: 'unlock' },
    { name: '/say', value: 'say' },
    { name: '/anuncio', value: 'anuncio' },
    { name: '/embed-create', value: 'embed-create' },
    { name: '/embed-send', value: 'embed-send' },
    { name: '/embed-delete', value: 'embed-delete' },
    { name: 'Admin XP (/xp add, remove, set, config, rewards)', value: 'xp-admin' },
    { name: 'Admin Niveles (/level set, reset)', value: 'level-admin' },
    { name: '/automod', value: 'automod' },
    { name: '/antiraid', value: 'antiraid' },
    { name: '/backup', value: 'backup' },
    { name: '/stats', value: 'stats' },
    { name: '/bienvenida', value: 'bienvenida' },
    { name: '/autorol', value: 'autorol' },
    { name: '/ticket (admin/panel)', value: 'ticket' },
    { name: 'Admin Sugerencias (/sugerencia responder, configurar)', value: 'sugerencia-admin' },
];

function formatPermList(entry) {
    const rolesText = entry.roles.length > 0
        ? entry.roles.map((id) => `<@&${id}>`).join(', ')
        : 'Ninguno';
    const usersText = entry.users.length > 0
        ? entry.users.map((id) => `<@${id}>`).join(', ')
        : 'Ninguno';

    return `**Roles:** ${rolesText}\n**Miembros:** ${usersText}`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('permisos')
        .setDescription('Configura qué roles o miembros pueden usar cada comando de moderación.')
        .addSubcommand((sub) =>
            sub
                .setName('agregar')
                .setDescription('Autoriza a un rol o miembro para usar un comando específico.')
                .addStringOption((opt) =>
                    opt
                        .setName('comando')
                        .setDescription('Comando que deseas autorizar')
                        .addChoices(...MANAGEABLE_COMMANDS)
                        .setRequired(true)
                )
                .addRoleOption((opt) =>
                    opt
                        .setName('rol')
                        .setDescription('Rol que podrá usar este comando')
                        .setRequired(false)
                )
                .addUserOption((opt) =>
                    opt
                        .setName('usuario')
                        .setDescription('Miembro individual que podrá usar este comando')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('quitar')
                .setDescription('Quita la autorización de un rol o miembro en un comando específico.')
                .addStringOption((opt) =>
                    opt
                        .setName('comando')
                        .setDescription('Comando al que deseas quitar el permiso')
                        .addChoices(...MANAGEABLE_COMMANDS)
                        .setRequired(true)
                )
                .addRoleOption((opt) =>
                    opt
                        .setName('rol')
                        .setDescription('Rol al que deseas quitar el permiso')
                        .setRequired(false)
                )
                .addUserOption((opt) =>
                    opt
                        .setName('usuario')
                        .setDescription('Miembro al que deseas quitar el permiso')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('ver')
                .setDescription('Muestra qué roles y miembros tienen permiso en uno o todos los comandos.')
                .addStringOption((opt) =>
                    opt
                        .setName('comando')
                        .setDescription('Opcional: ver un comando específico')
                        .addChoices(...MANAGEABLE_COMMANDS)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('reset')
                .setDescription('Restablece un comando a los permisos nativos por defecto de Discord.')
                .addStringOption((opt) =>
                    opt
                        .setName('comando')
                        .setDescription('Comando que deseas restablecer')
                        .addChoices(...MANAGEABLE_COMMANDS)
                        .setRequired(true)
                )
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Solo un Administrador puede gestionar los permisos de los comandos.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const commandName = interaction.options.getString('comando');

        if (subcommand === 'agregar') {
            const role = interaction.options.getRole('rol');
            const user = interaction.options.getUser('usuario');

            if (!role && !user) {
                return interaction.reply({
                    content: '❌ Debes seleccionar al menos un **rol** o un **usuario** para autorizar.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (role && role.id === interaction.guild.roles.everyone.id) {
                return interaction.reply({
                    content: '❌ Por seguridad no puedes darle permisos de moderación a `@everyone`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const { entry } = addCommandPermission(interaction.guildId, commandName, {
                roleId: role ? role.id : null,
                userId: user ? user.id : null,
            });

            const embed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle(`✅ Permisos Actualizados — /${commandName}`)
                .setDescription(
                    `Solo los **Administradores** y los roles/miembros listados abajo podrán usar \`/${commandName}\`:\n\n` +
                    formatPermList(entry)
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'quitar') {
            const role = interaction.options.getRole('rol');
            const user = interaction.options.getUser('usuario');

            if (!role && !user) {
                return interaction.reply({
                    content: '❌ Debes seleccionar al menos un **rol** o un **usuario** para quitar.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const { removedRole, removedUser, entry } = removeCommandPermission(
                interaction.guildId,
                commandName,
                {
                    roleId: role ? role.id : null,
                    userId: user ? user.id : null,
                }
            );

            if (!removedRole && !removedUser) {
                return interaction.reply({
                    content: `⚠️ Ese rol o miembro no estaba en la lista personalizada de \`/${commandName}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const isNowDefault = entry.roles.length === 0 && entry.users.length === 0;
            const statusDesc = isNowDefault
                ? `Ya no quedan reglas personalizadas para \`/${commandName}\`. Volvió a usar el permiso nativo por defecto de Discord.`
                : formatPermList(entry);

            const embed = new EmbedBuilder()
                .setColor(0xfee75c)
                .setTitle(`🛠️ Permiso Retirado — /${commandName}`)
                .setDescription(statusDesc)
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'reset') {
            clearCommandPermissions(interaction.guildId, commandName);

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle(`🔄 Permisos Restablecidos — /${commandName}`)
                .setDescription(`El comando \`/${commandName}\` volvió a su permiso nativo por defecto de Discord (+ Administradores).`)
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'ver') {
            if (commandName) {
                const entry = getCommandPermissions(interaction.guildId, commandName);
                const hasCustom = entry.roles.length > 0 || entry.users.length > 0;

                const embed = new EmbedBuilder()
                    .setColor(0x5865f2)
                    .setTitle(`🔐 Permisos de /${commandName}`)
                    .setDescription(
                        hasCustom
                            ? `${formatPermList(entry)}\n\n*(Nota: Administradores y el dueño del servidor siempre tienen acceso.)*`
                            : 'Por defecto (permiso nativo de Discord + Administradores).'
                    )
                    .setTimestamp();

                return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
            }

            const allPerms = getAllCommandPermissions(interaction.guildId);
            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('🔐 Permisos de Comandos de Moderación')
                .setDescription('Los Administradores y el dueño del servidor siempre tienen acceso a todos los comandos.')
                .setTimestamp();

            for (const cmd of MANAGEABLE_COMMANDS) {
                const entry = allPerms[cmd.value];
                const hasCustom = entry && ((entry.roles?.length || 0) > 0 || (entry.users?.length || 0) > 0);

                embed.addFields({
                    name: cmd.name,
                    value: hasCustom
                        ? formatPermList({ roles: entry.roles || [], users: entry.users || [] })
                        : 'Por defecto (permiso nativo de Discord)',
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};