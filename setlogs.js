const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { setLogChannel } = require('../utils/storage');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('setlogs')
        .setDescription('Configura o desactiva el canal donde se enviarán los registros de moderación.')
        .addChannelOption((option) =>
            option
                .setName('canal')
                .setDescription('Canal de texto para logs (déjalo vacío para desactivar los logs)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(false)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Solo un Administrador puede configurar el canal de logs.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const channel = interaction.options.getChannel('canal');

        if (!channel) {
            setLogChannel(interaction.guildId, null);

            const disabledEmbed = new EmbedBuilder()
                .setColor(0xed4245)
                .setTitle('🔕 Canal de Logs Desactivado')
                .setDescription('Los resúmenes de moderación ya no se enviarán a un canal de logs adicional.')
                .setTimestamp();

            return interaction.reply({ embeds: [disabledEmbed], flags: MessageFlags.Ephemeral });
        }

        const botMember = interaction.guild.members.me;
        const permissions = channel.permissionsFor(botMember);

        if (
            !permissions ||
            !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
        ) {
            return interaction.reply({
                content: `❌ No tengo permisos para ver, enviar mensajes o insertar embeds en ${channel}.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        setLogChannel(interaction.guildId, channel.id);

        const configuredEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('✅ Canal de Logs Configurado')
            .setDescription(`Todos los registros de moderación se enviarán también a ${channel}.`)
            .setTimestamp();

        await interaction.reply({ embeds: [configuredEmbed] });
    },
};