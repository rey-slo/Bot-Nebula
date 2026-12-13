const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    getGuildXpConfig,
    saveGuildXpConfig,
    getOrCreateUserXp,
    markUsersDirty,
} = require('../utils/xpStorage');
const {
    getCosmicTier,
    calculateProgressFromTotalXp,
    formatNumber,
    formatVoiceTime,
    getHighestRoleMultiplier,
    applyXpDelta,
} = require('../utils/xpEngine');
const { hasCommandPermission } = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('xp')
        .setDescription('Consulta o administra el sistema de experiencia (XP) de Nébula Eterna.')
        .addSubcommand((sub) =>
            sub
                .setName('ver')
                .setDescription('Consulta tu experiencia actual, semanal, mensual, voz e historial reciente.')
                .addUserOption((opt) =>
                    opt
                        .setName('usuario')
                        .setDescription('Usuario que deseas consultar (opcional)')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('add')
                .setDescription('[Admin] Agrega experiencia a un usuario.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario destino').setRequired(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('cantidad')
                        .setDescription('Cantidad de XP a sumar')
                        .setMinValue(1)
                        .setMaxValue(1000000)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('razon').setDescription('Motivo del ajuste').setMaxLength(200).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('remove')
                .setDescription('[Admin] Quita experiencia a un usuario.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario destino').setRequired(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('cantidad')
                        .setDescription('Cantidad de XP a restar')
                        .setMinValue(1)
                        .setMaxValue(1000000)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('razon').setDescription('Motivo del ajuste').setMaxLength(200).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('set')
                .setDescription('[Admin] Establece una cantidad exacta de XP total a un usuario.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario destino').setRequired(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('cantidad')
                        .setDescription('Cantidad exacta de XP total')
                        .setMinValue(0)
                        .setMaxValue(10000000)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('razon').setDescription('Motivo del ajuste').setMaxLength(200).setRequired(false)
                )
        )
        .addSubcommandGroup((group) =>
            group
                .setName('config')
                .setDescription('[Admin] Configura todos los parámetros del sistema de XP y niveles.')
                .addSubcommand((sub) =>
                    sub.setName('ver').setDescription('Muestra el panel actual de configuración del sistema de XP.')
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('estado')
                        .setDescription('Activa o desactiva por completo la ganancia de XP en el servidor.')
                        .addBooleanOption((opt) =>
                            opt.setName('activo').setDescription('True para activar, False para desactivar').setRequired(true)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('rango-xp')
                        .setDescription('Configura la cantidad mínima y máxima de XP por mensaje de texto.')
                        .addIntegerOption((opt) =>
                            opt.setName('minimo').setDescription('XP mínima por mensaje').setMinValue(1).setMaxValue(500).setRequired(true)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('maximo').setDescription('XP máxima por mensaje').setMinValue(1).setMaxValue(1000).setRequired(true)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('cooldown')
                        .setDescription('Configura el tiempo de espera en segundos entre mensajes con XP.')
                        .addIntegerOption((opt) =>
                            opt.setName('segundos').setDescription('Segundos de espera (5 a 3600)').setMinValue(5).setMaxValue(3600).setRequired(true)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('voz')
                        .setDescription('Configura la ganancia de XP y filtros anti-AFK en canales de voz.')
                        .addBooleanOption((opt) =>
                            opt.setName('activo').setDescription('Activa o desactiva la XP por canales de voz').setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('minimo').setDescription('XP mínima por intervalo en voz (1 a 500)').setMinValue(1).setMaxValue(500).setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('maximo').setDescription('XP máxima por intervalo en voz (1 a 1000)').setMinValue(1).setMaxValue(1000).setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('intervalo').setDescription('Cada cuántos segundos da XP en voz (15 a 600)').setMinValue(15).setMaxValue(600).setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('minimo_usuarios').setDescription('Mínimo de usuarios humanos en la llamada (1 a 10)').setMinValue(1).setMaxValue(10).setRequired(false)
                        )
                        .addBooleanOption((opt) =>
                            opt.setName('ignorar_ensordecidos').setDescription('No dar XP a usuarios ensordecidos').setRequired(false)
                        )
                        .addBooleanOption((opt) =>
                            opt.setName('ignorar_muteados').setDescription('No dar XP a usuarios muteados en voz').setRequired(false)
                        )
                        .addBooleanOption((opt) =>
                            opt.setName('ignorar_afk').setDescription('No dar XP en el canal AFK del servidor').setRequired(false)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('antispam')
                        .setDescription('Ajusta el filtro contra mensajes cortos y ráfagas de spam.')
                        .addIntegerOption((opt) =>
                            opt.setName('longitud_minima').setDescription('Mínimo de caracteres (1 a 100)').setMinValue(1).setMaxValue(100).setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('mensajes_rafaga').setDescription('Mensajes rápidos para detectar flood (3 a 20)').setMinValue(3).setMaxValue(20).setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('penalizacion_segundos').setDescription('Segundos bloqueado de XP por spam (30 a 3600)').setMinValue(30).setMaxValue(3600).setRequired(false)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('canales')
                        .setDescription('Administra canales (texto o voz) habilitados, excluidos y modo.')
                        .addStringOption((opt) =>
                            opt
                                .setName('accion')
                                .setDescription('Acción a realizar')
                                .addChoices(
                                    { name: 'Excluir canal (no dar XP)', value: 'exclude' },
                                    { name: 'Quitar canal de excluidos', value: 'unexclude' },
                                    { name: 'Agregar a canales habilitados', value: 'enable' },
                                    { name: 'Quitar de canales habilitados', value: 'disable' },
                                    { name: 'Modo: Todos excepto excluidos', value: 'mode_all' },
                                    { name: 'Modo: Solo canales habilitados', value: 'mode_only' }
                                )
                                .setRequired(true)
                        )
                        .addChannelOption((opt) =>
                            opt
                                .setName('canal')
                                .setDescription('Canal de texto o voz a configurar')
                                .addChannelTypes(
                                    ChannelType.GuildText,
                                    ChannelType.GuildAnnouncement,
                                    ChannelType.GuildVoice,
                                    ChannelType.GuildStageVoice
                                )
                                .setRequired(false)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('multiplicador')
                        .setDescription('Asigna o elimina un multiplicador de XP para un rol.')
                        .addRoleOption((opt) =>
                            opt.setName('rol').setDescription('Rol a configurar').setRequired(true)
                        )
                        .addNumberOption((opt) =>
                            opt
                                .setName('valor')
                                .setDescription('Multiplicador (ej: 1.5, 2.0). Pon 1 o 0 para quitarlo')
                                .setMinValue(0)
                                .setMaxValue(10)
                                .setRequired(true)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('formula')
                        .setDescription('Configura la fórmula matemática de progresión de niveles.')
                        .addStringOption((opt) =>
                            opt
                                .setName('tipo')
                                .setDescription('Tipo de fórmula')
                                .addChoices(
                                    { name: 'Estándar equilibrada (5*L² + lineal*L + base)', value: 'standard' },
                                    { name: 'Exponencial (base * (L+1)^exponente)', value: 'exponential' },
                                    { name: 'Lineal (base + lineal*L)', value: 'linear' }
                                )
                                .setRequired(true)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('base').setDescription('XP base inicial (ej: 100)').setMinValue(10).setMaxValue(10000).setRequired(false)
                        )
                        .addIntegerOption((opt) =>
                            opt.setName('lineal').setDescription('Factor lineal por nivel (ej: 50)').setMinValue(0).setMaxValue(10000).setRequired(false)
                        )
                        .addNumberOption((opt) =>
                            opt.setName('exponente').setDescription('Exponente para fórmula exponencial (ej: 1.5)').setMinValue(1.05).setMaxValue(4).setRequired(false)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('mensaje')
                        .setDescription('Personaliza el mensaje al subir de nivel.')
                        .addStringOption((opt) =>
                            opt
                                .setName('texto')
                                .setDescription('Variables: {user}, {username}, {level}, {xp}, {server}, {reward}')
                                .setMaxLength(1000)
                                .setRequired(true)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('notificaciones')
                        .setDescription('Activa/desactiva notificaciones de subida de nivel y canal opcional.')
                        .addBooleanOption((opt) =>
                            opt.setName('activo').setDescription('¿Enviar notificación al subir de nivel?').setRequired(true)
                        )
                        .addChannelOption((opt) =>
                            opt
                                .setName('canal')
                                .setDescription('Canal fijo (déjalo vacío para notificar en el canal donde ocurrió)')
                                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                                .setRequired(false)
                        )
                )
        )
        .addSubcommandGroup((group) =>
            group
                .setName('rewards')
                .setDescription('[Admin] Administra las recompensas de rol automáticas por nivel.')
                .addSubcommand((sub) =>
                    sub
                        .setName('agregar')
                        .setDescription('Asocia un rol como recompensa al alcanzar un nivel.')
                        .addIntegerOption((opt) =>
                            opt.setName('nivel').setDescription('Nivel requerido (1 a 500)').setMinValue(1).setMaxValue(500).setRequired(true)
                        )
                        .addRoleOption((opt) =>
                            opt.setName('rol').setDescription('Rol que se otorgará automáticamente').setRequired(true)
                        )
                        .addStringOption((opt) =>
                            opt.setName('titulo').setDescription('Nombre decorativo de la recompensa (opcional)').setMaxLength(80).setRequired(false)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('quitar')
                        .setDescription('Elimina la recompensa configurada para un nivel.')
                        .addIntegerOption((opt) =>
                            opt.setName('nivel').setDescription('Nivel de la recompensa a quitar').setMinValue(1).setMaxValue(500).setRequired(true)
                        )
                )
                .addSubcommand((sub) =>
                    sub
                        .setName('lista')
                        .setDescription('Muestra todas las recompensas por nivel configuradas.')
                )
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        const subcommandGroup = interaction.options.getSubcommandGroup(false);
        const subcommand = interaction.options.getSubcommand();
        const guild = interaction.guild;

        if (!subcommandGroup && subcommand === 'ver') {
            const targetUser = interaction.options.getUser('usuario') || interaction.user;

            if (targetUser.bot) {
                return interaction.reply({
                    content: '❌ Los bots no acumulan experiencia en Nébula Eterna.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
            const config = getGuildXpConfig(interaction.guildId);
            const userRecord = getOrCreateUserXp(interaction.guildId, targetUser.id);
            const progress = calculateProgressFromTotalXp(userRecord.totalXp, config.formula);
            const tier = getCosmicTier(progress.level);
            const multiplier = targetMember ? getHighestRoleMultiplier(targetMember, config) : 1;

            const recentHistory = (userRecord.history || []).slice(0, 5);
            const historyText = recentHistory.length > 0
                ? recentHistory
                    .map((h) => {
                        const sign = h.amount >= 0 ? `+${formatNumber(h.amount)}` : formatNumber(h.amount);
                        return `• \`${sign} XP\` — ${h.reason} (<t:${Math.floor(h.timestamp / 1000)}:R>)`;
                    })
                    .join('\n')
                : 'Sin movimientos recientes registrados.';

            const boltIcon = getTextEmoji(guild, 'xp.bolt');
            const globalIcon = getTextEmoji(guild, 'xp.lb_global');
            const weeklyIcon = getTextEmoji(guild, 'xp.lb_weekly');
            const monthlyIcon = getTextEmoji(guild, 'xp.lb_monthly');
            const levelIcon = getTextEmoji(guild, 'xp.level');
            const multIcon = getTextEmoji(guild, 'xp.multiplier');
            const activityIcon = getTextEmoji(guild, 'xp.activity');
            const msgIcon = getTextEmoji(guild, 'xp.messages');
            const voiceIcon = getTextEmoji(guild, 'xp.voice');
            const historyIcon = getTextEmoji(guild, 'int.history');

            const xpEmbed = new EmbedBuilder()
                .setColor(tier.color)
                .setTitle(`${boltIcon} Experiencia de ${targetUser.username}`)
                .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
                .addFields(
                    { name: `${globalIcon} XP Total`, value: `\`${formatNumber(userRecord.totalXp)} XP\``, inline: true },
                    { name: `${weeklyIcon} XP Semanal`, value: `\`${formatNumber(userRecord.weeklyXp)} XP\``, inline: true },
                    { name: `${monthlyIcon} XP Mensual`, value: `\`${formatNumber(userRecord.monthlyXp)} XP\``, inline: true },
                    { name: `${levelIcon} Nivel Actual`, value: `\`Nivel ${progress.level}\``, inline: true },
                    { name: `${multIcon} Multiplicador`, value: `\`x${multiplier}\``, inline: true },
                    {
                        name: `${activityIcon} Actividad`,
                        value: `${msgIcon} \`${formatNumber(userRecord.messagesCount)}\` msgs | ${voiceIcon} \`${formatVoiceTime(userRecord.voiceSeconds)}\``,
                        inline: true,
                    },
                    { name: `${historyIcon} Últimos cambios de XP`, value: historyText, inline: false }
                )
                .setFooter({ text: 'Nébula Eterna • Sistema de Experiencia' })
                .setTimestamp();

            return interaction.reply({ embeds: [xpEmbed] });
        }

        if (!hasCommandPermission(interaction, 'xp-admin', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar comandos administrativos de `/xp`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!subcommandGroup && (subcommand === 'add' || subcommand === 'remove' || subcommand === 'set')) {
            const targetUser = interaction.options.getUser('usuario', true);
            const amount = interaction.options.getInteger('cantidad', true);
            const reason = interaction.options.getString('razon') || 'Ajuste administrativo';

            if (targetUser.bot) {
                return interaction.reply({
                    content: '❌ No puedes modificar la experiencia de un bot.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
            const current = getOrCreateUserXp(interaction.guildId, targetUser.id);

            let delta = amount;
            let type = 'admin_add';

            if (subcommand === 'remove') {
                delta = -amount;
                type = 'admin_remove';
            } else if (subcommand === 'set') {
                delta = amount - current.totalXp;
                type = 'admin_set';
            }

            const result = await applyXpDelta({
                guild: interaction.guild,
                member: targetMember,
                userId: targetUser.id,
                amount: delta,
                type,
                reason,
                moderatorId: interaction.user.id,
                immediateSave: true,
            });

            markUsersDirty(true);

            const boltIcon = getTextEmoji(guild, 'xp.bolt');
            const rewardIcon = getTextEmoji(guild, 'xp.reward');

            const embed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle(`${boltIcon} Experiencia Actualizada`)
                .setDescription(
                    `Usuario: ${targetUser}\n` +
                    `**XP Total:** \`${formatNumber(result.userRecord.totalXp)} XP\`\n` +
                    `**Nivel Actual:** \`Nivel ${result.newLevel}\`\n` +
                    `**Motivo:** ${reason}`
                )
                .setTimestamp();

            if (result.newlyGrantedRewards.length > 0) {
                embed.addFields({
                    name: `${rewardIcon} Nuevas Recompensas Otorgadas`,
                    value: result.newlyGrantedRewards.map((r) => `${r.role}`).join(', '),
                    inline: false,
                });
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommandGroup === 'config') {
            const config = getGuildXpConfig(interaction.guildId);

            if (subcommand === 'ver') {
                const multipliersList = Object.entries(config.roleMultipliers)
                    .map(([id, m]) => `<@&${id}>: \`x${m}\``)
                    .join('\n') || 'Ninguno';

                const excludedList = config.excludedChannels.length > 0
                    ? config.excludedChannels.map((id) => `<#${id}>`).join(', ')
                    : 'Ninguno';

                const enabledList = config.enabledChannels.length > 0
                    ? config.enabledChannels.map((id) => `<#${id}>`).join(', ')
                    : 'Ninguno';

                const voiceStatus = config.voice.enabled
                    ? `✅ \`${config.voice.minXp}-${config.voice.maxXp} XP\` cada \`${config.voice.intervalSeconds}s\` | Min humanos: \`${config.voice.minHumanMembers}\` | Ignora ensordecidos: \`${config.voice.ignoreDeafened ? 'Sí' : 'No'}\` | Ignora muteados: \`${config.voice.ignoreMuted ? 'Sí' : 'No'}\``
                    : '⛔ Desactivada';

                const configEmbed = new EmbedBuilder()
                    .setColor(0x5865f2)
                    .setTitle('⚙️ Panel de Configuración XP — Nébula Eterna')
                    .addFields(
                        { name: '🔌 Estado Global', value: config.enabled ? '✅ Activado' : '⛔ Desactivado', inline: true },
                        { name: '💬 XP por Mensaje', value: `\`${config.minXp} - ${config.maxXp} XP\``, inline: true },
                        { name: '⏱️ Cooldown Texto', value: `\`${config.cooldownSeconds}s\``, inline: true },
                        { name: '🎙️ XP en Voz', value: voiceStatus, inline: false },
                        {
                            name: '🛡️ Filtro Anti-Spam',
                            value: `Min chars: \`${config.antiSpam.minLength}\` | Ráfaga: \`${config.antiSpam.maxBurstMessages} msgs / ${config.antiSpam.burstWindowSeconds}s\` | Bloqueo: \`${config.antiSpam.penaltySeconds}s\``,
                            inline: false,
                        },
                        {
                            name: '📡 Modo de Canales',
                            value: config.channelMode === 'only_enabled' ? 'Solo canales habilitados' : 'Todos excepto excluidos',
                            inline: true,
                        },
                        {
                            name: '🔔 Canal Subida de Nivel',
                            value: config.levelUp.enabled
                                ? (config.levelUp.channelId ? `<#${config.levelUp.channelId}>` : 'Canal donde ocurrió')
                                : 'Desactivado',
                            inline: true,
                        },
                        { name: '🚫 Canales Excluidos', value: excludedList, inline: false },
                        { name: '✅ Canales Habilitados', value: enabledList, inline: false },
                        { name: '🚀 Multiplicadores por Rol', value: multipliersList, inline: false },
                        {
                            name: '📐 Fórmula de Niveles',
                            value: `Tipo: \`${config.formula.type}\` | Base: \`${config.formula.baseXp}\` | Lineal: \`${config.formula.linear}\` | Exp: \`${config.formula.exponent}\``,
                            inline: false,
                        },
                        {
                            name: '💬 Mensaje de Subida de Nivel',
                            value: config.levelUp.message,
                            inline: false,
                        }
                    )
                    .setTimestamp();

                return interaction.reply({ embeds: [configEmbed], flags: MessageFlags.Ephemeral });
            }

            if (subcommand === 'estado') {
                const active = interaction.options.getBoolean('activo', true);
                config.enabled = active;
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: active
                        ? '✅ Sistema de XP **activado** en el servidor.'
                        : '⛔ Sistema de XP **desactivado** temporalmente.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'rango-xp') {
                const min = interaction.options.getInteger('minimo', true);
                const max = interaction.options.getInteger('maximo', true);

                if (max < min) {
                    return interaction.reply({
                        content: '❌ La XP máxima no puede ser menor que la mínima.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                config.minXp = min;
                config.maxXp = max;
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `✅ Rango de XP por mensaje actualizado a **${min} - ${max} XP**.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'cooldown') {
                const seconds = interaction.options.getInteger('segundos', true);
                config.cooldownSeconds = seconds;
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `✅ Cooldown entre mensajes actualizado a **${seconds} segundos**.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'voz') {
                const active = interaction.options.getBoolean('activo');
                const min = interaction.options.getInteger('minimo');
                const max = interaction.options.getInteger('maximo');
                const interval = interaction.options.getInteger('intervalo');
                const minUsers = interaction.options.getInteger('minimo_usuarios');
                const ignoreDeaf = interaction.options.getBoolean('ignorar_ensordecidos');
                const ignoreMute = interaction.options.getBoolean('ignorar_muteados');
                const ignoreAfk = interaction.options.getBoolean('ignorar_afk');

                if (active !== null) config.voice.enabled = active;
                if (min !== null) config.voice.minXp = min;
                if (max !== null) config.voice.maxXp = max;
                if (config.voice.maxXp < config.voice.minXp) {
                    return interaction.reply({
                        content: '❌ La XP máxima en voz no puede ser menor que la mínima.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                if (interval !== null) config.voice.intervalSeconds = interval;
                if (minUsers !== null) config.voice.minHumanMembers = minUsers;
                if (ignoreDeaf !== null) config.voice.ignoreDeafened = ignoreDeaf;
                if (ignoreMute !== null) config.voice.ignoreMuted = ignoreMute;
                if (ignoreAfk !== null) config.voice.ignoreAfkChannel = ignoreAfk;

                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content:
                        `🎙️ Configuración de XP en voz actualizada:\n` +
                        `• **Estado:** ${config.voice.enabled ? '✅ Activada' : '⛔ Desactivada'}\n` +
                        `• **XP:** \`${config.voice.minXp} - ${config.voice.maxXp} XP\` cada \`${config.voice.intervalSeconds}s\`\n` +
                        `• **Mínimo usuarios en llamada:** \`${config.voice.minHumanMembers}\`\n` +
                        `• **Ignora ensordecidos:** \`${config.voice.ignoreDeafened ? 'Sí' : 'No'}\` | **Ignora muteados:** \`${config.voice.ignoreMuted ? 'Sí' : 'No'}\` | **Ignora AFK:** \`${config.voice.ignoreAfkChannel ? 'Sí' : 'No'}\``,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'antispam') {
                const minLen = interaction.options.getInteger('longitud_minima');
                const burst = interaction.options.getInteger('mensajes_rafaga');
                const penalty = interaction.options.getInteger('penalizacion_segundos');

                if (minLen !== null) config.antiSpam.minLength = minLen;
                if (burst !== null) config.antiSpam.maxBurstMessages = burst;
                if (penalty !== null) config.antiSpam.penaltySeconds = penalty;

                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `✅ Filtro anti-spam actualizado: Mínimo \`${config.antiSpam.minLength}\` caracteres, Ráfaga \`${config.antiSpam.maxBurstMessages}\` mensajes, Penalización \`${config.antiSpam.penaltySeconds}s\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'canales') {
                const action = interaction.options.getString('accion', true);
                const channel = interaction.options.getChannel('canal');

                if (action === 'mode_all') {
                    config.channelMode = 'all_except_excluded';
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: '✅ Modo cambiado a: **Todos los canales otorgan XP excepto los excluidos**.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'mode_only') {
                    config.channelMode = 'only_enabled';
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: '✅ Modo cambiado a: **Solo los canales habilitados otorgan XP**.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (!channel) {
                    return interaction.reply({
                        content: '❌ Debes seleccionar un canal para esta acción.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'exclude') {
                    if (!config.excludedChannels.includes(channel.id)) {
                        config.excludedChannels.push(channel.id);
                    }
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: `🚫 El canal ${channel} quedó **excluido** del sistema de XP.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'unexclude') {
                    config.excludedChannels = config.excludedChannels.filter((id) => id !== channel.id);
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: `✅ El canal ${channel} fue retirado de la lista de excluidos.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'enable') {
                    if (!config.enabledChannels.includes(channel.id)) {
                        config.enabledChannels.push(channel.id);
                    }
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: `✅ El canal ${channel} fue agregado a los **canales habilitados** para XP.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'disable') {
                    config.enabledChannels = config.enabledChannels.filter((id) => id !== channel.id);
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: `✅ El canal ${channel} fue retirado de los canales habilitados.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            if (subcommand === 'multiplicador') {
                const role = interaction.options.getRole('rol', true);
                const value = interaction.options.getNumber('valor', true);

                if (value <= 1) {
                    delete config.roleMultipliers[role.id];
                    saveGuildXpConfig(interaction.guildId, config);
                    return interaction.reply({
                        content: `✅ Multiplicador de XP eliminado para ${role}.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                config.roleMultipliers[role.id] = Number(value.toFixed(2));
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `🚀 El rol ${role} ahora tiene un multiplicador de **x${config.roleMultipliers[role.id]}** de XP.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'formula') {
                const type = interaction.options.getString('tipo', true);
                const base = interaction.options.getInteger('base');
                const linear = interaction.options.getInteger('lineal');
                const exponent = interaction.options.getNumber('exponente');

                config.formula.type = type;
                if (base !== null) config.formula.baseXp = base;
                if (linear !== null) config.formula.linear = linear;
                if (exponent !== null) config.formula.exponent = Number(exponent.toFixed(2));

                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `📐 Fórmula de niveles actualizada a **\`${type}\`** (Base: \`${config.formula.baseXp}\`, Lineal: \`${config.formula.linear}\`, Exponente: \`${config.formula.exponent}\`).`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'mensaje') {
                const text = interaction.options.getString('texto', true).trim();
                config.levelUp.message = text;
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `✅ Mensaje de subida de nivel actualizado:\n${text}`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'notificaciones') {
                const active = interaction.options.getBoolean('activo', true);
                const channel = interaction.options.getChannel('canal');

                config.levelUp.enabled = active;
                config.levelUp.channelId = channel ? channel.id : null;
                saveGuildXpConfig(interaction.guildId, config);

                const destText = channel
                    ? `en ${channel}`
                    : 'en el mismo canal donde ocurrió';

                return interaction.reply({
                    content: active
                        ? `🔔 Notificaciones de subida de nivel **activadas** (${destText}).`
                        : '🔕 Notificaciones de subida de nivel **desactivadas**.',
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        if (subcommandGroup === 'rewards') {
            const config = getGuildXpConfig(interaction.guildId);

            if (subcommand === 'agregar') {
                const level = interaction.options.getInteger('nivel', true);
                const role = interaction.options.getRole('rol', true);
                const title = interaction.options.getString('titulo');

                if (role.id === interaction.guild.roles.everyone.id || role.managed) {
                    return interaction.reply({
                        content: '❌ No puedes usar `@everyone` ni un rol administrado por integraciones.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const botMember = interaction.guild.members.me;
                if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || role.position >= botMember.roles.highest.position) {
                    return interaction.reply({
                        content: `❌ Necesito permiso \`Gestionar Roles\` y que mi rol esté **por encima** de ${role} para poder otorgarlo automáticamente.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                config.rewards[String(level)] = {
                    roleId: role.id,
                    title: title ? title.trim() : null,
                };
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `🎁 Recompensa configurada: Al alcanzar el **Nivel ${level}**, se otorgará ${role}${title ? ` (*${title.trim()}*)` : ''}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'quitar') {
                const level = interaction.options.getInteger('nivel', true);

                if (!config.rewards[String(level)]) {
                    return interaction.reply({
                        content: `❌ No hay ninguna recompensa configurada para el Nivel **${level}**.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                delete config.rewards[String(level)];
                saveGuildXpConfig(interaction.guildId, config);

                return interaction.reply({
                    content: `🗑️ Recompensa del **Nivel ${level}** eliminada.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (subcommand === 'lista') {
                const entries = Object.entries(config.rewards)
                    .map(([lvl, data]) => ({ level: Number(lvl), ...data }))
                    .sort((a, b) => a.level - b.level);

                const rewardIcon = getTextEmoji(guild, 'xp.reward');
                const embed = new EmbedBuilder()
                    .setColor(0x5865f2)
                    .setTitle(`${rewardIcon} Recompensas por Niveles — Nébula Eterna`)
                    .setTimestamp();

                if (entries.length === 0) {
                    embed.setDescription('Aún no hay recompensas configuradas. Usa `/xp rewards agregar`.');
                } else {
                    embed.setDescription(
                        entries
                            .map((r) => `• **Nivel ${r.level}** → <@&${r.roleId}>${r.title ? ` — *${r.title}*` : ''}`)
                            .join('\n')
                    );
                }

                return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
            }
        }
    },
};