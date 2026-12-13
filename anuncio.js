const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    parseEmbedColor,
    isValidHttpUrl,
    buildDiscordEmbed,
} = require('../utils/embeds');
const {
    parseScheduleInterval,
    createAnnouncement,
    getAnnouncement,
    listAnnouncements,
    updateAnnouncement,
    deleteAnnouncement,
    sendAnnouncementToChannel,
} = require('../utils/announcements');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('anuncio')
        .setDescription('Crea y administra anuncios automáticos programados en Nébula Eterna.')
        .addSubcommand((sub) =>
            sub
                .setName('crear')
                .setDescription('Crea un nuevo anuncio automático con Embed personalizado.')
                .addStringOption((opt) =>
                    opt
                        .setName('nombre')
                        .setDescription('Nombre único para identificar este anuncio (ej: votacion, reglas, eventos)')
                        .setMaxLength(40)
                        .setRequired(true)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Canal donde se publicará automáticamente')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('intervalo')
                        .setDescription('Cada cuánto se enviará (ej: 30m, 4h, 12h, 1d)')
                        .setMaxLength(10)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('descripcion')
                        .setDescription('Contenido del Embed (usa \\n para saltos de línea)')
                        .setMaxLength(3500)
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('titulo')
                        .setDescription('Título del Embed (opcional)')
                        .setMaxLength(256)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('color')
                        .setDescription('Color del Embed (ej: morado, azul, #5865f2, verde, dorado)')
                        .setMaxLength(20)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('imagen')
                        .setDescription('URL de imagen grande (https://...)')
                        .setMaxLength(500)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('miniatura')
                        .setDescription('URL de miniatura arriba a la derecha (https://...)')
                        .setMaxLength(500)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('pie')
                        .setDescription('Texto del pie de página (opcional)')
                        .setMaxLength(500)
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('timestamp')
                        .setDescription('¿Mostrar fecha/hora en el Embed? (Por defecto: Sí)')
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('enviar_ahora')
                        .setDescription('¿Publicar la primera vez inmediatamente al crearlo? (Por defecto: No)')
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('activo')
                        .setDescription('¿Iniciar activo inmediatamente? (Por defecto: Sí)')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('editar')
                .setDescription('Modifica el canal, intervalo o contenido de un anuncio programado.')
                .addStringOption((opt) =>
                    opt
                        .setName('nombre')
                        .setDescription('Nombre del anuncio a editar')
                        .setMaxLength(40)
                        .setAutocomplete(true)
                        .setRequired(true)
                )
                .addChannelOption((opt) =>
                    opt
                        .setName('canal')
                        .setDescription('Nuevo canal de publicación')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('intervalo')
                        .setDescription('Nuevo intervalo (ej: 30m, 4h, 1d)')
                        .setMaxLength(10)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('titulo')
                        .setDescription('Nuevo título del Embed')
                        .setMaxLength(256)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('descripcion')
                        .setDescription('Nueva descripción del Embed (usa \\n para saltos de línea)')
                        .setMaxLength(3500)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('color')
                        .setDescription('Nuevo color (ej: morado, azul, #5865f2)')
                        .setMaxLength(20)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('imagen')
                        .setDescription('Nueva URL de imagen (pon "quitar" para borrarla)')
                        .setMaxLength(500)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('miniatura')
                        .setDescription('Nueva URL de miniatura (pon "quitar" para borrarla)')
                        .setMaxLength(500)
                        .setRequired(false)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('pie')
                        .setDescription('Nuevo texto de pie de página')
                        .setMaxLength(500)
                        .setRequired(false)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('timestamp')
                        .setDescription('¿Mostrar fecha/hora en el Embed?')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('pausar')
                .setDescription('Pausa temporalmente un anuncio programado.')
                .addStringOption((opt) =>
                    opt
                        .setName('nombre')
                        .setDescription('Nombre del anuncio a pausar')
                        .setMaxLength(40)
                        .setAutocomplete(true)
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('reanudar')
                .setDescription('Activa o reanuda un anuncio programado que estaba pausado.')
                .addStringOption((opt) =>
                    opt
                        .setName('nombre')
                        .setDescription('Nombre del anuncio a reanudar')
                        .setMaxLength(40)
                        .setAutocomplete(true)
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('eliminar')
                .setDescription('Elimina permanentemente un anuncio programado.')
                .addStringOption((opt) =>
                    opt
                        .setName('nombre')
                        .setDescription('Nombre del anuncio a eliminar')
                        .setMaxLength(40)
                        .setAutocomplete(true)
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('lista')
                .setDescription('Muestra todos los anuncios programados y su estado actual.')
        )
        .addSubcommand((sub) =>
            sub
                .setName('probar')
                .setDescription('Envía inmediatamente una publicación de prueba del anuncio en su canal.')
                .addStringOption((opt) =>
                    opt
                        .setName('nombre')
                        .setDescription('Nombre del anuncio a probar')
                        .setMaxLength(40)
                        .setAutocomplete(true)
                        .setRequired(true)
                )
        )
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().trim().toLowerCase();
        const items = listAnnouncements(interaction.guildId);

        const filtered = items
            .filter((item) => !focused || item.name.toLowerCase().includes(focused))
            .slice(0, 25);

        await interaction.respond(
            filtered.map((item) => {
                const icon = item.enabled ? '🟢' : '⏸️';
                const label = `${icon} ${item.name} (cada ${item.intervalLabel})`;
                return {
                    name: label.length > 100 ? `${label.slice(0, 97)}...` : label,
                    value: item.name,
                };
            })
        );
    },

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'anuncio', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/anuncio`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();

        if (subcommand === 'crear') {
            const name = interaction.options.getString('nombre', true).trim();
            const channel = interaction.options.getChannel('canal', true);
            const intervalInput = interaction.options.getString('intervalo', true);
            const description = interaction.options.getString('descripcion', true);
            const title = interaction.options.getString('titulo');
            const colorInput = interaction.options.getString('color');
            const image = interaction.options.getString('imagen');
            const thumbnail = interaction.options.getString('miniatura');
            const footer = interaction.options.getString('pie');
            const timestamp = interaction.options.getBoolean('timestamp') ?? true;
            const sendNow = interaction.options.getBoolean('enviar_ahora') ?? false;
            const enabled = interaction.options.getBoolean('activo') ?? true;

            const parsedInterval = parseScheduleInterval(intervalInput);
            if (!parsedInterval) {
                return interaction.reply({
                    content: '❌ Formato de intervalo inválido. Usa por ejemplo `30m`, `4h`, `12h` o `1d`.',
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (parsedInterval.error) {
                return interaction.reply({
                    content: `❌ ${parsedInterval.error}`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const parsedColor = parseEmbedColor(colorInput || 'morado');
            if (parsedColor === null) {
                return interaction.reply({
                    content: '❌ Color inválido. Usa un código hex como `#5865f2` o nombres como `morado`, `azul`, `verde`, `rojo`, `dorado`, `celeste`.',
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

            const botMember = interaction.guild.members.me;
            const perms = channel.permissionsFor(botMember);
            if (
                !perms ||
                !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
            ) {
                return interaction.reply({
                    content: `❌ Necesito los permisos \`Ver Canal\`, \`Enviar Mensajes\` e \`Insertar Enlaces\` en ${channel}.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const embedData = {
                title: title ? title.trim() : null,
                description: description.trim(),
                color: parsedColor,
                image: image ? image.trim() : null,
                thumbnail: thumbnail ? thumbnail.trim() : null,
                footer: footer ? footer.trim() : 'Nébula Eterna • Anuncio Programado',
                footerIcon: interaction.guild.iconURL() || null,
                timestamp,
            };

            const result = createAnnouncement(interaction.guildId, {
                name,
                channelId: channel.id,
                intervalMs: parsedInterval.ms,
                intervalLabel: parsedInterval.label,
                enabled,
                sentImmediately: sendNow,
                embedData,
                createdBy: interaction.user.id,
            });

            if (!result.ok) {
                if (result.error === 'already_exists') {
                    return interaction.reply({
                        content: `❌ Ya existe un anuncio llamado \`${name}\`. Elige otro nombre o edítalo con \`/anuncio editar\`.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                return interaction.reply({
                    content: '❌ No se pudo crear el anuncio. Revisa el nombre ingresado.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (sendNow) {
                await sendAnnouncementToChannel(interaction.guild, result.announcement).catch(() => null);
            }

            const previewEmbed = buildDiscordEmbed(embedData);
            const nextRunText = enabled && result.announcement.nextRunAt
                ? `<t:${Math.floor(result.announcement.nextRunAt / 1000)}:R>`
                : 'Pausado';

            return interaction.reply({
                content:
                    `✅ Anuncio **\`${result.announcement.name}\`** creado correctamente.\n` +
                    `• **Canal:** ${channel}\n` +
                    `• **Intervalo:** cada \`${parsedInterval.label}\`\n` +
                    `• **Estado:** ${enabled ? '🟢 Activo' : '⏸️ Pausado'} | **Próximo envío:** ${nextRunText}\n\n` +
                    `**Vista previa:**`,
                embeds: [previewEmbed],
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'editar') {
            const name = interaction.options.getString('nombre', true).trim();
            const existing = getAnnouncement(interaction.guildId, name);

            if (!existing) {
                return interaction.reply({
                    content: `❌ No existe ningún anuncio programado llamado \`${name}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const newChannel = interaction.options.getChannel('canal');
            const newIntervalInput = interaction.options.getString('intervalo');
            const newTitle = interaction.options.getString('titulo');
            const newDescription = interaction.options.getString('descripcion');
            const newColorInput = interaction.options.getString('color');
            const newImage = interaction.options.getString('imagen');
            const newThumbnail = interaction.options.getString('miniatura');
            const newFooter = interaction.options.getString('pie');
            const newTimestamp = interaction.options.getBoolean('timestamp');

            let parsedInterval = null;
            if (newIntervalInput) {
                parsedInterval = parseScheduleInterval(newIntervalInput);
                if (!parsedInterval) {
                    return interaction.reply({
                        content: '❌ Formato de intervalo inválido. Usa `30m`, `4h`, `12h` o `1d`.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
                if (parsedInterval.error) {
                    return interaction.reply({
                        content: `❌ ${parsedInterval.error}`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            let parsedColor = null;
            if (newColorInput) {
                parsedColor = parseEmbedColor(newColorInput);
                if (parsedColor === null) {
                    return interaction.reply({
                        content: '❌ Color inválido. Usa `#5865f2` o nombres como `morado`, `azul`, `verde`, `rojo`.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            if (newImage && newImage.toLowerCase() !== 'quitar' && !isValidHttpUrl(newImage)) {
                return interaction.reply({
                    content: '❌ La URL de `imagen` no es válida.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (newThumbnail && newThumbnail.toLowerCase() !== 'quitar' && !isValidHttpUrl(newThumbnail)) {
                return interaction.reply({
                    content: '❌ La URL de `miniatura` no es válida.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (newChannel) {
                const botMember = interaction.guild.members.me;
                const perms = newChannel.permissionsFor(botMember);
                if (
                    !perms ||
                    !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
                ) {
                    return interaction.reply({
                        content: `❌ No tengo permisos suficientes en ${newChannel}.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            const updated = updateAnnouncement(interaction.guildId, name, (entry) => {
                if (newChannel) entry.channelId = newChannel.id;

                if (parsedInterval) {
                    entry.intervalMs = parsedInterval.ms;
                    entry.intervalLabel = parsedInterval.label;
                    if (entry.enabled) {
                        entry.nextRunAt = Date.now() + parsedInterval.ms;
                    }
                }

                if (newTitle !== null) entry.embedData.title = newTitle.trim();
                if (newDescription !== null) entry.embedData.description = newDescription.trim();
                if (parsedColor !== null) entry.embedData.color = parsedColor;

                if (newImage !== null) {
                    entry.embedData.image = newImage.toLowerCase() === 'quitar' ? null : newImage.trim();
                }
                if (newThumbnail !== null) {
                    entry.embedData.thumbnail = newThumbnail.toLowerCase() === 'quitar' ? null : newThumbnail.trim();
                }
                if (newFooter !== null) entry.embedData.footer = newFooter.trim();
                if (newTimestamp !== null) entry.embedData.timestamp = newTimestamp;

                return entry;
            });

            const previewEmbed = buildDiscordEmbed(updated.embedData);

            return interaction.reply({
                content:
                    `✅ Anuncio **\`${updated.name}\`** actualizado.\n` +
                    `• **Canal:** <#${updated.channelId}>\n` +
                    `• **Intervalo:** cada \`${updated.intervalLabel}\`\n` +
                    `**Vista previa:**`,
                embeds: [previewEmbed],
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'pausar') {
            const name = interaction.options.getString('nombre', true).trim();
            const existing = getAnnouncement(interaction.guildId, name);

            if (!existing) {
                return interaction.reply({
                    content: `❌ No existe ningún anuncio llamado \`${name}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!existing.enabled) {
                return interaction.reply({
                    content: `⏸️ El anuncio \`${existing.name}\` ya estaba pausado.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            updateAnnouncement(interaction.guildId, name, (entry) => {
                entry.enabled = false;
                entry.nextRunAt = null;
                return entry;
            });

            return interaction.reply({
                content: `⏸️ Anuncio **\`${existing.name}\`** pausado. No se enviará hasta que uses \`/anuncio reanudar\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'reanudar') {
            const name = interaction.options.getString('nombre', true).trim();
            const existing = getAnnouncement(interaction.guildId, name);

            if (!existing) {
                return interaction.reply({
                    content: `❌ No existe ningún anuncio llamado \`${name}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (existing.enabled) {
                return interaction.reply({
                    content: `🟢 El anuncio \`${existing.name}\` ya está activo.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const updated = updateAnnouncement(interaction.guildId, name, (entry) => {
                entry.enabled = true;
                entry.nextRunAt = Date.now() + entry.intervalMs;
                return entry;
            });

            const nextUnix = Math.floor(updated.nextRunAt / 1000);

            return interaction.reply({
                content: `🟢 Anuncio **\`${updated.name}\`** reanudado en <#${updated.channelId}>. Próximo envío: <t:${nextUnix}:R>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'eliminar') {
            const name = interaction.options.getString('nombre', true).trim();
            const removed = deleteAnnouncement(interaction.guildId, name);

            if (!removed) {
                return interaction.reply({
                    content: `❌ No existe ningún anuncio llamado \`${name}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return interaction.reply({
                content: `🗑️ Anuncio programado **\`${removed.name}\`** eliminado permanentemente.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === 'lista') {
            const items = listAnnouncements(interaction.guildId);

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle('📢 Anuncios Programados — Nébula Eterna')
                .setTimestamp();

            if (items.length === 0) {
                embed.setDescription('No hay anuncios programados en este servidor. Crea uno usando `/anuncio crear`.');
            } else {
                embed.setDescription(`Total configurados: **${items.length}**`);

                for (const item of items.slice(0, 20)) {
                    const status = item.enabled ? '🟢 Activo' : '⏸️ Pausado';
                    const nextText = item.enabled && item.nextRunAt
                        ? `<t:${Math.floor(item.nextRunAt / 1000)}:R>`
                        : 'En pausa';

                    embed.addFields({
                        name: `${status} — \`${item.name}\``,
                        value:
                            `**Canal:** <#${item.channelId}> | **Intervalo:** \`${item.intervalLabel}\`\n` +
                            `**Próximo envío:** ${nextText} | **Enviados:** \`${item.runCount || 0}\``,
                        inline: false,
                    });
                }
            }

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'probar') {
            const name = interaction.options.getString('nombre', true).trim();
            const existing = getAnnouncement(interaction.guildId, name);

            if (!existing) {
                return interaction.reply({
                    content: `❌ No existe ningún anuncio llamado \`${name}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const sent = await sendAnnouncementToChannel(interaction.guild, existing).catch(() => false);

            if (!sent) {
                return interaction.editReply({
                    content: `❌ No se pudo enviar el anuncio en <#${existing.channelId}>. Verifica que el canal exista y tenga permisos.`,
                });
            }

            return interaction.editReply({
                content: `✅ Publicación de prueba de **\`${existing.name}\`** enviada en <#${existing.channelId}>.`,
            });
        }
    },
};