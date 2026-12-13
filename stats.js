const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
    version: discordJsVersion,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const { getDataDirectoryStats, formatBytes } = require('../utils/backupManager');
const { getGuildUsersList } = require('../utils/xpStorage');
const { formatNumber } = require('../utils/xpEngine');
const { getTextEmoji } = require('../utils/customEmojis');

function formatUptime(secondsTotal) {
    const total = Math.floor(secondsTotal);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return `${days}d ${hours}h ${minutes}m ${seconds}s`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('stats')
        .setDescription('Muestra la salud técnica del bot en Bot-Hosting y estadísticas del servidor.')
        .addSubcommand((sub) =>
            sub.setName('bot').setDescription('Muestra consumo de RAM, disco JSON, latencia y tiempo activo del bot.')
        )
        .addSubcommand((sub) =>
            sub.setName('servidor').setDescription('Muestra estadísticas generales de miembros y XP de Nébula Eterna.')
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'stats', PermissionFlagsBits.ManageGuild)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/stats`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const guild = interaction.guild;

        if (subcommand === 'bot') {
            const mem = process.memoryUsage();
            const rssMb = (mem.rss / (1024 * 1024)).toFixed(1);
            const heapUsedMb = (mem.heapUsed / (1024 * 1024)).toFixed(1);
            const ramPercent = Math.min(100, Math.round((mem.rss / (256 * 1024 * 1024)) * 100));

            const dataStats = getDataDirectoryStats();
            const fileLines = dataStats.files
                .slice(0, 12)
                .map((f) => `• \`${f.name}\`: ${formatBytes(f.bytes)}`)
                .join('\n') || 'Sin archivos';

            const xpUsersCount = getGuildUsersList(interaction.guildId).length;
            const backupIcon = getTextEmoji(guild, 'int.backup');
            const boltIcon = getTextEmoji(guild, 'xp.bolt');

            const embed = new EmbedBuilder()
                .setColor(Number(rssMb) > 200 ? 0xed4245 : 0x57f287)
                .setTitle('🩺 Salud y Telemetría — Nébula Oficial')
                .setThumbnail(interaction.client.user.displayAvatarURL())
                .addFields(
                    { name: '🧠 RAM Total (RSS)', value: `\`${rssMb} MB / 256 MB\` (${ramPercent}%)`, inline: true },
                    { name: '📦 Heap JS', value: `\`${heapUsedMb} MB\``, inline: true },
                    { name: '📡 Latencia WS', value: `\`${interaction.client.ws.ping} ms\``, inline: true },
                    { name: '⏱️ Tiempo Activo', value: `\`${formatUptime(process.uptime())}\``, inline: true },
                    { name: `${boltIcon} Comandos`, value: `\`${interaction.client.commands.size}\``, inline: true },
                    { name: '👥 Usuarios en XP', value: `\`${formatNumber(xpUsersCount)}\``, inline: true },
                    {
                        name: `${backupIcon} Base de Datos JSON (Total: ${formatBytes(dataStats.totalBytes)})`,
                        value: fileLines,
                        inline: false,
                    },
                    {
                        name: '🛠️ Entorno',
                        value: `Node.js \`${process.version}\` • discord.js \`v${discordJsVersion}\``,
                        inline: false,
                    }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'servidor') {
            const xpUsers = getGuildUsersList(guild.id);
            const totalXp = xpUsers.reduce((acc, u) => acc + (u.totalXp || 0), 0);
            const totalMessages = xpUsers.reduce((acc, u) => acc + (u.messagesCount || 0), 0);
            const totalVoiceHours = (
                xpUsers.reduce((acc, u) => acc + (u.voiceSeconds || 0), 0) / 3600
            ).toFixed(1);

            const botCount = guild.members.cache.filter((m) => m.user.bot).size;
            const humanCount = Math.max(0, guild.memberCount - botCount);

            const statsIcon = getTextEmoji(guild, 'int.stats');
            const lbGlobalIcon = getTextEmoji(guild, 'xp.lb_global');
            const msgIcon = getTextEmoji(guild, 'xp.messages');
            const voiceIcon = getTextEmoji(guild, 'xp.voice');

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle(`${statsIcon} Estadísticas — ${guild.name}`)
                .setThumbnail(guild.iconURL({ size: 256 }) || null)
                .addFields(
                    { name: '👥 Miembros Totales', value: `\`${formatNumber(guild.memberCount)}\``, inline: true },
                    { name: '🧑 Humanos / Bots', value: `\`${formatNumber(humanCount)}\` / \`${botCount}\``, inline: true },
                    { name: '🎭 Roles', value: `\`${guild.roles.cache.size}\``, inline: true },
                    { name: '💬 Canales', value: `\`${guild.channels.cache.size}\``, inline: true },
                    { name: '💎 Mejoras (Boosts)', value: `\`${guild.premiumSubscriptionCount || 0}\` (Nivel ${guild.premiumTier})`, inline: true },
                    { name: `${lbGlobalIcon} XP Acumulada Global`, value: `\`${formatNumber(totalXp)} XP\``, inline: true },
                    { name: `${msgIcon} Mensajes XP`, value: `\`${formatNumber(totalMessages)}\``, inline: true },
                    { name: `${voiceIcon} Horas en Voz XP`, value: `\`${totalVoiceHours} h\``, inline: true }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed] });
        }
    },
};