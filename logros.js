const {
    SlashCommandBuilder,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { getOrCreateIntelProfile } = require('../utils/intelligenceStore');
const { getCosmicTier, formatNumber, formatVoiceTime } = require('../utils/xpEngine');
const {
    ACHIEVEMENTS_CATALOG,
    getUserDynamicArchetype,
    getUserComparativeStats,
    evaluateUserAchievements,
    formatAchievementProgress,
} = require('../utils/achievements');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('logros')
        .setDescription('Consulta tu perfil evolutivo dinámico, logros cósmicos y comparativas del servidor.')
        .addSubcommand((sub) =>
            sub
                .setName('perfil')
                .setDescription('Muestra el perfil evolutivo, arquetipo, racha y comparativa frente al servidor.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a consultar (opcional)').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('catalogo')
                .setDescription('Muestra todos los logros disponibles y tu progreso en cada uno.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a consultar (opcional)').setRequired(false)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand();
        const targetUser = interaction.options.getUser('usuario') || interaction.user;

        if (targetUser.bot) {
            return interaction.reply({
                content: '❌ Los bots no participan en el sistema de logros y perfiles evolutivos.',
                flags: MessageFlags.Ephemeral,
            });
        }

        // Sincronizar logros al consultar para reflejar siempre el estado real
        evaluateUserAchievements(interaction.guildId, targetUser.id, { force: true });

        const profile = getOrCreateIntelProfile(interaction.guildId, targetUser.id);
        const stats = getUserComparativeStats(interaction.guildId, targetUser.id);
        const xpRecord = stats.userRecord;
        const tier = getCosmicTier(xpRecord.level || 0);
        const guild = interaction.guild;

        if (subcommand === 'perfil') {
            const archetype = getUserDynamicArchetype(xpRecord, profile);
            const unlockedSet = new Set(profile.unlockedAchievements);

            const badgesText = unlockedSet.size > 0
                ? ACHIEVEMENTS_CATALOG
                    .filter((a) => unlockedSet.has(a.id))
                    .map((a) => `${a.emoji} **${a.name}**`)
                    .join('\n')
                : 'Aún sin logros desbloqueados. ¡Participa en chat, voz o sugerencias!';

            const topPercentText = stats.topPercent
                ? `Top **${stats.topPercent}%** del servidor (\`#${stats.position}/${stats.totalRanked}\`)`
                : 'Sin clasificar aún';

            const userVoiceMins = Math.floor((xpRecord.voiceSeconds || 0) / 60);

            const profileIcon = getTextEmoji(guild, 'int.logros_profile');
            const streakIcon = getTextEmoji(guild, 'int.streak');
            const badgesIcon = getTextEmoji(guild, 'int.badges');
            const rankIcon = getTextEmoji(guild, 'xp.rank_title');
            const activityIcon = getTextEmoji(guild, 'xp.activity');

            const embed = new EmbedBuilder()
                .setColor(tier.color)
                .setTitle(`${profileIcon} Perfil Evolutivo — ${targetUser.username}`)
                .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
                .setDescription(
                    `**Arquetipo Cósmico:** \`${archetype.title}\`\n` +
                    `*${archetype.reason}*\n\n` +
                    `**Posición:** ${topPercentText}`
                )
                .addFields(
                    {
                        name: `${streakIcon} Racha de Actividad`,
                        value: `Actual: \`${profile.activeDaysStreak || 0} día(s)\`\nMejor racha: \`${profile.bestStreak || 0} día(s)\``,
                        inline: true,
                    },
                    {
                        name: `${badgesIcon} Logros Obtenidos`,
                        value: `\`${unlockedSet.size} / ${ACHIEVEMENTS_CATALOG.length}\` desbloqueados`,
                        inline: true,
                    },
                    {
                        name: `${rankIcon} Rango & Nivel`,
                        value: `${tier.name} (\`Nivel ${xpRecord.level || 0}\`)`,
                        inline: true,
                    },
                    {
                        name: `${activityIcon} Comparativa vs. Promedio de Nébula Eterna`,
                        value:
                            `• **XP Total:** \`${formatNumber(xpRecord.totalXp)}\` (\`${stats.comparisons.xpVsAvg}\` vs prom. \`${formatNumber(stats.averages.xp)}\`)\n` +
                            `• **XP Semanal:** \`${formatNumber(xpRecord.weeklyXp)}\` (\`${stats.comparisons.weeklyVsAvg}\` vs prom. \`${formatNumber(stats.averages.weeklyXp)}\`)\n` +
                            `• **Mensajes:** \`${formatNumber(xpRecord.messagesCount)}\` (\`${stats.comparisons.messagesVsAvg}\` vs prom. \`${formatNumber(stats.averages.messages)}\`)\n` +
                            `• **Voz:** \`${formatVoiceTime(xpRecord.voiceSeconds)}\` (\`${stats.comparisons.voiceVsAvg}\` vs prom. \`${userVoiceMins >= 0 ? formatVoiceTime(stats.averages.voiceMinutes * 60) : '0m'}\`)`,
                        inline: false,
                    },
                    {
                        name: `${badgesIcon} Insignias Desbloqueadas`,
                        value: badgesText.slice(0, 1000),
                        inline: false,
                    }
                )
                .setFooter({ text: 'Nébula Intelligence • Usa /logros catalogo para ver todos los retos' })
                .setTimestamp();

            return interaction.reply({ embeds: [embed] });
        }

        if (subcommand === 'catalogo') {
            const unlockedSet = new Set(profile.unlockedAchievements);
            const catalogIcon = getTextEmoji(guild, 'int.catalog');

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle(`${catalogIcon} Catálogo de Logros — ${targetUser.username}`)
                .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
                .setDescription(`Desbloqueados: **${unlockedSet.size} / ${ACHIEVEMENTS_CATALOG.length}**`)
                .setFooter({ text: 'Nébula Eterna • Progresión y Reconocimientos' })
                .setTimestamp();

            for (const ach of ACHIEVEMENTS_CATALOG) {
                const unlocked = unlockedSet.has(ach.id);
                const statusText = unlocked
                    ? '✅ **Desbloqueado**'
                    : `🔒 Progreso: \`${formatAchievementProgress(ach.id, xpRecord, profile)}\``;

                embed.addFields({
                    name: `${ach.emoji} ${ach.name}`,
                    value: `${ach.description}\n${statusText}`,
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed] });
        }
    },
};