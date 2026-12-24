import { GatewayIntentBits } from "discord.js";

/**
 * The gateway events the bot asks Discord for. Guilds: servers, roles and
 * channels. GuildMembers (privileged, on in the portal): the member cache
 * and member updates. GuildModeration: bans, so the site's watcher can end
 * a banned person's sessions (D4). A unit test checks every event the
 * watcher listens to is covered here.
 */
export const BOT_INTENTS = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildModeration,
] as const;
