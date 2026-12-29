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
import { noticesIdle, sendNotices, startPersonNotices } from "../../src/lib/personNotices.js";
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
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeAuditLog, makeGuildRole, makePerson, makeTeamMember, resetForever } from "../../../../test/forever.js";

// Feature 4, slice 1 on Discord: /roster's Manage message. Add someone in
// steps, Take off with a reason, Remove as Freelancer, Undo, the person's
// DM (or their next reply), strict ids, and the site's words.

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

describe("the Manage button", () => {
  it("shows on /roster for an officer, and opens a private Manage message", async () => {
    const t = await team();
    const reply = last(await run(fakeChatInput({ commandName: "roster", ...as(OFFICER) })));
    expect(ids(reply)).toContain(manageId("open", t.id, 0));
    const open = await press(manageId("open", t.id, 0));
    expect(open.replies).toHaveLength(1);
    expect(payloadText(last(open))).toContain("Manage Main Raid");
  });

  it("a raider pressing a forged Manage gets nothing to manage", async () => {
    const t = await team();
    const open = await press(manageId("open", t.id, 0), RAIDER);
    expect(payloadText(last(open))).not.toContain("Add someone");
  });

  it("a malformed id is refused, never parsed loosely", async () => {
    expect(parseManageId("rc-mg:off:not-a-uuid:1")).toBeNull();
    expect(parseManageId(`rc-mg:addk:${"0".repeat(8)}-0000-4000-8000-000000000000:x:r0k`)).toBeNull();
    expect(parseManageId("rc-mg:rmf:00000000-0000-4000-8000-000000000000:1")).toBeNull();
    const reply = await press("rc-mg:off:junk:1");
    expect(payloadText(last(reply))).toContain(MANAGE_TEXT.refusal("stale"));
  });
});

describe("Add someone, Take off and Undo", () => {
  it("adds as a Trial with the second character as main, DMs them, and Undo of Add ends it", async () => {
    const result = await addThrough(people.newbie, "t", 1);
    expect(payloadText(last(result))).toContain("Nyx Oakleaf added to Main Raid as a Trial");
    const place = (await placeOf(people.newbie))!;
    expect(place).toMatchObject({ type: "TRIAL", endedAt: null });
    expect(payloadText(dmsOf(client as never).get(NEWBIE)?.at(-1) as never)).toContain("You're on **Main Raid** as a Trial.");
    const undo = ids(last(result)).find((id) => id.startsWith("rc-mg:uadd:"))!;
    const undone = await press(undo);
    expect(payloadText(last(undone))).toContain("Undone.");
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: place.id } })).endReason).toBe("ADD_UNDONE");
    expect(payloadText(dmsOf(client as never).get(NEWBIE)?.at(-1) as never)).toContain("That change was undone.");
    // A second press of the same Undo is refused in words, and the message redraws.
    const again = await press(undo);
    expect(payloadText(last(again))).toContain(MANAGE_TEXT.refusal("stale"));
  });

  it("with one free character, Raider adds them at once", async () => {
    const result = await addThrough(people.raider, "r");
    expect(payloadText(last(result))).toContain("Raelyn Brightsong added to Main Raid as a Raider");
  });

  it("Take off: the form, the reason in their DM, and Undo puts them back", async () => {
    await addThrough(people.raider, "r");
    const place = (await placeOf(people.raider))!;
    const t = await team();
    const picked = await pick(manageId("people", t.id, 0), `p:${place.id}`);
    expect(ids(last(picked))).toContain(manageId("off", place.id, place.version));
    const form = await press(manageId("off", place.id, place.version));
    expect(form.modals).toHaveLength(1);
    const done = await submit(manageId("offm", place.id, place.version), "Benched [here](https://x.example) for now");
    expect(payloadText(last(done))).toContain("Raelyn Brightsong taken off");
    const dm = payloadText(dmsOf(client as never).get(RAIDER)?.at(-1) as never);
    expect(dm).toContain("You were taken off **Main Raid**.");
    expect(dm).toContain("\\[here\\]");
    const undo = ids(last(done)).find((id) => id.startsWith("rc-mg:uoff:"))!;
    await press(undo);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: place.id } })).endedAt).toBeNull();
  });

  it("a reason over several lines is escaped line by line in their DM, as the decline DM's is", async () => {
    await addThrough(people.raider, "r");
    const place = (await placeOf(people.raider))!;
    await submit(manageId("offm", place.id, place.version), "Benched for now\n# Not a heading\n- not a list\n-# not small");
    const dm = payloadText(dmsOf(client as never).get(RAIDER)?.at(-1) as never);
    expect(dm).toContain("Reason: Benched for now\n\\# Not a heading\n\\- not a list\n\\-# not small");
  });

  it("a press on a place or Freelancer row of another server's guild is refused, and nothing changes", async () => {
    const other = await makeGuild({ serverId: "330000000000000099", name: "Valor" });
    const otherTeam = await makeForeverTeam(other, { name: "Valor Main" });
    const placed = await makeTeamMember(otherTeam, people.raider);
    const t = await team();
    const freelancer = await prisma.guildFreelancer.create({ data: { guildId: other.id, personId: people.raider.id } });
    for (const id of [
      manageId("off", placed.id, placed.version),
      manageId("uoff", placed.id, placed.version),
      manageId("uadd", placed.id, placed.version),
      manageId("rmf", freelancer.id, freelancer.version, t.id),
      manageId("urmf", freelancer.id, freelancer.version, t.id),
    ]) {
      const pressed = await press(id);
      expect(pressed.modals ?? []).toHaveLength(0);
      expect(payloadText(last(pressed))).toContain(MANAGE_TEXT.notHere);
    }
    expect(payloadText(last(await submit(manageId("offm", placed.id, placed.version), "")))).toContain(MANAGE_TEXT.notHere);
    expect(payloadText(last(await submit(manageId("rmfm", freelancer.id, freelancer.version, t.id), "")))).toContain(MANAGE_TEXT.notHere);
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: placed.id } })).endedAt).toBeNull();
    expect((await prisma.guildFreelancer.findUniqueOrThrow({ where: { id: freelancer.id } })).endedAt).toBeNull();
    // Here, a team of this server named with another guild's Freelancer row is refused too.
    const mine = await prisma.guildFreelancer.create({ data: { guildId: guild.id, personId: people.newbie.id } });
    expect(payloadText(last(await press(manageId("rmf", mine.id, mine.version, otherTeam.id))))).toContain(MANAGE_TEXT.notHere);
  });

  it("sends every waiting notice, past core's 100 at a time", async () => {
    stop();
    const log = await makeAuditLog({ action: "roster.restore", guildId: guild.id });
    await prisma.personNotice.createMany({
      data: Array.from({ length: 105 }, () => ({ personId: people.raider.id, guildId: guild.id, kind: "undone", auditLogId: log.id })),
    });
    await sendNotices(client as never);
    expect(dmsOf(client as never).get(RAIDER) ?? []).toHaveLength(105);
    expect(await prisma.personNotice.count({ where: { sentAt: null } })).toBe(0);
    stop = startPersonNotices(client as never);
  });

  it("a stale Take off (the place changed since the button was drawn) is refused, and nothing ends", async () => {
    await addThrough(people.raider, "r");
    const place = (await placeOf(people.raider))!;
    const done = await submit(manageId("offm", place.id, place.version + 1), "");
    expect(payloadText(last(done))).toContain(MANAGE_TEXT.refusal("stale"));
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: place.id } })).endedAt).toBeNull();
  });

  it("a failed DM waits for their next private reply, once", async () => {
    await addThrough(people.closed, "r");
    expect(dmsOf(client as never).get(CLOSED) ?? []).toHaveLength(0);
    const reply = last(await run(fakeChatInput({ commandName: "join", ...as(CLOSED) })));
    expect(payloadText(reply)).toContain("You're on **Main Raid** as a Raider.");
    const second = last(await run(fakeChatInput({ commandName: "join", ...as(CLOSED) })));
    expect(payloadText(second)).not.toContain("You're on **Main Raid**");
  });
});

describe("Make a Freelancer, Remove as Freelancer and Keep freelancing", () => {
  it("makes one, then adding them with Stop freelancing ends it, and Remove as Freelancer says what it ends", async () => {
    const t = await team();
    await press(manageId("mkf", t.id, 0));
    const made = await pick(manageId("mkfp", t.id, 0), people.newbie.id);
    expect(payloadText(last(made))).toContain("Niamh Oakleaf made a Freelancer");
    const row = await prisma.guildFreelancer.findFirstOrThrow({ where: { personId: people.newbie.id, endedAt: null } });
    const fold = await pick(manageId("people", t.id, 0), `f:${row.id}`);
    expect(payloadText(last(fold))).toContain("Ends their Freelancer place for every team in Ascend.");
    expect(ids(last(fold))).toContain(manageId("rmf", row.id, row.version, t.id));
    await addThrough(people.newbie, "r", 0);
    const kept = await press(manageId("addk", t.id, people.newbie.id, "r0s"));
    expect(payloadText(last(kept))).toContain("added to Main Raid as a Raider");
    expect(await prisma.guildFreelancer.count({ where: { personId: people.newbie.id, endedAt: null } })).toBe(0);
  });
});

describe("long lists, 25 a page", () => {
  /** 30 more approved members with a character each; `placed` of them on Main Raid. */
  async function crowd(placed: number) {
    const t = await team();
    const officer = await prisma.person.findUniqueOrThrow({ where: { discordId: OFFICER } });
    const directory = new FakeDirectory().join(SERVER, OFFICER, [OFFICER_ROLE.id]);
    for (let i = 0; i < 30; i++) {
      const id = `36000000000000${String(1000 + i)}`;
      const p = await makePerson({ discordId: id, displayName: `P${i}` });
      await makeGuildMember(guild, p);
      await makeCharacter(p, { firstName: `Zed${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, lastName: "Crowd" });
      directory.join(SERVER, id);
      if (i < placed) await addToTeam(directory, { kind: "person", person: officer }, { teamId: t.id, personId: p.id, type: "RAIDER" });
    }
    return t;
  }

  it("the people select pages past 25, with Previous and Next in the ids, and each page lists its own", async () => {
    const t = await crowd(30);
    const first = last(await press(manageId("open", t.id, 0)));
    expect(ids(first)).toContain(manageId("people", t.id, 0));
    expect(ids(first)).toContain(manageId("ppage", t.id, 1));
    const options = (p: unknown) => flattenComponents(p as never).flatMap((c: { options?: { value: string }[] }) => c.options ?? []);
    expect(options(first)).toHaveLength(25);
    const second = last(await press(manageId("ppage", t.id, 1)));
    expect(ids(second)).toContain(manageId("people", t.id, 1));
    expect(options(second)).toHaveLength(5);
    expect(new Set([...options(first), ...options(second)].map((o) => o.value)).size).toBe(30);
  });

  it("Add someone's who pages past 25 too, and a pick from the second page adds them", async () => {
    const t = await crowd(0);
    const first = last(await press(manageId("add", t.id, 0)));
    expect(ids(first)).toContain(manageId("add", t.id, 1));
    const second = last(await press(manageId("add", t.id, 1)));
    const options = flattenComponents(second as never).flatMap((c: { options?: { value: string }[] }) => c.options ?? []);
    expect(options.length).toBe(33 - 25);
    const personId = options[0]!.value;
    await pick(manageId("addp", t.id, 1), personId);
    const done = await press(manageId("addt", t.id, personId, "r"));
    expect(payloadText(last(done))).toContain("added to Main Raid as a Raider");
  });
});

describe("words", () => {
  it("every refusal code reads the same on both doors", () => {
    for (const code of PLACE_REFUSALS) {
      expect(MANAGE_TEXT.refusal(code, "Main Raid", "Thrallgrim"), code).toBe(siteText.manage.refusal(code, "Main Raid", "Thrallgrim"));
      expect(MANAGE_TEXT.refusal(code), code).toBe(siteText.manage.refusal(code));
    }
  });

  it("the lines both doors show match", () => {
    expect(MANAGE_TEXT.added("A B", "Main Raid", "Trial")).toBe(siteText.manage.added("A B", "Main Raid", "Trial"));
    expect(MANAGE_TEXT.takenOff("A B")).toBe(siteText.manage.takenOff("A B"));
    expect(MANAGE_TEXT.removedFreelancer("A B")).toBe(siteText.manage.removedFreelancer("A B"));
    expect(MANAGE_TEXT.madeFreelancer("A B")).toBe(siteText.manage.madeFreelancer("A B"));
    expect(MANAGE_TEXT.removeFreelancerLine("Ascend")).toBe(siteText.manage.removeFreelancerLine("Ascend"));
    expect(MANAGE_TEXT.keepFreelancingLine).toBe(siteText.manage.keepFreelancingLine);
    expect(MANAGE_TEXT.undone).toBe(siteText.manage.undone);
  });
});
