import { GatewayIntentBits, REST, Routes } from "discord.js";

import { env } from "./env";
import { handleEvents } from "./handlers/eventHandler";
import { DiscordClient } from "./lib/client";
import { Logger } from "./lib/logger";
import { loadSlashCommands } from "./loaders/slashCommands";
import { VERSION } from "./version";

export { VERSION };

const client = DiscordClient.GetInstance({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMessagePolls,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,
  ],
});

const rest = new REST({ version: "10" }).setToken(env.DISCORD_BOT_TOKEN);

(async () => {
  try {
    Logger.Debug("Watching slash commands...");

    const { slashCommands, slashConfigs } = await loadSlashCommands();

    const res = await rest.put(Routes.applicationCommands(env.DISCORD_APP_ID), {
      body: slashCommands,
    });

    client.SlashConfigs = slashConfigs;

    // just some casting to stop TS complaining, because `res` for some reason
    // only god knows why returns `unknown`, and there doesn't seem to be
    // an appropriate type to handle this better
    Logger.Debug(`Successfully reloaded ${(res as []).length} (/) commands`);
    client.login(env.DISCORD_BOT_TOKEN);
  } catch (err) {
    Logger.Error(`Error refreshing application (/) commands: \n\t${err}`);
  }
})();

handleEvents();
