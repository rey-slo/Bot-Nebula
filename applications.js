const fs = require('node:fs');
const path = require('node:path');
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    PermissionFlagsBits,
    MessageFlags,
} = require('discord.js');
const { getWarnings, getLogChannel } = require('./storage');
const { getOrCreateUserXp } = require('./xpStorage');
const { addTimelineEvent } = require('./intelligenceStore');
const { getTextEmoji, getButtonEmoji } = require('./customEmojis');

const dataDir = path.join(__dirname, '..', 'data');
const appsConfigFile = path.join(dataDir, 'applications-config.json');

let appsCache = null;

function ensureAppsFile() {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(appsConfigFile)) {
        writeJsonAtomic(appsConfigFile, { guilds: {} });
    }
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function loadAppsConfig() {
    ensureAppsFile();
    if (!appsCache) {
        try {
            const parsed = JSON.parse(fs.readFileSync(appsConfigFile, 'utf8'));
            appsCache = parsed && typeof parsed === 'object' && parsed.guilds ? parsed : { guilds: {} };
        } catch (error) {
            console.error('❌ Error leyendo data/applications-config.json:', error);
            appsCache = { guilds: {} };
        }
    }
    return appsCache;
}

function getGuildAppsStore(guildId) {
    const db = loadAppsConfig();
    if (!db.guilds[guildId]) {
        db.guilds[guildId] = {
            trialRoleId: null,
            reviewChannelId: null,
            minLevel: 0,
            minServerDays: 0,
            pending: {},
            completed: {},
        };
        writeJsonAtomic(appsConfigFile, db);
    }

    const store = db.guilds[guildId];
    if (!store.pending || typeof store.pending !== 'object') store.pending = {};
    if (!store.completed || typeof store.completed !== 'object') store.completed = {};
    if (typeof store.reviewChannelId === 'undefined') store.reviewChannelId = null;
    if (typeof store.minLevel !== 'number') store.minLevel = 0;
    if (typeof store.minServerDays !== 'number') store.minServerDays = 0;

    return store;
}

function getGuildAppsConfig(guildId) {
    return getGuildAppsStore(guildId);
}

function saveGuildAppsConfig(guildId, updated) {
    const db = loadAppsConfig();
    db.guilds[guildId] = updated;
    writeJsonAtomic(appsConfigFile, db);
    return db.guilds[guildId];
}

function buildApplicationModalStep1(user) {
    const modal = new ModalBuilder()
        .setCustomId('app_modal_1')
        .setTitle('Postulación (Parte 1 de 3)');

    const q1 = new TextInputBuilder()
        .setCustomId('q1')
        .setLabel('1. ¿Cuál es tu usuario de Discord?')
        .setValue(user.username)
        .setStyle(TextInputStyle.Short)
        .setMinLength(2)
        .setMaxLength(80)
        .setRequired(true);

    const q2 = new TextInputBuilder()
        .setCustomId('q2')
        .setLabel('2. ¿Cuál es tu ID de Discord?')
        .setValue(user.id)
        .setStyle(TextInputStyle.Short)
        .setMinLength(15)
        .setMaxLength(25)
        .setRequired(true);

    const q3 = new TextInputBuilder()
        .setCustomId('q3')
        .setLabel('3. ¿Qué edad tienes?')
        .setPlaceholder('Ej: 18 años')
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(20)
        .setRequired(true);

    const q4 = new TextInputBuilder()
        .setCustomId('q4')
        .setLabel('4. ¿De qué país eres y zona horaria?')
        .setPlaceholder('Ej: Colombia (UTC-5) / México / España')
        .setStyle(TextInputStyle.Short)
        .setMinLength(3)
        .setMaxLength(80)
        .setRequired(true);

    const q5 = new TextInputBuilder()
        .setCustomId('q5')
        .setLabel('5. ¿Cuántas horas al día puedes dedicar?')
        .setPlaceholder('Ej: 3 horas al día en las tardes/noches')
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(100)
        .setRequired(true);

    modal.addComponents(
        new ActionRowBuilder().addComponents(q1),
        new ActionRowBuilder().addComponents(q2),
        new ActionRowBuilder().addComponents(q3),
        new ActionRowBuilder().addComponents(q4),
        new ActionRowBuilder().addComponents(q5)
    );

    return modal;
}

function buildApplicationModalStep2() {
    const modal = new ModalBuilder()
        .setCustomId('app_modal_2')
        .setTitle('Postulación (Parte 2 de 3)');

    const q6 = new TextInputBuilder()
        .setCustomId('q6')
        .setLabel('6. ¿Has sido Staff antes? ¿Qué hacías?')
        .setPlaceholder('Si es sí, indícanos a qué te dedicabas.')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(2)
        .setMaxLength(600)
        .setRequired(true);

    const q7 = new TextInputBuilder()
        .setCustomId('q7')
        .setLabel('7. Insultos en público: ¿Qué harías?')
        .setPlaceholder('Un usuario empieza a insultar a otro en canal público...')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(5)
        .setMaxLength(600)
        .setRequired(true);

    const q8 = new TextInputBuilder()
        .setCustomId('q8')
        .setLabel('8. Un amigo rompe una norma: ¿Cómo actúas?')
        .setPlaceholder('Explica cómo manejarías la situación.')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(5)
        .setMaxLength(600)
        .setRequired(true);

    const q9 = new TextInputBuilder()
        .setCustomId('q9')
        .setLabel('9. Afirma sanción injusta: ¿Cómo procedes?')
        .setPlaceholder('Un usuario afirma que fue sancionado injustamente...')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(5)
        .setMaxLength(600)
        .setRequired(true);

    const q10 = new TextInputBuilder()
        .setCustomId('q10')
        .setLabel('10. Otro Staff abusa de permisos: ¿Qué haces?')
        .setPlaceholder('Observas a otro Staff abusando de sus permisos...')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(5)
        .setMaxLength(600)
        .setRequired(true);

    modal.addComponents(
        new ActionRowBuilder().addComponents(q6),
        new ActionRowBuilder().addComponents(q7),
        new ActionRowBuilder().addComponents(q8),
        new ActionRowBuilder().addComponents(q9),
        new ActionRowBuilder().addComponents(q10)
    );

    return modal;
}

function buildApplicationModalStep3() {
    const modal = new ModalBuilder()
        .setCustomId('app_modal_3')
        .setTitle('Postulación (Parte 3 de 3)');

    const q11 = new TextInputBuilder()
        .setCustomId('q11')
        .setLabel('11. Problema grave sin Admins: ¿Qué harías?')
        .setPlaceholder('Ocurre un problema grave y no hay administradores conectados...')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(5)
        .setMaxLength(600)
        .setRequired(true);

    const q12 = new TextInputBuilder()
        .setCustomId('q12')
        .setLabel('12. Reporte sin pruebas: ¿Cómo procederías?')
        .setPlaceholder('Un usuario reporta a otro miembro sin pruebas...')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(5)
        .setMaxLength(600)
        .setRequired(true);

    const q13 = new TextInputBuilder()
        .setCustomId('q13')
        .setLabel('13. Motivación, habilidades y rol del Staff')
        .setPlaceholder('¿Por qué quieres entrar, qué aportas, qué te diferencia y cuál es la función clave?')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(15)
        .setMaxLength(900)
        .setRequired(true);

    const q14 = new TextInputBuilder()
        .setCustomId('q14')
        .setLabel('14. ¿Confirmas veracidad y confidencialidad?')
        .setPlaceholder('Escribe: Sí, confirmo y acepto trabajar en equipo y mantener confidencialidad.')
        .setStyle(TextInputStyle.Short)
        .setMinLength(2)
        .setMaxLength(200)
        .setRequired(true);

    modal.addComponents(
        new ActionRowBuilder().addComponents(q11),
        new ActionRowBuilder().addComponents(q12),
        new ActionRowBuilder().addComponents(q13),
        new ActionRowBuilder().addComponents(q14)
    );

    return modal;
}

function saveStep1Answers(guildId, channelId, userId, interaction) {
    const store = getGuildAppsStore(guildId);
    store.pending[channelId] = {
        userId,
        answers: {
            q1: interaction.fields.getTextInputValue('q1').trim(),
            q2: interaction.fields.getTextInputValue('q2').trim(),
            q3: interaction.fields.getTextInputValue('q3').trim(),
            q4: interaction.fields.getTextInputValue('q4').trim(),
            q5: interaction.fields.getTextInputValue('q5').trim(),
        },
        step: 1,
        startedAt: Date.now(),
    };
    saveGuildAppsConfig(guildId, store);
    return store.pending[channelId];
}

function buildStep2PromptPayload(candidateId, guild = null) {
    const interviewIcon = getTextEmoji(guild, 'app.interview');

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${interviewIcon} Entrevista de Postulación — Parte 2 de 3`)
        .setDescription(
            `Hola <@${candidateId}>, tus datos iniciales ya fueron guardados.\n` +
            'Lee las siguientes preguntas y pulsa el botón de abajo para responderlas:\n\n' +
            '**6.** ¿Has sido Staff anteriormente? Si la respuesta es sí, indícanos a qué te dedicabas.\n' +
            '**7.** Un usuario comienza a insultar a otro miembro en un canal público. ¿Qué harías?\n' +
            '**8.** Un amigo tuyo incumple una norma del servidor. ¿Cómo actuarías?\n' +
            '**9.** Un usuario afirma que fue sancionado injustamente. ¿Cómo manejarías el caso?\n' +
            '**10.** Observas a otro Staff abusando de sus permisos. ¿Qué harías?'
        )
        .setFooter({ text: 'Solo el candidato puede completar este formulario.' });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`app_step2:${candidateId}`)
            .setLabel('Responder Parte 2 de 3')
            .setEmoji(getButtonEmoji(guild, 'app.interview'))
            .setStyle(ButtonStyle.Primary)
    );

    return { embeds: [embed], components: [row] };
}

function buildStep3PromptPayload(candidateId, guild = null) {
    const interviewIcon = getTextEmoji(guild, 'app.interview');

    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${interviewIcon} Entrevista de Postulación — Parte 3 de 3 (Última)`)
        .setDescription(
            `¡Excelente <@${candidateId}>! Últimas 4 preguntas. Léelas bien y pulsa el botón:\n\n` +
            '**11.** Ocurre un problema grave y no hay administradores conectados. ¿Cómo actuarías?\n' +
            '**12.** Un usuario reporta a otro miembro sin pruebas. ¿Cómo procederías?\n' +
            '**13.** ¿Por qué quieres formar parte del Staff de Nébula Eterna, qué habilidades o conocimientos puedes aportar al equipo, qué te diferencia de otros candidatos y cuál consideras que es la función más importante de un miembro del Staff?\n' +
            '**14.** ¿Confirmas que toda la información proporcionada en esta postulación es verdadera y que estás dispuesto a trabajar en equipo, seguir las decisiones de la administración y mantener la confidencialidad de los asuntos internos del Staff?'
        )
        .setFooter({ text: 'Al enviar esta parte, tu postulación quedará lista para revisión.' });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`app_step3:${candidateId}`)
            .setLabel('Finalizar Entrevista (Parte 3 de 3)')
            .setEmoji(getButtonEmoji(guild, 'app.accept'))
            .setStyle(ButtonStyle.Success)
    );

    return { embeds: [embed], components: [row] };
}

function buildCompletedApplicationEmbeds(member, answers) {
    const guild = member.guild;
    const interviewIcon = getTextEmoji(guild, 'app.interview');

    const embed1 = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${interviewIcon} Postulación Completada — ${member.user.tag}`)
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
        .addFields(
            { name: '1. Usuario de Discord', value: answers.q1, inline: true },
            { name: '2. ID de Discord', value: `\`${answers.q2}\``, inline: true },
            { name: '3. Edad', value: answers.q3, inline: true },
            { name: '4. País y zona horaria', value: answers.q4, inline: true },
            { name: '5. Disponibilidad diaria', value: answers.q5, inline: true },
            { name: '6. Experiencia previa como Staff', value: answers.q6.slice(0, 1000), inline: false },
            { name: '7. Usuario insultando en canal público', value: answers.q7.slice(0, 1000), inline: false },
            { name: '8. Amigo incumpliendo una norma', value: answers.q8.slice(0, 1000), inline: false }
        )
        .setTimestamp();

    const embed2 = new EmbedBuilder()
        .setColor(0x5865f2)
        .addFields(
            { name: '9. Usuario alega sanción injusta', value: answers.q9.slice(0, 1000), inline: false },
            { name: '10. Otro Staff abusando de permisos', value: answers.q10.slice(0, 1000), inline: false },
            { name: '11. Problema grave sin Administradores', value: answers.q11.slice(0, 1000), inline: false },
            { name: '12. Reporte sin pruebas', value: answers.q12.slice(0, 1000), inline: false },
            { name: '13. Motivación, habilidades y función clave', value: answers.q13.slice(0, 1000), inline: false },
            { name: '14. Confirmación de veracidad y confidencialidad', value: answers.q14.slice(0, 1000), inline: false }
        )
        .setFooter({ text: `ID real del candidato: ${member.id} • Nuestro equipo revisará tu postulación pronto` });

    const controlRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`app_analyze:${member.id}`)
            .setLabel('Ver Análisis Privado (Solo Staff)')
            .setEmoji(getButtonEmoji(guild, 'app.analyze'))
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId(`app_accept:${member.id}`)
            .setLabel('Aprobar Postulación')
            .setEmoji(getButtonEmoji(guild, 'app.accept'))
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`app_reject:${member.id}`)
            .setLabel('Rechazar Postulación')
            .setEmoji(getButtonEmoji(guild, 'app.reject'))
            .setStyle(ButtonStyle.Danger)
    );

    return { embeds: [embed1, embed2], components: [controlRow] };
}

function includesAny(text, keywords) {
    const lower = (text || '').toLowerCase();
    return keywords.some((kw) => lower.includes(kw));
}

function analyzeApplicationCandidate(guild, member, answers) {
    const store = getGuildAppsStore(guild.id);
    const warnings = getWarnings(guild.id, member.id);
    const xpRecord = getOrCreateUserXp(guild.id, member.id);

    const now = Date.now();
    const accountDays = Math.floor((now - member.user.createdTimestamp) / 86_400_000);
    const serverDays = member.joinedTimestamp
        ? Math.floor((now - member.joinedTimestamp) / 86_400_000)
        : 0;

    const strengths = [];
    const redFlags = [];
    const followUpQuestions = [];

    let profileScore = 10;
    if (answers.q2.replace(/\D/g, '') !== member.id) {
        redFlags.push(`La ID escrita (\`${answers.q2}\`) no coincide con su ID real (\`${member.id}\`).`);
        profileScore -= 8;
    } else {
        strengths.push('Identidad e ID verificadas correctamente.');
    }

    if (warnings.length === 0) {
        profileScore += 7;
        strengths.push('Historial limpio (0 advertencias).');
    } else {
        profileScore -= Math.min(10, warnings.length * 4);
        redFlags.push(`Tiene **${warnings.length} advertencia(s)** previas en el servidor.`);
    }

    if ((xpRecord.level || 0) >= (store.minLevel || 0) && (xpRecord.level || 0) >= 5) {
        profileScore += 5;
        strengths.push(`Buena actividad previa en el servidor (Nivel ${xpRecord.level}).`);
    } else if ((xpRecord.level || 0) < (store.minLevel || 0)) {
        redFlags.push(`Nivel actual (${xpRecord.level}) debajo del mínimo recomendado (${store.minLevel}).`);
    }

    if (serverDays >= Math.max(7, store.minServerDays || 0)) {
        profileScore += 3;
    } else {
        redFlags.push(`Poca antigüedad en Nébula Eterna (\`${serverDays} día(s)\`).`);
    }
    profileScore = Math.max(0, Math.min(25, profileScore));

    let commitmentScore = 5;
    const ageMatch = answers.q3.match(/\d+/);
    const age = ageMatch ? Number.parseInt(ageMatch[0], 10) : null;
    if (age !== null) {
        if (age >= 16) {
            commitmentScore += 6;
            strengths.push(`Edad adecuada (${age} años).`);
        } else if (age >= 14) {
            commitmentScore += 3;
            followUpQuestions.push('Evaluar madurez emocional en entrevista oral (edad menor de 16).');
        } else {
            redFlags.push(`Edad muy baja reportada (${age} años).`);
        }
    }

    const hoursMatch = answers.q5.match(/\d+/);
    const dailyHours = hoursMatch ? Number.parseInt(hoursMatch[0], 10) : null;
    if (dailyHours !== null) {
        if (dailyHours >= 2) {
            commitmentScore += 4;
        } else {
            followUpQuestions.push('Confirmar si su disponibilidad (<2h/día) alcanza para cubrir horas pico.');
        }
    } else {
        commitmentScore += 2;
    }

    const q14Ok = includesAny(answers.q14, ['sí', 'si', 'acepto', 'confirmo', 'claro', 'por supuesto', 'yes']);
    const q14Negative = /\bno\b/i.test(answers.q14);
    if (q14Ok && !q14Negative) {
        commitmentScore += 5;
    } else {
        redFlags.push('No confirmó de forma clara la pregunta 14 (veracidad y confidencialidad).');
    }
    commitmentScore = Math.max(0, Math.min(20, commitmentScore));

    let judgmentScore = 0;

    if (includesAny(answers.q7, ['advert', 'warn', 'calma', 'respet', 'borrar', 'elimina', 'mute', 'timeout', 'aisl', 'norma', 'regla'])) {
        judgmentScore += 7;
    } else {
        judgmentScore += 2;
        followUpQuestions.push('Preguntar cómo desescalaría una pelea en chat sin abusar del ban directo.');
    }
    if (includesAny(answers.q7, ['banear de una', 'ban directo', 'insultar', 'no hacer nada'])) {
        judgmentScore -= 4;
        redFlags.push('En Q7 sugiere reacción desproporcionada o pasiva ante insultos.');
    }

    if (includesAny(answers.q8, ['igual', 'imparcial', 'sin favorit', 'mismo', 'norma', 'regla', 'sancion', 'warn', 'advert', 'amistad', 'otro staff'])) {
        judgmentScore += 7;
        strengths.push('Muestra imparcialidad frente a amistades (Q8).');
    } else {
        judgmentScore += 2;
        redFlags.push('Respuesta poco clara sobre imparcialidad con amigos (Q8).');
    }
    if (includesAny(answers.q8, ['perdonar', 'dejarlo pasar', 'no le haria nada', 'no haría nada'])) {
        judgmentScore -= 5;
        redFlags.push('Riesgo de favoritismo: sugiere dejar pasar faltas de amigos (Q8).');
    }

    if (includesAny(answers.q9, ['prueba', 'evidencia', 'log', 'revisar', 'escuch', 'ticket', 'apel', 'moderador', 'consultar', 'calma'])) {
        judgmentScore += 7;
    } else {
        judgmentScore += 2;
        followUpQuestions.push('Preguntar qué procedimiento seguiría antes de revertir la sanción de otro moderador.');
    }
    if (includesAny(answers.q9, ['quitarle de inmediato', 'desbanear sin revisar'])) {
        judgmentScore -= 3;
        redFlags.push('Sugiere revertir sanciones ajenas sin revisar pruebas (Q9).');
    }

    if (includesAny(answers.q10, ['prueba', 'captura', 'evidencia', 'grabar', 'admin', 'administrador', 'dueño', 'superior', 'fundador', 'report'])) {
        judgmentScore += 7;
    } else {
        judgmentScore += 2;
        redFlags.push('No menciona recopilar pruebas y escalar a Administración ante abuso de Staff (Q10).');
    }
    if (includesAny(answers.q10, ['pelear en público', 'decirle en público', 'banear al staff'])) {
        judgmentScore -= 3;
        redFlags.push('Sugiere confrontación pública en lugar de escalamiento interno (Q10).');
    }

    if (includesAny(answers.q11, ['lock', 'cerrar', 'paus', 'slowmode', 'mute', 'aisl', 'timeout', 'prueba', 'captura', 'avisar', 'contactar', 'contener', 'ban'])) {
        judgmentScore += 6;
    } else {
        judgmentScore += 2;
        followUpQuestions.push('Preguntar qué medidas de contención inmediata tomaría si no hay Admins en línea.');
    }

    if (includesAny(answers.q12, ['no sancionar', 'sin pruebas', 'pedir pruebas', 'captura', 'evidencia', 'investigar', 'revisar', 'log', 'vigilar', 'observar'])) {
        judgmentScore += 6;
        strengths.push('Respeta la presunción de inocencia y exige pruebas antes de sancionar (Q12).');
    } else {
        judgmentScore += 1;
        redFlags.push('No deja claro que no se debe sancionar sin pruebas ni revisar logs primero (Q12).');
    }
    judgmentScore = Math.max(0, Math.min(40, judgmentScore));

    let depthScore = 0;
    const q13Words = answers.q13.split(/\s+/).filter(Boolean).length;
    if (q13Words >= 35) {
        depthScore += 8;
        strengths.push('Respuesta elaborada y detallada en motivación y aporte (Q13).');
    } else if (q13Words >= 18) {
        depthScore += 5;
    } else {
        depthScore += 2;
        redFlags.push(`Respuesta demasiado corta en Q13 (${q13Words} palabras).`);
    }

    if (includesAny(answers.q13, ['equipo', 'comunidad', 'ayudar', 'orden', 'respeto', 'activo', 'aprender', 'justo', 'imparcial'])) {
        depthScore += 4;
    }

    if (includesAny(answers.q6, ['sí', 'si', 'mod', 'admin', 'soporte', 'helper', 'staff']) && answers.q6.length >= 20) {
        depthScore += 3;
        strengths.push('Reporta experiencia previa explicada (Q6).');
    } else if (answers.q6.length >= 10) {
        depthScore += 1;
    }

    const totalScore = Math.max(0, Math.min(100, profileScore + commitmentScore + judgmentScore + depthScore));

    let verdict = '🔴 NO RECOMENDADO POR AHORA';
    let verdictColor = 0xed4245;
    let recommendation =
        'Se detectaron respuestas muy breves, señales de alerta en criterio o falta de requisitos base. ' +
        'Se recomienda rechazar cordialmente indicando qué mejorar o realizar preguntas filtro estrictas antes de avanzar.';

    if (totalScore >= 80 && redFlags.length <= 1) {
        verdict = '🟢 ALTAMENTE RECOMENDADO';
        verdictColor = 0x57f287;
        recommendation =
            'Perfil muy sólido: muestra buen criterio de moderación, imparcialidad y respuestas completas. ' +
            'Recomendado pasar a entrevista rápida en voz o aprobar con rol de prueba.';
    } else if (totalScore >= 60) {
        verdict = '🟡 VIABLE CON RESERVAS (ENTREVISTA RECOMENDADA)';
        verdictColor = 0xf1c40f;
        recommendation =
            'Tiene potencial pero conviene hacerle 1 o 2 preguntas de seguimiento dentro del ticket antes de decidir.';
    }

    const analyzeIcon = getTextEmoji(guild, 'app.analyze');
    const acceptIcon = getTextEmoji(guild, 'app.accept');
    const statsIcon = getTextEmoji(guild, 'int.stats');

    const analysisEmbed = new EmbedBuilder()
        .setColor(verdictColor)
        .setTitle(`${analyzeIcon} Análisis Privado de Postulación — ${member.user.tag}`)
        .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
        .setDescription(
            `**Veredicto:** ${verdict}\n` +
            `**Puntuación Global:** \`${totalScore} / 100 pts\`\n\n` +
            `**Desglose:**\n` +
            `• Perfil y Consistencia: \`${profileScore}/25\`\n` +
            `• Compromiso y Requisitos: \`${commitmentScore}/20\`\n` +
            `• Criterio Situacional (Q7–Q12): \`${judgmentScore}/40\`\n` +
            `• Motivación y Profundidad: \`${depthScore}/15\``
        )
        .addFields(
            {
                name: `${statsIcon} Datos Reales Verificados`,
                value: `Cuenta: \`${accountDays}d\` | En servidor: \`${serverDays}d\` | Nivel: \`${xpRecord.level || 0}\` | Warns: \`${warnings.length}\``,
                inline: false,
            },
            {
                name: `${acceptIcon} Puntos Fuertes Detectados`,
                value: strengths.length > 0 ? strengths.map((s) => `• ${s}`).join('\n') : 'Sin puntos destacados claros.',
                inline: false,
            },
            {
                name: '🚩 Banderas Rojas / Puntos Débiles',
                value: redFlags.length > 0 ? redFlags.map((r) => `• ${r}`).join('\n') : `${acceptIcon} No se detectaron banderas rojas.`,
                inline: false,
            },
            {
                name: '💡 Recomendación para el Staff',
                value:
                    recommendation +
                    (followUpQuestions.length > 0
                        ? `\n\n**Preguntas sugeridas:**\n${followUpQuestions.map((q) => `• ${q}`).join('\n')}`
                        : ''),
                inline: false,
            }
        )
        .setFooter({ text: 'Confidencial — El candidato NO puede ver este análisis' })
        .setTimestamp();

    return { totalScore, verdict, analysisEmbed };
}

async function sendPrivateAnalysisToStaffChannel(guild, ticketChannel, member, analysisEmbed) {
    const store = getGuildAppsStore(guild.id);
    const targetChannelId = store.reviewChannelId || getLogChannel(guild.id);
    if (!targetChannelId) return;

    const channel = await guild.channels.fetch(targetChannelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const botMember = guild.members.me;
    const perms = channel.permissionsFor(botMember);
    if (
        !perms ||
        !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
    ) {
        return;
    }

    await channel
        .send({
            content: `🔒 **Análisis automático privado** del ticket ${ticketChannel} (Candidato: <@${member.id}>):`,
            embeds: [analysisEmbed],
            allowedMentions: { parse: [] },
        })
        .catch(() => null);
}

async function handleApplicationInteraction(interaction) {
    if (!interaction.guild) return;

    const id = interaction.customId || '';
    const store = getGuildAppsStore(interaction.guildId);

    if (interaction.isButton() && id.startsWith('app_step2:')) {
        const candidateId = id.split(':')[1];
        if (interaction.user.id !== candidateId) {
            return interaction.reply({
                content: '❌ Solo el candidato que abrió este ticket puede responder esta entrevista.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const pending = store.pending[interaction.channelId];
        if (!pending) {
            return interaction.reply({
                content: '⚠️ No se encontró la Parte 1 de esta postulación.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const modal = buildApplicationModalStep2();
        return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && id === 'app_modal_2') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const pending = store.pending[interaction.channelId];
        if (!pending || pending.userId !== interaction.user.id) {
            return interaction.editReply({
                content: '❌ No tienes una postulación pendiente en este canal.',
            });
        }

        pending.answers.q6 = interaction.fields.getTextInputValue('q6').trim();
        pending.answers.q7 = interaction.fields.getTextInputValue('q7').trim();
        pending.answers.q8 = interaction.fields.getTextInputValue('q8').trim();
        pending.answers.q9 = interaction.fields.getTextInputValue('q9').trim();
        pending.answers.q10 = interaction.fields.getTextInputValue('q10').trim();
        pending.step = 2;
        saveGuildAppsConfig(interaction.guildId, store);

        const step3Payload = buildStep3PromptPayload(interaction.user.id, interaction.guild);
        await interaction.channel.send(step3Payload).catch(() => null);

        return interaction.editReply({
            content: '✅ Parte 2 guardada. Ahora responde las últimas 4 preguntas abajo.',
        });
    }

    if (interaction.isButton() && id.startsWith('app_step3:')) {
        const candidateId = id.split(':')[1];
        if (interaction.user.id !== candidateId) {
            return interaction.reply({
                content: '❌ Solo el candidato que abrió este ticket puede completar esta entrevista.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const pending = store.pending[interaction.channelId];
        if (!pending || pending.step < 2) {
            return interaction.reply({
                content: '⚠️ Debes completar primero la Parte 2.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const modal = buildApplicationModalStep3();
        return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && id === 'app_modal_3') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const pending = store.pending[interaction.channelId];
        if (!pending || pending.userId !== interaction.user.id) {
            return interaction.editReply({
                content: '❌ No tienes una postulación pendiente en este canal.',
            });
        }

        pending.answers.q11 = interaction.fields.getTextInputValue('q11').trim();
        pending.answers.q12 = interaction.fields.getTextInputValue('q12').trim();
        pending.answers.q13 = interaction.fields.getTextInputValue('q13').trim();
        pending.answers.q14 = interaction.fields.getTextInputValue('q14').trim();

        const completedAnswers = { ...pending.answers };
        delete store.pending[interaction.channelId];

        store.completed[interaction.user.id] = {
            answers: completedAnswers,
            channelId: interaction.channelId,
            submittedAt: Date.now(),
        };
        saveGuildAppsConfig(interaction.guildId, store);

        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => interaction.member);
        const reviewPayload = buildCompletedApplicationEmbeds(member, completedAnswers);
        await interaction.channel.send(reviewPayload);

        const analysis = analyzeApplicationCandidate(interaction.guild, member, completedAnswers);
        await sendPrivateAnalysisToStaffChannel(
            interaction.guild,
            interaction.channel,
            member,
            analysis.analysisEmbed
        );

        await interaction.editReply({
            content: '🎉 ¡Postulación completada y enviada correctamente! Nuestro equipo revisará todas tus respuestas pronto.',
        });
        return;
    }

    const isAdminOrMod =
        interaction.user.id === interaction.guild.ownerId ||
        interaction.memberPermissions.has(PermissionFlagsBits.Administrator) ||
        interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles);

    if (interaction.isButton() && id.startsWith('app_analyze:')) {
        if (!isAdminOrMod) {
            return interaction.reply({
                content: '❌ Esta herramienta es confidencial y solo puede verla el Staff autorizado.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const candidateId = id.split(':')[1];
        const saved = store.completed[candidateId];
        if (!saved) {
            return interaction.editReply({
                content: '⚠️ No se encontraron las respuestas guardadas de este candidato.',
            });
        }

        const member = await interaction.guild.members.fetch(candidateId).catch(() => null);
        if (!member) {
            return interaction.editReply({
                content: '⚠️ El candidato ya no está en el servidor.',
            });
        }

        const analysis = analyzeApplicationCandidate(interaction.guild, member, saved.answers);
        return interaction.editReply({
            embeds: [analysis.analysisEmbed],
        });
    }

    if (interaction.isButton() && id.startsWith('app_accept:')) {
        if (!isAdminOrMod) {
            return interaction.reply({
                content: '❌ Solo Administradores o Staff con permiso `Gestionar Roles` pueden aprobar postulaciones.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const candidateId = id.split(':')[1];
        const candidateMember = await interaction.guild.members.fetch(candidateId).catch(() => null);

        await interaction.deferUpdate();

        let roleNote = 'Sin rol de prueba configurado (usa `/ticket postulaciones-config`).';
        if (store.trialRoleId && candidateMember) {
            const role = await interaction.guild.roles.fetch(store.trialRoleId).catch(() => null);
            const botMember = interaction.guild.members.me;

            if (role && botMember && botMember.permissions.has(PermissionFlagsBits.ManageRoles) && role.position < botMember.roles.highest.position) {
                await candidateMember.roles
                    .add(role, `[Postulación] Aprobada por ${interaction.user.tag}`)
                    .then(() => {
                        roleNote = `✅ Rol ${role} asignado automáticamente.`;
                    })
                    .catch(() => {
                        roleNote = '❌ No se pudo asignar el rol de prueba por permisos.';
                    });
            } else {
                roleNote = '⚠️ Verifica la jerarquía del rol de prueba.';
            }
        }

        const originalEmbeds = interaction.message.embeds.map((e) => EmbedBuilder.from(e));
        const lastIdx = originalEmbeds.length - 1;
        originalEmbeds[lastIdx]
            .setColor(0x57f287)
            .addFields({
                name: '🟢 Resolución: APROBADA',
                value: `Aprobada por <@${interaction.user.id}>\n${roleNote}`,
                inline: false,
            });

        const disabledRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`app_analyze:${candidateId}`)
                .setLabel('Ver Análisis Privado (Solo Staff)')
                .setEmoji(getButtonEmoji(interaction.guild, 'app.analyze'))
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`app_accept:${candidateId}`)
                .setLabel('Aprobada')
                .setEmoji(getButtonEmoji(interaction.guild, 'app.accept'))
                .setStyle(ButtonStyle.Success)
                .setDisabled(true),
            new ButtonBuilder()
                .setCustomId(`app_reject:${candidateId}`)
                .setLabel('Rechazar')
                .setEmoji(getButtonEmoji(interaction.guild, 'app.reject'))
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(true)
        );

        await interaction.editReply({ embeds: originalEmbeds, components: [disabledRow] });

        addTimelineEvent(interaction.guildId, {
            category: 'admin',
            title: 'Nueva Postulación Aprobada',
            description: `El candidato <@${candidateId}> fue aprobado para el equipo por ${interaction.user.tag}.`,
            authorId: interaction.user.id,
            autoGenerated: true,
        });

        const candidateUser = await interaction.client.users.fetch(candidateId).catch(() => null);
        if (candidateUser) {
            const acceptIcon = getTextEmoji(interaction.guild, 'app.accept');
            const dmEmbed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle(`🎉 ¡Postulación Aprobada en ${interaction.guild.name}!`)
                .setDescription(
                    `${acceptIcon} ¡Felicidades! Tu postulación ha sido **aprobada** por el equipo de **Nébula Eterna**.\n` +
                    'Revisa tu canal de ticket para recibir las siguientes indicaciones.'
                )
                .setTimestamp();

            await candidateUser.send({ embeds: [dmEmbed] }).catch(() => null);
        }

        await interaction.followUp({
            embeds: [
                new EmbedBuilder()
                    .setColor(0x57f287)
                    .setDescription(`🎉 **¡Postulación de <@${candidateId}> aprobada por <@${interaction.user.id}>!**\n${roleNote}`),
            ],
        });
        return;
    }

    if (interaction.isButton() && id.startsWith('app_reject:')) {
        if (!isAdminOrMod) {
            return interaction.reply({
                content: '❌ Solo Administradores o Staff con permiso `Gestionar Roles` pueden rechazar postulaciones.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const candidateId = id.split(':')[1];
        const modal = new ModalBuilder()
            .setCustomId(`app_reject_modal:${candidateId}:${interaction.message.id}`)
            .setTitle('Rechazar Postulación');

        const reasonInput = new TextInputBuilder()
            .setCustomId('app_reject_reason')
            .setLabel('Motivo cordial para el candidato')
            .setPlaceholder('Ej: Por ahora buscamos mayor disponibilidad o experiencia.')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(5)
            .setMaxLength(400)
            .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
        await interaction.showModal(modal);
        return;
    }

    if (interaction.isModalSubmit() && id.startsWith('app_reject_modal:')) {
        if (!isAdminOrMod) {
            return interaction.reply({
                content: '❌ No tienes permisos para esta acción.',
                flags: MessageFlags.Ephemeral,
            });
        }

        // Responder primero a Discord antes de hacer fetch/edit/DM
        await interaction.deferReply();

        const [, candidateId, messageId] = id.split(':');
        const reason = interaction.fields.getTextInputValue('app_reject_reason').trim();

        const targetMsg = await interaction.channel.messages.fetch(messageId).catch(() => null);
        if (targetMsg && targetMsg.embeds.length > 0) {
            const updatedEmbeds = targetMsg.embeds.map((e) => EmbedBuilder.from(e));
            const lastIdx = updatedEmbeds.length - 1;
            updatedEmbeds[lastIdx]
                .setColor(0xed4245)
                .addFields({
                    name: '🔴 Resolución: RECHAZADA',
                    value: `Revisada por <@${interaction.user.id}>\n**Motivo:** ${reason}`,
                    inline: false,
                });

            const disabledRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`app_analyze:${candidateId}`)
                    .setLabel('Ver Análisis Privado (Solo Staff)')
                    .setEmoji(getButtonEmoji(interaction.guild, 'app.analyze'))
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId(`app_accept:${candidateId}`)
                    .setLabel('Aprobar')
                    .setEmoji(getButtonEmoji(interaction.guild, 'app.accept'))
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(true),
                new ButtonBuilder()
                    .setCustomId(`app_reject:${candidateId}`)
                    .setLabel('Rechazada')
                    .setEmoji(getButtonEmoji(interaction.guild, 'app.reject'))
                    .setStyle(ButtonStyle.Danger)
                    .setDisabled(true)
            );

            await targetMsg.edit({ embeds: updatedEmbeds, components: [disabledRow] }).catch(() => null);
        }

        const candidateUser = await interaction.client.users.fetch(candidateId).catch(() => null);
        if (candidateUser) {
            const interviewIcon = getTextEmoji(interaction.guild, 'app.interview');
            const reasonIcon = getTextEmoji(interaction.guild, 'mod.reason');
            const dmEmbed = new EmbedBuilder()
                .setColor(0xed4245)
                .setTitle(`${interviewIcon} Actualización de tu Postulación en ${interaction.guild.name}`)
                .setDescription(
                    'Agradecemos mucho tu interés por formar parte del equipo de **Nébula Eterna**.\n' +
                    'En esta ocasión tu postulación no ha sido seleccionada.'
                )
                .addFields({ name: `${reasonIcon} Comentario del equipo`, value: reason, inline: false })
                .setTimestamp();

            await candidateUser.send({ embeds: [dmEmbed] }).catch(() => null);
        }

        const rejectIcon = getTextEmoji(interaction.guild, 'app.reject');
        await interaction.editReply({
            embeds: [
                new EmbedBuilder()
                    .setColor(0xed4245)
                    .setDescription(`${rejectIcon} **Postulación de <@${candidateId}> rechazada.**\nMotivo: ${reason}`),
            ],
        });
    }
}

module.exports = {
    loadAppsConfig,
    getGuildAppsConfig,
    saveGuildAppsConfig,
    buildApplicationModalStep1,
    saveStep1Answers,
    buildStep2PromptPayload,
    handleApplicationInteraction,
};