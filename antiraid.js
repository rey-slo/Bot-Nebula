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
    getGuildSecurityConfig,
    saveGuildSecurityConfig,
    isRaidModeActive,
    activateRaidMode,
    deactivateRaidMode,
} = require('../utils/automod');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('antiraid')
        .setDescription('Configura y controla la protección Anti-Raid de Nébula Eterna.')
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('Configura sensibilidad, edad mínima de cuentas y acción del Anti-Raid.')
                .addBooleanOption((opt) =>
                    opt.setName('activo').setDescription('Activar o desactivar detección automática Anti-Raid').setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('max_ingresos').setDescription('Cantidad de ingresos rápidos para detectar raid (3 a 30)').setMinValue(3).setMaxValue(30).setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('ventana_segundos').setDescription('Segundos de la ventana de detección (3 a 60)').setMinValue(3).setMaxValue(60).setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt.setName('edad_minima_dias').setDescription('Días mínimos de antigüedad de la cuenta (0 = desactivado)').setMinValue(0).setMaxValue(90).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('accion')
                        .setDescription('Acción al detectar raid o cuenta demasiado nueva')
                        .addChoices(
                            { name: 'Solo alertar y bloquear canales', value: 'alert_lock' },
                            { name: 'Bloquear canales y expulsar (Kick)', value: 'kick' },
                            { name: 'Bloquear canales y banear (Ban)', value: 'ban' }
                        )
                        .setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal_alerta')
                        .setDescription('Canal privado de Staff para alertas Anti-Raid (por defecto: #logs)')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('canales-lock')
                .setDescription('Elige qué canales se cerrarán automáticamente durante un raid.')
                .addStringOption((opt) =>
                    opt
                        .setName('accion')
                        .setDescription('Acción a realizar')
                        .addChoices(
                            { name: 'Agregar canal', value: 'add' },
                            { name: 'Quitar canal', value: 'remove' },
                            { name: 'Vaciar lista', value: 'clear' }
                        )
                        .setRequired(true)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal a agregar o quitar')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('activar').setDescription('Activa manualmente el Modo Raid de emergencia ahora mismo.')
        )
        .addSubcommand((sub) =>
            sub.setName('desactivar').setDescription('Desactiva el Modo Raid y desbloquea los canales cerrados.')
        )
        .addSubcommand((sub) =>
            sub.setName('ver').setDescription('Muestra la configuración y estado actual del Anti-Raid.')
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'antiraid', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/antiraid`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const sec = getGuildSecurityConfig(interaction.guildId);
        const ar = sec.antiraid;

        if (subcommand === 'configurar') {
            const active = interaction.options.getBoolean('activo');
            const maxJoins = interaction.options.getInteger('max_ingresos');
            const windowSecs = interaction.options.getInteger('ventana_segundos');
            const minAge = interaction.options.getInteger('edad_minima_dias');
            const action = interaction.options.getString('accion');
            const alertChannel = interaction.options.getChannel('canal_alerta');

            if (active !== null) ar.enabled = active;
            if (maxJoins !== null) ar.maxJoins = maxJoins;
            if (windowSecs !== null) ar.windowSeconds = windowSecs;
            if (minAge !== null) ar.minAccountAgeDays = minAge;
            if (action !== null) ar.action = action;
            if (alertChannel !== null) ar.alertChannelId = alertChannel.id;

            saveGuildSecurityConfig(interaction.guildId, sec);

            return interaction.reply({
                content: '✅ Configuración Anti-Raid guardada. Usa `/antiraid ver` para ver el resumen.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'canales-lock') {
            const action = interaction.options.getString('accion', true);
            const channel = interaction.options.getChannel('canal');

            if (action === 'clear') {
                ar.lockChannelIds = [];
                saveGuildSecurityConfig(interaction.guildId, sec);
                return interaction.reply({
                    content: '🧹 Lista de canales de bloqueo Anti-Raid vaciada.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!channel) {
                return interaction.reply({
                    content: '❌ Debes seleccionar un canal.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (action === 'add' && !ar.lockChannelIds.includes(channel.id)) {
                ar.lockChannelIds.push(channel.id);
            } else if (action === 'remove') {
                ar.lockChannelIds = ar.lockChannelIds.filter((id) => id !== channel.id);
            }

            saveGuildSecurityConfig(interaction.guildId, sec);
            return interaction.reply({
                content: `✅ Lista de bloqueo Anti-Raid actualizada (${channel}).`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'activar') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await activateRaidMode(
                interaction.guild,
                ar,
                `Activado manualmente por ${interaction.user.tag}`
            );
            return interaction.editReply({
                content: '🚨 **Modo Raid activado.** Se bloquearon los canales configurados y se envió alerta.',
            });
        }

        if (subcommand === 'desactivar') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const unlocked = await deactivateRaidMode(interaction.guild, ar);
            return interaction.editReply({
                content: `🟢 **Modo Raid desactivado.** Canales desbloqueados: ${unlocked.length > 0 ? unlocked.map((id) => `<#${id}>`).join(', ') : 'Ninguno'}.`,
            });
        }

        if (subcommand === 'ver') {
            const raidActive = isRaidModeActive(interaction.guildId);

            const embed = new EmbedBuilder()
                .setColor(raidActive ? 0xed4245 : 0x5865f2)
                .setTitle('🛡️ Escudo Anti-Raid — Nébula Eterna')
                .addFields(
                    { name: '🔌 Protección Auto', value: ar.enabled ? '🟢 Activada' : '⛔ Desactivada', inline: true },
                    { name: '🚨 Modo Emergencia', value: raidActive ? '🔴 ACTIVO' : '🟢 Normal', inline: true },
                    { name: '⚡ Acción', value: `\`${ar.action}\``, inline: true },
                    { name: '📈 Umbral Raid', value: `\`${ar.maxJoins} ingresos / ${ar.windowSeconds}s\``, inline: true },
                    { name: '📅 Antigüedad mínima', value: ar.minAccountAgeDays > 0 ? `\`${ar.minAccountAgeDays} día(s)\`` : 'Sin restricción', inline: true },
                    { name: '🔔 Canal de Alertas', value: ar.alertChannelId ? `<#${ar.alertChannelId}>` : 'Canal de Logs (`/setlogs`)', inline: true },
                    {
                        name: '🔒 Canales a bloquear en raid',
                        value: ar.lockChannelIds.length > 0 ? ar.lockChannelIds.map((id) => `<#${id}>`).join(', ') : 'Ninguno configurado',
                        inline: false,
                    }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};