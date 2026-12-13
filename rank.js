const {
    SlashCommandBuilder,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { getGuildXpConfig, getOrCreateUserXp } = require('../utils/xpStorage');
const {
    getCosmicTier,
    calculateProgressFromTotalXp,
    createCosmicProgressBar,
    formatNumber,
    formatVoiceTime,
    getUserGlobalRankPosition,
    getHighestRoleMultiplier,
} = require('../utils/xpEngine');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('Muestra el perfil espacial de nivel y progreso de XP en Nébula Eterna.')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario del que deseas ver el perfil (opcional)')
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const targetUser = interaction.options.getUser('usuario') || interaction.user;

        if (targetUser.bot) {
            return interaction.reply({
                content: '❌ Los bots no participan en el sistema de experiencia de Nébula Eterna.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
        const config = getGuildXpConfig(interaction.guildId);
        const userRecord = getOrCreateUserXp(interaction.guildId, targetUser.id);
        const progress = calculateProgressFromTotalXp(userRecord.totalXp, config.formula);
        const tier = getCosmicTier(progress.level);
        const { bar, percent } = createCosmicProgressBar(progress.currentLevelXp, progress.nextLevelXp, 15);
        const { position, totalRanked } = getUserGlobalRankPosition(interaction.guildId, targetUser.id);

        const rankText = position ? `#${position} / ${totalRanked}` : 'Sin clasificar';
        const displayName = targetMember ? targetMember.displayName : targetUser.globalName || targetUser.username;
        const joinedText = targetMember?.joinedTimestamp
            ? `<t:${Math.floor(targetMember.joinedTimestamp / 1000)}:D> (<t:${Math.floor(targetMember.joinedTimestamp / 1000)}:R>)`
            : 'No disponible';

        const multiplier = targetMember ? getHighestRoleMultiplier(targetMember, config) : 1;
        const remainingXp = Math.max(0, progress.nextLevelXp - progress.currentLevelXp);

        const guild = interaction.guild;
        const shipIcon = getTextEmoji(guild, 'xp.rank_title');
        const levelIcon = getTextEmoji(guild, 'xp.level');
        const posIcon = getTextEmoji(guild, 'xp.rank_pos');
        const activityIcon = getTextEmoji(guild, 'xp.activity');
        const msgIcon = getTextEmoji(guild, 'xp.messages');
        const voiceIcon = getTextEmoji(guild, 'xp.voice');
        const boltIcon = getTextEmoji(guild, 'xp.bolt');
        const joinedIcon = getTextEmoji(guild, 'xp.joined');
        const multIcon = getTextEmoji(guild, 'xp.multiplier');

        const rankEmbed = new EmbedBuilder()
            .setColor(tier.color)
            .setAuthor({
                name: `Perfil Estelar • ${guild.name}`,
                iconURL: guild.iconURL() || undefined,
            })
            .setTitle(`${shipIcon} ${displayName}`)
            .setDescription(`**Usuario:** \`@${targetUser.username}\`\n**Rango Cósmico:** \`${tier.name}\``)
            .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
            .addFields(
                { name: `${levelIcon} Nivel Actual`, value: `\`Nivel ${progress.level}\``, inline: true },
                { name: `${posIcon} Posición Global`, value: `\`${rankText}\``, inline: true },
                {
                    name: `${activityIcon} Actividad`,
                    value: `${msgIcon} \`${formatNumber(userRecord.messagesCount)}\` msgs | ${voiceIcon} \`${formatVoiceTime(userRecord.voiceSeconds)}\``,
                    inline: true,
                },
                {
                    name: `${boltIcon} Experiencia`,
                    value:
                        `**Nivel:** \`${formatNumber(progress.currentLevelXp)} / ${formatNumber(progress.nextLevelXp)} XP\`\n` +
                        `**Total acumulada:** \`${formatNumber(progress.totalXp)} XP\`\n` +
                        `**Falta para Nivel ${progress.level + 1}:** \`${formatNumber(remainingXp)} XP\``,
                    inline: false,
                },
                {
                    name: `${activityIcon} Progreso Galáctico (${percent}%)`,
                    value: `\`${bar}\``,
                    inline: false,
                },
                {
                    name: `${joinedIcon} Ingreso al Servidor`,
                    value: joinedText,
                    inline: true,
                },
                {
                    name: `${multIcon} Multiplicador Activo`,
                    value: `\`x${multiplier}\``,
                    inline: true,
                }
            )
            .setFooter({ text: 'Nébula Eterna • Sistema de Progresión Cósmica' })
            .setTimestamp();

        await interaction.reply({ embeds: [rankEmbed] });
    },
};