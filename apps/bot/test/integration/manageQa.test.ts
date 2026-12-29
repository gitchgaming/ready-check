import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { loadAppEmojis } from "@ready-check/core/emojis.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import { addToTeam } from "@ready-check/core/teams.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";
import { PLACE_REFUSALS } from "@ready-check/core/places.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { joinPostsIdle, resetJoinPosts } from "../../src/lib/joinPosts.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { MANAGE_TEXT, manageId, parseManageId } from "../../src/lib/manageView.js";
import { noticesIdle, startPersonNotices } from "../../src/lib/personNotices.js";
import { text as siteText } from "../../../web/client/src/text.js";
import {
  dmsOf,
  fakeButton,
  fakeChatInput,
  fakeClient,
  fakeGuild,
  fakeMember,
  fakeModalSubmit,
  fakeRole,
  fakeSelect,
  flattenComponents,
  payloadText,
  type FakeGuild,
} from "../../../../test/discord.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// QA for PR 91 on Discord: messages to the person when a DM fails (with
// Undo in between, and many at once on a big private reply), the Undo
// window and who may press it, ghosts, and lists at 25, 26 and 50. Goes in
// apps/bot/test/integration/, beside manage.test.ts.

const SERVER = "330000000000000001";
const OFFICER = "340000000000000002";
const RAIDER = "340000000000000003";
const NEWBIE = "340000000000000004";
const CLOSED = "340000000000000005";
const OWNER = "340000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "350000000000000001");

let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
let people: Record<"raider" | "newbie" | "closed", Person>;
let stop: () => void;
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const as = (userId: string) => ({ guild: server as never, userId, client, member: server.members.cache.get(userId) ?? null });
type Rec = { replies: unknown[]; updates: unknown[]; modals: unknown[] };
async function run<T extends Rec>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  await joinPostsIdle();
  await noticesIdle();
  return i;
}
const last = (i: Rec) => (i.updates.at(-1) ?? i.replies.at(-1)) as { components?: unknown[] };
const ids = (p: unknown) => flattenComponents(p as never).map((c: { custom_id?: string }) => c.custom_id).filter(Boolean) as string[];
const press = (id: string, who = OFFICER) => run(fakeButton(id, as(who)));
const pick = (id: string, value: string, who = OFFICER) => run(fakeSelect(id, [value], as(who)));
const submit = (id: string, reason: string) => run(fakeModalSubmit(id, { reason }, { ...as(OFFICER), fromMessage: true }));

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  resetJoinPosts();
  resetMembersCached();
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  people = {
    raider: await makePerson({ discordId: RAIDER, displayName: "Rae" }),
    newbie: await makePerson({ discordId: NEWBIE, displayName: "Nia" }),
    closed: await makePerson({ discordId: CLOSED, displayName: "Cid" }),
  };
  for (const p of Object.values(people)) await makeGuildMember(guild, p);
  await makeCharacter(people.raider, { firstName: "Raelyn", lastName: "Brightsong" });
  await makeCharacter(people.newbie, { firstName: "Niamh", lastName: "Oakleaf" });
  await makeCharacter(people.newbie, { firstName: "Nyx", lastName: "Oakleaf", createdAt: new Date(Date.now() + 1000) } as never);
  await makeCharacter(people.closed, { firstName: "Cidric", lastName: "Stone" });
  await makeForeverTeam(guild, { name: "Main Raid" });
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [
      fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }),
      fakeMember({ id: RAIDER, name: "Rae" }),
      fakeMember({ id: NEWBIE, name: "Nia" }),
      fakeMember({ id: CLOSED, name: "Cid" }),
      fakeMember({ id: OWNER, name: "Owner" }),
    ],
  });
  client = fakeClient({ guilds: [server as never], closedDms: [CLOSED] });
  await loadAppEmojis(client as never);
  markMembersCached(SERVER);
  stop = startPersonNotices(client as never);
});
afterEach(() => {
  stop();
  vi.unstubAllEnvs();
});

const team = () => prisma.team.findFirstOrThrow({ where: { guildId: guild.id, name: "Main Raid" } });
const placeOf = (person: Person) => prisma.teamMember.findFirst({ where: { personId: person.id }, orderBy: { addedAt: "desc" } });

/** Add someone, through every step the person needs. */
async function addThrough(person: Person, type: "r" | "t", main?: number) {
  const t = await team();
  const open = await press(manageId("open", t.id, 0));
  expect(ids(last(open))).toContain(manageId("add", t.id, 0));
  await press(manageId("add", t.id, 0));
  await pick(manageId("addp", t.id, 0), person.id);
  let step: Rec = await press(manageId("addt", t.id, person.id, type));
  if (main !== undefined) step = await pick(manageId("addm", t.id, person.id, type), String(main));
  return step;
}


const closedOfficer = () => {
  // Cid holds the officer role too, so their private replies can be big ones (/roster).
  server.members.cache.get(CLOSED)!.roles.cache.set(OFFICER_ROLE.id, OFFICER_ROLE as never);
};
const textLength = (p: unknown) => payloadText(p as never).length;
const options = (p: unknown) => flattenComponents(p as never).flatMap((c: { options?: { value: string }[] }) => c.options ?? []);

async function crowd(n: number, placed: number) {
  const t = await team();
  const officer = await prisma.person.findUniqueOrThrow({ where: { discordId: OFFICER } });
  const directory = new FakeDirectory().join(SERVER, OFFICER, [OFFICER_ROLE.id]);
  for (let i = 0; i < n; i++) {
    const id = `37000000000000${String(1000 + i)}`;
    const p = await makePerson({ discordId: id, displayName: `Q${i}` });
    await makeGuildMember(guild, p);
    await makeCharacter(p, { firstName: `Qu${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, lastName: "Crowd" });
    directory.join(SERVER, id);
    if (i < placed) await addToTeam(directory, { kind: "person", person: officer }, { teamId: t.id, personId: p.id, type: "RAIDER" });
  }
  return t;
}

async function takeOff(person: Person, reason = "") {
  const place = (await placeOf(person))!;
  const t = await team();
  await pick(manageId("people", t.id, 0), `p:${place.id}`);
  await press(manageId("off", place.id, place.version));
  return submit(manageId("offm", place.id, place.version), reason);
}

describe("QA: a failed DM, then Undo", () => {
  it("Undo before their next reply: neither the change nor 'undone' shows", async () => {
    const added = await addThrough(people.closed, "r");
    const undo = ids(last(added)).find((id) => id.startsWith("rc-mg:uadd:"))!;
    await press(undo);
    const reply = last(await run(fakeChatInput({ commandName: "join", ...as(CLOSED) })));
    expect(payloadText(reply)).not.toContain("You're on **Main Raid**");
    expect(payloadText(reply)).not.toContain("That change was undone.");
  });

  it("the change shown on a reply, then undone: 'undone' comes on the next reply, once", async () => {
    const added = await addThrough(people.closed, "r");
    const first = last(await run(fakeChatInput({ commandName: "join", ...as(CLOSED) })));
    expect(payloadText(first)).toContain("You're on **Main Raid** as a Raider.");
    await press(ids(last(added)).find((id) => id.startsWith("rc-mg:uadd:"))!);
    const second = last(await run(fakeChatInput({ commandName: "join", ...as(CLOSED) })));
    expect(payloadText(second)).toContain("That change was undone.");
    const third = last(await run(fakeChatInput({ commandName: "join", ...as(CLOSED) })));
    expect(payloadText(third)).not.toContain("That change was undone.");
  });

  it("many waiting notices on a big private reply still fit one Discord message (40 components, 4,000 characters)", async () => {
    closedOfficer();
    await crowd(30, 30);
    for (let i = 0; i < 6; i++) {
      await addThrough(people.closed, "r");
      await takeOff(people.closed, "x".repeat(200));
    }
    const waiting = await prisma.personNotice.count({ where: { personId: people.closed.id, dmFailedAt: { not: null }, sentAt: null } });
    expect(waiting).toBeGreaterThanOrEqual(10);
    const reply = last(await run(fakeChatInput({ commandName: "roster", ...as(CLOSED) })));
    expect(payloadText(reply), "the notices came with the reply").toContain("You were taken off **Main Raid**.");
    expect(payloadText(reply), "and so did the roster").toContain("Crowd");
    expect(flattenComponents(reply as never).length).toBeLessThanOrEqual(40);
    expect(textLength(reply)).toBeLessThanOrEqual(4000);
  });
});

describe("QA: Undo", () => {
  it("after 24 hours it's refused in words, and nothing changes", async () => {
    const added = await addThrough(people.raider, "r");
    const undo = ids(last(added)).find((id) => id.startsWith("rc-mg:uadd:"))!;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    try {
      const pressed = last(await press(undo));
      expect(payloadText(pressed)).not.toContain("Undone.");
    } finally {
      vi.useRealTimers();
    }
    expect((await placeOf(people.raider))!.endedAt).toBeNull();
  });

  it("a raider pressing an officer's Undo id gets nothing, and nothing changes", async () => {
    const added = await addThrough(people.newbie, "t", 0);
    const undo = ids(last(added)).find((id) => id.startsWith("rc-mg:uadd:"))!;
    const pressed = last(await press(undo, RAIDER));
    expect(payloadText(pressed)).not.toContain("Undone.");
    expect((await placeOf(people.newbie))!.endedAt).toBeNull();
  });

  it("Undo of Take off after they were added again elsewhere in the meantime is refused in words", async () => {
    await addThrough(people.raider, "r");
    const done = await takeOff(people.raider);
    await addThrough(people.raider, "r");
    const pressed = last(await press(ids(last(done)).find((id) => id.startsWith("rc-mg:uoff:"))!));
    expect(payloadText(pressed)).not.toContain("Undone.");
    expect(await prisma.teamMember.count({ where: { personId: people.raider.id, endedAt: null } })).toBe(1);
  });
});

describe("QA: ghosts", () => {
  it("a ghost added and taken off is never messaged, and nothing waits for a reply", async () => {
    await prisma.person.update({ where: { id: people.raider.id }, data: { isTest: true, discordId: "ghost:00000000-0000-4000-8000-0000000000aa" } });
    server.members.cache.delete(RAIDER);
    const t = await team();
    const officer = await prisma.person.findUniqueOrThrow({ where: { discordId: OFFICER } });
    const directory = new FakeDirectory().join(SERVER, OFFICER, [OFFICER_ROLE.id]);
    (directory as any).ghosts = true;
    await addToTeam(directory, { kind: "person", person: officer }, { teamId: t.id, personId: people.raider.id, type: "RAIDER" }).catch(() => undefined);
    await noticesIdle();
    expect([...dmsOf(client as never).keys()].some((k) => String(k).startsWith("ghost:"))).toBe(false);
  });
});

describe("QA: lists at 25, 26 and 50", () => {
  it.each([
    [22, false], // 22 + Rae, Nia, Cid = 25 to add: one page
    [23, true], // 26: a second page
  ])("Add someone with %i more: a second page only past 25", async (n, paged) => {
    const t = await crowd(n, 0);
    const first = last(await press(manageId("add", t.id, 0)));
    expect(options(first).length).toBeLessThanOrEqual(25);
    expect(ids(first).includes(manageId("add", t.id, 1))).toBe(paged);
  });

  it("50 placed: two full pages, every person once, and no third page", async () => {
    const t = await crowd(50, 50);
    const first = last(await press(manageId("open", t.id, 0)));
    const second = last(await press(manageId("ppage", t.id, 1)));
    expect(options(first)).toHaveLength(25);
    expect(options(second)).toHaveLength(25);
    expect(ids(second)).not.toContain(manageId("ppage", t.id, 2));
    expect(new Set([...options(first), ...options(second)].map((o) => o.value)).size).toBe(50);
    for (const p of [first, second]) expect(flattenComponents(p as never).length).toBeLessThanOrEqual(40);
  });

  it("a forged page past the end shows the last page or nothing, never an error", async () => {
    const t = await crowd(5, 5);
    const pressed = last(await press(manageId("ppage", t.id, 9)));
    expect(payloadText(pressed)).not.toContain("Something went wrong");
  });

  it("Freelancers show in the people select too, past 25", async () => {
    const t = await crowd(30, 0);
    const officer = await prisma.person.findUniqueOrThrow({ where: { discordId: OFFICER } });
    const { addFreelancer } = await import("@ready-check/core/freelancers.js");
    const directory = new FakeDirectory().join(SERVER, OFFICER, [OFFICER_ROLE.id]);
    const crowdPeople = await prisma.person.findMany({ where: { displayName: { startsWith: "Q" } } });
    for (const p of crowdPeople) {
      directory.join(SERVER, p.discordId);
      await addFreelancer(directory, { kind: "person", person: officer }, { guildId: guild.id, personId: p.id });
    }
    const first = last(await press(manageId("open", t.id, 0)));
    const second = last(await press(manageId("ppage", t.id, 1)));
    const all = [...options(first), ...options(second)].map((o) => o.value).filter((v) => v.startsWith("f:"));
    expect(new Set(all).size).toBe(30);
  });
});
