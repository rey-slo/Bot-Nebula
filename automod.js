const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const { getGuildSecurityConfig, saveGuildSecurityConfig } = require('../utils/automod');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('automod')
        .setDescription('Configura el filtro automático contra invitaciones, enlaces, flood y palabras prohibidas.')
        .addSubcommand((sub) =>
            sub
                .setName('estado')
                .setDescription('Activa o desactiva la Auto-Moderación.')
                .addBooleanOption((opt) =>
                    opt.setName('activo').setDescription('True para activar, False para desactivar').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('filtros')
                .setDescription('Ajusta qué infracciones bloquea la Auto-Moderación y su castigo.')
                .addBooleanOption((opt) =>
                    opt.setName('invitaciones').setDescription('Bloquear invitaciones externas de Discord').setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('enlaces').setDescription('Bloquear todos los enlaces externos').setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('max_menciones').setDescription('Máximo de menciones por mensaje (0 = desactivado)').setMinValue(0).setMaxValue(30).setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('antiflood').setDescription('Detectar envío rápido de mensajes').setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('flood_mensajes').setDescription('Mensajes en ráfaga para activar antiflood (3 a 20)').setMinValue(3).setMaxValue(20).setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('flood_segundos').setDescription('Ventana de segundos del antiflood (2 a 30)').setMinValue(2).setMaxValue(30).setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('timeout_segundos').setDescription('Duración de timeout automático en segundos (0 = solo borrar)').setMinValue(0).setMaxValue(86400).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('palabras')
                .setDescription('Administra la lista de palabras o frases prohibidas.')
                .addStringOption((opt) =>
                    opt
                        .setName('accion')
                        .setDescription('Acción a realizar')
                        .addChoices(
                            { name: 'Agregar palabra', value: 'add' },
                            { name: 'Quitar palabra', value: 'remove' },
                            { name: 'Ver lista', value: 'list' },
                            { name: 'Vaciar lista', value: 'clear' }
                        )
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('palabra').setDescription('Palabra o frase (necesario para agregar o quitar)').setMaxLength(100).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('exentos')
                .setDescription('Define roles o canales que Auto-Moderación debe ignorar.')
                .addStringOption((opt) =>
                    opt
                        .setName('accion')
                        .setDescription('Acción a realizar')
                        .addChoices(
                            { name: 'Eximir rol', value: 'add_role' },
                            { name: 'Quitar rol exento', value: 'remove_role' },
                            { name: 'Eximir canal', value: 'add_channel' },
                            { name: 'Quitar canal exento', value: 'remove_channel' }
                        )
                        .setRequired(true)
                )
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol a eximir/quitar').setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal a eximir/quitar')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('ver').setDescription('Muestra la configuración actual de Auto-Moderación.')
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'automod', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/automod`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const sec = getGuildSecurityConfig(interaction.guildId);
        const am = sec.automod;

        if (subcommand === 'estado') {
            const active = interaction.options.getBoolean('activo', true);
            am.enabled = active;
            saveGuildSecurityConfig(interaction.guildId, sec);

            return interaction.reply({
                content: active
                    ? '🛡️ Auto-Moderación **activada** en el servidor.'
                    : '⛔ Auto-Moderación **desactivada**.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'filtros') {
            const inv = interaction.options.getBoolean('invitaciones');
            const links = interaction.options.getBoolean('enlaces');
            const maxMentions = interaction.options.getInteger('max_menciones');
            const antiflood = interaction.options.getBoolean('antiflood');
            const floodMsgs = interaction.options.getInteger('flood_mensajes');
            const floodSecs = interaction.options.getInteger('flood_segundos');
            const timeoutSecs = interaction.options.getInteger('timeout_segundos');

            if (inv !== null) am.blockInvites = inv;
            if (links !== null) am.blockLinks = links;
            if (maxMentions !== null) am.maxMentions = maxMentions;
            if (antiflood !== null) am.antiFlood = antiflood;
            if (floodMsgs !== null) am.floodMaxMessages = floodMsgs;
            if (floodSecs !== null) am.floodWindowSeconds = floodSecs;
            if (timeoutSecs !== null) am.timeoutSeconds = timeoutSecs;

            saveGuildSecurityConfig(interaction.guildId, sec);

            return interaction.reply({
                content: '✅ Filtros de Auto-Moderación actualizados. Usa `/automod ver` para revisar el resumen.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'palabras') {
            const action = interaction.options.getString('accion', true);
            const word = interaction.options.getString('palabra')?.trim().toLowerCase();

            if (action === 'list') {
                return interaction.reply({
                    content: am.blockedWords.length > 0
                        ? `🚫 **Palabras bloqueadas (${am.blockedWords.length}):**\n${am.blockedWords.map((w) => `\`${w}\``).join(', ')}`
                        : 'No hay palabras prohibidas configuradas.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (action === 'clear') {
                am.blockedWords = [];
                saveGuildSecurityConfig(interaction.guildId, sec);
                return interaction.reply({
                    content: '🧹 Lista de palabras prohibidas vaciada.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!word) {
                return interaction.reply({
                    content: '❌ Debes escribir la palabra en la opción `palabra`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (action === 'add') {
                if (!am.blockedWords.includes(word)) {
                    am.blockedWords.push(word);
                    saveGuildSecurityConfig(interaction.guildId, sec);
                }
                return interaction.reply({
                    content: `✅ Palabra \`${word}\` añadida a Auto-Moderación.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (action === 'remove') {
                am.blockedWords = am.blockedWords.filter((w) => w !== word);
                saveGuildSecurityConfig(interaction.guildId, sec);
                return interaction.reply({
                    content: `🗑️ Palabra \`${word}\` retirada de Auto-Moderación.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        if (subcommand === 'exentos') {
            const action = interaction.options.getString('accion', true);
            const role = interaction.options.getRole('rol');
            const channel = interaction.options.getChannel('canal');

            if (action === 'add_role' || action === 'remove_role') {
                if (!role) {
                    return interaction.reply({ content: '❌ Selecciona un rol.', flags: MessageFlags.Ephemeral });
                }
                if (action === 'add_role' && !am.exemptRoles.includes(role.id)) {
                    am.exemptRoles.push(role.id);
                } else if (action === 'remove_role') {
                    am.exemptRoles = am.exemptRoles.filter((id) => id !== role.id);
                }
                saveGuildSecurityConfig(interaction.guildId, sec);
                return interaction.reply({ content: `✅ Roles exentos actualizados para ${role}.`, flags: MessageFlags.Ephemeral });
            }

            if (!channel) {
                return interaction.reply({ content: '❌ Selecciona un canal.', flags: MessageFlags.Ephemeral });
            }
            if (action === 'add_channel' && !am.exemptChannels.includes(channel.id)) {
                am.exemptChannels.push(channel.id);
            } else if (action === 'remove_channel') {
                am.exemptChannels = am.exemptChannels.filter((id) => id !== channel.id);
            }
            saveGuildSecurityConfig(interaction.guildId, sec);
            return interaction.reply({ content: `✅ Canales exentos actualizados para ${channel}.`, flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'ver') {
            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('🛡️ Configuración de Auto-Moderación')
                .addFields(
                    { name: '🔌 Estado', value: am.enabled ? '🟢 Activada' : '⛔ Desactivada', inline: true },
                    { name: '🔗 Bloquear Invites', value: am.blockInvites ? 'Sí' : 'No', inline: true },
                    { name: '🌐 Bloquear Enlaces', value: am.blockLinks ? 'Sí' : 'No', inline: true },
                    { name: '📢 Máx. Menciones', value: am.maxMentions > 0 ? `\`${am.maxMentions}\`` : 'Desactivado', inline: true },
                    { name: '🌊 Anti-Flood', value: am.antiFlood ? `\`${am.floodMaxMessages} msgs / ${am.floodWindowSeconds}s\`` : 'No', inline: true },
                    { name: '⏱️ Timeout Auto', value: am.timeoutSeconds > 0 ? `\`${am.timeoutSeconds}s\`` : 'Solo borrar', inline: true },
                    { name: '🚫 Palabras', value: `\`${am.blockedWords.length}\` registradas`, inline: true },
                    {
                        name: '🛡️ Roles Exentos',
                        value: am.exemptRoles.length > 0 ? am.exemptRoles.map((id) => `<@&${id}>`).join(', ') : 'Ninguno',
                        inline: false,
                    },
                    {
                        name: '💬 Canales Exentos',
                        value: am.exemptChannels.length > 0 ? am.exemptChannels.map((id) => `<#${id}>`).join(', ') : 'Ninguno',
                        inline: false,
                    }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};