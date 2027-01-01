// The guide's Discord screenshots start here: the bot's own messages, drawn by
// its real code over the browser tests' world (the Test Guild, its Main Raid
// halfway through a lockout), saved as JSON for shots.spec.ts to draw in
// Discord's look. Run by `npm run guide:shots` (vitest.guide.config.ts), never
// with the tests, as it writes into the repository.
import { writeFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { loadAppEmojis } from "@ready-check/core/emojis.js";
import { requestForPost } from "@ready-check/core/joins.js";
import { commandList } from "../../apps/bot/src/commands/index.js";
import * as join from "../../apps/bot/src/commands/join.js";
import { routeInteraction } from "../../apps/bot/src/interactions/router.js";
import { drawPost } from "../../apps/bot/src/lib/joinPosts.js";
import { postFor } from "../../apps/bot/src/lib/schedulePosts.js";
import { drawLineupPost, postContext } from "../../apps/bot/src/lib/lineupPosts.js";
import { lineupSheet, saveLineup } from "@ready-check/core/lineups.js";
import { prepareLineupPosts } from "@ready-check/core/lineupPosts.js";
import { fillLineup } from "./fillLineup.js";
import { lockoutUnderWay, resetAndSeed } from "../../apps/web/src/testing/seed.js";
import { CHANNEL, MEMBER, PEOPLE, SERVER, World, extraRaiderIds } from "../../apps/web/src/testing/world.js";
import { fakeButton, fakeChatInput, fakeClient, fakeGuild } from "../../test/discord.js";

const OUT = fileURLToPath(new URL("./discord-messages.json", import.meta.url));
const SITE = "https://readycheck.example/";
const EMOJIS = readdirSync(fileURLToPath(new URL("../../assets/emojis/", import.meta.url)))
  .filter((f) => f.endsWith(".png"))
  .map((f) => f.slice(0, -4));

/** A payload as Discord receives it: builders turned to JSON. */
function plain(payload: unknown): unknown {
  return JSON.parse(JSON.stringify(payload, (_key, value) => (value && typeof value === "object" && typeof value.toJSON === "function" ? value.toJSON() : value)));
}

it("draws the bot's messages for the guide", async () => {
  vi.stubEnv("SITE_URL", SITE);
  vi.stubEnv("FEATURE_RAIDERS_ON_SITE", "1");
  // The seed checks the environment names a test database; this file's own copy of it is one (the connection is checked too).
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = "/ready_check_test";
  vi.stubEnv("DATABASE_URL", url.toString());
  const world = new World();
  const directory = world.directory();
  join.setJoinDirectory(() => directory as never);
  const seeded = await resetAndSeed(directory);
  await lockoutUnderWay(directory);
  const guild = await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { raidersSignIn: true, alertsChannelId: CHANNEL.officers, joinChannelId: CHANNEL.joinHere } });
  const team = await prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Main Raid" } });
  await prisma.team.update({ where: { id: team.id }, data: { channelId: CHANNEL.raidSchedule } });

  const client = fakeClient({ emojis: EMOJIS });
  await loadAppEmojis(client as never);
  const here = fakeGuild({ id: SERVER.main });
  const commands = new Map(commandList({}).map((c) => [c.data.name, c]));
  const run = async <T extends { replies: unknown[] }>(i: T) => {
    await routeInteraction(i as never, client as never, commands);
    return i.replies.at(-1);
  };
  const base = (userId: string) => ({ userId, guild: here as never, client });

  const coming = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id, startsAt: { gt: new Date() }, cancelledAt: null }, orderBy: { startsAt: "asc" } });
  const pending = await prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, status: "PENDING" }, orderBy: { requestedAt: "asc" } });
  const member = MEMBER.name;
  // A few of the team call out of the next night, so the post shows who.
  const out = await prisma.teamMember.findMany({ where: { teamId: team.id, endedAt: null, person: { discordId: { not: MEMBER.discordId } } }, include: { person: true }, orderBy: { id: "asc" }, take: 3 });
  for (const place of out) await run(fakeButton(`rc-att:out:${coming.id}`, base(place.person.discordId)));
  const post = plain(((await postFor(team.id)) as { payload: unknown }).payload);
  const mine = plain(await run(fakeButton("rc-att:my:all", base(MEMBER.discordId))));

  const messages: Record<string, { payload: unknown; user?: string; command?: string; ephemeral?: boolean }> = {
    "discord-schedule-post": { payload: post },
    "discord-my-attendance": { payload: mine, user: member, ephemeral: true },
    "discord-join-post": { payload: plain(join.joinPost(guild, "We raid Thursdays and Sundays at 8 PM Central. Tell us about yourself!", SITE)) },
    "discord-join-step-1": { payload: plain(await run(fakeChatInput({ commandName: "join", ...base(extraRaiderIds[0]!) }))), user: "Extra Raider 1", command: "join", ephemeral: true },
    "discord-call-out": { payload: plain(await run(fakeButton(`rc-att:out:${coming.id}`, base(MEMBER.discordId)))), user: member, ephemeral: true },
    "discord-character": { payload: plain(await run(fakeChatInput({ commandName: "character", ...base(MEMBER.discordId) }))), user: member, command: "character", ephemeral: true },
    "discord-help": { payload: plain(await run(fakeChatInput({ commandName: "help", ...base(MEMBER.discordId) }))), user: member, command: "help", ephemeral: true },
    "discord-results": { payload: plain(await run(fakeChatInput({ commandName: "results", ...base(PEOPLE.officer.discordId) }))), user: PEOPLE.officer.name, command: "results", ephemeral: true },
    "discord-request-post": { payload: plain(drawPost((await requestForPost(pending.id))!, { site: SITE, waiting: 6, joinedAt: new Date(Date.now() - 40 * 86_400_000) })) },
  };
  // The next night's lineup, published and locked in, as its Discord post looks from 24 hours before.
  const officer = await prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE.officer.discordId } });
  const as = { kind: "person" as const, person: { id: officer.id, discordId: officer.discordId } };
  const sheet = await lineupSheet(directory, as, { raidNightId: coming.id });
  const all = sheet.raids.map((r) => r.id);
  await saveLineup(directory, as, { raidNightId: coming.id, version: sheet.version, order: sheet.cards.flatMap((c) => c.raidIds), spots: fillLineup(sheet.raids, sheet.people), publishRaids: all, finalOn: all });
  await prisma.team.update({ where: { id: team.id }, data: { messageId: "800000000000000001" } });
  const plan = (await prepareLineupPosts(team.id, new Date(coming.startsAt.getTime() - 2 * 3_600_000)))!;
  messages["discord-lineup-post"] = { payload: plain(drawLineupPost(postContext(plan, plan.raids[0]!), plan.raids[0]!, SITE)) };

  const asker = await prisma.person.findUniqueOrThrow({ where: { id: pending.personId } });
  const names = { [asker.discordId]: asker.displayName };
  writeFileSync(OUT, `${JSON.stringify({ capturedAt: new Date().toISOString(), names, messages }, null, 2)}\n`);
});
