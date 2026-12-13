const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const { parseEmbedColor, isValidHttpUrl } = require('../utils/embeds');
const { getCustomEmbed } = require('../utils/storage');
const {
    getGuildCommunityConfig,
    saveGuildCommunityConfig,
    buildWelcomeEmbed,
    buildGoodbyeEmbed,
} = require('../utils/welcomeAutoroles');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('bienvenida')
        .setDescription('Configura mensajes de bienvenida, despedida y rol automático de ingreso.')
        .addSubcommand((sub) =>
            sub
                .setName('configurar')
                .setDescription('Configura el mensaje y canal de bienvenida.')
                .addBooleanOption((opt) =>
                    opt.setName('activo').setDescription('Activar o desactivar bienvenidas').setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde se enviarán las bienvenidas')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('embed_guardado').setDescription('Nombre de un Embed de /embed-create (pon "ninguno" para usar texto propio)').setMaxLength(40).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('titulo').setDescription('Título (variables: {user}, {username}, {server}, {memberCount})').setMaxLength(256).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('descripcion').setDescription('Texto (usa \\n para saltos de línea)').setMaxLength(2000).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('color').setDescription('Color (ej: morado, azul, #5865f2)').setMaxLength(20).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('imagen').setDescription('URL de banner/imagen grande (pon "quitar" para borrar)').setMaxLength(500).setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt.setName('mostrar_avatar').setDescription('¿Mostrar la foto de perfil del miembro nuevo?').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('despedida')
                .setDescription('Configura el mensaje y canal cuando un miembro abandona el servidor.')
                .addBooleanOption((opt) =>
                    opt.setName('activo').setDescription('Activar o desactivar despedidas').setRequired(false)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde se enviarán las despedidas')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('titulo').setDescription('Título de despedida').setMaxLength(256).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('descripcion').setDescription('Texto (variables: {username}, {server}, {memberCount})').setMaxLength(2000).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('color').setDescription('Color del Embed').setMaxLength(20).setRequired(false)
                )
                .addStringOption((opt) =>
                    opt.setName('imagen').setDescription('URL de imagen (pon "quitar" para borrar)').setMaxLength(500).setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('autorol-inicio')
                .setDescription('Configura el rol automático que se entrega al entrar al servidor.')
                .addRoleOption((opt) =>
                    opt.setName('rol').setDescription('Rol inicial (déjalo vacío para desactivar)').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('probar').setDescription('Muestra una vista previa privada de cómo lucen tu bienvenida y despedida.')
        )
        .addSubcommand((sub) =>
            sub.setName('ver').setDescription('Muestra la configuración actual de bienvenidas y despedidas.')
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'bienvenida', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/bienvenida`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();
        const cfg = getGuildCommunityConfig(interaction.guildId);

        if (subcommand === 'configurar') {
            const active = interaction.options.getBoolean('activo');
            const channel = interaction.options.getChannel('canal');
            const embedName = interaction.options.getString('embed_guardado');
            const title = interaction.options.getString('titulo');
            const description = interaction.options.getString('descripcion');
            const colorInput = interaction.options.getString('color');
            const image = interaction.options.getString('imagen');
            const showAvatar = interaction.options.getBoolean('mostrar_avatar');

            if (colorInput) {
                const parsedColor = parseEmbedColor(colorInput);
                if (parsedColor === null) {
                    return interaction.reply({ content: '❌ Color inválido.', flags: MessageFlags.Ephemeral });
                }
                cfg.welcome.color = parsedColor;
            }

            if (image !== null) {
                if (image.toLowerCase() === 'quitar') {
                    cfg.welcome.image = null;
                } else if (!isValidHttpUrl(image)) {
                    return interaction.reply({ content: '❌ URL de imagen inválida.', flags: MessageFlags.Ephemeral });
                } else {
                    cfg.welcome.image = image.trim();
                }
            }

            if (embedName !== null) {
                if (embedName.toLowerCase() === 'ninguno') {
                    cfg.welcome.embedName = null;
                } else {
                    const found = getCustomEmbed(interaction.guildId, embedName);
                    if (!found) {
                        return interaction.reply({
                            content: `❌ No existe ningún Embed guardado llamado \`${embedName}\`.`,
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    cfg.welcome.embedName = found.name;
                }
            }

            if (active !== null) cfg.welcome.enabled = active;
            if (channel !== null) cfg.welcome.channelId = channel.id;
            if (title !== null) cfg.welcome.title = title.trim();
            if (description !== null) cfg.welcome.description = description.trim();
            if (showAvatar !== null) cfg.welcome.showAvatar = showAvatar;

            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: '✅ Configuración de **bienvenida** actualizada. Usa `/bienvenida probar` para ver cómo quedó.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'despedida') {
            const active = interaction.options.getBoolean('activo');
            const channel = interaction.options.getChannel('canal');
            const title = interaction.options.getString('titulo');
            const description = interaction.options.getString('descripcion');
            const colorInput = interaction.options.getString('color');
            const image = interaction.options.getString('imagen');

            if (colorInput) {
                const parsedColor = parseEmbedColor(colorInput);
                if (parsedColor === null) {
                    return interaction.reply({ content: '❌ Color inválido.', flags: MessageFlags.Ephemeral });
                }
                cfg.goodbye.color = parsedColor;
            }

            if (image !== null) {
                if (image.toLowerCase() === 'quitar') {
                    cfg.goodbye.image = null;
                } else if (!isValidHttpUrl(image)) {
                    return interaction.reply({ content: '❌ URL de imagen inválida.', flags: MessageFlags.Ephemeral });
                } else {
                    cfg.goodbye.image = image.trim();
                }
            }

            if (active !== null) cfg.goodbye.enabled = active;
            if (channel !== null) cfg.goodbye.channelId = channel.id;
            if (title !== null) cfg.goodbye.title = title.trim();
            if (description !== null) cfg.goodbye.description = description.trim();

            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: '✅ Configuración de **despedida** actualizada.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'autorol-inicio') {
            const role = interaction.options.getRole('rol');

            if (!role) {
                cfg.welcome.autoroleId = null;
                saveGuildCommunityConfig(interaction.guildId, cfg);
                return interaction.reply({
                    content: '🔕 Rol automático de ingreso desactivado.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (role.id === interaction.guild.roles.everyone.id || role.managed) {
                return interaction.reply({
                    content: '❌ No puedes usar `@everyone` ni un rol administrado por bots.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const botMember = interaction.guild.members.me;
            if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || role.position >= botMember.roles.highest.position) {
                return interaction.reply({
                    content: `❌ Necesito permiso \`Gestionar Roles\` y que mi rol esté por encima de ${role}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            cfg.welcome.autoroleId = role.id;
            saveGuildCommunityConfig(interaction.guildId, cfg);

            return interaction.reply({
                content: `✅ Todo nuevo miembro recibirá automáticamente el rol ${role} al entrar.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'probar') {
            const welcomeEmbed = buildWelcomeEmbed(interaction.member, cfg.welcome);
            const goodbyeEmbed = buildGoodbyeEmbed(interaction.member, cfg.goodbye);

            return interaction.reply({
                content: '**Vista previa de Bienvenida y Despedida:**',
                embeds: [welcomeEmbed, goodbyeEmbed],
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'ver') {
            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('👋 Configuración de Bienvenidas y Despedidas')
                .addFields(
                    { name: '🟢 Bienvenidas', value: cfg.welcome.enabled ? 'Activadas' : 'Desactivadas', inline: true },
                    { name: '💬 Canal Bienvenida', value: cfg.welcome.channelId ? `<#${cfg.welcome.channelId}>` : 'Sin definir', inline: true },
                    { name: '🎭 Rol Inicial', value: cfg.welcome.autoroleId ? `<@&${cfg.welcome.autoroleId}>` : 'Ninguno', inline: true },
                    { name: '🔴 Despedidas', value: cfg.goodbye.enabled ? 'Activadas' : 'Desactivadas', inline: true },
                    { name: '💬 Canal Despedida', value: cfg.goodbye.channelId ? `<#${cfg.goodbye.channelId}>` : 'Sin definir', inline: true },
                    { name: '📄 Embed plantilla', value: cfg.welcome.embedName || 'Personalizado por defecto', inline: true }
                )
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
    },
};