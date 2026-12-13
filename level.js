const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const {
    getGuildXpConfig,
    getOrCreateUserXp,
    resetUserXpRecord,
    resetAllUsersXpRecords,
    markUsersDirty,
} = require('../utils/xpStorage');
const {
    getCosmicTier,
    getXpForLevel,
    getTotalXpForLevel,
    calculateProgressFromTotalXp,
    createCosmicProgressBar,
    formatNumber,
    syncLevelRewards,
} = require('../utils/xpEngine');
const { hasCommandPermission } = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

const MAX_TABLE_LEVEL = 500;
const LEVELS_PER_PAGE = 15;

function getFormulaLabel(formula) {
    const type = formula?.type || 'standard';
    if (type === 'exponential') {
        return `Exponencial (\`${formula.baseXp} × (L+1)^${formula.exponent}\`)`;
    }
    if (type === 'linear') {
        return `Lineal (\`${formula.baseXp} + ${formula.linear} × L\`)`;
    }
    return `Estándar (\`5×L² + ${formula.linear}×L + ${formula.baseXp}\`)`;
}

function buildLevelTablePayload({ guild, config, userRecord, page = 1, disabled = false }) {
    const totalPages = Math.ceil(MAX_TABLE_LEVEL / LEVELS_PER_PAGE);
    const currentPage = Math.min(Math.max(1, page), totalPages);

    const startLevel = (currentPage - 1) * LEVELS_PER_PAGE + 1;
    const endLevel = Math.min(MAX_TABLE_LEVEL, startLevel + LEVELS_PER_PAGE - 1);

    const tableIcon = getTextEmoji(guild, 'xp.table');
    const rewardIcon = getTextEmoji(guild, 'xp.reward');

    const lines = [];
    for (let lvl = startLevel; lvl <= endLevel; lvl += 1) {
        const stepXp = getXpForLevel(lvl - 1, config.formula);
        const totalRequired = getTotalXpForLevel(lvl, config.formula);
        const reward = config.rewards?.[String(lvl)];
        const rewardTag = reward ? ` • ${rewardIcon} <@&${reward.roleId}>` : '';
        const isCurrent = userRecord.level === lvl ? ' 👈 **Tu nivel**' : '';

        lines.push(
            `**Nivel ${lvl}** — Tramo: \`+${formatNumber(stepXp)} XP\` | Total: \`${formatNumber(totalRequired)} XP\`${rewardTag}${isCurrent}`
        );
    }

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${tableIcon} Tabla de Experiencia por Niveles — Nébula Eterna`)
        .setThumbnail(guild.iconURL({ size: 256 }) || null)
        .setDescription(
            `**Fórmula activa:** ${getFormulaLabel(config.formula)}\n` +
            `**Tu progreso actual:** \`Nivel ${userRecord.level}\` (\`${formatNumber(userRecord.totalXp)} XP\`)\n\n` +
            lines.join('\n')
        )
        .setFooter({
            text: `Nébula Eterna • Niveles ${startLevel}-${endLevel} • Página ${currentPage} de ${totalPages}`,
        })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('lvl_first')
            .setEmoji('⏮️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || currentPage <= 1),
        new ButtonBuilder()
            .setCustomId('lvl_prev')
            .setLabel('Anterior')
            .setEmoji('◀️')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled || currentPage <= 1),
        new ButtonBuilder()
            .setCustomId('lvl_next')
            .setLabel('Siguiente')
            .setEmoji('▶️')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled || currentPage >= totalPages),
        new ButtonBuilder()
            .setCustomId('lvl_last')
            .setEmoji('⏭️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || currentPage >= totalPages)
    );

    return {
        embeds: [embed],
        components: [row],
        meta: { currentPage, totalPages },
    };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('level')
        .setDescription('Consulta, tabla de XP o administración de niveles en Nébula Eterna.')
        .addSubcommand((sub) =>
            sub
                .setName('ver')
                .setDescription('Consulta tu nivel actual o el de otro usuario.')
                .addUserOption((opt) =>
                    opt
                        .setName('usuario')
                        .setDescription('Usuario que deseas consultar (opcional)')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('tabla')
                .setDescription('Muestra cuánta XP pide cada nivel (o consulta un nivel específico).')
                .addIntegerOption((opt) =>
                    opt
                        .setName('nivel')
                        .setDescription('Opcional: consultar los requisitos exactos de un nivel (1 a 500)')
                        .setMinValue(1)
                        .setMaxValue(MAX_TABLE_LEVEL)
                        .setRequired(false)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('pagina')
                        .setDescription('Opcional: página de la tabla (15 niveles por página)')
                        .setMinValue(1)
                        .setMaxValue(Math.ceil(MAX_TABLE_LEVEL / LEVELS_PER_PAGE))
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('set')
                .setDescription('[Admin] Establece manualmente el nivel de un usuario.')
                .addUserOption((opt) =>
                    opt
                        .setName('usuario')
                        .setDescription('Usuario al que deseas cambiar el nivel')
                        .setRequired(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('nivel')
                        .setDescription('Nuevo nivel (0 a 500)')
                        .setMinValue(0)
                        .setMaxValue(MAX_TABLE_LEVEL)
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('reset')
                .setDescription('[Admin] Reinicia el nivel y la XP de un usuario o de todos los miembros.')
                .addStringOption((opt) =>
                    opt
                        .setName('alcance')
                        .setDescription('Elige si deseas reiniciar a un usuario o a todo el servidor')
                        .addChoices(
                            { name: 'Un usuario específico', value: 'usuario' },
                            { name: 'Todos los miembros del servidor', value: 'todos' }
                        )
                        .setRequired(true)
                )
                .addUserOption((opt) =>
                    opt
                        .setName('usuario')
                        .setDescription('Usuario a reiniciar (obligatorio si elegiste "Un usuario específico")')
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('confirmar')
                        .setDescription('Pon True para confirmar el reinicio global de TODOS los miembros')
                        .setRequired(false)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand();
        const guild = interaction.guild;

        if (subcommand === 'ver') {
            const targetUser = interaction.options.getUser('usuario') || interaction.user;

            if (targetUser.bot) {
                return interaction.reply({
                    content: '❌ Los bots no tienen nivel en Nébula Eterna.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const config = getGuildXpConfig(interaction.guildId);
            const userRecord = getOrCreateUserXp(interaction.guildId, targetUser.id);
            const progress = calculateProgressFromTotalXp(userRecord.totalXp, config.formula);
            const tier = getCosmicTier(progress.level);
            const { bar, percent } = createCosmicProgressBar(progress.currentLevelXp, progress.nextLevelXp, 14);

            const nextReward = Object.entries(config.rewards || {})
                .map(([lvl, data]) => ({ level: Number(lvl), ...data }))
                .filter((r) => r.level > progress.level)
                .sort((a, b) => a.level - b.level)[0];

            const levelIcon = getTextEmoji(guild, 'xp.level');
            const rankIcon = getTextEmoji(guild, 'xp.rank_title');
            const activityIcon = getTextEmoji(guild, 'xp.activity');
            const rewardIcon = getTextEmoji(guild, 'xp.reward');

            const embed = new EmbedBuilder()
                .setColor(tier.color)
                .setTitle(`${levelIcon} Nivel Estelar de ${targetUser.username}`)
                .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
                .addFields(
                    { name: `${levelIcon} Nivel`, value: `\`Nivel ${progress.level}\``, inline: true },
                    { name: `${rankIcon} Rango`, value: tier.name, inline: true },
                    {
                        name: `${activityIcon} Progreso hacia Nivel ${progress.level + 1} (${percent}%)`,
                        value: `\`${bar}\`\n\`${formatNumber(progress.currentLevelXp)} / ${formatNumber(progress.nextLevelXp)} XP\``,
                        inline: false,
                    }
                )
                .setFooter({ text: 'Nébula Eterna • Usa /level tabla para ver la XP de cada nivel' })
                .setTimestamp();

            if (nextReward) {
                embed.addFields({
                    name: `${rewardIcon} Próxima Recompensa`,
                    value: `Nivel **${nextReward.level}** → <@&${nextReward.roleId}>${nextReward.title ? ` (${nextReward.title})` : ''}`,
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed] });
        }

        if (subcommand === 'tabla') {
            const config = getGuildXpConfig(interaction.guildId);
            const userRecord = getOrCreateUserXp(interaction.guildId, interaction.user.id);
            const specificLevel = interaction.options.getInteger('nivel');

            if (specificLevel !== null) {
                const stepXp = getXpForLevel(specificLevel - 1, config.formula);
                const nextStepXp = getXpForLevel(specificLevel, config.formula);
                const totalRequired = getTotalXpForLevel(specificLevel, config.formula);
                const remaining = Math.max(0, totalRequired - userRecord.totalXp);
                const tier = getCosmicTier(specificLevel);
                const reward = config.rewards?.[String(specificLevel)];

                const tableIcon = getTextEmoji(guild, 'xp.table');
                const boltIcon = getTextEmoji(guild, 'xp.bolt');
                const lbGlobalIcon = getTextEmoji(guild, 'xp.lb_global');
                const rankIcon = getTextEmoji(guild, 'xp.rank_title');
                const rewardIcon = getTextEmoji(guild, 'xp.reward');

                const detailEmbed = new EmbedBuilder()
                    .setColor(tier.color)
                    .setTitle(`${tableIcon} Requisitos del Nivel ${specificLevel} — Nébula Eterna`)
                    .setDescription(`**Fórmula activa:** ${getFormulaLabel(config.formula)}`)
                    .addFields(
                        {
                            name: `${boltIcon} XP para subir (${specificLevel - 1} → ${specificLevel})`,
                            value: `\`${formatNumber(stepXp)} XP\``,
                            inline: true,
                        },
                        {
                            name: `${lbGlobalIcon} XP Total Acumulada`,
                            value: `\`${formatNumber(totalRequired)} XP\``,
                            inline: true,
                        },
                        {
                            name: `${rankIcon} Rango Cósmico`,
                            value: tier.name,
                            inline: true,
                        },
                        {
                            name: `➡️ Siguiente tramo (${specificLevel} → ${specificLevel + 1})`,
                            value: `\`${formatNumber(nextStepXp)} XP\``,
                            inline: true,
                        },
                        {
                            name: '📍 Tu estado respecto a este nivel',
                            value: remaining === 0
                                ? '✅ Ya alcanzaste o superaste este nivel.'
                                : `Te faltan \`${formatNumber(remaining)} XP\``,
                            inline: true,
                        }
                    )
                    .setFooter({ text: 'Nébula Eterna • Usa /level tabla sin nivel para ver la lista completa' })
                    .setTimestamp();

                if (reward) {
                    detailEmbed.addFields({
                        name: `${rewardIcon} Recompensa de este Nivel`,
                        value: `<@&${reward.roleId}>${reward.title ? ` — *${reward.title}*` : ''}`,
                        inline: false,
                    });
                }

                return interaction.reply({ embeds: [detailEmbed] });
            }

            let currentPage = interaction.options.getInteger('pagina') || 1;

            const initial = buildLevelTablePayload({
                guild: interaction.guild,
                config,
                userRecord,
                page: currentPage,
            });

            currentPage = initial.meta.currentPage;

            const replyResponse = await interaction.reply({
                embeds: initial.embeds,
                components: initial.components,
            });

            const collector = replyResponse.createMessageComponentCollector({
                time: 120_000,
            });

            collector.on('collect', async (buttonInteraction) => {
                if (buttonInteraction.user.id !== interaction.user.id) {
                    return buttonInteraction.reply({
                        content: '❌ Solo quien abrió la tabla puede cambiar de página. Usa `/level tabla` para abrir la tuya.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (buttonInteraction.customId === 'lvl_first') {
                    currentPage = 1;
                } else if (buttonInteraction.customId === 'lvl_prev') {
                    currentPage = Math.max(1, currentPage - 1);
                } else if (buttonInteraction.customId === 'lvl_next') {
                    currentPage += 1;
                } else if (buttonInteraction.customId === 'lvl_last') {
                    currentPage = 9999;
                }

                const updated = buildLevelTablePayload({
                    guild: interaction.guild,
                    config: getGuildXpConfig(interaction.guildId),
                    userRecord: getOrCreateUserXp(interaction.guildId, interaction.user.id),
                    page: currentPage,
                });

                currentPage = updated.meta.currentPage;

                await buttonInteraction.update({
                    embeds: updated.embeds,
                    components: updated.components,
                });
            });

            collector.on('end', async () => {
                try {
                    const disabledState = buildLevelTablePayload({
                        guild: interaction.guild,
                        config: getGuildXpConfig(interaction.guildId),
                        userRecord: getOrCreateUserXp(interaction.guildId, interaction.user.id),
                        page: currentPage,
                        disabled: true,
                    });

                    await interaction.editReply({
                        embeds: disabledState.embeds,
                        components: disabledState.components,
                    });
                } catch {
                    // El mensaje pudo haber sido eliminado
                }
            });

            return;
        }

        // Subcomandos administrativos: set / reset
        if (!hasCommandPermission(interaction, 'level-admin', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para administrar niveles.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'set') {
            const targetUser = interaction.options.getUser('usuario', true);

            if (targetUser.bot) {
                return interaction.reply({
                    content: '❌ No puedes modificar el nivel de un bot.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetLevel = interaction.options.getInteger('nivel', true);
            const config = getGuildXpConfig(interaction.guildId);
            const userRecord = getOrCreateUserXp(interaction.guildId, targetUser.id);
            const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

            const requiredTotalXp = getTotalXpForLevel(targetLevel, config.formula);
            const oldTotalXp = userRecord.totalXp;

            userRecord.totalXp = requiredTotalXp;
            userRecord.level = targetLevel;

            if (!Array.isArray(userRecord.history)) userRecord.history = [];
            userRecord.history.unshift({
                type: 'admin_level_set',
                amount: requiredTotalXp - oldTotalXp,
                reason: `Nivel establecido manualmente a ${targetLevel}`,
                moderatorId: interaction.user.id,
                timestamp: Date.now(),
            });
            if (userRecord.history.length > 25) {
                userRecord.history = userRecord.history.slice(0, 25);
            }

            const granted = targetMember
                ? await syncLevelRewards(interaction.guild, targetMember, userRecord, config)
                : [];

            markUsersDirty(true);

            const rewardIcon = getTextEmoji(guild, 'xp.reward');
            const embed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle('🛠️ Nivel Establecido')
                .setDescription(
                    `El nivel de ${targetUser} fue establecido a **Nivel ${targetLevel}** (\`${formatNumber(requiredTotalXp)} XP\`).`
                )
                .setTimestamp();

            if (granted.length > 0) {
                embed.addFields({
                    name: `${rewardIcon} Recompensas sincronizadas`,
                    value: granted.map((g) => `${g.role}`).join(', '),
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'reset') {
            const scope = interaction.options.getString('alcance', true);

            if (scope === 'todos') {
                const confirmed = interaction.options.getBoolean('confirmar') ?? false;

                if (!confirmed) {
                    return interaction.reply({
                        content: '⚠️ Por seguridad, para reiniciar la XP y nivel de **TODOS los miembros** del servidor debes elegir la opción `confirmar: True`.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const wipedCount = resetAllUsersXpRecords(interaction.guildId);

                const globalResetEmbed = new EmbedBuilder()
                    .setColor(0xed4245)
                    .setTitle('🔄 Reinicio Global Completado')
                    .setDescription(
                        `Se reinició por completo la XP, niveles, historial y recompensas registradas de **todos los miembros** (\`${wipedCount}\` registro(s) limpiados) en **Nébula Eterna**.`
                    )
                    .setTimestamp();

                return interaction.reply({ embeds: [globalResetEmbed], flags: MessageFlags.Ephemeral });
            }

            const targetUser = interaction.options.getUser('usuario');

            if (!targetUser) {
                return interaction.reply({
                    content: '❌ Debes seleccionar un `usuario` cuando el alcance es **Un usuario específico**.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (targetUser.bot) {
                return interaction.reply({
                    content: '❌ Los bots no tienen progreso para reiniciar.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            resetUserXpRecord(interaction.guildId, targetUser.id);

            const embed = new EmbedBuilder()
                .setColor(0xed4245)
                .setTitle('🔄 Progreso Reiniciado')
                .setDescription(`Se reinició por completo el nivel, XP, historial y recompensas de ${targetUser} en **Nébula Eterna**.`)
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};