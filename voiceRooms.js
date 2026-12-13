const fs = require('node:fs');
const path = require('node:path');
const {
    EmbedBuilder,
    PermissionFlagsBits,
    ChannelType,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    UserSelectMenuBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
} = require('discord.js');
const { getTextEmoji, getButtonEmoji } = require('./customEmojis');

const dataDir = path.join(__dirname, '..', 'data');
const voiceRoomsFile = path.join(dataDir, 'voice-rooms.json');

const DEFAULT_GENERAL_PANEL_CHANNEL_ID = '1580641553763008706';

let voiceCache = null;

const VOICE_THEMES = {
    charla: { key: 'charla', label: 'Charla', emoji: '💬', emojiKey: 'vr.theme_charla' },
    gaming: { key: 'gaming', label: 'Gaming', emoji: '🎮', emojiKey: 'vr.theme_gaming' },
    estudio: { key: 'estudio', label: 'Estudio', emoji: '📚', emojiKey: 'vr.theme_estudio' },
    musica: { key: 'musica', label: 'Música', emoji: '🎵', emojiKey: 'vr.theme_musica' },
    cine: { key: 'cine', label: 'Cine / Streams', emoji: '🎬', emojiKey: 'vr.theme_cine' },
};

function ensureVoiceFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(voiceRoomsFile)) {
        writeJsonAtomic(voiceRoomsFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadVoiceRooms() {
    ensureVoiceFile();
    if (!voiceCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(voiceRoomsFile, 'utf8'));
            voiceCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/voice-rooms.json:', error);
            voiceCache = { guilds: {} };
        }
    }
    return voiceCache;
}

function getGuildVoiceStore(guildId) {
    const db = loadVoiceRooms();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            config: {
                enabled: false,
                creatorChannelId: null,
                panelChannelId: null,
                categoryId: null,
                defaultLimit: 0,
                fullRoomMinUsers: 5,
                fullRoomBonusMultiplier: 1.25,
            },
            activeRooms: {},
        };
        writeJsonAtomic(voiceRoomsFile, db);
    }

    const store = db.guilds[guildId];
    store.config = {
        enabled: false,
        creatorChannelId: null,
        panelChannelId: null,
        categoryId: null,
        defaultLimit: 0,
        fullRoomMinUsers: 5,
        fullRoomBonusMultiplier: 1.25,
        ...(store.config || {}),
    };
    store.activeRooms = store.activeRooms && typeof store.activeRooms === 'object'
        ? store.activeRooms
        : {};

    return store;
}

function saveVoiceRoomsStore() {
    if (!voiceCache) return;
    writeJsonAtomic(voiceRoomsFile, voiceCache);
}

async function ensureOwnerPermissions(channel, ownerId) {
    if (!channel || !ownerId) return true;

    try {
        await channel.permissionOverwrites.edit(
            ownerId,
            {
                ViewChannel: true,
                Connect: true,
                Speak: true,
                Stream: true,
                SendMessages: true,
                UseVAD: true,
            },
            { reason: '[Salas Temporales] Permisos explícitos para el dueño de la sala' }
        );

        const botMember = channel.guild?.members?.me;
        if (botMember && !botMember.permissions.has(PermissionFlagsBits.Administrator)) {
            await channel.permissionOverwrites.edit(
                botMember.id,
                {
                    ViewChannel: true,
                    Connect: true,
                    ManageChannels: true,
                    MoveMembers: true,
                    SendMessages: true,
                },
                { reason: '[Salas Temporales] Mantener acceso del bot a la sala' }
            ).catch(() => null);
        }

        return true;
    } catch (error) {
        console.error('⚠️ No se pudieron asignar permisos al dueño de la sala:', error.message);
        return false;
    }
}

function buildVoiceRoomPanelPayload(room, channel) {
    const guildRef = channel?.guild || room.guildId;
    const themeMeta = VOICE_THEMES[room.theme] || VOICE_THEMES.charla;
    const limitText = channel && channel.userLimit > 0 ? `${channel.userLimit} personas` : 'Ilimitado';

    const titleIcon = getTextEmoji(guildRef, 'vr.panel_title');
    const bonusIcon = getTextEmoji(guildRef, 'vr.bonus');
    const ownerIcon = getTextEmoji(guildRef, 'vr.owner');
    const themeIcon = getTextEmoji(guildRef, 'vr.theme');
    const themeValueIcon = getTextEmoji(guildRef, themeMeta.emojiKey);
    const stateIcon = getTextEmoji(guildRef, 'vr.lock_state');
    const openDot = getTextEmoji(guildRef, 'vr.open_dot');
    const closedDot = getTextEmoji(guildRef, 'vr.closed_dot');
    const limitIcon = getTextEmoji(guildRef, 'vr.limit');

    const embed = new EmbedBuilder()
        .setColor(room.locked ? 0xed4245 : 0x5865f2)
        .setTitle(`${titleIcon} Panel de Sala Temporal — Nébula Eterna`)
        .setDescription(
            `Esta sala privada se **eliminará automáticamente** cuando todos salgan.\n` +
            `${bonusIcon} **Bonus de Sala Llena:** Con **5+ usuarios activos** (sin ensordecerse), todos ganan **+25 % XP** en esta sala.`
        )
        .addFields(
            { name: `${ownerIcon} Dueño`, value: `<@${room.ownerId}>`, inline: true },
            { name: `${themeIcon} Temática`, value: `${themeValueIcon} ${themeMeta.label}`, inline: true },
            { name: `${stateIcon} Estado`, value: room.locked ? `${closedDot} Cerrada` : `${openDot} Abierta`, inline: true },
            { name: `${limitIcon} Límite`, value: `\`${limitText}\``, inline: true }
        )
        .setFooter({ text: 'Solo el dueño de la sala (o Admins) puede usar estos controles.' })
        .setTimestamp();

    const buttonsRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('vr_toggle_lock')
            .setLabel(room.locked ? 'Abrir Sala' : 'Cerrar Sala')
            .setEmoji(getButtonEmoji(guildRef, room.locked ? 'vr.btn_unlock' : 'vr.btn_lock'))
            .setStyle(room.locked ? ButtonStyle.Success : ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('vr_rename')
            .setLabel('Renombrar')
            .setEmoji(getButtonEmoji(guildRef, 'vr.btn_rename'))
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('vr_limit')
            .setLabel('Límite')
            .setEmoji(getButtonEmoji(guildRef, 'vr.limit'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('vr_kick')
            .setLabel('Expulsar')
            .setEmoji(getButtonEmoji(guildRef, 'vr.btn_kick'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('vr_permit')
            .setLabel('Permitir')
            .setEmoji(getButtonEmoji(guildRef, 'vr.btn_permit'))
            .setStyle(ButtonStyle.Secondary)
    );

    const themeMenu = new StringSelectMenuBuilder()
        .setCustomId('vr_theme')
        .setPlaceholder('Elige la temática de tu sala...')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
            Object.values(VOICE_THEMES).map((t) => ({
                label: t.label,
                value: t.key,
                emoji: getButtonEmoji(guildRef, t.emojiKey),
                default: t.key === themeMeta.key,
            }))
        );

    const themeRow = new ActionRowBuilder().addComponents(themeMenu);

    return { embeds: [embed], components: [buttonsRow, themeRow] };
}

function buildGeneralVoicePanelPayload(guild) {
    const store = getGuildVoiceStore(guild.id);
    const minUsers = Math.max(2, Number(store.config.fullRoomMinUsers) || 5);
    const creatorMention = store.config.creatorChannelId ? `<#${store.config.creatorChannelId}>` : 'el canal creador';

    const titleIcon = getTextEmoji(guild, 'vr.general_title');
    const bonusIcon = getTextEmoji(guild, 'vr.bonus');
    const toggleIcon = getTextEmoji(guild, 'vr.btn_toggle');
    const renameIcon = getTextEmoji(guild, 'vr.btn_rename');
    const limitIcon = getTextEmoji(guild, 'vr.limit');
    const kickIcon = getTextEmoji(guild, 'vr.btn_kick');
    const permitIcon = getTextEmoji(guild, 'vr.btn_permit');

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${titleIcon} Panel General de Salas Temporales — Nébula Eterna`)
        .setDescription(
            `Conéctate a ${creatorMention} para crear tu propia sala de voz privada y configúrala desde aquí.\n\n` +
            `**Control Inteligente:** Cada botón detecta automáticamente **la sala donde estás conectado** y aplica los cambios **únicamente a tu sala** (sin afectar a las demás).\n` +
            `${bonusIcon} **Bonus de Sala Llena:** Con **${minUsers}+ usuarios activos** (sin ensordecerse), todos ganan **+25 % XP**.`
        )
        .addFields(
            { name: `${toggleIcon} Abrir / Cerrar`, value: 'Bloquea o abre la entrada a tu sala', inline: true },
            { name: `${renameIcon} Renombrar / ${limitIcon} Límite`, value: 'Cambia el nombre o máximo de personas', inline: true },
            { name: `${kickIcon} Expulsar / ${permitIcon} Permitir`, value: 'Gestiona quién puede entrar a tu sala', inline: true }
        )
        .setFooter({ text: 'Solo afecta la sala donde estás conectado • Exclusivo para el dueño o Admins' })
        .setTimestamp();

    const buttonsRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('vr_gen_toggle_lock')
            .setLabel('Abrir / Cerrar')
            .setEmoji(getButtonEmoji(guild, 'vr.btn_toggle'))
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('vr_gen_rename')
            .setLabel('Renombrar')
            .setEmoji(getButtonEmoji(guild, 'vr.btn_rename'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('vr_gen_limit')
            .setLabel('Límite')
            .setEmoji(getButtonEmoji(guild, 'vr.limit'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('vr_gen_kick')
            .setLabel('Expulsar')
            .setEmoji(getButtonEmoji(guild, 'vr.btn_kick'))
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('vr_gen_permit')
            .setLabel('Permitir')
            .setEmoji(getButtonEmoji(guild, 'vr.btn_permit'))
            .setStyle(ButtonStyle.Success)
    );

    const themeMenu = new StringSelectMenuBuilder()
        .setCustomId('vr_gen_theme')
        .setPlaceholder('Cambia la temática de tu sala...')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
            Object.values(VOICE_THEMES).map((t) => ({
                label: t.label,
                value: t.key,
                emoji: getButtonEmoji(guild, t.emojiKey),
            }))
        );

    const themeRow = new ActionRowBuilder().addComponents(themeMenu);

    return { embeds: [embed], components: [buttonsRow, themeRow] };
}

async function syncRoomInternalPanel(room, channel) {
    if (!room || !room.panelMessageId || !channel) return;
    const panelMsg = await channel.messages.fetch(room.panelMessageId).catch(() => null);
    if (!panelMsg) return;

    const updatedPayload = buildVoiceRoomPanelPayload(room, channel);
    await panelMsg.edit({
        embeds: updatedPayload.embeds,
        components: updatedPayload.components,
    }).catch(() => null);
}

async function handleVoiceStateUpdate(oldState, newState) {
    const guild = newState.guild || oldState.guild;
    if (!guild) return;

    const store = getGuildVoiceStore(guild.id);

    if (oldState.channelId && oldState.channelId !== newState.channelId) {
        const leftRoom = store.activeRooms[oldState.channelId];
        if (leftRoom && oldState.channel) {
            const remainingHumans = oldState.channel.members.filter((m) => !m.user.bot);

            if (remainingHumans.size === 0) {
                delete store.activeRooms[oldState.channelId];
                saveVoiceRoomsStore();
                await oldState.channel.delete('[Salas Temporales] Sala vacía').catch(() => null);
            } else if (leftRoom.ownerId === oldState.member?.id) {
                const previousOwnerId = leftRoom.ownerId;
                const newOwner = remainingHumans.first();
                if (newOwner) {
                    leftRoom.ownerId = newOwner.id;
                    saveVoiceRoomsStore();

                    await oldState.channel.permissionOverwrites
                        .delete(previousOwnerId, '[Salas Temporales] Traspaso de dueño')
                        .catch(() => null);
                    await ensureOwnerPermissions(oldState.channel, newOwner.id);
                    await syncRoomInternalPanel(leftRoom, oldState.channel);

                    const ownerIcon = getTextEmoji(guild, 'vr.owner');
                    await oldState.channel
                        .send({ content: `${ownerIcon} <@${newOwner.id}> es ahora el nuevo dueño de esta sala temporal.` })
                        .catch(() => null);
                }
            }
        }
    }

    if (
        store.config.enabled &&
        store.config.creatorChannelId &&
        newState.channelId === store.config.creatorChannelId &&
        oldState.channelId !== newState.channelId
    ) {
        const member = newState.member;
        if (!member || member.user.bot) return;

        const botMember = guild.members.me;
        if (
            !botMember ||
            !botMember.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers])
        ) {
            return;
        }

        const parentCategory = store.config.categoryId || newState.channel?.parentId || null;
        const cleanUser = member.displayName.replace(/[^\p{L}\p{N}_ -]/gu, '').trim().slice(0, 18) || member.user.username.slice(0, 18);
        const roomName = `🎄Sala de ${cleanUser}`;

        const createdChannel = await guild.channels
            .create({
                name: roomName,
                type: ChannelType.GuildVoice,
                parent: parentCategory,
                userLimit: Number(store.config.defaultLimit) || 0,
                reason: `[Salas Temporales] Sala creada por ${member.user.tag}`,
            })
            .catch(() => null);

        if (!createdChannel) return;

        await ensureOwnerPermissions(createdChannel, member.id);

        const roomData = {
            channelId: createdChannel.id,
            guildId: guild.id,
            ownerId: member.id,
            panelMessageId: null,
            theme: 'charla',
            locked: false,
            createdAt: Date.now(),
        };

        store.activeRooms[createdChannel.id] = roomData;
        saveVoiceRoomsStore();

        await member.voice.setChannel(createdChannel).catch(async () => {
            delete store.activeRooms[createdChannel.id];
            saveVoiceRoomsStore();
            await createdChannel.delete('[Salas Temporales] Usuario desconectado antes de mover').catch(() => null);
        });

        if (store.activeRooms[createdChannel.id]) {
            const payload = buildVoiceRoomPanelPayload(roomData, createdChannel);
            const titleIcon = getTextEmoji(guild, 'vr.panel_title');
            const fallbackPanelId = guild.channels.cache.has(DEFAULT_GENERAL_PANEL_CHANNEL_ID)
                ? DEFAULT_GENERAL_PANEL_CHANNEL_ID
                : null;
            const panelChannelId = store.config.panelChannelId || fallbackPanelId;

            const topContent = panelChannelId
                ? `${titleIcon} <@${member.id}> sala de voz creada correctamente. Para configurar tu sala, ve a <#${panelChannelId}> o usa **este mismo panel** de abajo.`
                : `${titleIcon} <@${member.id}> sala de voz creada correctamente. Puedes configurar tu sala usando **este mismo panel** de abajo.`;

            const panelMsg = await createdChannel
                .send({
                    content: topContent,
                    embeds: payload.embeds,
                    components: payload.components,
                    allowedMentions: { users: [member.id] },
                })
                .catch(() => null);

            if (panelMsg) {
                roomData.panelMessageId = panelMsg.id;
                saveVoiceRoomsStore();
            }
        }
    }
}

async function cleanupOrphanedVoiceRooms(readyClient) {
    const db = loadVoiceRooms();
    let changed = false;

    for (const [guildId, store] of Object.entries(db.guilds)) {
        if (!store || !store.activeRooms) continue;
        const guild = await readyClient.guilds.fetch(guildId).catch(() => null);
        if (!guild) continue;

        for (const channelId of Object.keys(store.activeRooms)) {
            const channel = await guild.channels.fetch(channelId).catch(() => null);
            if (!channel) {
                delete store.activeRooms[channelId];
                changed = true;
                continue;
            }

            const humanCount = channel.members.filter((m) => !m.user.bot).size;
            if (humanCount === 0) {
                delete store.activeRooms[channelId];
                changed = true;
                await channel.delete('[Salas Temporales] Limpieza de sala vacía tras reinicio').catch(() => null);
            }
        }
    }

    if (changed) {
        writeJsonAtomic(voiceRoomsFile, db);
    }
}

function getTempRoomXpContext(guildId, channel) {
    if (!channel) return null;
    const store = getGuildVoiceStore(guildId);
    const room = store.activeRooms[channel.id];
    if (!room) return null;

    const minUsers = Math.max(2, Number(store.config.fullRoomMinUsers) || 5);
    const bonusMult = Math.max(1, Number(store.config.fullRoomBonusMultiplier) || 1.25);

    const activeHumans = channel.members.filter(
        (m) => !m.user.bot && !m.voice.selfDeaf && !m.voice.serverDeaf
    ).size;

    return {
        isTempRoom: true,
        theme: room.theme || 'charla',
        fullRoomActive: activeHumans >= minUsers,
        multiplier: activeHumans >= minUsers ? bonusMult : 1,
    };
}

async function replyGeneralPanelError(interaction, message, isThemeSelect = false) {
    if (isThemeSelect) {
        await interaction.update(buildGeneralVoicePanelPayload(interaction.guild)).catch(() => null);
        return interaction.followUp({
            content: message,
            flags: MessageFlags.Ephemeral,
        });
    }

    return interaction.reply({
        content: message,
        flags: MessageFlags.Ephemeral,
    });
}

async function resolveTargetRoom(interaction, store) {
    const id = interaction.customId || '';
    const isGeneralControl = id.startsWith('vr_gen_');
    const isThemeGeneral = id === 'vr_gen_theme';

    let targetChannel = null;

    if (isGeneralControl) {
        const member = interaction.member || await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        targetChannel = member?.voice?.channel || null;

        if (!targetChannel) {
            await replyGeneralPanelError(
                interaction,
                '❌ Debes estar conectado dentro de tu sala de voz temporal para usar este panel.',
                isThemeGeneral
            );
            return null;
        }
    } else {
        const parts = id.split(':');
        const targetChannelId = parts[1] || interaction.channelId;
        targetChannel = targetChannelId === interaction.channelId
            ? interaction.channel
            : await interaction.guild.channels.fetch(targetChannelId).catch(() => null);
    }

    const room = targetChannel ? store.activeRooms[targetChannel.id] : null;

    if (!room || !targetChannel) {
        const msg = isGeneralControl
            ? `❌ El canal <#${targetChannel?.id || 'desconocido'}> no es una sala de voz temporal activa.`
            : '❌ Esta acción solo funciona para una sala de voz temporal activa.';
        await replyGeneralPanelError(interaction, msg, isThemeGeneral);
        return null;
    }

    const isOwner = room.ownerId === interaction.user.id;
    const isAdmin = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));

    if (!isOwner && !isAdmin) {
        await replyGeneralPanelError(
            interaction,
            `❌ Solo el dueño de esta sala (<@${room.ownerId}>) o un Administrador puede usar estos controles.`,
            isThemeGeneral
        );
        return null;
    }

    return { room, targetChannel, isGeneralControl };
}

async function handleVoiceRoomInteraction(interaction) {
    if (!interaction.guild) return;

    const store = getGuildVoiceStore(interaction.guildId);
    const id = interaction.customId || '';

    const resolved = await resolveTargetRoom(interaction, store);
    if (!resolved) return;

    const { room, targetChannel, isGeneralControl } = resolved;

    if (interaction.isStringSelectMenu() && (id === 'vr_theme' || id === 'vr_gen_theme')) {
        const selectedTheme = interaction.values[0];
        if (!VOICE_THEMES[selectedTheme]) return;

        await interaction.deferUpdate();

        room.theme = selectedTheme;
        saveVoiceRoomsStore();

        const themeMeta = VOICE_THEMES[selectedTheme];
        const themeIcon = getTextEmoji(interaction.guild, 'vr.theme');
        const themeValueIcon = getTextEmoji(interaction.guild, themeMeta.emojiKey);

        if (isGeneralControl) {
            await syncRoomInternalPanel(room, targetChannel);
            await interaction.editReply(buildGeneralVoicePanelPayload(interaction.guild));
            return interaction.followUp({
                content: `${themeIcon} Temática de <#${targetChannel.id}> cambiada a **${themeValueIcon} ${themeMeta.label}**.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const updatedPayload = buildVoiceRoomPanelPayload(room, targetChannel);
        return interaction.editReply(updatedPayload);
    }

    if (interaction.isUserSelectMenu() && id.startsWith('vr_kick_select')) {
        const targetId = interaction.values[0];
        if (targetId === room.ownerId) {
            return interaction.reply({
                content: '❌ No puedes expulsarte a ti mismo.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferUpdate();

        const targetMember = await interaction.guild.members.fetch(targetId).catch(() => null);
        await targetChannel.permissionOverwrites.edit(targetId, {
            Connect: false,
            ViewChannel: false,
        }).catch(() => null);

        if (targetMember && targetMember.voice?.channelId === targetChannel.id) {
            await targetMember.voice.disconnect('[Salas Temporales] Expulsado por el dueño de la sala').catch(() => null);
        }

        const kickIcon = getTextEmoji(interaction.guild, 'vr.btn_kick');
        return interaction.editReply({
            content: `${kickIcon} <@${targetId}> fue expulsado y bloqueado de <#${targetChannel.id}>.`,
            components: [],
        });
    }

    if (interaction.isUserSelectMenu() && id.startsWith('vr_permit_select')) {
        const targetId = interaction.values[0];

        await interaction.deferUpdate();

        await targetChannel.permissionOverwrites.edit(targetId, {
            Connect: true,
            ViewChannel: true,
            Speak: true,
        }).catch(() => null);

        const permitIcon = getTextEmoji(interaction.guild, 'vr.btn_permit');
        return interaction.editReply({
            content: `${permitIcon} <@${targetId}> ahora tiene permiso para entrar a <#${targetChannel.id}>.`,
            components: [],
        });
    }

    if (interaction.isModalSubmit() && id.startsWith('vr_rename_modal')) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const newNameRaw = interaction.fields.getTextInputValue('vr_new_name').trim();
        const themeMeta = VOICE_THEMES[room.theme] || VOICE_THEMES.charla;
        const formattedName = `${themeMeta.emoji}┆${newNameRaw}`.slice(0, 95);

        const renamePromise = targetChannel
            .setName(formattedName)
            .then(() => 'ok')
            .catch(() => 'error');

        const outcome = await Promise.race([
            renamePromise,
            new Promise((resolve) => setTimeout(() => resolve('ratelimit'), 2500)),
        ]);

        if (outcome === 'ratelimit') {
            return interaction.editReply({
                content: `⏳ Discord limita los cambios de nombre a 2 veces cada 10 minutos. El nombre **${formattedName}** se aplicará automáticamente en <#${targetChannel.id}> en cuanto pase la espera.`,
            });
        }

        if (outcome === 'error') {
            return interaction.editReply({
                content: '❌ No pude renombrar la sala. Verifica mis permisos de `Gestionar Canales`.',
            });
        }

        const renameIcon = getTextEmoji(interaction.guild, 'vr.btn_rename');
        return interaction.editReply({
            content: `${renameIcon} Nombre de <#${targetChannel.id}> actualizado a **${formattedName}**.`,
        });
    }

    if (interaction.isModalSubmit() && id.startsWith('vr_limit_modal')) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const rawNum = interaction.fields.getTextInputValue('vr_new_limit').trim();
        const parsedLimit = Number.parseInt(rawNum, 10);

        if (!Number.isFinite(parsedLimit) || parsedLimit < 0 || parsedLimit > 99) {
            return interaction.editReply({
                content: '❌ Ingresa un número válido entre `0` (ilimitado) y `99`.',
            });
        }

        await targetChannel.setUserLimit(parsedLimit).catch(() => null);
        await syncRoomInternalPanel(room, targetChannel);

        const limitIcon = getTextEmoji(interaction.guild, 'vr.limit');
        return interaction.editReply({
            content: parsedLimit === 0
                ? `${limitIcon} Límite de <#${targetChannel.id}> cambiado a **ilimitado**.`
                : `${limitIcon} Límite de <#${targetChannel.id}> cambiado a **${parsedLimit} personas**.`,
        });
    }

    if (!interaction.isButton()) return;

    if (id === 'vr_toggle_lock' || id === 'vr_gen_toggle_lock') {
        if (isGeneralControl) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        } else {
            await interaction.deferUpdate();
        }

        const everyone = interaction.guild.roles.everyone;
        const nextLocked = !room.locked;

        const ownerOk = await ensureOwnerPermissions(targetChannel, room.ownerId);
        let permError = null;

        await targetChannel.permissionOverwrites.edit(
            everyone,
            { Connect: nextLocked ? false : null },
            { reason: `[Salas Temporales] ${nextLocked ? 'Cerrada' : 'Abierta'} por ${interaction.user.tag}` }
        ).catch((err) => {
            permError = err;
        });

        if (permError || !ownerOk) {
            const errMsg = '❌ No tengo permisos suficientes (`Gestionar Roles` / `Gestionar Canales` o `Administrador`) para cambiar el bloqueo de esta sala.';
            if (isGeneralControl) {
                return interaction.editReply({ content: errMsg });
            }
            return interaction.followUp({ content: errMsg, flags: MessageFlags.Ephemeral });
        }

        room.locked = nextLocked;
        saveVoiceRoomsStore();

        if (isGeneralControl) {
            await syncRoomInternalPanel(room, targetChannel);
            const lockIcon = getTextEmoji(interaction.guild, 'vr.btn_lock');
            const unlockIcon = getTextEmoji(interaction.guild, 'vr.btn_unlock');
            return interaction.editReply({
                content: room.locked
                    ? `${lockIcon} Tu sala <#${targetChannel.id}> ahora está **Cerrada** (solo tú y quienes permitas pueden entrar).`
                    : `${unlockIcon} Tu sala <#${targetChannel.id}> ahora está **Abierta**.`,
            });
        }

        const updatedPayload = buildVoiceRoomPanelPayload(room, targetChannel);
        return interaction.editReply(updatedPayload);
    }

    if (id === 'vr_rename' || id === 'vr_gen_rename') {
        const modal = new ModalBuilder()
            .setCustomId(`vr_rename_modal:${targetChannel.id}`)
            .setTitle('Renombrar Sala Temporal');

        const input = new TextInputBuilder()
            .setCustomId('vr_new_name')
            .setLabel('Nuevo nombre para tu sala')
            .setPlaceholder('Ej: Rankeds / Chill / Estudio')
            .setStyle(TextInputStyle.Short)
            .setMinLength(2)
            .setMaxLength(40)
            .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
    }

    if (id === 'vr_limit' || id === 'vr_gen_limit') {
        const modal = new ModalBuilder()
            .setCustomId(`vr_limit_modal:${targetChannel.id}`)
            .setTitle('Límite de Usuarios');

        const input = new TextInputBuilder()
            .setCustomId('vr_new_limit')
            .setLabel('Máximo de personas (0 = ilimitado, máx 99)')
            .setPlaceholder('Ej: 5')
            .setStyle(TextInputStyle.Short)
            .setMinLength(1)
            .setMaxLength(2)
            .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
    }

    if (id === 'vr_kick' || id === 'vr_gen_kick') {
        const picker = new UserSelectMenuBuilder()
            .setCustomId(`vr_kick_select:${targetChannel.id}`)
            .setPlaceholder('Elige al usuario que deseas expulsar y bloquear...')
            .setMinValues(1)
            .setMaxValues(1);

        const kickIcon = getTextEmoji(interaction.guild, 'vr.btn_kick');
        return interaction.reply({
            content: `${kickIcon} Selecciona el usuario a expulsar de <#${targetChannel.id}>:`,
            components: [new ActionRowBuilder().addComponents(picker)],
            flags: MessageFlags.Ephemeral,
        });
    }

    if (id === 'vr_permit' || id === 'vr_gen_permit') {
        const picker = new UserSelectMenuBuilder()
            .setCustomId(`vr_permit_select:${targetChannel.id}`)
            .setPlaceholder('Elige al usuario al que deseas dar acceso...')
            .setMinValues(1)
            .setMaxValues(1);

        const permitIcon = getTextEmoji(interaction.guild, 'vr.btn_permit');
        return interaction.reply({
            content: `${permitIcon} Selecciona el usuario al que deseas permitir entrar a <#${targetChannel.id}>:`,
            components: [new ActionRowBuilder().addComponents(picker)],
            flags: MessageFlags.Ephemeral,
        });
    }
}

module.exports = {
    VOICE_THEMES,
    loadVoiceRooms,
    getGuildVoiceStore,
    saveVoiceRoomsStore,
    buildVoiceRoomPanelPayload,
    buildGeneralVoicePanelPayload,
    handleVoiceStateUpdate,
    cleanupOrphanedVoiceRooms,
    getTempRoomXpContext,
    handleVoiceRoomInteraction,
};