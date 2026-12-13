require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const {
    Client,
    Collection,
    Events,
    GatewayIntentBits,
    MessageFlags,
    ActivityType,
    EmbedBuilder,
    PermissionFlagsBits,
    REST,
    Routes,
} = require('discord.js');
const {
    ensureStorageFiles,
    getExpiredMutes,
    removeActiveMute,
    getLogChannel,
} = require('./utils/storage');
const { notifyUserUnbanned } = require('./utils/moderation');
const { loadXpStorage, flushXpStorage } = require('./utils/xpStorage');
const { handleXpMessage, processVoiceXpTick } = require('./utils/xpEngine');
const { loadAnnouncements, processScheduledAnnouncements } = require('./utils/announcements');
const { loadBackupConfig, processScheduledBackups } = require('./utils/backupManager');
const {
    loadSecurityConfig,
    handleAutomodMessage,
    handleAntiRaidJoin,
    handleAntiRaidButton,
} = require('./utils/automod');
const {
    loadCommunityConfig,
    handleGuildMemberAdd,
    handleGuildMemberRemove,
    handleAutoroleInteraction,
} = require('./utils/welcomeAutoroles');
const { loadSuggestions, handleSuggestionVote } = require('./utils/suggestions');
const { loadTickets, handleTicketInteraction } = require('./utils/tickets');
const { loadCommandRules, evaluateCommandAccess } = require('./utils/commandAccess');
const { loadIntelligenceStorage, flushIntelligenceStorage } = require('./utils/intelligenceStore');
const {
    recordMessageMetric,
    recordMemberFlow,
    runPeriodicIntelligenceCheck,
} = require('./utils/intelligenceEngine');
const { loadAppsConfig, handleApplicationInteraction } = require('./utils/applications');
const {
    loadVoiceRooms,
    handleVoiceStateUpdate,
    cleanupOrphanedVoiceRooms,
    handleVoiceRoomInteraction,
} = require('./utils/voiceRooms');
const { loadCustomEmojis } = require('./utils/customEmojis');
const { loadVerificationStore } = require('./utils/verificationStore');
const {
    assignUnverifiedRoleOnJoin,
    recordRecentBanForAntiAlt,
} = require('./utils/verificationEngine');
const { handleVerificationButton } = require('./commands/verificacion');
const { startDashboardServer } = require('./utils/dashboardServer');

const token = process.env.TOKEN;
const clientId = process.env.CLIENT_ID;

if (!token || !clientId) {
    console.error('❌ ERROR: Faltan las variables de entorno obligatorias TOKEN y/o CLIENT_ID.');
    console.error('👉 Configúralas en la pestaña Entorno de Bot-Hosting.net o Render.');
    process.exit(1);
}

// Inicializar todos los almacenes de datos
ensureStorageFiles();
loadXpStorage();
loadAnnouncements();
loadBackupConfig();
loadSecurityConfig();
loadCommunityConfig();
loadSuggestions();
loadTickets();
loadCommandRules();
loadIntelligenceStorage();
loadAppsConfig();
loadVoiceRooms();
loadCustomEmojis();
loadVerificationStore();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
    ],
});

client.commands = new Collection();
const commandsJson = [];

const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));

for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);

    if ('data' in command && 'execute' in command) {
        client.commands.set(command.data.name, command);
        commandsJson.push(command.data.toJSON());
    } else {
        console.warn(`⚠️ [ADVERTENCIA] El archivo ${filePath} no exporta "data" y "execute".`);
    }
}

let isCheckingMutes = false;

async function processExpiredMutes(readyClient) {
    if (isCheckingMutes) return;
    isCheckingMutes = true;

    try {
        const expiredMutes = getExpiredMutes(Date.now());

        for (const mute of expiredMutes) {
            try {
                const guild = await readyClient.guilds.fetch(mute.guildId).catch(() => null);
                if (!guild) {
                    removeActiveMute(mute.guildId, mute.userId);
                    continue;
                }

                const member = await guild.members.fetch(mute.userId).catch(() => null);
                if (!member) {
                    removeActiveMute(mute.guildId, mute.userId);
                    continue;
                }

                if (member.roles.cache.has(mute.roleId)) {
                    const botMember = guild.members.me;
                    if (botMember && botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
                        await member.roles.remove(
                            mute.roleId,
                            'Fin automático del tiempo de silencio (Muted) por advertencia'
                        );

                        const logChannelId = getLogChannel(guild.id);
                        if (logChannelId) {
                            const logChannel = await guild.channels.fetch(logChannelId).catch(() => null);
                            if (logChannel && logChannel.isTextBased()) {
                                const unmuteEmbed = new EmbedBuilder()
                                    .setColor(0x57f287)
                                    .setTitle('🔊 Rol Muted Retirado Automáticamente')
                                    .addFields(
                                        { name: '👤 Usuario', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
                                        { name: '📝 Motivo', value: 'Tiempo de silencio expirado', inline: true }
                                    )
                                    .setTimestamp();

                                await logChannel.send({ embeds: [unmuteEmbed] }).catch(() => null);
                            }
                        }
                    }
                }

                removeActiveMute(mute.guildId, mute.userId);
            } catch (err) {
                console.error(`⚠️ Error al retirar mute expirado (${mute.userId}):`, err.message);
            }
        }
    } finally {
        isCheckingMutes = false;
    }
}

client.once(Events.ClientReady, async (readyClient) => {
    console.log(`✅ Bot conectado como ${readyClient.user.tag} (ID: ${readyClient.user.id})`);
    console.log(`📦 Comandos cargados: ${client.commands.size}`);

    readyClient.user.setPresence({
        activities: [
            {
                name: 'Desarrollado por Rey 24/7',
                state: 'Desarrollado por Rey 24/7',
                type: ActivityType.Custom,
            },
        ],
        status: 'online',
    });

    const rest = new REST({ version: '10' }).setToken(token);

    try {
        console.log(`🔄 Registrando ${commandsJson.length} comandos slash (/) en Discord...`);
        await rest.put(
            Routes.applicationCommands(clientId),
            { body: commandsJson }
        );
        console.log(`✅ Se registraron ${commandsJson.length} comandos slash correctamente en Discord.`);
    } catch (error) {
        console.error('❌ Error al registrar los comandos slash:', error);
    }

    await cleanupOrphanedVoiceRooms(readyClient);
    await processExpiredMutes(readyClient);
    await processScheduledAnnouncements(readyClient);
    await processScheduledBackups(readyClient);
    await runPeriodicIntelligenceCheck(readyClient);

    setInterval(() => processExpiredMutes(readyClient), 15_000);
    setInterval(() => processVoiceXpTick(readyClient), 15_000);
    setInterval(() => processScheduledAnnouncements(readyClient), 20_000);
    setInterval(() => processScheduledBackups(readyClient), 60_000);
    setInterval(() => runPeriodicIntelligenceCheck(readyClient), 30 * 60 * 1000);

    // Iniciar servidor web del Dashboard Privado
    startDashboardServer(readyClient);
});

client.on(Events.GuildBanRemove, async (ban) => {
    try {
        await notifyUserUnbanned(
            client,
            ban.guild,
            ban.user,
            'Apelación aceptada / Baneo levantado manualmente'
        );
    } catch (error) {
        console.error('❌ Error en GuildBanRemove:', error);
    }
});

client.on(Events.GuildBanAdd, async (ban) => {
    try {
        recordRecentBanForAntiAlt(ban.guild.id, ban.user);
    } catch (error) {
        console.error('❌ Error registrando baneo para protección anti-alt:', error);
    }
});

client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    try {
        await handleVoiceStateUpdate(oldState, newState);
    } catch (error) {
        console.error('❌ Error en VoiceStateUpdate:', error);
    }
});

client.on(Events.MessageCreate, async (message) => {
    try {
        const blockedByAutomod = await handleAutomodMessage(message);
        if (blockedByAutomod) return;

        if (message.guild && message.author && !message.author.bot && !message.system) {
            recordMessageMetric(message.guild.id, message.channel.id, message.author.id);
        }

        await handleXpMessage(message);
    } catch (error) {
        console.error('❌ Error en MessageCreate:', error);
    }
});

client.on(Events.GuildMemberAdd, async (member) => {
    try {
        if (member.guild && member.user && !member.user.bot) {
            recordMemberFlow(member.guild, 'join');
        }
        await handleAntiRaidJoin(member);
        await assignUnverifiedRoleOnJoin(member);
        await handleGuildMemberAdd(member);
    } catch (error) {
        console.error('❌ Error en GuildMemberAdd:', error);
    }
});

client.on(Events.GuildMemberRemove, async (member) => {
    try {
        if (member.guild && member.user && !member.user.bot) {
            recordMemberFlow(member.guild, 'leave');
        }
        await handleGuildMemberRemove(member);
    } catch (error) {
        console.error('❌ Error en GuildMemberRemove:', error);
    }
});

client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isAutocomplete()) {
        const command = client.commands.get(interaction.commandName);
        if (!command || typeof command.autocomplete !== 'function') return;

        const access = evaluateCommandAccess(interaction, interaction.commandName);
        if (!access.allowed) {
            await interaction.respond([]).catch(() => null);
            return;
        }

        try {
            await command.autocomplete(interaction);
        } catch (error) {
            console.error(`❌ Error en autocomplete de /${interaction.commandName}:`, error);
        }
        return;
    }

    // Router global para formularios modales persistentes
    if (interaction.isModalSubmit()) {
        try {
            const id = interaction.customId || '';

            if (id === 'tk_close_modal' || id === 'app_modal_1' || id.startsWith('tk_open_modal:')) {
                await handleTicketInteraction(interaction);
                return;
            }

            if (id === 'app_modal_2' || id === 'app_modal_3' || id.startsWith('app_reject_modal:')) {
                await handleApplicationInteraction(interaction);
                return;
            }

            if (id.startsWith('vr_rename_modal') || id.startsWith('vr_limit_modal')) {
                await handleVoiceRoomInteraction(interaction);
                return;
            }
        } catch (modalError) {
            console.error('❌ Error manejando formulario modal:', modalError);
        }
        return;
    }

    // Router global para botones y menús persistentes (sobreviven reinicios)
    if (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isUserSelectMenu()) {
        try {
            const id = interaction.customId || '';

            if (id === 'verif_start' || id.startsWith('verif_rev_')) {
                await handleVerificationButton(interaction);
                return;
            }

            if (id === 'antiraid_off' || id === 'antiraid_keep') {
                await handleAntiRaidButton(interaction);
                return;
            }

            if (id.startsWith('ar_btn:') || id.startsWith('ar_menu:')) {
                await handleAutoroleInteraction(interaction);
                return;
            }

            if (id.startsWith('sug_up:') || id.startsWith('sug_down:')) {
                await handleSuggestionVote(interaction);
                return;
            }

            if (id === 'tk_open' || id === 'tk_claim' || id === 'tk_close') {
                await handleTicketInteraction(interaction);
                return;
            }

            if (
                id.startsWith('app_step2:') ||
                id.startsWith('app_step3:') ||
                id.startsWith('app_analyze:') ||
                id.startsWith('app_accept:') ||
                id.startsWith('app_reject:')
            ) {
                await handleApplicationInteraction(interaction);
                return;
            }

            if (id.startsWith('vr_')) {
                await handleVoiceRoomInteraction(interaction);
                return;
            }
        } catch (componentError) {
            console.error('❌ Error manejando componente interactivo:', componentError);
        }
        return;
    }

    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);

    if (!command) {
        console.error(`❌ No se encontró el comando /${interaction.commandName}.`);
        return;
    }

    const access = evaluateCommandAccess(interaction, interaction.commandName);
    if (!access.allowed) {
        return interaction.reply({
            content: `❌ ${access.reason || 'No tienes permiso para utilizar este comando.'}`,
            flags: MessageFlags.Ephemeral,
        });
    }

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(`❌ Error ejecutando /${interaction.commandName}:`, error);

        const errorPayload = {
            content: '❌ Ocurrió un error inesperado al ejecutar este comando.',
            flags: MessageFlags.Ephemeral,
        };

        try {
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(errorPayload);
            } else {
                await interaction.reply(errorPayload);
            }
        } catch (replyError) {
            console.error('❌ No se pudo enviar el mensaje de error al usuario:', replyError);
        }
    }
});

function handleGracefulShutdown() {
    flushXpStorage();
    flushIntelligenceStorage();
    process.exit(0);
}

process.on('SIGINT', handleGracefulShutdown);
process.on('SIGTERM', handleGracefulShutdown);

client.on(Events.Error, (error) => {
    console.error('❌ Error del cliente de Discord:', error);
});

process.on('unhandledRejection', (reason) => {
    console.error('❌ Promesa rechazada sin manejar:', reason);
});

process.on('uncaughtException', (error) => {
    console.error('❌ Excepción no capturada:', error);
});

client.login(token);