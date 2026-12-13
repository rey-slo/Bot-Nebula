const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { setSanctionsChannel } = require('../utils/storage');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('setsanciones')
        .setDescription('Configura el canal donde se enviarán los avisos sencillos de sanciones.')
        .addChannelOption((option) =>
            option
                .setName('canal')
                .setDescription('Canal de sanciones (déjalo vacío para enviarlo en el canal donde uses el comando)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(false)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Solo un Administrador puede configurar el canal de sanciones.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const channel = interaction.options.getChannel('canal');

        if (!channel) {
            setSanctionsChannel(interaction.guildId, null);

            const resetEmbed = new EmbedBuilder()
                .setColor(0xfee75c)
                .setTitle('📢 Canal de Sanciones Restablecido')
                .setDescription('Ahora los avisos sencillos se enviarán en el mismo canal donde ejecutes cada comando.')
                .setTimestamp();

            return interaction.reply({ embeds: [resetEmbed], flags: MessageFlags.Ephemeral });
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

        setSanctionsChannel(interaction.guildId, channel.id);

        const configuredEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('✅ Canal de Sanciones Configurado')
            .setDescription(`Todos los avisos sencillos de sanciones se publicarán en ${channel} sin mostrar quién usó el comando.`)
            .setTimestamp();

        await interaction.reply({ embeds: [configuredEmbed], flags: MessageFlags.Ephemeral });
    },
};