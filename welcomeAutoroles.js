const fs = require('node:fs');
const path = require('node:path');
const {
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    MessageFlags,
} = require('discord.js');
const { getCustomEmbed } = require('./storage');
const { buildDiscordEmbed } = require('./embeds');
const { getGuildVerificationStore } = require('./verificationStore');
const dataDir = path.join(__dirname, '..', 'data');
const communityConfigFile = path.join(dataDir, 'community-config.json');

let communityCache = null;

function createDefaultCommunityConfig() {
    return {
        welcome: {
            enabled: false,
            channelId: null,
            embedName: null,
            title: '🌌 ¡Bienvenido/a a {server}!',
            description: 'Hola {user}, nos alegra tenerte en **Nébula Eterna**.\nActualmente somos **{memberCount} miembros** en la comunidad.',
            color: 0x5865f2,
            image: null,
            showAvatar: true,
            autoroleId: null,
        },
        goodbye: {
            enabled: false,
            channelId: null,
            title: '🌠 Alguien abandonó Nébula Eterna',
            description: '**{username}** ha salido de **{server}**.\nAhora somos **{memberCount} miembros**.',
            color: 0xed4245,
            image: null,
        },
        autorolePanels: {},
    };
}

function ensureCommunityFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(communityConfigFile)) {
        writeJsonAtomic(communityConfigFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadCommunityConfig() {
    ensureCommunityFile();

    if (!communityCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(communityConfigFile, 'utf8'));
            communityCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/community-config.json:', error);
            communityCache = { guilds: {} };
        }
    }

    return communityCache;
}

function getGuildCommunityConfig(guildId) {
    const db = loadCommunityConfig();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = createDefaultCommunityConfig();
        writeJsonAtomic(communityConfigFile, db);
    }

    const defaults = createDefaultCommunityConfig();
    const current = db.guilds[guildId];

    current.welcome = { ...defaults.welcome, ...(current.welcome || {}) };
    current.goodbye = { ...defaults.goodbye, ...(current.goodbye || {}) };
    current.autorolePanels = current.autorolePanels && typeof current.autorolePanels === 'object'
        ? current.autorolePanels
        : {};

    return current;
}

function saveGuildCommunityConfig(guildId, updated) {
    const db = loadCommunityConfig();
    db.guilds[guildId] = updated;
    writeJsonAtomic(communityConfigFile, db);
    return db.guilds[guildId];
}

function replacePlaceholders(text, member) {
    if (!text) return '';
    return text
        .replace(/\\n/g, '\n')
        .replace(/\{user\}/gi, `<@${member.id}>`)
        .replace(/\{username\}/gi, member.user.username)
        .replace(/\{server\}/gi, member.guild.name)
        .replace(/\{memberCount\}/gi, String(member.guild.memberCount));
}

function buildWelcomeEmbed(member, welcomeConfig) {
    if (welcomeConfig.embedName) {
        const saved = getCustomEmbed(member.guild.id, welcomeConfig.embedName);
        if (saved) {
            const cloned = {
                ...saved,
                title: saved.title ? replacePlaceholders(saved.title, member) : null,
                description: saved.description ? replacePlaceholders(saved.description, member) : null,
                footer: saved.footer ? replacePlaceholders(saved.footer, member) : null,
            };
            const embed = buildDiscordEmbed(cloned);
            if (welcomeConfig.showAvatar && !cloned.thumbnail) {
                embed.setThumbnail(member.user.displayAvatarURL({ size: 256 }));
            }
            return embed;
        }
    }

    const embed = new EmbedBuilder()
        .setColor(welcomeConfig.color ?? 0x5865f2)
        .setTitle(replacePlaceholders(welcomeConfig.title, member) || `¡Bienvenido/a a ${member.guild.name}!`)
        .setDescription(replacePlaceholders(welcomeConfig.description, member) || `¡Hola <@${member.id}>!`)
        .setFooter({ text: `ID: ${member.id} • Nébula Eterna` })
        .setTimestamp();

    if (welcomeConfig.showAvatar) {
        embed.setThumbnail(member.user.displayAvatarURL({ size: 256 }));
    }

    if (welcomeConfig.image) {
        embed.setImage(welcomeConfig.image);
    }

    return embed;
}

function buildGoodbyeEmbed(member, goodbyeConfig) {
    const embed = new EmbedBuilder()
        .setColor(goodbyeConfig.color ?? 0xed4245)
        .setTitle(replacePlaceholders(goodbyeConfig.title, member) || 'Un miembro salió del servidor')
        .setDescription(replacePlaceholders(goodbyeConfig.description, member) || `**${member.user.username}** abandonó el servidor.`)
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
        .setFooter({ text: `Nébula Eterna • Miembros actuales: ${member.guild.memberCount}` })
        .setTimestamp();

    if (goodbyeConfig.image) {
        embed.setImage(goodbyeConfig.image);
    }

    return embed;
}

async function handleGuildMemberAdd(member) {
    if (!member || !member.guild || member.user.bot) return;

    const cfg = getGuildCommunityConfig(member.guild.id);
    const verificationStore = getGuildVerificationStore(member.guild.id);
    const deferAutorole =
        verificationStore.config.enabled &&
        verificationStore.config.verificationRules.deferWelcomeAutorole;
    const botMember = member.guild.members.me;

    // 1. Asignar autorol inicial al entrar si está configurado
    if (!deferAutorole && cfg.welcome.autoroleId && botMember && botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
        const role = await member.guild.roles.fetch(cfg.welcome.autoroleId).catch(() => null);
        if (role && role.position < botMember.roles.highest.position) {
            await member.roles
                .add(role, '[Bienvenida] Rol automático al ingresar al servidor')
                .catch(() => null);
        }
    }

    // 2. Enviar mensaje de bienvenida si está activado
    if (!cfg.welcome.enabled || !cfg.welcome.channelId) return;

    const channel = await member.guild.channels.fetch(cfg.welcome.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const perms = channel.permissionsFor(botMember);
    if (
        !perms ||
        !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    ) {
        return;
    }

    const embed = buildWelcomeEmbed(member, cfg.welcome);
    await channel
        .send({
            content: `<@${member.id}>`,
            embeds: [embed],
            allowedMentions: { users: [member.id] },
        })
        .catch(() => null);
}

async function handleGuildMemberRemove(member) {
    if (!member || !member.guild || member.user.bot) return;

    const cfg = getGuildCommunityConfig(member.guild.id);
    if (!cfg.goodbye.enabled || !cfg.goodbye.channelId) return;

    const channel = await member.guild.channels.fetch(cfg.goodbye.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const botMember = member.guild.members.me;
    const perms = channel.permissionsFor(botMember);
    if (
        !perms ||
        !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    ) {
        return;
    }

    const embed = buildGoodbyeEmbed(member, cfg.goodbye);
    await channel.send({ embeds: [embed] }).catch(() => null);
}

function buildAutorolePanelPayload(guild, panel) {
    const embed = new EmbedBuilder()
        .setColor(panel.color ?? 0x5865f2)
        .setTitle(panel.title || `✨ ${panel.name}`)
        .setDescription(panel.description || 'Selecciona los roles que deseas obtener o retirar:')
        .setFooter({ text: 'Nébula Eterna • Haz clic nuevamente para quitarte un rol' })
        .setTimestamp();

    const guildIcon = guild.iconURL();
    if (guildIcon) {
        embed.setThumbnail(guildIcon);
    }

    const items = Array.isArray(panel.items) ? panel.items.slice(0, 25) : [];
    const components = [];

    if (items.length > 0) {
        if (panel.style === 'menu') {
            const menu = new StringSelectMenuBuilder()
                .setCustomId(`ar_menu:${panel.key}`)
                .setPlaceholder('Elige un rol para asignarte o quitarte...')
                .setMinValues(1)
                .setMaxValues(1)
                .addOptions(
                    items.map((item) => {
                        const opt = {
                            label: item.label.slice(0, 100),
                            value: item.roleId,
                        };
                        if (item.emoji) {
                            opt.emoji = item.emoji;
                        }
                        return opt;
                    })
                );

            components.push(new ActionRowBuilder().addComponents(menu));
        } else {
            for (let i = 0; i < items.length; i += 5) {
                const chunk = items.slice(i, i + 5);
                const row = new ActionRowBuilder();

                for (const item of chunk) {
                    const btn = new ButtonBuilder()
                        .setCustomId(`ar_btn:${panel.key}:${item.roleId}`)
                        .setLabel(item.label.slice(0, 80))
                        .setStyle(ButtonStyle.Secondary);

                    if (item.emoji) {
                        btn.setEmoji(item.emoji);
                    }

                    row.addComponents(btn);
                }

                components.push(row);
            }
        }
    }

    return { embeds: [embed], components };
}

async function handleAutoroleInteraction(interaction) {
    if (!interaction.guild || !interaction.member) return;

    let roleId = null;

    if (interaction.isButton() && interaction.customId.startsWith('ar_btn:')) {
        const parts = interaction.customId.split(':');
        roleId = parts[2];
    } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('ar_menu:')) {
        roleId = interaction.values[0];
    } else {
        return;
    }

    if (!roleId) {
        return interaction.reply({
            content: '❌ No se pudo identificar el rol seleccionado.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const botMember = interaction.guild.members.me;
    if (!botMember || !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return interaction.reply({
            content: '❌ No tengo el permiso `Gestionar Roles` para entregar o quitar este rol.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
    if (!role) {
        return interaction.reply({
            content: '❌ Este rol ya no existe en el servidor.',
            flags: MessageFlags.Ephemeral,
        });
    }

    if (role.position >= botMember.roles.highest.position) {
        return interaction.reply({
            content: `❌ Mi rol más alto debe estar por encima de ${role} para poder gestionarlo.`,
            flags: MessageFlags.Ephemeral,
        });
    }

    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (!member) return;

    const alreadyHasRole = member.roles.cache.has(role.id);

    if (alreadyHasRole) {
        await member.roles.remove(role, '[Autorol] Retirado por el usuario').catch(() => null);
        return interaction.reply({
            content: `🗑️ Se te ha **retirado** el rol ${role}.`,
            flags: MessageFlags.Ephemeral,
        });
    }

    await member.roles.add(role, '[Autorol] Asignado por el usuario').catch(() => null);
    return interaction.reply({
        content: `✅ Se te ha **asignado** el rol ${role}.`,
        flags: MessageFlags.Ephemeral,
    });
}

module.exports = {
    loadCommunityConfig,
    getGuildCommunityConfig,
    saveGuildCommunityConfig,
    buildWelcomeEmbed,
    buildGoodbyeEmbed,
    handleGuildMemberAdd,
    handleGuildMemberRemove,
    buildAutorolePanelPayload,
    handleAutoroleInteraction,
};