const crypto = require('node:crypto');
const {
    ApplicationCommandOptionType,
    ComponentType,
    PermissionFlagsBits,
} = require('discord.js');
const { evaluateCommandAccess } = require('./commandAccess');

const collectors = new Map();
const MAX_COLLECTORS = 200;
const MAX_COLLECTOR_TTL_MS = 5 * 60 * 1000;
const DISCORD_ID_PATTERN = /^\d{15,22}$/;

function getCommandSchema(command) {
    return command?.data?.toJSON?.() || null;
}

function selectOptionDefinitions(schema, selection = {}) {
    const rootOptions = schema.options || [];
    const groups = rootOptions.filter((option) => option.type === ApplicationCommandOptionType.SubcommandGroup);
    const subcommands = rootOptions.filter((option) => option.type === ApplicationCommandOptionType.Subcommand);

    if (groups.length || subcommands.length) {
        if (groups.length) {
            const group = groups.find((option) => option.name === selection.subcommandGroup);
            if (!group) throw new Error('Selecciona un grupo de subcomandos válido.');
            const subcommand = (group.options || []).find(
                (option) => option.type === ApplicationCommandOptionType.Subcommand
                    && option.name === selection.subcommand
            );
            if (!subcommand) throw new Error('Selecciona un subcomando válido.');
            return { groupName: group.name, subcommandName: subcommand.name, options: subcommand.options || [] };
        }

        const subcommand = subcommands.find((option) => option.name === selection.subcommand);
        if (!subcommand) throw new Error('Selecciona un subcomando válido.');
        return { groupName: null, subcommandName: subcommand.name, options: subcommand.options || [] };
    }

    if (selection.subcommandGroup || selection.subcommand) {
        throw new Error('Este comando no tiene subcomandos.');
    }
    return { groupName: null, subcommandName: null, options: rootOptions };
}

function parsePrimitiveOption(option, raw) {
    if (raw === undefined || raw === null || raw === '') {
        if (option.required) throw new Error(`El campo "${option.name}" es obligatorio.`);
        return undefined;
    }

    let value = raw;
    switch (option.type) {
        case ApplicationCommandOptionType.String:
            if (typeof value !== 'string') value = String(value);
            if (option.min_length !== undefined && value.length < option.min_length) {
                throw new Error(`"${option.name}" requiere al menos ${option.min_length} caracteres.`);
            }
            if (option.max_length !== undefined && value.length > option.max_length) {
                throw new Error(`"${option.name}" admite como máximo ${option.max_length} caracteres.`);
            }
            if (option.choices?.length && !option.choices.some((choice) => choice.value === value)) {
                throw new Error(`El valor de "${option.name}" no es una opción válida.`);
            }
            return value;
        case ApplicationCommandOptionType.Integer:
        case ApplicationCommandOptionType.Number: {
            value = Number(value);
            if (!Number.isFinite(value)
                || (option.type === ApplicationCommandOptionType.Integer && !Number.isInteger(value))) {
                throw new Error(`"${option.name}" debe ser un número válido.`);
            }
            if (option.min_value !== undefined && value < option.min_value) {
                throw new Error(`"${option.name}" debe ser al menos ${option.min_value}.`);
            }
            if (option.max_value !== undefined && value > option.max_value) {
                throw new Error(`"${option.name}" no puede superar ${option.max_value}.`);
            }
            return value;
        }
        case ApplicationCommandOptionType.Boolean:
            if (value === true || value === 'true') return true;
            if (value === false || value === 'false') return false;
            throw new Error(`"${option.name}" debe ser verdadero o falso.`);
        case ApplicationCommandOptionType.User:
        case ApplicationCommandOptionType.Channel:
        case ApplicationCommandOptionType.Role:
        case ApplicationCommandOptionType.Mentionable:
            value = String(value);
            if (!DISCORD_ID_PATTERN.test(value)) {
                throw new Error(`Selecciona un usuario, canal o rol válido para "${option.name}".`);
            }
            return value;
        default:
            throw new Error(`El tipo de opción de "${option.name}" no es compatible con el Dashboard.`);
    }
}

function validateSlashOptions(schema, selection = {}) {
    const selected = selectOptionDefinitions(schema, selection);
    const rawValues = selection.values && typeof selection.values === 'object' && !Array.isArray(selection.values)
        ? selection.values
        : {};
    const allowedNames = new Set(selected.options.map((option) => option.name));
    for (const name of Object.keys(rawValues)) {
        if (!allowedNames.has(name)) throw new Error(`La opción "${name}" no pertenece a este comando.`);
    }

    const values = {};
    for (const option of selected.options) {
        const parsed = parsePrimitiveOption(option, rawValues[option.name]);
        if (parsed !== undefined) values[option.name] = parsed;
    }
    return { ...selected, values };
}

async function resolveOptions(client, guild, member, definitions, values) {
    const resolved = { ...values };
    for (const option of definitions) {
        const id = values[option.name];
        if (!id) continue;

        if (option.type === ApplicationCommandOptionType.User) {
            const targetMember = await guild.members.fetch({ user: id, force: true }).catch(() => null);
            if (!targetMember) throw new Error(`El usuario de "${option.name}" no pertenece a este servidor.`);
            resolved[option.name] = targetMember.user;
        } else if (option.type === ApplicationCommandOptionType.Channel) {
            const channel = await guild.channels.fetch(id).catch(() => null);
            if (!channel || (option.channel_types?.length && !option.channel_types.includes(channel.type))) {
                throw new Error(`El canal de "${option.name}" no existe o no es del tipo permitido.`);
            }
            if (!channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) {
                throw new Error(`No puedes ver el canal de "${option.name}".`);
            }
            resolved[option.name] = channel;
        } else if (option.type === ApplicationCommandOptionType.Role) {
            const role = await guild.roles.fetch(id).catch(() => null);
            if (!role) throw new Error(`No se encontró el rol de "${option.name}" en este servidor.`);
            resolved[option.name] = role;
        } else if (option.type === ApplicationCommandOptionType.Mentionable) {
            const role = await guild.roles.fetch(id).catch(() => null);
            if (role) {
                resolved[option.name] = role;
                continue;
            }
            const user = await client.users.fetch(id).catch(() => null);
            if (!user) throw new Error(`No se encontró el usuario o rol de "${option.name}".`);
            const targetMember = await guild.members.fetch({ user: id, force: true }).catch(() => null);
            if (!targetMember) throw new Error(`El usuario de "${option.name}" no pertenece a este servidor.`);
            resolved[option.name] = targetMember.user;
        }
    }
    return resolved;
}

function createOptionsAdapter(selection, resolvedValues) {
    const getValue = (name, required) => {
        const value = resolvedValues[name];
        if ((value === undefined || value === null) && required) {
            throw new Error(`Falta la opción obligatoria "${name}".`);
        }
        return value ?? null;
    };

    return {
        data: [],
        getSubcommand: (required = true) => {
            if (!selection.subcommandName && required) throw new Error('Este comando requiere un subcomando.');
            return selection.subcommandName;
        },
        getSubcommandGroup: (required = true) => {
            if (!selection.groupName && required) throw new Error('Este comando requiere un grupo de subcomandos.');
            return selection.groupName;
        },
        getString: (name, required = false) => getValue(name, required),
        getInteger: (name, required = false) => getValue(name, required),
        getNumber: (name, required = false) => getValue(name, required),
        getBoolean: (name, required = false) => getValue(name, required),
        getUser: (name, required = false) => getValue(name, required),
        getChannel: (name, required = false) => getValue(name, required),
        getRole: (name, required = false) => getValue(name, required),
        getMentionable: (name, required = false) => getValue(name, required),
        getFocused: () => { throw new Error('El autocompletado no forma parte de una ejecución de comando.'); },
    };
}

function normalizeForJson(value, seen = new WeakSet()) {
    if (value === null || value === undefined || typeof value === 'string'
        || typeof value === 'number' || typeof value === 'boolean') return value ?? null;
    if (typeof value === 'bigint') return value.toString();
    if (Buffer.isBuffer(value)) {
        if (value.length > 2 * 1024 * 1024) return { omitted: true, reason: 'attachment_too_large' };
        return { base64: value.toString('base64') };
    }
    if (Array.isArray(value)) return value.map((item) => normalizeForJson(item, seen));
    if (typeof value !== 'object') return undefined;
    if (seen.has(value)) return undefined;
    seen.add(value);

    if (value instanceof Date) return value.toISOString();
    if (typeof value.toJSON === 'function') {
        try {
            return normalizeForJson(value.toJSON(), seen);
        } catch {
            return undefined;
        }
    }

    const normalized = {};
    for (const [key, nested] of Object.entries(value)) {
        if (typeof nested === 'function' || key.startsWith('_')) continue;
        const result = normalizeForJson(nested, seen);
        if (result !== undefined) normalized[key] = result;
    }
    return normalized;
}

function makeMessageHandle(interaction) {
    return {
        createMessageComponentCollector(options = {}) {
            return createCollector(interaction, options);
        },
    };
}

function createCollector(interaction, options) {
    if (collectors.size >= MAX_COLLECTORS) {
        throw new Error('Hay demasiados comandos interactivos abiertos. Cierra uno e inténtalo de nuevo.');
    }
    const id = crypto.randomUUID();
    const ttl = Math.max(1000, Math.min(Number(options.time) || 120_000, MAX_COLLECTOR_TTL_MS));
    const collector = {
        id,
        ownerId: interaction.user.id,
        guildId: interaction.guildId,
        commandName: interaction.commandName,
        interaction,
        collectHandlers: [],
        endHandlers: [],
        active: true,
        timer: null,
        endPromise: Promise.resolve(),
        on(eventName, handler) {
            if (eventName === 'collect') this.collectHandlers.push(handler);
            if (eventName === 'end') this.endHandlers.push(handler);
            return this;
        },
        stop(reason = 'user') {
            if (!this.active) return this.endPromise;
            this.active = false;
            clearTimeout(this.timer);
            collectors.delete(this.id);
            this.endPromise = Promise.all(
                this.endHandlers.map((handler) => Promise.resolve(handler([], reason)).catch((error) => {
                    console.error(`Error finalizando comando interactivo ${this.commandName}:`, error);
                }))
            );
            return this.endPromise;
        },
        async dispatch(component) {
            if (!this.active) throw new Error('Esta interacción expiró. Ejecuta el comando de nuevo.');
            for (const handler of this.collectHandlers) await handler(component);
            await this.endPromise;
        },
    };

    collector.timer = setTimeout(() => {
        void collector.stop('time');
    }, ttl);
    collector.timer.unref?.();
    collectors.set(id, collector);
    interaction.collectorId = id;
    return collector;
}

function createCommandInteraction({ client, guild, user, member, channel, commandName, options }) {
    const responses = [];
    const interaction = {
        client,
        guild,
        guildId: guild.id,
        user,
        member,
        memberPermissions: channel?.permissionsFor(member) || member.permissions,
        channel,
        channelId: channel?.id || null,
        commandName,
        options,
        replied: false,
        deferred: false,
        collectorId: null,
        responses,
        reply(payload) {
            this.replied = true;
            responses[0] = payload;
            return Promise.resolve(makeMessageHandle(this));
        },
        deferReply() {
            this.deferred = true;
            return Promise.resolve();
        },
        editReply(payload) {
            this.replied = true;
            responses[0] = payload;
            return Promise.resolve(makeMessageHandle(this));
        },
        followUp(payload) {
            responses.push(payload);
            return Promise.resolve(makeMessageHandle(this));
        },
        respond() {
            return Promise.resolve();
        },
    };

    return interaction;
}

function createComponentInteraction(interaction, payload, actor) {
    const values = Array.isArray(payload.values) ? payload.values : [];
    return {
        user: actor,
        customId: payload.customId,
        values,
        componentType: values.length ? ComponentType.StringSelect : ComponentType.Button,
        async reply(response) {
            interaction.responses.push(response);
            return makeMessageHandle(interaction);
        },
        async followUp(response) {
            interaction.responses.push(response);
            return makeMessageHandle(interaction);
        },
        async update(response) {
            interaction.responses[0] = response;
            return makeMessageHandle(interaction);
        },
        async deferUpdate() {},
    };
}

function getDashboardCommandResult(interaction) {
    return {
        messages: interaction.responses.map((response) => normalizeForJson(response)),
        collectorId: interaction.collectorId,
    };
}

async function executeDashboardCommand({ client, guild, user, member, channel, commandName, selection }) {
    const command = authorizeDashboardCommand({ client, guild, user, member, channel, commandName });
    const schema = getCommandSchema(command);
    const selected = validateSlashOptions(schema, selection);
    const resolvedValues = await resolveOptions(client, guild, member, selected.options, selected.values);
    const options = createOptionsAdapter(selected, resolvedValues);
    const interaction = createCommandInteraction({
        client,
        guild,
        user,
        member,
        channel,
        commandName,
        options,
    });

    try {
        await command.execute(interaction);
    } catch (error) {
        error.statusCode = error.statusCode || 500;
        throw error;
    }
    return getDashboardCommandResult(interaction);
}

function authorizeDashboardCommand({ client, guild, user, member, channel, commandName }) {
    const command = client.commands.get(commandName);
    if (!command) throw new Error('Comando no encontrado.');
    const schema = getCommandSchema(command);
    if (!schema) throw new Error('El comando no tiene un esquema válido.');

    const memberPermissions = channel?.permissionsFor(member) || member.permissions;
    const access = evaluateCommandAccess({
        guild,
        guildId: guild.id,
        user,
        member,
        memberPermissions,
    }, commandName);
    if (!access.allowed) {
        const error = new Error(access.reason || 'No tienes permiso para usar este comando.');
        error.statusCode = 403;
        throw error;
    }

    if (schema.default_member_permissions
        && !memberPermissions.has(BigInt(schema.default_member_permissions))) {
        const error = new Error('No tienes los permisos de Discord requeridos para este comando.');
        error.statusCode = 403;
        throw error;
    }
    return command;
}

function requiresDashboardConfirmation(commandName, selection = {}) {
    if (commandName === 'configurar-comando') return false;
    if (commandName === 'quitar-anuncio' && !selection.values?.nombre) return false;
    const action = [
        commandName,
        selection.subcommandGroup,
        selection.subcommand,
        selection.values?.accion,
    ]
        .filter(Boolean)
        .join('-')
        .toLowerCase();
    return /(^|[-_])(ban|kick|timeout|unban|unwarn|clear|delete|remove|eliminar|quitar|reset|limpiar|cerrar|lock|unlock|desactivar|unexclude|disable)([-_]|$)/.test(action);
}

async function dispatchDashboardComponent({ collectorId, user, guildId, payload, authorize }) {
    const collector = collectors.get(collectorId);
    if (!collector || !collector.active) {
        throw new Error('Esta interacción expiró. Ejecuta el comando de nuevo.');
    }
    if (collector.ownerId !== user.id || collector.guildId !== guildId) {
        const error = new Error('Esta interacción pertenece a otra sesión o servidor.');
        error.statusCode = 403;
        throw error;
    }
    if (authorize) await authorize(collector.commandName, collector.interaction.channel);

    const component = createComponentInteraction(collector.interaction, payload, user);
    await collector.dispatch(component);
    return getDashboardCommandResult(collector.interaction);
}

function listCommandSchemas(client, guild, member) {
    return Array.from(client.commands.values())
        .map((command) => getCommandSchema(command))
        .filter((schema) => {
            if (!schema) return false;
            const access = evaluateCommandAccess({
                guild,
                guildId: guild.id,
                user: member.user,
                member,
                memberPermissions: member.permissions,
            }, schema.name);
            return access.allowed
                && (!schema.default_member_permissions
                    || member.permissions.has(BigInt(schema.default_member_permissions)));
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
    dispatchDashboardComponent,
    executeDashboardCommand,
    authorizeDashboardCommand,
    getDashboardCommandResult,
    getCommandSchema,
    listCommandSchemas,
    parsePrimitiveOption,
    requiresDashboardConfirmation,
    resolveOptions,
    selectOptionDefinitions,
    validateSlashOptions,
};
