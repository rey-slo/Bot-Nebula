require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const { REST, Routes } = require('discord.js');

const token = process.env.TOKEN;
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID; // Opcional: si lo defines, registra solo en ese servidor (instantáneo)

if (!token || !clientId) {
    console.error('❌ ERROR: Debes configurar las variables de entorno TOKEN y CLIENT_ID.');
    process.exit(1);
}

const commands = [];
const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));

for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);

    if ('data' in command && 'execute' in command) {
        commands.push(command.data.toJSON());
    } else {
        console.warn(`⚠️ [ADVERTENCIA] El comando en ${filePath} no tiene las propiedades "data" o "execute".`);
    }
}

const rest = new REST({ version: '10' }).setToken(token);

(async () => {
    try {
        console.log(`🔄 Registrando ${commands.length} comandos slash (/) en Discord...`);

        if (guildId) {
            const data = await rest.put(
                Routes.applicationGuildCommands(clientId, guildId),
                { body: commands }
            );
            console.log(`✅ Se registraron ${data.length} comandos en el servidor ${guildId}.`);
        } else {
            const data = await rest.put(
                Routes.applicationCommands(clientId),
                { body: commands }
            );
            console.log(`✅ Se registraron ${data.length} comandos globalmente en Discord.`);
        }
    } catch (error) {
        console.error('❌ Error al registrar los comandos slash:', error);
        process.exit(1);
    }
})();