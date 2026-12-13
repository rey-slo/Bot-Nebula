const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    MessageFlags,
} = require('discord.js');
const {
    hasCommandPermission,
    createSimpleSanctionEmbed,
    sendCurrentChannelNotice,
    truncateAuditReason,
} = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('lock')
        .setDescription('Cierra un canal para que los miembros no puedan enviar mensajes.')
        .addChannelOption((option) =>
            option
                .setName('canal')
                .setDescription('Canal que deseas cerrar (si lo dejas vacío, cierra el canal actual)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón del cierre del canal')
                .setMaxLength(500)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'lock', PermissionFlagsBits.ManageChannels)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/lock`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetChannel = interaction.options.getChannel('canal') || interaction.channel;
        const reason = interaction.options.getString('razon') || 'Sin razón especificada.';

        if (
            !targetChannel ||
            (targetChannel.type !== ChannelType.GuildText &&
                targetChannel.type !== ChannelType.GuildAnnouncement)
        ) {
            return interaction.reply({
                content: '❌ Solo puedo cerrar canales de texto o de anuncios.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = interaction.guild.members.me;
        const botPerms = targetChannel.permissionsFor(botMember);

        if (
            !botPerms ||
            !botPerms.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])
        ) {
            return interaction.reply({
                content: `❌ Necesito los permisos \`Gestionar Canales\` y \`Gestionar Permisos / Roles\` en ${targetChannel}.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const everyoneRole = interaction.guild.roles.everyone;
        const currentOverwrite = targetChannel.permissionOverwrites.cache.get(everyoneRole.id);

        if (currentOverwrite && currentOverwrite.deny.has(PermissionFlagsBits.SendMessages)) {
            return interaction.reply({
                content: `🔒 El canal ${targetChannel} ya se encuentra cerrado.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        await targetChannel.permissionOverwrites.edit(
            everyoneRole,
            {
                SendMessages: false,
                SendMessagesInThreads: false,
            },
            {
                reason: truncateAuditReason(interaction.user.tag, reason),
            }
        );

        const lockIcon = getTextEmoji(interaction.guild, 'mod.lock');
        const simpleEmbed = createSimpleSanctionEmbed(
            `${lockIcon} **Canal cerrado.** | ${reason}`,
            0xed4245
        );

        await sendCurrentChannelNotice({
            interaction,
            embed: simpleEmbed,
            targetChannel,
        });

        await interaction.editReply({
            content: `🔒 Canal ${targetChannel} cerrado correctamente.`,
        });
    },
};