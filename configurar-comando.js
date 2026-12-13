const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    UserSelectMenuBuilder,
    RoleSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const {
    getGuildCommandRules,
    getCommandRule,
    hasAnyCustomRule,
    saveCommandRule,
    resetCommandRule,
} = require('../utils/commandAccess');

const ACTION_LABELS = {
    allow_user: '🟢 Autorizar Usuario(s)',
    deny_user: '🔴 Restringir Usuario(s)',
    allow_role: '🟢 Autorizar Rol(es)',
    deny_role: '🔴 Restringir Rol(es)',
    remove_user: '🗑️ Quitar regla de Usuario(s)',
    remove_role: '🗑️ Quitar regla de Rol(es)',
};

function formatMentions(ids, type) {
    if (!ids || ids.length === 0) return 'Ninguno';
    return ids.map((id) => (type === 'role' ? `<@&${id}>` : `<@${id}>`)).join(', ');
}

function getSortedCommandNames(client) {
    return Array.from(client.commands.keys())
        .filter((name) => name !== 'configurar-comando')
        .sort((a, b) => a.localeCompare(b));
}

function buildHomePayload(client, guildId, page = 1, disabled = false) {
    const allNames = getSortedCommandNames(client);
    const guildRules = getGuildCommandRules(guildId);

    const perPage = 25;
    const totalPages = Math.max(1, Math.ceil(allNames.length / perPage));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (currentPage - 1) * perPage;
    const slice = allNames.slice(startIdx, startIdx + perPage);

    const configuredList = Object.entries(guildRules)
        .filter(([, rule]) => hasAnyCustomRule(rule))
        .map(([cmd, rule]) => {
            const modeTag = rule.mode === 'whitelist' ? '🔒 Solo autorizados' : '🌐 Todos salvo restringidos';
            return `• \`/${cmd}\` — ${modeTag} (✅ ${rule.allowUsers.length + rule.allowRoles.length} | 🚫 ${rule.denyUsers.length + rule.denyRoles.length})`;
        });

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('🎛️ Control Individual de Comandos — Nébula Oficial')
        .setDescription(
            'Selecciona un comando en el menú de abajo para configurar quién puede utilizarlo.\n' +
            'Los cambios se guardan y aplican **al instante** sin reiniciar el bot.\n\n' +
            `**Comandos con reglas personalizadas (${configuredList.length}):**\n` +
            (configuredList.length > 0
                ? configuredList.slice(0, 15).join('\n')
                : 'Ninguno todavía (todos usan su configuración por defecto).')
        )
        .setFooter({ text: `Página ${currentPage} de ${totalPages} • ${allNames.length} comandos disponibles` })
        .setTimestamp();

    const menu = new StringSelectMenuBuilder()
        .setCustomId('cc_select_cmd')
        .setPlaceholder('Selecciona un comando para configurar...')
        .setDisabled(disabled)
        .addOptions(
            slice.map((cmdName) => {
                const hasCustom = hasAnyCustomRule(guildRules[cmdName]);
                return {
                    label: `/${cmdName}`,
                    value: cmdName,
                    description: hasCustom ? 'Tiene reglas personalizadas' : 'Configuración por defecto',
                    emoji: hasCustom ? '⚙️' : '🔹',
                };
            })
        );

    const components = [new ActionRowBuilder().addComponents(menu)];

    if (totalPages > 1) {
        components.push(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('cc_page_prev')
                    .setLabel('Lista Anterior')
                    .setEmoji('◀️')
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled || currentPage <= 1),
                new ButtonBuilder()
                    .setCustomId('cc_page_next')
                    .setLabel('Lista Siguiente')
                    .setEmoji('▶️')
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled || currentPage >= totalPages)
            )
        );
    }

    return { embeds: [embed], components, currentPage, totalPages };
}

function buildCommandDetailPayload(guildId, commandName, state, disabled = false) {
    const rule = getCommandRule(guildId, commandName);
    const modeLabel = rule.mode === 'whitelist'
        ? '🔒 **Solo autorizados** (solo entran usuarios/roles autorizados)'
        : '🌐 **Todos excepto restringidos** (cualquiera puede usarlo salvo los bloqueados)';

    const embed = new EmbedBuilder()
        .setColor(rule.mode === 'whitelist' ? 0xf1c40f : 0x5865f2)
        .setTitle(`⚙️ Configuración Individual — /${commandName}`)
        .setDescription(
            `**Modo actual:** ${modeLabel}\n` +
            '*(Los Administradores y el Dueño del servidor siempre conservan acceso.)*'
        )
        .addFields(
            { name: '✅ Usuarios Autorizados', value: formatMentions(rule.allowUsers, 'user'), inline: true },
            { name: '🚫 Usuarios Restringidos', value: formatMentions(rule.denyUsers, 'user'), inline: true },
            { name: '\u200B', value: '\u200B', inline: true },
            { name: '✅ Roles Autorizados', value: formatMentions(rule.allowRoles, 'role'), inline: true },
            { name: '🚫 Roles Restringidos', value: formatMentions(rule.denyRoles, 'role'), inline: true },
            { name: '\u200B', value: '\u200B', inline: true }
        )
        .setFooter({ text: 'Elige una acción en el menú para agregar o quitar usuarios/roles.' })
        .setTimestamp();

    if (state.pendingConfirm) {
        const confirmEmbed = new EmbedBuilder()
            .setColor(0xfee75c)
            .setTitle(`⚠️ Confirmar Cambio en /${commandName}`)
            .setDescription(state.pendingConfirm.summary)
            .setTimestamp();

        const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('cc_confirm')
                .setLabel('Confirmar Cambio')
                .setEmoji('✅')
                .setStyle(ButtonStyle.Success)
                .setDisabled(disabled),
            new ButtonBuilder()
                .setCustomId('cc_cancel')
                .setLabel('Cancelar')
                .setEmoji('❌')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(disabled)
        );

        return { embeds: [confirmEmbed], components: [confirmRow] };
    }

    const actionMenu = new StringSelectMenuBuilder()
        .setCustomId('cc_select_action')
        .setPlaceholder('1. Elige una acción para este comando...')
        .setDisabled(disabled)
        .addOptions(
            {
                label: 'Autorizar Usuario específico',
                value: 'allow_user',
                emoji: '🟢',
                default: state.selectedAction === 'allow_user',
            },
            {
                label: 'Restringir Usuario específico',
                value: 'deny_user',
                emoji: '🔴',
                default: state.selectedAction === 'deny_user',
            },
            {
                label: 'Autorizar Rol',
                value: 'allow_role',
                emoji: '🟢',
                default: state.selectedAction === 'allow_role',
            },
            {
                label: 'Restringir Rol',
                value: 'deny_role',
                emoji: '🔴',
                default: state.selectedAction === 'deny_role',
            },
            {
                label: 'Quitar regla de Usuario',
                value: 'remove_user',
                emoji: '🗑️',
                default: state.selectedAction === 'remove_user',
            },
            {
                label: 'Quitar regla de Rol',
                value: 'remove_role',
                emoji: '🗑️',
                default: state.selectedAction === 'remove_role',
            }
        );

    const components = [new ActionRowBuilder().addComponents(actionMenu)];

    if (
        state.selectedAction === 'allow_user' ||
        state.selectedAction === 'deny_user' ||
        state.selectedAction === 'remove_user'
    ) {
        const userPicker = new UserSelectMenuBuilder()
            .setCustomId('cc_pick_users')
            .setPlaceholder(`2. Selecciona usuario(s) para: ${ACTION_LABELS[state.selectedAction]}`)
            .setMinValues(1)
            .setMaxValues(5)
            .setDisabled(disabled);

        components.push(new ActionRowBuilder().addComponents(userPicker));
    } else if (
        state.selectedAction === 'allow_role' ||
        state.selectedAction === 'deny_role' ||
        state.selectedAction === 'remove_role'
    ) {
        const rolePicker = new RoleSelectMenuBuilder()
            .setCustomId('cc_pick_roles')
            .setPlaceholder(`2. Selecciona rol(es) para: ${ACTION_LABELS[state.selectedAction]}`)
            .setMinValues(1)
            .setMaxValues(5)
            .setDisabled(disabled);

        components.push(new ActionRowBuilder().addComponents(rolePicker));
    }

    const controlRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('cc_toggle_mode')
            .setLabel(rule.mode === 'whitelist' ? 'Cambiar a: Todos salvo restringidos' : 'Cambiar a: Solo autorizados')
            .setEmoji('🔄')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId('cc_ask_reset')
            .setLabel('Limpiar Reglas')
            .setEmoji('🧹')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled || !hasAnyCustomRule(rule)),
        new ButtonBuilder()
            .setCustomId('cc_back')
            .setLabel('Volver')
            .setEmoji('⬅️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled)
    );

    components.push(controlRow);
    return { embeds: [embed], components };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('configurar-comando')
        .setDescription('[Admin] Panel interactivo para controlar qué usuarios o roles pueden usar cada comando.')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ Este comando es exclusivo para Administradores.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const state = {
            page: 1,
            selectedCommand: null,
            selectedAction: null,
            pendingConfirm: null,
        };

        const initial = buildHomePayload(interaction.client, interaction.guildId, state.page);
        state.page = initial.currentPage;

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

            if (comp.customId === 'cc_page_prev') {
                state.page = Math.max(1, state.page - 1);
                const home = buildHomePayload(interaction.client, interaction.guildId, state.page);
                state.page = home.currentPage;
                return comp.update({ embeds: home.embeds, components: home.components });
            }

            if (comp.customId === 'cc_page_next') {
                state.page += 1;
                const home = buildHomePayload(interaction.client, interaction.guildId, state.page);
                state.page = home.currentPage;
                return comp.update({ embeds: home.embeds, components: home.components });
            }

            if (comp.customId === 'cc_select_cmd') {
                state.selectedCommand = comp.values[0];
                state.selectedAction = null;
                state.pendingConfirm = null;
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_back') {
                state.selectedCommand = null;
                state.selectedAction = null;
                state.pendingConfirm = null;
                const home = buildHomePayload(interaction.client, interaction.guildId, state.page);
                return comp.update({ embeds: home.embeds, components: home.components });
            }

            if (comp.customId === 'cc_select_action') {
                state.selectedAction = comp.values[0];
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_pick_users') {
                const userIds = comp.values;
                const mentions = formatMentions(userIds, 'user');
                state.pendingConfirm = {
                    type: 'apply_users',
                    action: state.selectedAction,
                    ids: userIds,
                    summary: `**Acción:** ${ACTION_LABELS[state.selectedAction]}\n**Usuario(s):** ${mentions}\n**Comando:** \`/${state.selectedCommand}\``,
                };
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_pick_roles') {
                const roleIds = comp.values;
                const mentions = formatMentions(roleIds, 'role');
                state.pendingConfirm = {
                    type: 'apply_roles',
                    action: state.selectedAction,
                    ids: roleIds,
                    summary: `**Acción:** ${ACTION_LABELS[state.selectedAction]}\n**Rol(es):** ${mentions}\n**Comando:** \`/${state.selectedCommand}\``,
                };
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_toggle_mode') {
                const currentRule = getCommandRule(interaction.guildId, state.selectedCommand);
                const nextMode = currentRule.mode === 'whitelist' ? 'blacklist' : 'whitelist';
                const nextLabel = nextMode === 'whitelist'
                    ? '🔒 Solo autorizados (Whitelist)'
                    : '🌐 Todos excepto restringidos';

                state.pendingConfirm = {
                    type: 'toggle_mode',
                    nextMode,
                    summary: `**Acción:** Cambiar modo de \`/${state.selectedCommand}\`\n**Nuevo modo:** ${nextLabel}`,
                };
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_ask_reset') {
                state.pendingConfirm = {
                    type: 'reset_command',
                    summary: `¿Seguro que deseas **eliminar todas las reglas personalizadas** de \`/${state.selectedCommand}\` y volver a su comportamiento por defecto?`,
                };
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_cancel') {
                state.pendingConfirm = null;
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }

            if (comp.customId === 'cc_confirm' && state.pendingConfirm) {
                const pending = state.pendingConfirm;
                const rule = getCommandRule(interaction.guildId, state.selectedCommand);

                if (pending.type === 'reset_command') {
                    resetCommandRule(interaction.guildId, state.selectedCommand);
                } else if (pending.type === 'toggle_mode') {
                    rule.mode = pending.nextMode;
                    saveCommandRule(interaction.guildId, state.selectedCommand, rule);
                } else if (pending.type === 'apply_users') {
                    for (const id of pending.ids) {
                        rule.allowUsers = rule.allowUsers.filter((u) => u !== id);
                        rule.denyUsers = rule.denyUsers.filter((u) => u !== id);
                        if (pending.action === 'allow_user') rule.allowUsers.push(id);
                        if (pending.action === 'deny_user') rule.denyUsers.push(id);
                    }
                    saveCommandRule(interaction.guildId, state.selectedCommand, rule);
                } else if (pending.type === 'apply_roles') {
                    for (const id of pending.ids) {
                        rule.allowRoles = rule.allowRoles.filter((r) => r !== id);
                        rule.denyRoles = rule.denyRoles.filter((r) => r !== id);
                        if (pending.action === 'allow_role') rule.allowRoles.push(id);
                        if (pending.action === 'deny_role') rule.denyRoles.push(id);
                    }
                    saveCommandRule(interaction.guildId, state.selectedCommand, rule);
                }

                state.pendingConfirm = null;
                const detail = buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state);
                return comp.update(detail);
            }
        });

        collector.on('end', async () => {
            try {
                const finalPayload = state.selectedCommand
                    ? buildCommandDetailPayload(interaction.guildId, state.selectedCommand, state, true)
                    : buildHomePayload(interaction.client, interaction.guildId, state.page, true);

                await interaction.editReply({
                    embeds: finalPayload.embeds,
                    components: finalPayload.components,
                });
            } catch {
                // La interacción efímera pudo expirar
            }
        });
    },
};