import { GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { BOT_INTENTS } from "../../src/lib/intents.js";
import { WATCHED_EVENTS } from "../../src/lib/siteAccessWatch.js";
import { SERVER_CHANGE_EVENTS } from "../../src/lib/serverChanges.js";

// Discord sends an event only if the bot asked for its intent; a missing one
// fails silently (D4's ban handler did, until QA caught it).
const INTENT_FOR: Record<(typeof WATCHED_EVENTS)[number] | (typeof SERVER_CHANGE_EVENTS)[number], GatewayIntentBits> = {
  guildMemberAdd: GatewayIntentBits.GuildMembers,
  roleCreate: GatewayIntentBits.Guilds,
  roleUpdate: GatewayIntentBits.Guilds,
  guildMemberRemove: GatewayIntentBits.GuildMembers,
  guildMemberUpdate: GatewayIntentBits.GuildMembers,
  guildBanAdd: GatewayIntentBits.GuildModeration,
  roleDelete: GatewayIntentBits.Guilds,
  guildUpdate: GatewayIntentBits.Guilds,
  guildDelete: GatewayIntentBits.Guilds,
  channelCreate: GatewayIntentBits.Guilds,
  channelUpdate: GatewayIntentBits.Guilds,
  channelDelete: GatewayIntentBits.Guilds,
};

it.each([...WATCHED_EVENTS, ...SERVER_CHANGE_EVENTS])("asks Discord for %s", (event) => {
  expect(BOT_INTENTS).toContain(INTENT_FOR[event]);
});
