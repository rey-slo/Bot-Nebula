const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
} = require('discord.js');

const NAMED_COLORS = {
    rojo: 0xed4245,
    red: 0xed4245,
    verde: 0x57f287,
    green: 0x57f287,
    azul: 0x3498db,
    blue: 0x3498db,
    amarillo: 0xfee75c,
    yellow: 0xfee75c,
    naranja: 0xe67e22,
    orange: 0xe67e22,
    morado: 0x9b59b6,
    purple: 0x9b59b6,
    rosa: 0xeb459e,
    pink: 0xeb459e,
    negro: 0x1e1f22,
    black: 0x1e1f22,
    blanco: 0xffffff,
    white: 0xffffff,
    discord: 0x5865f2,
    blurple: 0x5865f2,
    dorado: 0xf1c40f,
    gold: 0xf1c40f,
    celeste: 0x1abc9c,
    cyan: 0x1abc9c,
};

function parseEmbedColor(input) {
    if (!input) return 0x5865f2;
    if (typeof input !== 'string') return null;
    const cleaned = input.trim().toLowerCase();

    if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, cleaned)) {
        return NAMED_COLORS[cleaned];
    }

    const hexMatch = cleaned.match(/^#?([0-9a-f]{6})$/i);
    if (hexMatch) {
        return Number.parseInt(hexMatch[1], 16);
    }

    return null;
}

function isValidHttpUrl(value) {
    if (!value) return true;
        if (typeof value !== 'string') return false;
    try {
        const parsed = new URL(value.trim());
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function normalizeText(text) {
    if (!text) return null;
    return text.replace(/\\n/g, '\n');
}

function buildDiscordEmbed(data) {
    const embed = new EmbedBuilder().setColor(data.color ?? 0x5865f2);

    if (data.title) {
        embed.setTitle(data.title);
    }

    if (data.url) {
        embed.setURL(data.url);
    }

    if (data.description) {
        embed.setDescription(normalizeText(data.description));
    }
    if (Array.isArray(data.fields) && data.fields.length) {
        embed.addFields(data.fields.slice(0, 25).map((field) => ({
            name: field.name,
            value: normalizeText(field.value),
            inline: Boolean(field.inline),
        })));
    }
    if (data.author) {
        const authorPayload = { name: data.author };
        if (data.authorIcon) {
            authorPayload.iconURL = data.authorIcon;
        }
        embed.setAuthor(authorPayload);
    }

    if (data.thumbnail) {
        embed.setThumbnail(data.thumbnail);
    }

    if (data.image) {
        embed.setImage(data.image);
    }

    if (data.footer) {
        const footerPayload = { text: data.footer };
        if (data.footerIcon) {
            footerPayload.iconURL = data.footerIcon;
        }
        embed.setFooter(footerPayload);
    }

    if (data.timestamp) {
        embed.setTimestamp();
    }

    return embed;
}
function buildDiscordComponents(buttons) {
    if (!Array.isArray(buttons) || buttons.length === 0) return [];
    const row = new ActionRowBuilder().addComponents(
        buttons.slice(0, 5).map((button) =>
            new ButtonBuilder()
                .setLabel(button.label)
                .setStyle(ButtonStyle.Link)
                .setURL(button.url)
        )
    );
    return [row];
}
module.exports = {
    parseEmbedColor,
    isValidHttpUrl,
    buildDiscordEmbed,
    buildDiscordComponents,
};