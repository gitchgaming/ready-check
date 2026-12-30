import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { createGuild, updateGuildSettings } from "@ready-check/core/guilds.js";
import { mapGuildRole } from "@ready-check/core/guildRoles.js";
import { createTeam } from "@ready-check/core/teams.js";
import { requestToJoin, resetJoinAttempts } from "@ready-check/core/joins.js";
import { createSession } from "@ready-check/core/sessions.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { createSite } from "@ready-check/web/app.js";
import { commandList } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import { handleRequest } from "../../src/interactions/joinRequests.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts, startJoinPosts } from "../../src/lib/joinPosts.js";
import { resetSchedulePosts, schedulePostsIdle, startSchedulePosts } from "../../src/lib/schedulePosts.js";
import { makePerson, resetForever } from "../../../../test/forever.js";
import { postSchedule, weeklyNight } from "../raidSetup.js";
import { buttonId, fakeAutocomplete, fakeButton, fakeChannel, fakeChatInput, fakeClient, fakeGuild, payloadText, type FakeChannel } from "../../../../test/discord.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";
import { FakeSiteDirectory } from "../../../web/test/siteDirectory.js";

// The whole stack as one, with every switch off, from a fresh guild with its
// one team: join, approve from the post, add a night and its raids, post the
// schedule, call out, see the night's roster, change place on the site, and
// remove from the guild on the site, the post following each step.

const SERVER = "111111111111111111";
const OWNER = "900000000000000009";
const OFFICER = "900000000000000002";
const LYRA = "900000000000000005";
const OFFICER_ROLE = "502";
const ALERTS = "333333333333333333";
const SCHEDULE = "333333333333333334";
const NOW = new Date("2027-01-04T15:00:00Z"); // Monday 9:00 AM Central

let directory: FakeDirectory;
let guild: Guild;
let team: Team;
let owner: Person;
let officer: Person;
let lyra: Person;
let alerts: FakeChannel;
let schedule: FakeChannel;
let client: ReturnType<typeof fakeClient>;
const stops: (() => void)[] = [];
const discordGuild = fakeGuild({ id: SERVER });
const as = (p: Person): Actor => ({ kind: "person", person: p });
const base = (userId: string, channel?: FakeChannel) => ({ userId, guild: discordGuild as never, client, ...(channel ? { channel } : {}) });
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const cmd = (commandName: string, options: Record<string, unknown>, userId: string, subcommand?: string, group?: string) =>
  run(fakeChatInput({ commandName, subcommand, group, options, ...base(userId, schedule) }));
const pick = async (commandName: string, focused: string, userId: string, subcommand?: string, group?: string) =>
  (await run(fakeAutocomplete({ commandName, subcommand, group, focused, options: { [focused]: "" }, ...base(userId) }))).responses.at(-1)!;
const said = (i: { replies: { content?: string }[] }) => i.replies.at(-1)?.content ?? "";
const post = () => payloadText(schedule.sent.at(-1)!.payloads.at(-1) as never);
const settle = async () => {
  await new Promise<void>((r) => setImmediate(() => setImmediate(r)));
  await joinPostsIdle();
  await schedulePostsIdle();
};

const siteDirectory = () => new FakeSiteDirectory().join(SERVER, OWNER).setOwner(SERVER, OWNER).join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, LYRA);
async function site(method: "GET" | "POST", path: string, who: Person, body?: object) {
  const app = createSite({ directory: siteDirectory(), allowedServerIds: [SERVER], logError: () => {} });
  const headers: Record<string, string> = { cookie: `__Host-rc_session=${(await createSession(who.id)).token}`, origin: "http://localhost" };
  if (body) headers["content-type"] = "application/json";
  const res = await app.request(path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  setFeatures({ freelancers: false, multipleGuilds: false, multipleTeams: false, alts: false });
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  resetSchedulePosts();
  owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  officer = await makePerson({ discordId: OFFICER, displayName: "Mira" });
  lyra = await makePerson({ discordId: LYRA, displayName: "Lyra" });
  directory = new FakeDirectory().join(SERVER, OWNER).setOwner(SERVER, OWNER).join(SERVER, OFFICER, [OFFICER_ROLE]).join(SERVER, LYRA).defineRole(SERVER, OFFICER_ROLE);
  join.setJoinDirectory(() => directory);
  alerts = fakeChannel(ALERTS, { guildId: SERVER });
  schedule = fakeChannel(SCHEDULE, { guildId: SERVER });
  client = fakeClient({ channels: [alerts, schedule] });
  stops.push(startJoinPosts(client), startSchedulePosts(client, 0));
});
afterEach(() => {
  while (stops.length) stops.pop()!();
  setFeatures();
  vi.useRealTimers();
});

describe("the whole stack, every switch off", () => {
  it("runs from a fresh guild to removing someone", async () => {
    // A fresh guild comes with no team; the owner maps the officer role, who names the one team and picks the officer channel.
    guild = await createGuild(directory, as(owner), { serverId: SERVER, name: "Ascend", timezone: "America/Chicago" }, { allowedServerIds: [SERVER] });
    expect(await prisma.team.count({ where: { guildId: guild.id } })).toBe(0);
    await mapGuildRole(directory, as(owner), { guildId: guild.id, roleId: OFFICER_ROLE, level: "GUILD_LEADER" });
    team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    await updateGuildSettings(directory, as(officer), guild.id, { alertsChannelId: ALERTS });

    // Lyra asks to join; the post appears; the officer approves her as a Raider onto the one team.
    await requestToJoin(directory, as(lyra), {
      guildId: guild.id,
      fromServerId: SERVER,
      commitment: "EVERY_RAID",
      character: { firstName: "Lyra", lastName: "Dawn", wowClass: "PRIEST", main: "Holy" },
    });
    await settle();
    const approve = (alerts.sent[0]!.payloads.at(-1) as never) && buttonId(alerts.sent[0]!.payloads.at(-1) as never, "Approve");
    const opened = fakeButton(approve, base(OFFICER));
    await handleRequest(opened);
    let view = opened.replies[0] as never;
    for (const label of ["Raider", "Approve"]) {
      const b = fakeButton(buttonId(view, label), base(OFFICER));
      await handleRequest(b);
      await settle();
      view = b.updates[0] as never;
    }
    expect(payloadText(view)).toContain("approved as Raider on Main Raid");
    expect(await prisma.teamMember.count({ where: { teamId: team.id, personId: lyra.id, endedAt: null } })).toBe(1);

    // A Monday night with Onyxia's Lair (40) and Barrow Deeps (10), then the schedule post.
    // Officers do this on the site since /raidlead went.
    await weeklyNight(directory, OFFICER, team.id, 1, 19, 0, ["ONY", "BARROW"]);
    await postSchedule(client, OFFICER, team.id, SCHEDULE, directory);
    expect(post()).toContain("Onyxia's Lair (40) · Barrow Deeps (10)");
    expect(post()).toContain("**1 of 1 in** · 0 called out");

    // Lyra calls out with Call out on the post; it names her under Called out, and I'm in brings her back.
    const night = await prisma.raidNight.findFirstOrThrow({ where: { teamId: team.id }, orderBy: { startsAt: "asc" } });
    const out = await run(fakeButton(`rc-att:out:${night.id}`, base(LYRA)));
    expect(said(out)).toMatch(/^❌ You're out for/);
    await settle();
    expect(post()).toContain("**0 of 1 in** · 1 called out");
    expect(post()).toContain("CALLED OUT · 1");
    expect(post()).toContain("Lyra");
    expect(said(await run(fakeButton(`rc-att:in:${night.id}`, base(LYRA))))).toMatch(/^✅ You're back in/);
    await settle();
    expect(post()).toContain("**1 of 1 in**");

    // /character shows her card; /help says nothing about switched-off things.
    const card = await cmd("character", {}, LYRA);
    expect(payloadText(card.replies.at(-1) as never)).toContain("Lyra Dawn");
    const guide = await cmd("help", {}, LYRA);
    expect(payloadText(guide.replies.at(-1) as never)).not.toMatch(/team:|Freelancer|alts/);

    // On the site: make her a Trial, then remove her from the guild; the post drops her straight away.
    const place = await prisma.teamMember.findFirstOrThrow({ where: { teamId: team.id, personId: lyra.id, endedAt: null } });
    expect((await site("POST", `/api/places/${place.id}/type`, officer, { type: "TRIAL", version: place.version })).status).toBe(200);
    await settle();
    expect(post()).toContain("**1 of 1 in**");
    const preview = await site("GET", `/api/guilds/${guild.id}/members/${lyra.id}/removal`, officer);
    expect(preview.body).toMatchObject({ ok: true, teams: ["Main Raid"], freelancer: false });
    const { version, fingerprint } = preview.body as { version: number; fingerprint: string };
    expect((await site("POST", `/api/guilds/${guild.id}/members/${lyra.id}/remove`, officer, { version, fingerprint })).body).toEqual({ ok: true });
    await settle();
    expect(post()).toContain("Nobody on the team yet.");
    expect(said(await cmd("attendance", {}, LYRA))).toMatch(/^Only Main Raid's Raiders and Trials can mark attendance|^Only Raiders and Trials on a team can mark attendance/);
  });
});
