const fs = require('node:fs');
const path = require('node:path');
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const { applyXpDelta } = require('./xpEngine');
const { recordSuggestionMetric } = require('./intelligenceEngine');
const { addTimelineEvent } = require('./intelligenceStore');
const { evaluateUserAchievements } = require('./achievements');
const { getTextEmoji, getButtonEmoji } = require('./customEmojis');

const dataDir = path.join(__dirname, '..', 'data');
const suggestionsFile = path.join(dataDir, 'suggestions.json');

let suggestionsCache = null;

const STATUS_META = {
    pending: { label: 'En revisión', emojiKey: 'sug.pending', color: 0xf1c40f },
    approved: { label: 'Aprobada', emojiKey: 'sug.approved', color: 0x57f287 },
    rejected: { label: 'Rechazada', emojiKey: 'sug.rejected', color: 0xed4245 },
    implemented: { label: 'Implementada', emojiKey: 'sug.implemented', color: 0x9b59b6 },
};

function ensureSuggestionsFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(suggestionsFile)) {
        writeJsonAtomic(suggestionsFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadSuggestions() {
    ensureSuggestionsFile();

    if (!suggestionsCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(suggestionsFile, 'utf8'));
            suggestionsCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/suggestions.json:', error);
            suggestionsCache = { guilds: {} };
        }
    }

    return suggestionsCache;
}

function getGuildSuggestionStore(guildId) {
    const db = loadSuggestions();

    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            config: {
                channelId: null,
                threadEnabled: true,
                xpRewardOnApprove: 100,
            },
            nextId: 1,
            items: {},
        };
        writeJsonAtomic(suggestionsFile, db);
    }

    const store = db.guilds[guildId];
    store.config = {
        channelId: null,
        threadEnabled: true,
        xpRewardOnApprove: 100,
        ...(store.config || {}),
    };
    store.items = store.items && typeof store.items === 'object' ? store.items : {};

    return store;
}

function saveSuggestionsStore() {
    if (!suggestionsCache) return;
    writeJsonAtomic(suggestionsFile, suggestionsCache);
}

function buildSuggestionPayload(suggestion, authorUser = null, guild = null) {
    if (authorUser && suggestion.status === 'pending' && !suggestion.messageId && suggestion.guildId) {
        recordSuggestionMetric(suggestion.guildId);
    }

    const guildRef = guild || suggestion.guildId;
    const meta = STATUS_META[suggestion.status] || STATUS_META.pending;
    const upCount = Array.isArray(suggestion.upvoters) ? suggestion.upvoters.length : 0;
    const downCount = Array.isArray(suggestion.downvoters) ? suggestion.downvoters.length : 0;
    const totalVotes = upCount + downCount;
    const approvalRate = totalVotes > 0 ? Math.round((upCount / totalVotes) * 100) : 0;
    const isClosed = suggestion.status !== 'pending';

    const titleIcon = getTextEmoji(guildRef, 'sug.title');
    const statusIcon = getTextEmoji(guildRef, meta.emojiKey);
    const upIcon = getTextEmoji(guildRef, 'sug.up');
    const downIcon = getTextEmoji(guildRef, 'sug.down');
    const creatorIcon = getTextEmoji(guildRef, 'tk.creator');
    const statsIcon = getTextEmoji(guildRef, 'xp.activity');
    const staffIcon = getTextEmoji(guildRef, 'tk.status');

    const embed = new EmbedBuilder()
        .setColor(meta.color)
        .setTitle(`${titleIcon} Sugerencia #${suggestion.id} — Nébula Eterna`)
        .setDescription(suggestion.text)
        .addFields(
            { name: '📌 Estado', value: `${statusIcon} ${meta.label}`, inline: true },
            { name: `${creatorIcon} Autor`, value: `<@${suggestion.authorId}>`, inline: true },
            {
                name: `${statsIcon} Votación`,
                value: `${upIcon} **${upCount}** | ${downIcon} **${downCount}** (\`${approvalRate}% aprobación\`)`,
                inline: true,
            }
        )
        .setFooter({ text: `Sugerencia #${suggestion.id} • Nébula Eterna` })
        .setTimestamp(suggestion.createdAt || Date.now());

    if (authorUser) {
        embed.setThumbnail(authorUser.displayAvatarURL({ size: 256 }));
    } else if (suggestion.authorAvatar) {
        embed.setThumbnail(suggestion.authorAvatar);
    }

    if (suggestion.staffReason) {
        embed.addFields({
            name: `${staffIcon} Respuesta del Equipo`,
            value: `${suggestion.staffReason}${suggestion.resolvedBy ? `\n*(Por <@${suggestion.resolvedBy}>)*` : ''}`,
            inline: false,
        });
    }

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`sug_up:${suggestion.id}`)
            .setLabel(`A favor (${upCount})`)
            .setEmoji(getButtonEmoji(guildRef, 'sug.up'))
            .setStyle(ButtonStyle.Success)
            .setDisabled(isClosed),
        new ButtonBuilder()
            .setCustomId(`sug_down:${suggestion.id}`)
            .setLabel(`En contra (${downCount})`)
            .setEmoji(getButtonEmoji(guildRef, 'sug.down'))
            .setStyle(ButtonStyle.Danger)
            .setDisabled(isClosed)
    );

    return { embeds: [embed], components: [row] };
}

async function handleSuggestionVote(interaction) {
    if (!interaction.guild || !interaction.isButton()) return;

    const [action, rawId] = interaction.customId.split(':');
    if (!rawId || (action !== 'sug_up' && action !== 'sug_down')) return;

    const store = getGuildSuggestionStore(interaction.guildId);
    const suggestion = store.items[String(rawId)];

    if (!suggestion) {
        return interaction.reply({
            content: '❌ Esta sugerencia ya no se encuentra registrada en la base de datos.',
            flags: MessageFlags.Ephemeral,
        });
    }

    if (suggestion.status !== 'pending') {
        return interaction.reply({
            content: '🔒 Esta sugerencia ya fue cerrada por el Staff y no admite más votos.',
            flags: MessageFlags.Ephemeral,
        });
    }

    const userId = interaction.user.id;
    if (!Array.isArray(suggestion.upvoters)) suggestion.upvoters = [];
    if (!Array.isArray(suggestion.downvoters)) suggestion.downvoters = [];

    const hasUp = suggestion.upvoters.includes(userId);
    const hasDown = suggestion.downvoters.includes(userId);

    if (action === 'sug_up') {
        if (hasUp) {
            suggestion.upvoters = suggestion.upvoters.filter((id) => id !== userId);
        } else {
            suggestion.downvoters = suggestion.downvoters.filter((id) => id !== userId);
            suggestion.upvoters.push(userId);
        }
    } else if (action === 'sug_down') {
        if (hasDown) {
            suggestion.downvoters = suggestion.downvoters.filter((id) => id !== userId);
        } else {
            suggestion.upvoters = suggestion.upvoters.filter((id) => id !== userId);
            suggestion.downvoters.push(userId);
        }
    }

    saveSuggestionsStore();

    const updatedPayload = buildSuggestionPayload(suggestion, null, interaction.guild);
    await interaction.update(updatedPayload);
}

async function resolveSuggestion(interaction, { id, status, reason }) {
    const store = getGuildSuggestionStore(interaction.guildId);
    const suggestion = store.items[String(id)];

    if (!suggestion) {
        return { ok: false, message: `❌ No existe ninguna sugerencia con el ID \`#${id}\`.` };
    }

    suggestion.status = status;
    suggestion.staffReason = reason || 'Sin comentarios adicionales.';
    suggestion.resolvedBy = interaction.user.id;
    suggestion.resolvedAt = Date.now();

    let xpGranted = 0;
    const bonusXp = Number(store.config.xpRewardOnApprove) || 0;

    if (
        (status === 'approved' || status === 'implemented') &&
        bonusXp > 0 &&
        !suggestion.xpGranted
    ) {
        const authorMember = await interaction.guild.members.fetch(suggestion.authorId).catch(() => null);
        await applyXpDelta({
            guild: interaction.guild,
            member: authorMember,
            userId: suggestion.authorId,
            amount: bonusXp,
            type: 'suggestion_approved',
            reason: `Sugerencia #${suggestion.id} aprobada`,
            moderatorId: interaction.user.id,
            immediateSave: true,
        }).catch(() => null);

        suggestion.xpGranted = true;
        xpGranted = bonusXp;
    }

    if (status === 'approved' || status === 'implemented') {
        evaluateUserAchievements(interaction.guildId, suggestion.authorId, {
            force: true,
            suggestionApproved: true,
        });
    }

    if (status === 'implemented') {
        addTimelineEvent(interaction.guildId, {
            category: 'hito_auto',
            title: `Sugerencia #${suggestion.id} Implementada`,
            description: suggestion.text.slice(0, 350),
            authorId: interaction.user.id,
            autoGenerated: true,
        });
    }

    saveSuggestionsStore();

    const targetChannel = await interaction.guild.channels.fetch(suggestion.channelId).catch(() => null);
    if (targetChannel && targetChannel.isTextBased() && suggestion.messageId) {
        const msg = await targetChannel.messages.fetch(suggestion.messageId).catch(() => null);
        if (msg) {
            const payload = buildSuggestionPayload(suggestion, null, interaction.guild);
            await msg.edit(payload).catch(() => null);
        }
    }

    const authorUser = await interaction.client.users.fetch(suggestion.authorId).catch(() => null);
    if (authorUser) {
        const meta = STATUS_META[status] || STATUS_META.pending;
        const titleIcon = getTextEmoji(interaction.guild, 'sug.title');
        const statusIcon = getTextEmoji(interaction.guild, meta.emojiKey);
        const staffIcon = getTextEmoji(interaction.guild, 'tk.status');
        const boltIcon = getTextEmoji(interaction.guild, 'xp.bolt');

        const dmEmbed = new EmbedBuilder()
            .setColor(meta.color)
            .setTitle(`${titleIcon} Actualización sobre tu Sugerencia #${suggestion.id}`)
            .setDescription(`Tu sugerencia en **${interaction.guild.name}** cambió de estado a **${statusIcon} ${meta.label}**.`)
            .addFields(
                { name: '📝 Tu idea', value: suggestion.text.slice(0, 500), inline: false },
                { name: `${staffIcon} Respuesta del Staff`, value: suggestion.staffReason, inline: false }
            )
            .setTimestamp();

        if (xpGranted > 0) {
            dmEmbed.addFields({
                name: `${boltIcon} Recompensa`,
                value: `Has recibido **+${xpGranted} XP** por aportar una idea útil a la comunidad.`,
                inline: false,
            });
        }

        await authorUser.send({ embeds: [dmEmbed] }).catch(() => null);
    }

    return { ok: true, suggestion, xpGranted };
}

module.exports = {
    loadSuggestions,
    getGuildSuggestionStore,
    saveSuggestionsStore,
    buildSuggestionPayload,
    handleSuggestionVote,
    resolveSuggestion,
};