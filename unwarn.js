const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const {
    removeWarning,
    removeLatestWarning,
    clearWarnings,
} = require('../utils/storage');
const {
    hasCommandPermission,
    createSimpleSanctionEmbed,
    sendCurrentChannelNotice,
    sendModLog,
} = require('../utils/moderation');
const { getTextEmoji } = require('../utils/customEmojis');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unwarn')
        .setDescription('Elimina una advertencia específica, la última o todas las de un usuario.')
        .addUserOption((option) =>
            option
                .setName('usuario')
                .setDescription('Usuario al que deseas retirar la advertencia')
                .setRequired(true)
        )
        .addIntegerOption((option) =>
            option
                .setName('id')
                .setDescription('ID numérico de la advertencia (si se omite, borra la más reciente)')
                .setMinValue(1)
                .setRequired(false)
        )
        .addBooleanOption((option) =>
            option
                .setName('todas')
                .setDescription('Establece en True para eliminar TODAS las advertencias del usuario')
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('razon')
                .setDescription('Razón por la cual se retira la advertencia')
                .setMaxLength(500)
                .setRequired(false)
        )
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'unwarn', PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar el comando `/unwarn`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetUser = interaction.options.getUser('usuario', true);
        const warningId = interaction.options.getInteger('id');
        const removeAll = interaction.options.getBoolean('todas') ?? false;
        const reason = interaction.options.getString('razon') || 'Sin razón especificada.';

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const okIcon = getTextEmoji(interaction.guild, 'sec.success');
        const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');

        if (removeAll) {
            const removedCount = clearWarnings(interaction.guildId, targetUser.id);

            if (removedCount === 0) {
                return interaction.editReply({
                    content: `❌ ${targetUser.tag} no tiene advertencias registradas para eliminar.`,
                });
            }

            const simpleEmbed = createSimpleSanctionEmbed(
                `${okIcon} **Se eliminaron todas las advertencias de *${targetUser.username}*.** | ${reason}`
            );

            const logEmbed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle('🧹 Advertencias Eliminadas')
                .setThumbnail(targetUser.displayAvatarURL())
                .addFields(
                    { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                    { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                    { name: '📊 Eliminadas', value: `${removedCount} advertencia(s)`, inline: true },
                    { name: `${reasonIcon} Razón`, value: reason, inline: false }
                )
                .setTimestamp();

            await sendCurrentChannelNotice({ interaction, embed: simpleEmbed });
            await sendModLog({ interaction, embed: logEmbed, skipIfSameChannel: true });

            return interaction.editReply({
                content: `✅ Se eliminaron **${removedCount}** advertencia(s) de **${targetUser.tag}**.`,
            });
        }

        const result = warningId
            ? removeWarning(interaction.guildId, targetUser.id, warningId)
            : removeLatestWarning(interaction.guildId, targetUser.id);

        if (!result) {
            const errorMsg = warningId
                ? `❌ No se encontró ninguna advertencia con el ID \`#${warningId}\` para **${targetUser.tag}**.`
                : `❌ **${targetUser.tag}** no tiene advertencias registradas.`;

            return interaction.editReply({ content: errorMsg });
        }

        const simpleEmbed = createSimpleSanctionEmbed(
            `${okIcon} **Se retiró una advertencia a *${targetUser.username}*.** | ${reason} (${result.remainingCount})`
        );

        const logEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle(`${okIcon} Advertencia Retirada`)
            .setThumbnail(targetUser.displayAvatarURL())
            .addFields(
                { name: '👤 Usuario', value: `${targetUser.tag} (\`${targetUser.id}\`)`, inline: true },
                { name: '🛡️ Moderador', value: `${interaction.user.tag}`, inline: true },
                { name: '🆔 ID Eliminado', value: `\`#${result.removed.id}\` (Restantes: ${result.remainingCount})`, inline: true },
                { name: '📄 Advertencia original', value: result.removed.reason, inline: false },
                { name: `${reasonIcon} Razón del retiro`, value: reason, inline: false }
            )
            .setTimestamp();

        await sendCurrentChannelNotice({ interaction, embed: simpleEmbed });
        await sendModLog({ interaction, embed: logEmbed, skipIfSameChannel: true });

        await interaction.editReply({
            content: `✅ Se eliminó la advertencia \`#${result.removed.id}\` de **${targetUser.tag}** (restantes: ${result.remainingCount}).`,
        });
    },
};