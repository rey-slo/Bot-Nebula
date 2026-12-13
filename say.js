const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    parseEmbedColor,
    isValidHttpUrl,
    buildDiscordEmbed,
} = require('../utils/embeds');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('say')
        .setDescription('Envía un mensaje anónimo o un Embed usando la identidad del bot.')
        .addStringOption((option) =>
            option
                .setName('mensaje')
                .setDescription('Texto del mensaje (usa \\n para hacer saltos de línea)')
                .setMaxLength(3500)
                .setRequired(true)
        )
        .addBooleanOption((option) =>
            option
                .setName('embed')
                .setDescription('¿Enviar dentro de un Embed limpio estilo Nébula Eterna? (Por defecto: No)')
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('titulo')
                .setDescription('Título del Embed (si lo pones, se enviará como Embed)')
                .setMaxLength(256)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('color')
                .setDescription('Color del Embed (ej: morado, azul, #5865f2, verde, rojo)')
                .setMaxLength(20)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('imagen')
                .setDescription('URL de imagen grande para el Embed (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('miniatura')
                .setDescription('URL de miniatura para el Embed (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('pie')
                .setDescription('Texto del pie de página del Embed (opcional)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addChannelOption((option) =>
            option
                .setName('canal')
                .setDescription('Canal donde enviar el mensaje (por defecto: el canal actual)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'say', PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/say`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const rawMessage = interaction.options.getString('mensaje', true);
        const useEmbedOption = interaction.options.getBoolean('embed') ?? false;
        const title = interaction.options.getString('titulo');
        const colorInput = interaction.options.getString('color');
        const image = interaction.options.getString('imagen');
        const thumbnail = interaction.options.getString('miniatura');
        const footer = interaction.options.getString('pie');
        const targetChannel = interaction.options.getChannel('canal') || interaction.channel;

        const shouldSendEmbed = Boolean(
            useEmbedOption || title || colorInput || image || thumbnail || footer
        );

        if (
            !targetChannel ||
            (targetChannel.type !== ChannelType.GuildText &&
                targetChannel.type !== ChannelType.GuildAnnouncement)
        ) {
            return interaction.reply({
                content: '❌ Solo puedo enviar mensajes en canales de texto o de anuncios.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = interaction.guild.members.me;
        const botPerms = targetChannel.permissionsFor(botMember);
        const requiredPerms = shouldSendEmbed
            ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]
            : [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];

        if (!botPerms || !botPerms.has(requiredPerms)) {
            return interaction.reply({
                content: `❌ No tengo permisos suficientes en ${targetChannel} para enviar ese mensaje.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const formattedText = rawMessage.replace(/\\n/g, '\n').trim();
        if (!formattedText) {
            return interaction.reply({
                content: '❌ El mensaje no puede estar vacío.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!shouldSendEmbed && formattedText.length > 2000) {
            return interaction.reply({
                content: '❌ Un mensaje normal de Discord no puede superar los 2000 caracteres. Activa `embed: True` para textos más largos.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const canMentionEveryone = interaction.memberPermissions.has(PermissionFlagsBits.MentionEveryone);
        const allowedMentions = {
            parse: canMentionEveryone ? ['users', 'roles', 'everyone'] : ['users', 'roles'],
        };

        if (shouldSendEmbed) {
            const parsedColor = parseEmbedColor(colorInput || 'morado');
            if (parsedColor === null) {
                return interaction.reply({
                    content: '❌ Color inválido. Usa un código hex como `#5865f2` o nombres como `morado`, `azul`, `verde`, `rojo`, `amarillo`, `naranja`, `celeste`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (image && !isValidHttpUrl(image)) {
                return interaction.reply({
                    content: '❌ La URL de `imagen` no es válida. Debe empezar por `https://` o `http://`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (thumbnail && !isValidHttpUrl(thumbnail)) {
                return interaction.reply({
                    content: '❌ La URL de `miniatura` no es válida. Debe empezar por `https://` o `http://`.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const embed = buildDiscordEmbed({
                title: title ? title.trim() : null,
                description: rawMessage,
                color: parsedColor,
                image: image ? image.trim() : null,
                thumbnail: thumbnail ? thumbnail.trim() : null,
                footer: footer ? footer.trim() : 'Nébula Eterna',
                footerIcon: interaction.guild.iconURL() || null,
                timestamp: true,
            });

            await targetChannel.send({
                embeds: [embed],
                allowedMentions,
            });

            return interaction.editReply({
                content: `✅ Embed enviado anónimamente en ${targetChannel}.`,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        await targetChannel.send({
            content: formattedText,
            allowedMentions,
        });

        await interaction.editReply({
            content: `✅ Mensaje enviado anónimamente en ${targetChannel}.`,
        });
    },
};