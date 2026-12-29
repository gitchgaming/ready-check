import "dotenv/config";
import { ActivityType, Client, Events, Routes, type APIApplication } from "discord.js";
import { BOT_INTENTS } from "./lib/intents.js";
import { routeInteraction } from "./interactions/router.js";
import { backupConfig, dailyKeys, runBackup } from "./lib/backup.js";
import { loadAppEmojis } from "@ready-check/core/emojis.js";
import { ensureOneTeams, featureLines } from "@ready-check/core/featureChecks.js";
import { retiredRaidsLine, syncAll as syncRaidNights } from "@ready-check/core/raidNights.js";
import { startSchedulePosts } from "./lib/schedulePosts.js";
import { startDiscordPosts } from "./lib/discordPosts.js";
import { assertNoGhostsOutsideStaging } from "@ready-check/core/ghosts.js";
import { pruneExpiredSessions } from "@ready-check/core/sessions.js";
import { describeGuild, describeGuilds } from "./lib/guilds.js";
import { missingServerWarnings, siteAccessWarnings, signInWarnings } from "./lib/siteChecks.js";
import { watchSiteAccess } from "./lib/siteAccessWatch.js";
import { deleteSessionsFor } from "@ready-check/core/sessions.js";
import { deployLabel, lanesEnabled, readDeployInfo } from "./lib/lanes.js";
import { readReleaseInfo, releaseLabel } from "./lib/release.js";
import { ensureMembersCached, markMembersCached, membersCached, siteDirectory } from "./lib/memberDirectory.js";
import { announceServerChanges } from "./lib/serverChanges.js";
import { startJoinPosts, sweepJoinPosts } from "./lib/joinPosts.js";
import { queueNotices, startPersonNotices } from "./lib/personNotices.js";
import { siteUrl } from "@ready-check/web/config.js";
import { allowedServerIdsFromEnv, logUnhandledRejections, startSite } from "@ready-check/web/start.js";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  throw new Error("DISCORD_TOKEN must be set (see .env.example).");
}

// Ghost test raiders belong only on staging: anywhere else, finding one in the
// database (a restore or copy gone the wrong way) stops the bot (C6).
await assertNoGhostsOutsideStaging();

// The site and its API share this process (phase 0c). A site that fails to
// start, a request that throws, or a promise rejected with nobody waiting
// only logs: the bot keeps running.
logUnhandledRejections();
const client = new Client({
  intents: [...BOT_INTENTS],
});
// The site reads Discord only through the member cache (D4): until the cache
// is warm, nobody gets in.
const directory = siteDirectory(client);
const allowedServerIds = allowedServerIdsFromEnv(process.env);
for (const warning of siteAccessWarnings(process.env)) console.warn(warning);
// The plan's switches: say which are on, and warn (never stop) when one is off over data that has it.
featureLines()
  .then(async ({ info, warnings }) => {
    console.log(info);
    for (const warning of warnings) console.warn(warning);
    const retired = await retiredRaidsLine();
    if (retired) console.warn(retired);
    const made = await ensureOneTeams();
    if (made) console.log(`Gave ${made} guild(s) with no team their one team.`);
  })
  .catch((err) => console.error("Couldn't check the switches against the database:", err));
const site = await startSite({ directory, allowedServerIds });
// Losing access in Discord ends their site sessions (D4).
watchSiteAccess(client, { directory, allowedServerIds, endSessions: deleteSessionsFor });
// Discord changes reach open pages as live updates (D6).
announceServerChanges(client, { allowedServerIds, isWarm: membersCached });
// Join requests reach their guild's officer channel, and decisions the person (E4).
startJoinPosts(client);
startPersonNotices(client);
// Piece 5: each team's schedule post, redrawn on changes in its guild.
startSchedulePosts(client);
startDiscordPosts(client);
const RAID_SYNC_INTERVAL_MS = 60 * 60 * 1000;
startRaidSync();

// Piece 4: the coming weeks' raid nights and raids, made at boot and every hour
// (v0.7.0's sync). A team's own changes sync it straight away.
function startRaidSync() {
  const sync = () =>
    syncRaidNights()
      .then(({ nights, raids }) => (nights || raids) && console.log(`Raid sync made ${nights} night(s) and ${raids} raid(s)`))
      .catch((err) => console.error("Raid sync failed:", err));
  void sync();
  setInterval(sync, RAID_SYNC_INTERVAL_MS);
}
// On a deploy, open pages are told the site is restarting (so they
// reconnect calmly) before the process ends; never more than 3 seconds.
process.once("SIGTERM", () => {
  const closing = site ? site.close() : Promise.resolve();
  void Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 3000))])
    .catch(() => undefined)
    .then(() => client.destroy())
    .catch(() => undefined)
    .finally(() => process.exit(0));
});
if (site) console.log(`Site listening on port ${site.port}${describeSiteUrl()}`);

function describeSiteUrl(): string {
  try {
    const url = siteUrl();
    return url ? ` (${url.origin})` : " (no SITE_URL yet)";
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return " (SITE_URL is malformed)";
  }
}

const GUILD_LOG_INTERVAL_MS = 24 * 60 * 60 * 1000; // list the servers daily, so any week of logs has the list
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // back the database up daily
const SESSION_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000; // clear expired site sessions daily


// A weekly check of the production logs looks for these (docs/releasing.md → Servers the bot is in).
client.on(Events.GuildCreate, (guild) => console.log(`Joined server ${describeGuild(guild)}`));
client.on(Events.GuildDelete, (guild) => console.log(`Left server "${guild.name}" (${guild.id})`));

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  // On staging, show which lane is live, e.g. "🧪 my-branch @ 1a2b3c4";
  // in production, the release, e.g. "v0.1.0".
  if (lanesEnabled()) {
    const info = readDeployInfo();
    const state = `${info ? "🧪" : "🌿"} ${deployLabel(process.env, info)}`;
    readyClient.user.setActivity({ type: ActivityType.Custom, name: state, state });
  } else {
    const release = readReleaseInfo();
    if (release) {
      const state = releaseLabel(release);
      readyClient.user.setActivity({ type: ActivityType.Custom, name: state, state });
    }
  }
  await loadAppEmojis(readyClient).catch((err) => console.error("Loading application emojis failed:", err));
  for (const guild of readyClient.guilds.cache.values()) {
    await ensureMembersCached(guild)
      .then(() => markMembersCached(guild.id))
      .catch((err) => console.error("Member cache warmup failed:", err));
    // Requests a restart left unposted, and the last day's decisions (E4).
    await sweepJoinPosts(readyClient, guild.id).catch((err) =>
      console.error(`Join post sweep failed: ${err instanceof Error ? err.name : typeof err}`),
    );
  }
  // Changes to people's places whose DM a restart cut off (feature 4).
  void queueNotices(readyClient);
  const logGuilds = () => console.log(describeGuilds(readyClient.guilds.cache.values()));
  logGuilds();
  setInterval(logGuilds, GUILD_LOG_INTERVAL_MS);
  startBackups();
  startSessionPruning();
  // After the member cache, and not awaited: a slow Discord answer only delays this log line.
  void checkSignIn(readyClient);
  for (const warning of missingServerWarnings(process.env, readyClient.guilds.cache.keys())) console.warn(warning);
});

// Warns in the log when the site's sign-in can't work (D2).
async function checkSignIn(readyClient: Client<true>) {
  let application: { id: string; redirectUris: string[] } | null = null;
  try {
    const app = (await readyClient.rest.get(Routes.currentApplication())) as APIApplication;
    application = { id: app.id, redirectUris: app.redirect_uris ?? [] };
  } catch (err) {
    console.error("Reading the Discord application's redirects failed:", err instanceof Error ? err.message : err);
  }
  for (const warning of signInWarnings(process.env, application)) console.warn(warning);
}

// Expired site sessions are deleted when read; this clears the abandoned ones daily.
function startSessionPruning() {
  const prune = () =>
    pruneExpiredSessions()
      .then((count) => count > 0 && console.log(`Removed ${count} expired site sessions`))
      .catch((err) => console.error("Removing expired site sessions failed:", err));
  void prune();
  setInterval(prune, SESSION_PRUNE_INTERVAL_MS);
}

// Production only: set the BACKUP_* variables to a Railway bucket (docs/releasing.md).
function startBackups() {
  const config = backupConfig(process.env);
  if (!config) return;
  const backUp = () => {
    const keys = dailyKeys(config.prefix, new Date());
    return runBackup(config, process.env.DATABASE_URL!, keys)
      .then(() => console.log(`Database backed up to ${keys.join(", ")}`))
      .catch((err) => console.error("Database backup failed:", err));
  };
  void backUp();
  setInterval(backUp, BACKUP_INTERVAL_MS);
}

client.on(Events.InteractionCreate, (interaction) => routeInteraction(interaction, client));

// A token Discord refuses stops the process, so Railway retries and the
// failure shows, rather than leaving the site up without its bot.
client.login(token).catch((err) => {
  console.error("Logging in to Discord failed:", err);
  process.exit(1);
});
