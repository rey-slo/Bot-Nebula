const {
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js');
const {
    getLogChannel,
    getSanctionsChannel,
    getCommandPermissions,
    getRejoinInviteUrl,
    saveBanDmRecord,
    consumeBanDmRecord,
} = require('./storage');
const { evaluateCommandAccess } = require('./commandAccess');
const { getTextEmoji, getButtonEmoji } = require('./customEmojis');

const UNIT_MS = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
};

const UNIT_NAMES = {
    s: ['segundo', 'segundos'],
    m: ['minuto', 'minutos'],
    h: ['hora', 'horas'],
    d: ['día', 'días'],
    w: ['semana', 'semanas'],
};

const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const MIN_TIMEOUT_MS = 5 * 1000;

// Evita notificaciones duplicadas si /unban y GuildBanRemove disparan juntos
const recentUnbanSet = new Set();

function parseDuration(input) {
    if (!input || typeof input !== 'string') return null;

    const cleaned = input.trim().toLowerCase();
    const match = cleaned.match(/^(\d+)\s*(s|m|h|d|w)$/);

    if (!match) return null;

    const amount = Number.parseInt(match[1], 10);
    const unit = match[2];

    if (!Number.isFinite(amount) || amount <= 0) return null;

    const ms = amount * UNIT_MS[unit];

    if (ms < MIN_TIMEOUT_MS || ms > MAX_TIMEOUT_MS) {
        return { error: 'La duración debe estar entre 5 segundos (`5s`) y 28 días (`28d`).' };
    }

    const unitLabel = amount === 1 ? UNIT_NAMES[unit][0] : UNIT_NAMES[unit][1];

    return {
        ms,
        label: `${amount} ${unitLabel}`,
    };
}

function truncateAuditReason(moderatorTag, reason) {
    const raw = `[Moderador: ${moderatorTag}] ${reason}`;
    return raw.length > 512 ? `${raw.slice(0, 509)}...` : raw;
}

function hasCommandPermission(interaction, commandName, fallbackPermission = null) {
    if (!interaction.guild || !interaction.member) return false;

    if (
        interaction.user.id === interaction.guild.ownerId ||
        interaction.memberPermissions.has(PermissionFlagsBits.Administrator)
    ) {
        return true;
    }

    const access = evaluateCommandAccess(interaction, commandName);
    if (!access.allowed) {
        return false;
    }
    if (access.hasCustomAllow) {
        return true;
    }

    const customPerms = getCommandPermissions(interaction.guildId, commandName);
    const hasCustomRules = customPerms.roles.length > 0 || customPerms.users.length > 0;

    if (hasCustomRules) {
        if (customPerms.users.includes(interaction.user.id)) {
            return true;
        }

        const memberRoleIds = interaction.member.roles?.cache;
        if (memberRoleIds && customPerms.roles.some((roleId) => memberRoleIds.has(roleId))) {
            return true;
        }

        return false;
    }

    if (fallbackPermission) {
        return interaction.memberPermissions.has(fallbackPermission);
    }

    return false;
}

function validateModerationTarget({
    interaction,
    commandName,
    targetUser,
    targetMember,
    memberPermission,
    botPermission,
    requireMemberInGuild = true,
    allowBots = false,
}) {
    if (!interaction.guild || !interaction.member) {
        return { ok: false, message: '❌ Este comando solo puede usarse dentro de un servidor.' };
    }

    if (!hasCommandPermission(interaction, commandName, memberPermission)) {
        return {
            ok: false,
            message: `❌ No tienes autorización para usar el comando \`/${commandName}\`.`,
        };
    }

    const botMember = interaction.guild.members.me;
    if (!botMember) {
        return { ok: false, message: '❌ No se pudo verificar la información del bot en este servidor.' };
    }

    if (botPermission && !botMember.permissions.has(botPermission)) {
        return { ok: false, message: '❌ No tengo los permisos suficientes en el servidor para realizar esta acción.' };
    }

    if (targetUser.id === interaction.user.id) {
        return { ok: false, message: '❌ No puedes aplicarte una sanción a ti mismo.' };
    }

    if (targetUser.id === interaction.client.user.id) {
        return { ok: false, message: '❌ No puedes sancionarme a mí mismo.' };
    }

    if (targetUser.id === interaction.guild.ownerId) {
        return { ok: false, message: '❌ No puedes sancionar al dueño del servidor.' };
    }

    if (!allowBots && targetUser.bot) {
        return { ok: false, message: '❌ No puedes aplicar esta acción a un bot.' };
    }

    if (requireMemberInGuild && !targetMember) {
        return { ok: false, message: '❌ Ese usuario no se encuentra actualmente en este servidor.' };
    }

    if (targetMember) {
        const isModeratorOwner = interaction.user.id === interaction.guild.ownerId;

        if (!isModeratorOwner && targetMember.roles.highest.position >= interaction.member.roles.highest.position) {
            return {
                ok: false,
                message: '❌ No puedes sancionar a un usuario con un rol igual o superior al tuyo.',
            };
        }

        if (targetMember.roles.highest.position >= botMember.roles.highest.position) {
            return {
                ok: false,
                message: '❌ No puedo sancionar a este usuario porque su rol más alto es igual o superior al mío.',
            };
        }
    }

    return { ok: true };
}

function createSimpleSanctionEmbed(description, color = 0x57f287) {
    return new EmbedBuilder()
        .setColor(color)
        .setDescription(description);
}

async function sendPunishmentDM({
    targetUser,
    guild,
    sanction,
    reason,
    duration = null,
    appealUrl = null,
    rejoinInviteUrl = null,
    saveBanRecord = false,
    color = 0xed4245,
}) {
    const dmIcon = getTextEmoji(guild, 'mod.dm_title');
    const sanctionIcon = getTextEmoji(guild, 'mod.sanction');
    const durationIcon = getTextEmoji(guild, 'mod.duration');
    const reasonIcon = getTextEmoji(guild, 'mod.reason');
    const rejoinIcon = getTextEmoji(guild, 'mod.rejoin');
    const linkIcon = getTextEmoji(guild, 'mod.link');
    const warnIcon = getTextEmoji(guild, 'mod.warn');
    const lockIcon = getTextEmoji(guild, 'mod.lock');

    const dmEmbed = new EmbedBuilder()
        .setColor(color)
        .setTitle(`${dmIcon} Notificación de Moderación — ${guild.name}`)
        .setDescription(`Has recibido una sanción en el servidor **${guild.name}**.`)
        .addFields({ name: `${sanctionIcon} Sanción recibida`, value: sanction, inline: true });

    if (duration) {
        dmEmbed.addFields({ name: `${durationIcon} Duración`, value: duration, inline: true });
    }

    dmEmbed.addFields({ name: `${reasonIcon} Razón`, value: reason, inline: false });

    const buttons = [];

    if (appealUrl) {
        dmEmbed.addFields({
            name: `${linkIcon} Formulario de Apelación`,
            value: `Si consideras que fue un error, puedes enviar tu apelación aquí:\n${appealUrl}`,
            inline: false,
        });

        buttons.push(
            new ButtonBuilder()
                .setLabel('Apelar Baneo')
                .setStyle(ButtonStyle.Link)
                .setURL(appealUrl)
                .setEmoji(getButtonEmoji(guild, 'mod.appeal'))
        );
    }

    if (rejoinInviteUrl) {
        dmEmbed.addFields({
            name: `${rejoinIcon} Regreso a ${guild.name}`,
            value:
                `Si tu apelación es aceptada, podrás regresar a **${guild.name}** mediante este enlace:\n${rejoinInviteUrl}\n\n` +
                `${warnIcon} **Aviso:** Deberás estar pendiente y revisar este enlace constantemente para comprobar si tu apelación ha sido aceptada y puedes regresar a la comunidad.\n\n` +
                `${lockIcon} **Importante:** Solo podrás regresar cuando tu apelación haya sido aprobada y tu sanción haya sido levantada.`,
            inline: false,
        });

        buttons.push(
            new ButtonBuilder()
                .setLabel(`Enlace a ${guild.name}`.slice(0, 80))
                .setStyle(ButtonStyle.Link)
                .setURL(rejoinInviteUrl)
                .setEmoji(getButtonEmoji(guild, 'mod.link'))
        );
    }

    const components = [];
    if (buttons.length > 0) {
        components.push(new ActionRowBuilder().addComponents(...buttons));
    }

    const guildIcon = guild.iconURL();
    if (guildIcon) {
        dmEmbed.setThumbnail(guildIcon);
    }

    dmEmbed
        .setFooter({ text: `ID del servidor: ${guild.id}` })
        .setTimestamp();

    try {
        const sentMessage = await targetUser.send({ embeds: [dmEmbed], components });

        if (saveBanRecord && sentMessage) {
            saveBanDmRecord(guild.id, targetUser.id, {
                channelId: sentMessage.channelId,
                messageId: sentMessage.id,
                reason,
            });
        }

        return true;
    } catch {
        return false;
    }
}

async function notifyUserUnbanned(client, guild, user, reason = 'Apelación aceptada / Sanción levantada') {
    if (!guild || !user || user.bot) {
        return { skipped: true, editedOriginal: false, sentFreshDm: false };
    }

    const dedupKey = `${guild.id}:${user.id}`;
    if (recentUnbanSet.has(dedupKey)) {
        return { skipped: true, editedOriginal: false, sentFreshDm: false };
    }

    recentUnbanSet.add(dedupKey);
    setTimeout(() => {
        recentUnbanSet.delete(dedupKey);
    }, 6000);

    const rejoinInviteUrl = getRejoinInviteUrl(guild.id);
    const banDmRecord = consumeBanDmRecord(guild.id, user.id);

    const inviteButtons = [];
    if (rejoinInviteUrl) {
        inviteButtons.push(
            new ButtonBuilder()
                .setLabel(`Regresar a ${guild.name}`.slice(0, 80))
                .setStyle(ButtonStyle.Link)
                .setURL(rejoinInviteUrl)
                .setEmoji(getButtonEmoji(guild, 'mod.link'))
        );
    }

    const components = inviteButtons.length > 0
        ? [new ActionRowBuilder().addComponents(...inviteButtons)]
        : [];

    const sanctionIcon = getTextEmoji(guild, 'mod.sanction');
    const okIcon = getTextEmoji(guild, 'sec.success');
    const reasonIcon = getTextEmoji(guild, 'mod.reason');

    const unbanEmbed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle(`🟢 Apelación Aceptada — Baneo Levantado en ${guild.name}`)
        .setDescription(
            `¡Buenas noticias! Tu apelación en **${guild.name}** ha sido **aceptada** y tu sanción fue levantada.\n\n` +
            (rejoinInviteUrl
                ? `Ya puedes regresar a la comunidad usando este enlace de invitación:\n${rejoinInviteUrl}`
                : 'Ya puedes volver a ingresar al servidor.')
        )
        .addFields(
            { name: `${sanctionIcon} Estado`, value: `${okIcon} Desbaneado / Sanción levantada`, inline: true },
            { name: `${reasonIcon} Motivo`, value: reason, inline: false }
        )
        .setFooter({ text: `ID del servidor: ${guild.id}` })
        .setTimestamp();

    const guildIcon = guild.iconURL();
    if (guildIcon) {
        unbanEmbed.setThumbnail(guildIcon);
    }

    let editedOriginal = false;
    if (banDmRecord && banDmRecord.channelId && banDmRecord.messageId) {
        try {
            const dmChannel = await client.channels.fetch(banDmRecord.channelId).catch(() => null);
            if (dmChannel) {
                const originalMsg = await dmChannel.messages.fetch(banDmRecord.messageId).catch(() => null);
                if (originalMsg) {
                    await originalMsg.edit({
                        embeds: [unbanEmbed],
                        components,
                    });
                    editedOriginal = true;
                }
            }
        } catch {
            // El usuario pudo haber cerrado o borrado el DM
        }
    }

    let sentFreshDm = false;
    try {
        await user.send({
            embeds: [unbanEmbed],
            components,
        });
        sentFreshDm = true;
    } catch {
        // Discord no permite nuevo DM si no comparte ningún servidor o tiene DMs cerrados
    }

    return { skipped: false, editedOriginal, sentFreshDm };
}

async function sendSanctionNotice({ interaction, embed }) {
    const sanctionsChannelId = getSanctionsChannel(interaction.guildId);
    let targetChannel = interaction.channel;

    if (sanctionsChannelId) {
        const fetchedChannel = await interaction.guild.channels.fetch(sanctionsChannelId).catch(() => null);
        if (fetchedChannel && fetchedChannel.isTextBased()) {
            targetChannel = fetchedChannel;
        }
    }

    if (!targetChannel || !targetChannel.isTextBased()) {
        return false;
    }

    const botMember = interaction.guild.members.me;
    const permissions = targetChannel.permissionsFor(botMember);

    if (
        !permissions ||
        !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    ) {
        return false;
    }

    try {
        await targetChannel.send({ embeds: [embed] });
        return true;
    } catch (error) {
        console.error(`⚠️ No se pudo enviar el aviso de sanción al canal ${targetChannel.id}:`, error.message);
        return false;
    }
}

async function sendCurrentChannelNotice({ interaction, embed, targetChannel = null }) {
    const channel = targetChannel || interaction.channel;

    if (!channel || !channel.isTextBased()) {
        return false;
    }

    const sanctionsChannelId = getSanctionsChannel(interaction.guildId);
    if (sanctionsChannelId && channel.id === sanctionsChannelId) {
        return false;
    }

    const botMember = interaction.guild.members.me;
    const permissions = channel.permissionsFor(botMember);

    if (
        !permissions ||
        !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    ) {
        return false;
    }

    try {
        await channel.send({ embeds: [embed] });
        return true;
    } catch (error) {
        console.error(`⚠️ No se pudo enviar el aviso al canal ${channel.id}:`, error.message);
        return false;
    }
}

async function sendModLog({ interaction, embed, skipIfSameChannel = false }) {
    const logChannelId = getLogChannel(interaction.guildId);

    if (!logChannelId) {
        return false;
    }

    if (skipIfSameChannel && logChannelId === interaction.channelId) {
        return false;
    }

    try {
        const logChannel = await interaction.guild.channels.fetch(logChannelId);
        if (!logChannel || !logChannel.isTextBased()) return false;

        const botMember = interaction.guild.members.me;
        const permissions = logChannel.permissionsFor(botMember);

        if (
            !permissions ||
            !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
        ) {
            return false;
        }

        await logChannel.send({ embeds: [embed] });
        return true;
    } catch (error) {
        console.error(`⚠️ No se pudo enviar el log al canal ${logChannelId}:`, error.message);
        return false;
    }
}

module.exports = {
    parseDuration,
    truncateAuditReason,
    hasCommandPermission,
    validateModerationTarget,
    createSimpleSanctionEmbed,
    sendPunishmentDM,
    notifyUserUnbanned,
    sendSanctionNotice,
    sendCurrentChannelNotice,
    sendModLog,
};