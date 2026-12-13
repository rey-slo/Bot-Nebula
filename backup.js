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
    getGuildBackupConfig,
    saveGuildBackupConfig,
    parseBackupInterval,
    sendBackupToChannel,
    formatBytes,
} = require('../utils/backupManager');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('backup')
        .setDescription('Crea respaldos comprimidos de toda la base de datos del bot y programa envíos automáticos.')
        .addSubcommand((sub) =>
            sub
                .setName('crear')
                .setDescription('Genera y envía ahora mismo un respaldo .json.gz de toda la carpeta data/.')
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal privado donde enviar el respaldo (por defecto: el configurado o el actual)')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('auto')
                .setDescription('Configura respaldos automáticos periódicos en un canal privado.')
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal privado donde se enviarán los respaldos')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('intervalo')
                        .setDescription('Frecuencia del respaldo (ej: 12h, 1d, 7d)')
                        .setMaxLength(10)
                        .setRequired(true)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('activo')
                        .setDescription('¿Activar inmediatamente? (Por defecto: Sí)')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('desactivar').setDescription('Desactiva los respaldos automáticos programados.')
        )
        .addSubcommand((sub) =>
            sub.setName('estado').setDescription('Muestra la configuración actual de los respaldos automáticos.')
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'backup', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/backup`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const cfg = getGuildBackupConfig(interaction.guildId);

        if (subcommand === 'crear') {
            const targetChannel = interaction.options.getChannel('canal');
            const destinationId = targetChannel?.id || cfg.channelId || interaction.channelId;

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const result = await sendBackupToChannel(
                interaction.guild,
                destinationId,
                `Respaldo manual solicitado por **${interaction.user.tag}**`
            );

            if (!result.ok) {
                return interaction.editReply({
                    content: `❌ No se pudo enviar el respaldo: ${result.error}`,
                });
            }

            return interaction.editReply({
                content: `✅ Respaldo enviado a <#${destinationId}> (\`${result.archive.fileName}\` — **${formatBytes(result.archive.compressedBytes)}**).`,
            });
        }

        if (subcommand === 'auto') {
            const channel = interaction.options.getChannel('canal', true);
            const intervalInput = interaction.options.getString('intervalo', true);
            const enabled = interaction.options.getBoolean('activo') ?? true;

            const parsed = parseBackupInterval(intervalInput);
            if (!parsed) {
                return interaction.reply({
                    content: '❌ Formato inválido. Usa por ejemplo `6h`, `12h`, `1d` o `7d`.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (parsed.error) {
                return interaction.reply({
                    content: `❌ ${parsed.error}`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const botMember = interaction.guild.members.me;
            const perms = channel.permissionsFor(botMember);
            if (
                !perms ||
                !perms.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks,
                ])
            ) {
                return interaction.reply({
                    content: `❌ Necesito \`Ver Canal\`, \`Enviar Mensajes\`, \`Adjuntar Archivos\` e \`Insertar Enlaces\` en ${channel}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            cfg.channelId = channel.id;
            cfg.intervalMs = parsed.ms;
            cfg.intervalLabel = parsed.label;
            cfg.enabled = enabled;
            cfg.nextRunAt = enabled ? Date.now() + parsed.ms : null;

            saveGuildBackupConfig(interaction.guildId, cfg);

            const nextText = enabled && cfg.nextRunAt
                ? `<t:${Math.floor(cfg.nextRunAt / 1000)}:R>`
                : 'Desactivado';

            return interaction.reply({
                content:
                    `✅ Respaldos automáticos configurados en ${channel}:\n` +
                    `• **Estado:** ${enabled ? '🟢 Activo' : '⛔ Desactivado'}\n` +
                    `• **Frecuencia:** cada \`${parsed.label}\`\n` +
                    `• **Próximo respaldo:** ${nextText}`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'desactivar') {
            cfg.enabled = false;
            cfg.nextRunAt = null;
            saveGuildBackupConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: '⛔ Respaldos automáticos desactivados.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'estado') {
            const nextText = cfg.enabled && cfg.nextRunAt
                ? `<t:${Math.floor(cfg.nextRunAt / 1000)}:R>`
                : 'No programado';

            const backupIcon = getTextEmoji(interaction.guild, 'int.backup');
            const statsIcon = getTextEmoji(interaction.guild, 'xp.activity');

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle(`${backupIcon} Estado de Respaldos — Nébula Oficial`)
                .addFields(
                    { name: '🔌 Estado', value: cfg.enabled ? '🟢 Activo' : '⛔ Desactivado', inline: true },
                    { name: '💬 Canal', value: cfg.channelId ? `<#${cfg.channelId}>` : 'Sin configurar', inline: true },
                    { name: '⏱️ Frecuencia', value: `Cada \`${cfg.intervalLabel}\``, inline: true },
                    { name: '📅 Próximo envío', value: nextText, inline: true },
                    { name: `${statsIcon} Total enviados`, value: `\`${cfg.runCount || 0}\``, inline: true }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};