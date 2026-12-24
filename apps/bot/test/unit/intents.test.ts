import { GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { BOT_INTENTS } from "../../src/lib/intents.js";
import { WATCHED_EVENTS } from "../../src/lib/siteAccessWatch.js";

// Discord sends an event only if the bot asked for its intent; a missing one
// fails silently (D4's ban handler did, until QA caught it).
const INTENT_FOR: Record<(typeof WATCHED_EVENTS)[number], GatewayIntentBits> = {
  guildMemberRemove: GatewayIntentBits.GuildMembers,
  guildMemberUpdate: GatewayIntentBits.GuildMembers,
  guildBanAdd: GatewayIntentBits.GuildModeration,
  roleDelete: GatewayIntentBits.Guilds,
  guildUpdate: GatewayIntentBits.Guilds,
  guildDelete: GatewayIntentBits.Guilds,
};

it.each(WATCHED_EVENTS)("asks Discord for %s", (event) => {
  expect(BOT_INTENTS).toContain(INTENT_FOR[event]);
});
