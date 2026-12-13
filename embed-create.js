const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    MessageFlags,
} = require('discord.js');
const { createCustomEmbed } = require('../utils/storage');
const { hasCommandPermission } = require('../utils/moderation');
const {
    parseEmbedColor,
    isValidHttpUrl,
    buildDiscordEmbed,
} = require('../utils/embeds');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('embed-create')
        .setDescription('Crea y guarda un Embed personalizado con un nombre único para reutilizarlo.')
        .addStringOption((option) =>
            option
                .setName('nombre')
                .setDescription('Nombre único para identificar el Embed (ej: reglas, bienvenida, info)')
                .setMaxLength(40)
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('titulo')
                .setDescription('Título del Embed')
                .setMaxLength(256)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('descripcion')
                .setDescription('Descripción del Embed (usa \\n para hacer saltos de línea)')
                .setMaxLength(3500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('color')
                .setDescription('Color (ej: #5865f2, rojo, verde, azul, morado, amarillo, naranja)')
                .setMaxLength(20)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('imagen')
                .setDescription('URL de la imagen principal grande (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('miniatura')
                .setDescription('URL de la imagen miniatura arriba a la derecha (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('pie')
                .setDescription('Texto del pie de página (footer)')
                .setMaxLength(1000)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('pie_icono')
                .setDescription('URL del icono del pie de página (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('autor')
                .setDescription('Texto del autor (arriba del título)')
                .setMaxLength(256)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('autor_icono')
                .setDescription('URL del icono del autor (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('url')
                .setDescription('Enlace al hacer clic en el título (https://...)')
                .setMaxLength(500)
                .setRequired(false)
        )
        .addBooleanOption((option) =>
            option
                .setName('timestamp')
                .setDescription('¿Mostrar la fecha/hora actual abajo del Embed?')
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'embed-create', PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/embed-create`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const name = interaction.options.getString('nombre', true).trim();
        const title = interaction.options.getString('titulo');
        const description = interaction.options.getString('descripcion');
        const colorInput = interaction.options.getString('color');
        const image = interaction.options.getString('imagen');
        const thumbnail = interaction.options.getString('miniatura');
        const footer = interaction.options.getString('pie');
        const footerIcon = interaction.options.getString('pie_icono');
        const author = interaction.options.getString('autor');
        const authorIcon = interaction.options.getString('autor_icono');
        const url = interaction.options.getString('url');
        const timestamp = interaction.options.getBoolean('timestamp') ?? false;

        if (!title && !description && !image && !thumbnail && !author && !footer) {
            return interaction.reply({
                content: '❌ Debes configurar al menos un elemento del Embed (`titulo`, `descripcion`, `imagen`, `miniatura`, `autor` o `pie`).',
                flags: MessageFlags.Ephemeral,
            });
        }

        const parsedColor = parseEmbedColor(colorInput);
        if (parsedColor === null) {
            return interaction.reply({
                content: '❌ Color inválido. Usa un código hexadecimal como `#5865f2` o un nombre como `rojo`, `verde`, `azul`, `amarillo`, `naranja`, `morado`, `rosa`, `negro`, `blanco`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const urlsToCheck = [
            { field: 'imagen', val: image },
            { field: 'miniatura', val: thumbnail },
            { field: 'pie_icono', val: footerIcon },
            { field: 'autor_icono', val: authorIcon },
            { field: 'url', val: url },
        ];

        for (const item of urlsToCheck) {
            if (item.val && !isValidHttpUrl(item.val)) {
                return interaction.reply({
                    content: `❌ La URL ingresada en \`${item.field}\` no es válida. Debe empezar por \`https://\` o \`http://\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        if (url && !title) {
            return interaction.reply({
                content: '❌ Para usar la opción `url` debes especificar también un `titulo`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (footerIcon && !footer) {
            return interaction.reply({
                content: '❌ Para usar `pie_icono` debes escribir también un texto en `pie`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (authorIcon && !author) {
            return interaction.reply({
                content: '❌ Para usar `autor_icono` debes escribir también un texto en `autor`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const embedData = {
            name,
            title: title ? title.trim() : null,
            description: description ? description.trim() : null,
            color: parsedColor,
            image: image ? image.trim() : null,
            thumbnail: thumbnail ? thumbnail.trim() : null,
            footer: footer ? footer.trim() : null,
            footerIcon: footerIcon ? footerIcon.trim() : null,
            author: author ? author.trim() : null,
            authorIcon: authorIcon ? authorIcon.trim() : null,
            url: url ? url.trim() : null,
            timestamp,
            createdBy: interaction.user.id,
        };

        const result = createCustomEmbed(interaction.guildId, embedData);

        if (!result.ok) {
            if (result.error === 'already_exists') {
                return interaction.reply({
                    content: `❌ Ya existe un Embed guardado con el nombre \`${name}\`. Elige otro nombre único o bórralo primero con \`/embed-delete\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return interaction.reply({
                content: '❌ No se pudo guardar el Embed. Verifica que el nombre sea válido.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const previewEmbed = buildDiscordEmbed(result.embed);

        await interaction.reply({
            content: `✅ Embed **\`${result.embed.name}\`** guardado correctamente. Puedes enviarlo en cualquier canal usando \`/embed-send nombre:${result.embed.name}\`.\n\n**Vista previa:**`,
            embeds: [previewEmbed],
            flags: MessageFlags.Ephemeral,
        });
    },
};