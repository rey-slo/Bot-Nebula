const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
} = require('discord.js');
const { hasCommandPermission } = require('../utils/moderation');
const {
    EMOJI_CATEGORIES,
    getSlotMeta,
    getSlotsByCategory,
    getGuildEmojiMap,
    getTextEmoji,
    getButtonEmoji,
    setEmojiValue,
    resetEmojiValue,
    resetCategoryEmojis,
    resetAllEmojis,
    resolveEmojiInput,
} = require('../utils/customEmojis');

function buildEmojisPanelPayload(guild, state, disabled = false) {
    const guildMap = getGuildEmojiMap(guild.id);
    const activeCat = EMOJI_CATEGORIES.find((c) => c.key === state.category) || EMOJI_CATEGORIES[0];
    const slots = getSlotsByCategory(activeCat.key);

    if (state.confirmResetAll) {
        const totalCustomized = Object.keys(guildMap).length;
        const confirmEmbed = new EmbedBuilder()
            .setColor(0xfee75c)
            .setTitle('⚠️ Confirmar Restauración Global de Emojis')
            .setDescription(
                `¿Seguro que deseas restaurar **todos los emojis personalizados (${totalCustomized})** a sus valores predeterminados en todo el bot?`
            )
            .setTimestamp();

        const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('emj_confirm_all')
                .setLabel('Sí, Restaurar Todo')
                .setEmoji('🧹')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(disabled),
            new ButtonBuilder()
                .setCustomId('emj_cancel_all')
                .setLabel('Cancelar')
                .setEmoji('❌')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled)
        );

        return { embeds: [confirmEmbed], components: [confirmRow] };
    }

    let customInCategory = 0;
    const lines = slots.map((slot) => {
        const isCustom = Object.prototype.hasOwnProperty.call(guildMap, slot.key);
        if (isCustom) customInCategory += 1;
        const current = getTextEmoji(guild, slot.key);
        const tag = isCustom ? `⚙️ *(Default: ${slot.defaultEmoji})*` : '🔹';
        return `${tag} **${slot.label}** → ${current}`;
    });

    const totalCustomized = Object.keys(guildMap).length;

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`🎨 Gestor Visual de Emojis — ${activeCat.emoji} ${activeCat.name}`)
        .setDescription(
            `${activeCat.description}\n\n` +
            `**Cómo editar:** elige abajo el elemento y escribe un emoji normal, \`<:nombre:id>\`, \`"reset"\` **o simplemente \`:nombre:\` de un emoji de tu servidor**.\n\n` +
            lines.join('\n')
        )
        .setFooter({
            text: `Personalizados aquí: ${customInCategory}/${slots.length} • Total servidor: ${totalCustomized} • ⚙️ Personalizado | 🔹 Predeterminado`,
        })
        .setTimestamp();

    const categoryMenu = new StringSelectMenuBuilder()
        .setCustomId('emj_cat')
        .setPlaceholder('1. Selecciona un módulo o panel del bot...')
        .setDisabled(disabled)
        .addOptions(
            EMOJI_CATEGORIES.map((cat) => ({
                label: cat.name,
                value: cat.key,
                description: cat.description.slice(0, 100),
                emoji: cat.emoji,
                default: cat.key === activeCat.key,
            }))
        );

    const slotMenu = new StringSelectMenuBuilder()
        .setCustomId('emj_slot')
        .setPlaceholder(`2. Elige qué emoji cambiar de ${activeCat.name}...`)
        .setDisabled(disabled)
        .addOptions(
            slots.slice(0, 25).map((slot) => {
                const isCustom = Object.prototype.hasOwnProperty.call(guildMap, slot.key);
                return {
                    label: slot.label.slice(0, 100),
                    value: slot.key,
                    description: isCustom
                        ? `Personalizado (predeterminado: ${slot.defaultEmoji})`.slice(0, 100)
                        : 'Usando emoji predeterminado',
                    emoji: getButtonEmoji(guild, slot.key),
                };
            })
        );

    const buttonsRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('emj_show_guild')
            .setLabel('Ver Emojis del Servidor')
            .setEmoji('🔍')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId('emj_reset_cat')
            .setLabel('Restaurar Categoría')
            .setEmoji('🔄')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled || customInCategory === 0),
        new ButtonBuilder()
            .setCustomId('emj_reset_all')
            .setLabel('Restaurar Todo')
            .setEmoji('🧹')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled || totalCustomized === 0)
    );

    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(categoryMenu),
            new ActionRowBuilder().addComponents(slotMenu),
            buttonsRow,
        ],
    };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('emojis')
        .setDescription('[Admin] Panel visual para cambiar los emojis del bot usando los de tu servidor.')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!hasCommandPermission(interaction, 'emojis', PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ No tienes autorización para usar `/emojis`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        // Asegurar que la caché de emojis del servidor esté actualizada
        await interaction.guild.emojis.fetch().catch(() => null);

        const state = {
            category: EMOJI_CATEGORIES[0].key,
            confirmResetAll: false,
        };

        const initial = buildEmojisPanelPayload(interaction.guild, state);
        const reply = await interaction.reply({
            embeds: initial.embeds,
            components: initial.components,
            flags: MessageFlags.Ephemeral,
        });

        const collector = reply.createMessageComponentCollector({
            time: 300_000,
        });

        collector.on('collect', async (comp) => {
            if (comp.user.id !== interaction.user.id) {
                return comp.reply({
                    content: '❌ Solo quien abrió este panel puede usarlo.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (comp.customId === 'emj_cat') {
                state.category = comp.values[0];
                state.confirmResetAll = false;
                return comp.update(buildEmojisPanelPayload(interaction.guild, state));
            }

            if (comp.customId === 'emj_show_guild') {
                await interaction.guild.emojis.fetch().catch(() => null);
                const list = Array.from(interaction.guild.emojis.cache.values())
                    .sort((a, b) => a.name.localeCompare(b.name));

                if (list.length === 0) {
                    return comp.reply({
                        content: 'ℹ️ Este servidor no tiene emojis personalizados subidos todavía.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const formatted = [];
                let totalLen = 0;
                for (const em of list) {
                    const tag = `<${em.animated ? 'a' : ''}:${em.name}:${em.id}>`;
                    const piece = `${tag} \`:${em.name}:\``;
                    if (totalLen + piece.length + 3 > 3800) break;
                    formatted.push(piece);
                    totalLen += piece.length + 3;
                }

                const embed = new EmbedBuilder()
                    .setColor(0x5865f2)
                    .setTitle(`🔍 Emojis de ${interaction.guild.name} (${list.length})`)
                    .setDescription(
                        `Puedes escribir cualquiera de estos nombres (ej: \`:${list[0].name}:\`) al editar un elemento en \`/emojis\`:\n\n` +
                        formatted.join('  •  ') +
                        (formatted.length < list.length ? `\n\n*... y ${list.length - formatted.length} más.*` : '')
                    )
                    .setTimestamp();

                return comp.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
            }

            if (comp.customId === 'emj_reset_cat') {
                const count = resetCategoryEmojis(interaction.guildId, state.category);
                await comp.update(buildEmojisPanelPayload(interaction.guild, state));
                return comp.followUp({
                    content: `🔄 Se restauraron **${count}** emoji(s) de esta categoría a sus valores predeterminados.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (comp.customId === 'emj_reset_all') {
                state.confirmResetAll = true;
                return comp.update(buildEmojisPanelPayload(interaction.guild, state));
            }

            if (comp.customId === 'emj_cancel_all') {
                state.confirmResetAll = false;
                return comp.update(buildEmojisPanelPayload(interaction.guild, state));
            }

            if (comp.customId === 'emj_confirm_all') {
                const count = resetAllEmojis(interaction.guildId);
                state.confirmResetAll = false;
                await comp.update(buildEmojisPanelPayload(interaction.guild, state));
                return comp.followUp({
                    content: `🧹 Se restauraron todos los emojis personalizados (**${count}** en total) a sus valores predeterminados.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (comp.customId === 'emj_slot') {
                const slotKey = comp.values[0];
                const slot = getSlotMeta(slotKey);
                if (!slot) {
                    return comp.reply({
                        content: '❌ Elemento no encontrado.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const modalId = `emj_modal:${comp.id}`;
                const modal = new ModalBuilder()
                    .setCustomId(modalId)
                    .setTitle('Cambiar Emoji del Bot');

                const input = new TextInputBuilder()
                    .setCustomId('emj_input')
                    .setLabel(`Para: ${slot.label}`.slice(0, 45))
                    .setPlaceholder('Ej: 👑, :nombre:, <:nombre:id> o "reset"')
                    .setStyle(TextInputStyle.Short)
                    .setMinLength(1)
                    .setMaxLength(100)
                    .setRequired(true);

                modal.addComponents(new ActionRowBuilder().addComponents(input));
                await comp.showModal(modal);

                let submitted = null;
                try {
                    submitted = await comp.awaitModalSubmit({
                        filter: (m) => m.customId === modalId && m.user.id === interaction.user.id,
                        time: 120_000,
                    });
                } catch {
                    return;
                }

                const rawInput = submitted.fields.getTextInputValue('emj_input');
                const resolved = resolveEmojiInput(rawInput, interaction.guild);

                if (!resolved.ok) {
                    return submitted.reply({
                        content: `❌ ${resolved.error}`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (resolved.reset) {
                    resetEmojiValue(interaction.guildId, slot.key);
                } else {
                    setEmojiValue(interaction.guildId, slot.key, resolved.value);
                }

                await submitted.deferUpdate();
                await submitted.editReply(buildEmojisPanelPayload(interaction.guild, state));

                const confirmText = resolved.reset
                    ? `🔄 **${slot.label}** restaurado a su predeterminado (${slot.defaultEmoji}).`
                    : `✅ **${slot.label}** actualizado a ${resolved.value}${resolved.resolvedFromName ? ' *(encontrado en tu servidor)*' : ''}.`;

                await submitted.followUp({
                    content: confirmText,
                    flags: MessageFlags.Ephemeral,
                }).catch(() => null);
            }
        });

        collector.on('end', async () => {
            try {
                await interaction.editReply(buildEmojisPanelPayload(interaction.guild, state, true));
            } catch {
                // La interacción efímera pudo expirar
            }
        });
    },
};