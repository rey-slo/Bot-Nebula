const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { setMuteRole } = require('../utils/storage');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('setmuterole')
        .setDescription('Configura o desactiva el rol Muted que se aplicará automáticamente con /warn.')
        .addRoleOption((option) =>
            option
                .setName('rol')
                .setDescription('Tu rol Muted (déjalo vacío para desactivar el mute automático en /warn)')
                .setRequired(false)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Solo un Administrador puede configurar el rol Muted.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const role = interaction.options.getRole('rol');

        if (!role) {
            setMuteRole(interaction.guildId, null);

            const disabledEmbed = new EmbedBuilder()
                .setColor(0xed4245)
                .setTitle('🔕 Rol Muted Desactivado')
                .setDescription('El comando `/warn` ya no asignará un rol Muted automáticamente.')
                .setTimestamp();

            return interaction.reply({ embeds: [disabledEmbed], flags: MessageFlags.Ephemeral });
        }

        if (role.id === interaction.guild.roles.everyone.id) {
            return interaction.reply({
                content: '❌ No puedes seleccionar el rol `@everyone` como rol Muted.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (role.managed) {
            return interaction.reply({
                content: '❌ No puedes usar un rol administrado por un bot o integración.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = interaction.guild.members.me;

        if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
            return interaction.reply({
                content: '❌ Necesito el permiso `Gestionar Roles` para poder asignar este rol.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (role.position >= botMember.roles.highest.position) {
            return interaction.reply({
                content: `❌ Mi rol más alto debe estar **por encima** de ${role} en **Ajustes del Servidor -> Roles**, si no Discord no me dejará asignarlo.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        setMuteRole(interaction.guildId, role.id);

        const configuredEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('✅ Rol Muted Configurado')
            .setDescription(
                `Ahora al usar \`/warn\` se aplicará ${role} automáticamente con esta duración progresiva:\n\n` +
                '• **1.ª advertencia:** `1 hora`\n' +
                '• **2.ª advertencia:** `3 horas`\n' +
                '• **3.ª advertencia (o más):** `5 horas`'
            )
            .setTimestamp();

        await interaction.reply({ embeds: [configuredEmbed], flags: MessageFlags.Ephemeral });
    },
};