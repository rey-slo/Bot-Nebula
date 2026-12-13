const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    hasCommandPermission,
    createSimpleSanctionEmbed,
    sendModLog,
} = require('../utils/moderation');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('clear')
        .setDescription('Elimina una cantidad de mensajes recientes del canal actual (1 a 100).')
        .addIntegerOption((option) =>
            option
                .setName('cantidad')
                .setDescription('Cantidad de mensajes a borrar (entre 1 y 100)')
                .setMinValue(1)
                .setMaxValue(100)
                .setRequired(true)
        )
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Opcional: borrar solo los mensajes de este usuario')
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón de la limpieza de mensajes')
                .setMaxLength(500)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'clear', PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/clear`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = interaction.guild.members.me;
        const channelPerms = interaction.channel.permissionsFor(botMember);

        if (
            !channelPerms ||
            !channelPerms.has([PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory])
        ) {
            return interaction.reply({
                content: '❌ Necesito los permisos `Gestionar Mensajes` y `Leer el Historial de Mensajes` en este canal.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const amount = interaction.options.getInteger('cantidad', true);
        const filterUser = interaction.options.getUser('usuario');
        const reason = interaction.options.getString('razon') || 'Sin razón especificada.';

        // Respuesta oculta (efímera): solo la ve quien ejecutó /clear
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        let deletedMessages;

        if (filterUser) {
            const fetched = await interaction.channel.messages.fetch({ limit: 100 });
            const targetMessages = fetched
                .filter((msg) => msg.author.id === filterUser.id && msg.id !== interaction.id)
                .first(amount);

            if (targetMessages.length === 0) {
                return interaction.editReply({
                    content: `❌ No se encontraron mensajes recientes de **${filterUser.tag}** en los últimos 100 mensajes.`,
                });
            }

            deletedMessages = await interaction.channel.bulkDelete(targetMessages, true);
        } else {
            deletedMessages = await interaction.channel.bulkDelete(amount, true);
        }

        if (deletedMessages.size === 0) {
            return interaction.editReply({
                content: '⚠️ No se eliminó ningún mensaje (Discord no permite borrar en lote mensajes de más de 14 días).',
            });
        }

        const ephemeralEmbed = createSimpleSanctionEmbed(
            `✅ **Se eliminaron \`${deletedMessages.size}\` mensajes.** | ${reason}`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle('🧹 Limpieza de Mensajes')
            .addFields(
                { name: '💬 Canal', value: `<#${interaction.channelId}>`, inline: true },
                { name: '🗑️ Mensajes borrados', value: `\`${deletedMessages.size}\``, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                {
                    name: '👤 Filtro de usuario',
                    value: filterUser ? `${filterUser.tag} (\`${filterUser.id}\`)` : 'Todos los usuarios',
                    inline: true,
                },
                { name: '📝 Razón', value: reason, inline: false }
            )
            .setTimestamp();

        // Solo envía el registro interno al canal de logs (nada público en el canal limpiado)
        await sendModLog({ interaction, embed: logEmbed, skipIfSameChannel: true });

        await interaction.editReply({
            embeds: [ephemeralEmbed],
        });
    },
};