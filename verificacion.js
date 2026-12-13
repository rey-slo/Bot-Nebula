const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    getGuildVerificationStore,
    saveVerificationStore,
    appendVerificationLog,
} = require('../utils/verificationStore');
const {
    getVerificationCapabilities,
    createVerifyToken,
    buildVerificationPanelPayload,
    grantVerifiedRoles,
    sendVerificationAuditLog,
} = require('../utils/verificationEngine');

async function handleVerificationButton(interaction) {
    if (!interaction.guild || !interaction.isButton()) return;

    const id = interaction.customId || '';
    const store = getGuildVerificationStore(interaction.guildId);
    const cfg = store.config;

    // 1. Botón público ✅ VERIFICAR
    if (id === 'verif_start') {
        if (!cfg.enabled) {
            return interaction.reply({
                content: '⚠️ El sistema de verificación está desactivado temporalmente.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (cfg.verifiedRoleId && interaction.member.roles.cache.has(cfg.verifiedRoleId)) {
            return interaction.reply({
                content: '✅ Ya te encuentras verificado en este servidor.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (store.blacklist.includes(interaction.user.id)) {
            return interaction.reply({
                content: '⛔ Tu cuenta tiene restringida la verificación en este servidor.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const caps = getVerificationCapabilities();
        const token = createVerifyToken(
            interaction.guildId,
            interaction.user.id,
            cfg.verificationRules.linkExpiryMinutes
        );
        const verifyUrl = `${caps.publicBaseUrl}/verify?token=${encodeURIComponent(token)}`;

        const embed = new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle('🔐 Verificación Segura — Portal Privado')
            .setDescription(
                `Haz clic en el botón de abajo para completar tu verificación en **${interaction.guild.name}**.\n\n` +
                `⏳ Este enlace personal expira en **${cfg.verificationRules.linkExpiryMinutes} minuto(s)**.`
            )
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setLabel('Abrir Portal de Verificación')
                .setEmoji('🛡️')
                .setStyle(ButtonStyle.Link)
                .setURL(verifyUrl)
        );

        return interaction.reply({
            embeds: [embed],
            components: [row],
            flags: MessageFlags.Ephemeral,
        });
    }

    // 2. Botones de Revisión Manual en Discord (Solo Staff)
    if (id.startsWith('verif_rev_approve:') || id.startsWith('verif_rev_reject:')) {
        const isGuildOwner = interaction.user.id === interaction.guild.ownerId;
        const member = await interaction.guild.members
            .fetch({ user: interaction.user.id, force: true })
            .catch(() => null);
        const permissions = member?.permissions || interaction.memberPermissions;
        const canReview = isGuildOwner || Boolean(
            permissions &&
            (
                permissions.has(PermissionFlagsBits.Administrator) ||
                permissions.has(PermissionFlagsBits.ManageRoles)
            )
        );

        if (!canReview) {
            return interaction.reply({
                content: '❌ Solo Administradores o Staff con `Gestionar Roles` pueden resolver revisiones.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetId = id.split(':')[1];
        const review = store.manualReviews[targetId];
        if (!review) {
            return interaction.reply({
                content: '⚠️ Esta revisión manual ya fue resuelta.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferUpdate();

        if (id.startsWith('verif_rev_approve:')) {
            await grantVerifiedRoles(interaction.guild, targetId, `Aprobada por ${interaction.user.tag}`);
            store.stats.totalManualApproved += 1;
            delete store.manualReviews[targetId];

            appendVerificationLog(interaction.guildId, {
                userId: targetId,
                userTag: review.userTag,
                outcome: 'manual_approved',
                riskScore: review.riskScore,
                reasons: [`Aprobada en Discord por ${interaction.user.tag}`],
            });

            const updated = EmbedBuilder.from(interaction.message.embeds[0])
                .setColor(0x57f287)
                .setTitle('🟢 Revisión Manual — APROBADA')
                .addFields({ name: '🛡️ Resuelto por', value: `${interaction.user.tag}`, inline: true });

            saveVerificationStore(interaction.guildId);
            return interaction.editReply({ embeds: [updated], components: [] });
        }

        store.stats.totalBlocked += 1;
        delete store.manualReviews[targetId];
        appendVerificationLog(interaction.guildId, {
            userId: targetId,
            userTag: review.userTag,
            outcome: 'manual_rejected',
            riskScore: review.riskScore,
            reasons: [`Rechazada en Discord por ${interaction.user.tag}`],
        });

        const updated = EmbedBuilder.from(interaction.message.embeds[0])
            .setColor(0xed4245)
            .setTitle('🔴 Revisión Manual — RECHAZADA')
            .addFields({ name: '🛡️ Resuelto por', value: `${interaction.user.tag}`, inline: true });

        saveVerificationStore(interaction.guildId);
        return interaction.editReply({ embeds: [updated], components: [] });
    }
}

module.exports = {
    handleVerificationButton,
    data: new SlashCommandBuilder()
        .setName('verificacion')
        .setDescription('Administra el sistema profesional de verificación y protección anti-alt.')
        .addSubcommand((sub) =>
            sub
                .setName('panel')
                .setDescription('[Admin] Publica el Embed con el botón VERIFICAR en un canal.')
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal de verificación (por defecto: el canal actual)')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('estado')
                .setDescription('[Admin] Muestra métricas e integraciones activas del sistema de verificación.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('aprobar')
                .setDescription('[Staff] Aprueba manualmente a un usuario pendiente de verificación.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a aprobar').setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('rechazar')
                .setDescription('[Staff] Rechaza manualmente a un usuario en revisión.')
                .addUserOption((opt) =>
                    opt.setName('usuario').setDescription('Usuario a rechazar').setRequired(true)
                )
                .addStringOption((opt) =>
                    opt.setName('motivo').setDescription('Motivo del rechazo').setMaxLength(300).setRequired(false)
                )
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'verificacion', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar `/verificacion`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const store = getGuildVerificationStore(interaction.guildId);

        if (subcommand === 'panel') {
            const targetChannel = interaction.options.getChannel('canal') || interaction.channel;
            const botMember = interaction.guild.members.me;
            const perms = targetChannel.permissionsFor(botMember);

            if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
                return interaction.reply({
                    content: `❌ No tengo permisos suficientes en ${targetChannel}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const payload = buildVerificationPanelPayload(interaction.guild, store);
            await targetChannel.send(payload);

            return interaction.reply({
                content: `✅ Panel de verificación publicado en ${targetChannel}. Configura todas las reglas desde tu Panel Web.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'estado') {
            const caps = getVerificationCapabilities();
            const pendingCount = Object.keys(store.manualReviews || {}).length;

            const embed = new EmbedBuilder()
                .setColor(store.config.enabled ? 0x57f287 : 0xed4245)
                .setTitle('🛡️ Estado del Sistema de Verificación')
                .addFields(
                    { name: '🔌 Estado', value: store.config.enabled ? '🟢 Activado' : '⛔ Desactivado', inline: true },
                    { name: '🔴 Rol No Verificado', value: store.config.unverifiedRoleId ? `<@&${store.config.unverifiedRoleId}>` : 'Sin definir', inline: true },
                    { name: '🟢 Rol Verificado', value: store.config.verifiedRoleId ? `<@&${store.config.verifiedRoleId}>` : 'Sin definir', inline: true },
                    {
                        name: '📊 Estadísticas',
                        value: `Aprobadas: \`${store.stats.totalApproved}\` | Manuales: \`${store.stats.totalManualApproved}\` | Bloqueadas: \`${store.stats.totalBlocked}\` | En cola: \`${pendingCount}\``,
                        inline: false,
                    },
                    {
                        name: '🔗 Integraciones',
                        value:
                            `• **Portal Web:** \`${caps.publicBaseUrl}/verify\`\n` +
                            `• **Discord OAuth2:** ${caps.oauth2Ready ? '✅ Configurado' : '⚠️ Falta DISCORD_CLIENT_SECRET/CLIENT_ID'}\n` +
                            `• **VPN/Proxy/Geo:** ${caps.vpnProviderReady ? '✅ Configurado' : '⚠️ Sin IP_INTEL_API_KEY'}\n` +
                            `• **CAPTCHA:** \`${store.config.browserSecurity.captchaMode}\``,
                        inline: false,
                    }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'aprobar') {
            const targetUser = interaction.options.getUser('usuario', true);
            const grantRes = await grantVerifiedRoles(
                interaction.guild,
                targetUser.id,
                `Aprobado manualmente por ${interaction.user.tag}`
            );

            if (!grantRes.ok) {
                return interaction.reply({ content: `❌ ${grantRes.error}`, flags: MessageFlags.Ephemeral });
            }

            delete store.manualReviews[targetUser.id];
            store.stats.totalManualApproved += 1;

            appendVerificationLog(interaction.guildId, {
                userId: targetUser.id,
                userTag: targetUser.tag,
                outcome: 'manual_approved',
                riskScore: 0,
                reasons: [`Aprobado por /verificacion aprobar (${interaction.user.tag})`],
            });

            await sendVerificationAuditLog(interaction.guild, '✅ Verificación Aprobada Manualmente', 0x57f287, [
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
            ]);

            return interaction.reply({
                content: `✅ ${targetUser} fue verificado manualmente.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'rechazar') {
            const targetUser = interaction.options.getUser('usuario', true);
            const reason = interaction.options.getString('motivo') || 'Rechazado manualmente por el Staff.';

            delete store.manualReviews[targetUser.id];
            store.stats.totalBlocked += 1;

            appendVerificationLog(interaction.guildId, {
                userId: targetUser.id,
                userTag: targetUser.tag,
                outcome: 'manual_rejected',
                riskScore: 100,
                reasons: [reason],
            });

            return interaction.reply({
                content: `❌ Verificación de ${targetUser} rechazada (${reason}).`,
                flags: MessageFlags.Ephemeral,
            });
        }
    },
};