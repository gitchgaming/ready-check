import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, AGENT_REFUSED, type Actor } from "@ready-check/core/accessControl.js";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { updateGuildSettings } from "@ready-check/core/guilds.js";
import { TeamRemoved, removeTeam } from "@ready-check/core/teams.js";
import {
  AlreadyDecided,
  NotInServer,
  StaleRequest,
  TooManyRequests,
  approveRequest,
  declineRequest,
  joinState,
  markOutcomeSeen,
  requestToJoin,
  resetJoinAttempts,
  withdrawRequest,
} from "@ready-check/core/joins.js";
import type { Guild, GuildMember, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildRole, makeGuildMember, makePerson, resetForever } from "../../../../../test/forever.js";
import { expectClaimsMatchMemberships } from "../../../../../test/characters.js";
import { expectRostersValid } from "../../../../../test/rosters.js";
import { ownerSql } from "../../../../../test/testDatabase.js";
import { FakeDirectory } from "../access/directory.js";

// E4: officers approve and decline join requests (core), and guild leaders
// set the officer channel and auto-approve. The contract is
// /mnt/project-files/rework/e4-approve-contract.md; QA's review asked that
// the team be authorized with the request (`{ memberId, teamId }`), so a
// team of another guild is refused. Assumed names: approveRequest,
// declineRequest, AlreadyDecided(byPersonId, status), NotInServer,
// TooManyRequests("cooldown"), updateGuildSettings, markOutcomeSeen.
// Revised contract: every decision names the request's requestedAt (else
// StaleRequest); declining picks askAgain "week" or "now"
// (GuildMember.mayAskAgainAt); auto-approve is one join.request row with
// after.status APPROVED and auto: true; the cooldown is checked before the
// attempts limiter.

const SERVER = "411111111111111111";
const OTHER = "422222222222222222";
const ROLE = { leader: "4501", officer: "4502", officerB: "4602" };
const DAY = 86_400_000;

let directory: FakeDirectory;
let guild: Guild;
let guild2: Guild; // same server
let guildB: Guild; // other server
let team: Team;
let p: Record<"owner" | "leader" | "officer" | "officer2" | "member" | "asker" | "asker2" | "officerB", Person>;
const as = (person: Person): Actor => ({ kind: "person", person });
const officer = () => as(p.officer);
let events: ChangeEvent[] = [];
let stop: () => void;

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  p = {} as typeof p;
  for (const [i, k] of ["owner", "leader", "officer", "officer2", "member", "asker", "asker2", "officerB"].entries()) {
    p[k as keyof typeof p] = await makePerson({ discordId: `4700000000000000${10 + i}`, displayName: `Person ${k}` });
  }
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  guild2 = await makeGuild({ serverId: SERVER, name: "Alts" });
  guildB = await makeGuild({ serverId: OTHER, name: "Other" });
  await makeGuildRole(guild, p.owner, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(guildB, p.owner, { roleId: ROLE.officerB, level: "OFFICER" });
  for (const k of ["leader", "officer", "officer2", "member"] as const) await makeGuildMember(guild, p[k]);
  await makeGuildMember(guildB, p.officerB);
  team = await makeForeverTeam(guild, { name: "Main Raid" });
  directory = new FakeDirectory()
    .setOwner(SERVER, p.owner.discordId)
    .join(SERVER, p.owner.discordId)
    .join(SERVER, p.leader.discordId, [ROLE.leader])
    .join(SERVER, p.officer.discordId, [ROLE.officer])
    .join(SERVER, p.officer2.discordId, [ROLE.officer])
    .join(SERVER, p.member.discordId)
    .join(SERVER, p.asker.discordId)
    .join(SERVER, p.asker2.discordId)
    .join(OTHER, p.officerB.discordId, [ROLE.officerB]);
  events = [];
  stop = onChange((e) => events.push(e));
});
afterEach(() => stop());

const flush = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)));
async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}
const audit = (action?: string) => prisma.auditLog.findMany({ where: action ? { action } : {}, orderBy: { at: "asc" } });
const rowOf = (person: Person, g: Guild = guild) => prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: g.id, personId: person.id } } });

let n = 0;
/** A real request through E3, with a new character (or their existing ones). */
async function ask(person: Person, commitment: "EVERY_RAID" | "WHEN_FREE" = "EVERY_RAID", g: Guild = guild): Promise<GuildMember> {
  const has = await prisma.character.count({ where: { personId: person.id, removedAt: null } });
  const letters = "abcdefghij";
  const first = `Zul${[...String(++n)].map((d) => letters[Number(d)]).join("")}`;
  return requestToJoin(directory, as(person), {
    guildId: g.id,
    fromServerId: g.serverId,
    commitment,
    ...(has ? {} : { character: { firstName: first, lastName: "Ky", wowClass: "ROGUE", main: "Subtlety" } }),
  });
}
/** As a Freelancer with no team, or a Trial on the one given, unless told. */
const approve = (row: GuildMember, type = "", teamId?: string, by: Actor = officer()) =>
  approveRequest(directory, by, { memberId: row.id, requestedAt: row.requestedAt, type: type || (teamId ? "TRIAL" : "FREE_LANCER"), ...(teamId ? { teamId } : {}) });
const decline = (row: GuildMember, reason?: string, by: Actor = officer(), askAgain: "week" | "now" = "week") =>
  declineRequest(directory, by, { memberId: row.id, requestedAt: row.requestedAt, askAgain, ...(reason !== undefined ? { reason } : {}) });

describe("approveRequest", () => {
  it("with no team: APPROVED, the decider and time, claims kept, audited with ids only, announced", async () => {
    const row = await ask(p.asker);
    const out = await approve(row);
    expect(out).toMatchObject({ id: row.id, status: "APPROVED", decidedById: p.officer.id });
    expect(out.decidedAt).toBeInstanceOf(Date);
    expect(await prisma.teamMember.count({ where: { personId: p.asker.id } })).toBe(0);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, character: { personId: p.asker.id } } })).toBe(1);
    const [a] = await audit("join.approve");
    expect(a).toMatchObject({ guildId: guild.id, actorPersonId: p.officer.id, subjectIds: [p.asker.id], targetIds: expect.arrayContaining([row.id]) });
    expect(JSON.stringify(a!.change)).toContain('"teamId":null');
    expect(JSON.stringify(a)).not.toContain("Zul");
    await flush();
    expect(events.some((e) => e.kind === "record" && e.action === "join.approve")).toBe(true);
    await expectClaimsMatchMemberships();
  });

  // A Freelancer is approved with no team (freelancersQa.test.ts).
  it.each(["RAIDER", "TRIAL"] as const)("onto a team as a %s, with every live character, the oldest as main", async (type) => {
    const person = p.asker;
    const old = await makeCharacter(person, { firstName: "Oldest", lastName: "One", createdAt: new Date("2026-01-01") });
    await makeCharacter(person, { firstName: "Newer", lastName: "Two", createdAt: new Date("2026-06-01") });
    await makeCharacter(person, { firstName: "Gone", lastName: "Three", removedAt: new Date() });
    const row = await ask(person);
    await approve(row, type, team.id);
    const place = await prisma.teamMember.findFirstOrThrow({ where: { teamId: team.id, personId: person.id, endedAt: null }, include: { characters: true } });
    expect(place.type).toBe(type);
    expect(place.characters.filter((c) => !c.endedAt)).toHaveLength(2);
    expect(place.characters.find((c) => c.isMain)?.characterId).toBe(old.id);
    if (type === "TRIAL") {
      expect(Math.round((place.reviewBy!.getTime() - Date.now()) / DAY)).toBe(28);
    } else expect(place.reviewBy).toBeNull();
    expect(JSON.stringify((await audit("join.approve"))[0]!.change)).toContain(team.id);
    await expectRostersValid();
  });

  it.each([["lower case", "trial"], ["unknown", "OFFICER"], ["missing", undefined], ["a number", 1]])("refuses a type that's %s, changing nothing", async (_, type) => {
    const row = await ask(p.asker);
    expect(await refusal(approveRequest(directory, officer(), { memberId: row.id, requestedAt: row.requestedAt, type } as never))).toBeTruthy();
    expect((await rowOf(p.asker)).status).toBe("PENDING");
    expect(await audit("join.approve")).toHaveLength(0);
  });

  it("refuses a team of another guild, even in the same server, approving nothing (QA blocker 1)", async () => {
    const row = await ask(p.asker);
    const elsewhere = await makeForeverTeam(guild2, { name: "Alt Team" });
    const far = await makeForeverTeam(guildB, { name: "Far Team" });
    for (const t of [elsewhere, far]) {
      expect(await refusal(approve(row, "RAIDER", t.id))).toBeInstanceOf(AccessDenied);
      expect((await rowOf(p.asker)).status).toBe("PENDING");
      expect(await prisma.teamMember.count({ where: { personId: p.asker.id } })).toBe(0);
    }
  });

  it("refuses a team id that isn't a UUID without a crash", async () => {
    const row = await ask(p.asker);
    const err = await refusal(approveRequest(directory, officer(), { memberId: row.id, requestedAt: row.requestedAt, type: "RAIDER", teamId: "' OR 1=1" }));
    expect(err instanceof AccessDenied || err instanceof TeamRemoved, String(err)).toBe(true);
    expect((await rowOf(p.asker)).status).toBe("PENDING");
  });

  it("a team removed meanwhile: nothing is approved, and the officer learns why", async () => {
    const row = await ask(p.asker);
    await removeTeam(directory, as(p.leader), team.id);
    const err = await refusal(approve(row, "RAIDER", team.id));
    expect(err instanceof TeamRemoved || err instanceof AccessDenied, String(err)).toBe(true);
    expect((await rowOf(p.asker)).status).toBe("PENDING");
    expect(await audit("join.approve")).toHaveLength(0);
  });

  it("someone who left the server can't be approved; declining them still works", async () => {
    const row = await ask(p.asker);
    directory.leave(SERVER, p.asker.discordId);
    expect(await refusal(approve(row))).toBeInstanceOf(NotInServer);
    expect((await rowOf(p.asker)).status).toBe("PENDING");
    await decline(row);
    expect((await rowOf(p.asker)).status).toBe("DECLINED");
  });
});

describe("declineRequest", () => {
  it("DECLINED, names released, audited; the reason only in AuditText, hidden", async () => {
    const row = await ask(p.asker);
    await decline(row, "Full on rogues\nfor now");
    const after = await rowOf(p.asker);
    expect(after).toMatchObject({ status: "DECLINED", decidedById: p.officer.id });
    expect(await prisma.characterNameClaim.count({ where: { character: { personId: p.asker.id } } })).toBe(0);
    const [d] = await audit("join.decline");
    expect(JSON.stringify(d)).not.toContain("rogues");
    const texts = await prisma.auditText.findMany({ where: { auditLogId: d!.id } });
    expect(texts).toEqual([expect.objectContaining({ kind: "reason", hidden: true })]);
    expect(texts[0]!.text).toContain("Full on rogues");
    await expectClaimsMatchMemberships();
  });

  it("with no reason writes no text", async () => {
    const row = await ask(p.asker);
    await decline(row, "   ");
    const [d] = await audit("join.decline");
    expect(await prisma.auditText.count({ where: { auditLogId: d!.id } })).toBe(0);
  });

  it("keeps newlines in the reason (E3's fix to cleanReason) and refuses a long or hidden one", async () => {
    const row = await ask(p.asker);
    for (const bad of ["x".repeat(201), "No\u202Ethanks", "No\tthanks"]) {
      expect(await refusal(decline(row, bad))).toBeTruthy();
      expect((await rowOf(p.asker)).status).toBe("PENDING");
    }
    await decline(row, "Line one\r\nLine two");
    const text = (await prisma.auditText.findFirstOrThrow({ where: { kind: "reason" } })).text;
    expect(text).toBe("Line one\nLine two");
  });

  it("a freed name can then be taken by someone else", async () => {
    const row = await ask(p.asker);
    const ch = await prisma.character.findFirstOrThrow({ where: { personId: p.asker.id } });
    await decline(row);
    await requestToJoin(directory, as(p.asker2), {
      guildId: guild.id,
      fromServerId: SERVER,
      commitment: "EVERY_RAID",
      character: { firstName: ch.firstName, lastName: ch.lastName, wowClass: "MAGE", main: "Frost" },
    });
  });
});

describe("one decision only", () => {
  it("two officers at once: one decides, the other gets AlreadyDecided naming the first", async () => {
    const row = await ask(p.asker);
    const results = await Promise.allSettled([approve(row, "TRIAL", team.id), decline(row, undefined, as(p.officer2))]);
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok).toHaveLength(1);
    const err = (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(AlreadyDecided);
    const winner = results[0]!.status === "fulfilled" ? p.officer.id : p.officer2.id;
    expect((err as AlreadyDecided).byPersonId).toBe(winner);
    expect((await audit()).filter((a) => a.action === "join.approve" || a.action === "join.decline")).toHaveLength(1);
    await expectClaimsMatchMemberships();
    await expectRostersValid();
  });

  it("a stale press after a decision, or after a withdraw, is AlreadyDecided with the status", async () => {
    const row = await ask(p.asker);
    await approve(row);
    let err = await refusal(decline(row));
    expect(err).toMatchObject({ status: "APPROVED", byPersonId: p.officer.id });
    const row2 = await ask(p.asker2);
    await withdrawRequest(directory, as(p.asker2), guild.id);
    err = await refusal(approve(row2));
    expect(err).toMatchObject({ status: "WITHDRAWN", byPersonId: null });
    expect((await rowOf(p.asker2)).status).toBe("WITHDRAWN");
  });

  it("a decision racing a withdraw leaves one consistent outcome", async () => {
    const row = await ask(p.asker);
    await Promise.allSettled([approve(row, "RAIDER", team.id), withdrawRequest(directory, as(p.asker), guild.id)]);
    const after = await rowOf(p.asker);
    expect(["APPROVED", "WITHDRAWN"]).toContain(after.status);
    const placed = await prisma.teamMember.count({ where: { personId: p.asker.id, endedAt: null } });
    expect(placed).toBe(after.status === "APPROVED" ? 1 : 0);
    await expectClaimsMatchMemberships();
  });
});

describe("who decides", () => {
  it.each(["member", "asker2", "owner", "officerB"] as const)("refuses a %s, changing nothing", async (who) => {
    const row = await ask(p.asker);
    expect(await refusal(approve(row, "TRIAL", undefined, as(p[who])))).toBeInstanceOf(AccessDenied);
    expect(await refusal(decline(row, undefined, as(p[who])))).toBeInstanceOf(AccessDenied);
    expect((await rowOf(p.asker)).status).toBe("PENDING");
  });

  it("an officer who loses the role between press and submit is refused at submit", async () => {
    const row = await ask(p.asker);
    directory.removeRole(SERVER, p.officer.discordId, ROLE.officer);
    expect(await refusal(approve(row))).toBeInstanceOf(AccessDenied);
  });

  // Coordinator's call (2026-12-24, the owner may change it): an officer
  // can't decide their own request; a guild leader can, since a new guild
  // may have nobody else.
  it("an officer can't approve or decline their own request", async () => {
    const row = await ask(p.asker);
    directory.join(SERVER, p.asker.discordId, [ROLE.officer]);
    expect(await refusal(approve(row, "RAIDER", undefined, as(p.asker)))).toBeTruthy();
    expect(await refusal(decline(row, undefined, as(p.asker)))).toBeTruthy();
    expect((await rowOf(p.asker)).status).toBe("PENDING");
    expect(await audit("join.approve")).toHaveLength(0);
  });

  it("a guild leader can approve their own request", async () => {
    const row = await ask(p.asker);
    directory.join(SERVER, p.asker.discordId, [ROLE.leader]);
    await approve(row, "RAIDER", team.id, as(p.asker));
    expect((await rowOf(p.asker)).status).toBe("APPROVED");
  });

  // The guild leader who set the guild up holds the role but was never a
  // member: they ask like anyone, approve themselves and land on the team
  // (owner, 2026-12-30: "It says I'm already in").
  it("a guild leader by role who never joined asks and is approved at once (owner, 2026-12-30)", async () => {
    directory.join(SERVER, p.asker.discordId, [ROLE.leader]);
    const state = await joinState(directory, as(p.asker), { guildId: guild.id, fromServerId: SERVER });
    expect(state).toMatchObject({ standing: "GUILD_LEADER", membership: "VISITOR" });
    const row = await ask(p.asker);
    expect(row).toMatchObject({ status: "APPROVED", decidedType: "RAIDER" });
    // A member now: they can't ask again, and they keep the leader's power.
    expect(await refusal(ask(p.asker))).toBeTruthy();
    expect((await joinState(directory, as(p.asker), { guildId: guild.id, fromServerId: SERVER })).standing).toBe("GUILD_LEADER");
  });

  it("an officer can't decide their own request (asked before the role came); another officer approves", async () => {
    const row = await ask(p.asker);
    directory.join(SERVER, p.asker.discordId, [ROLE.officer]);
    expect(await refusal(approve(row, "RAIDER", team.id, as(p.asker)))).toBeTruthy();
    await approve(row, "RAIDER", team.id);
    expect((await rowOf(p.asker)).status).toBe("APPROVED");
  });

  it("refuses while the cache is cold", async () => {
    const row = await ask(p.asker);
    directory.setReady(SERVER, false);
    expect((await refusal(approve(row))) as AccessDenied).toMatchObject({ rule: "cache-not-ready" });
  });

  it("takes the guild from the row: an officer of another guild can't decide by naming their own", async () => {
    const row = await ask(p.asker);
    const err = await refusal(approveRequest(directory, as(p.officerB), { memberId: row.id, requestedAt: row.requestedAt, type: "TRIAL", guildId: guildB.id } as never));
    expect(err).toBeInstanceOf(AccessDenied);
  });

  it.each([["not a UUID", "nope"], ["missing", "00000000-0000-4000-8000-000000000000"]])("a memberId that's %s is refused, never a crash", async (_, memberId) => {
    expect(await refusal(approveRequest(directory, officer(), { memberId, requestedAt: new Date(), type: "TRIAL" }))).toBeInstanceOf(AccessDenied);
    expect(await refusal(declineRequest(directory, officer(), { memberId, requestedAt: new Date(), askAgain: "week" }))).toBeInstanceOf(AccessDenied);
  });

  it("the agent may decide (it acts for an officer) but not change settings", async () => {
    const row = await ask(p.asker);
    const agent: Actor = { kind: "agent", officer: p.leader };
    expect(AGENT_REFUSED).toContain("guild.settings");
    expect((await refusal(updateGuildSettings(directory, agent, guild.id, { autoApprove: true }))) as AccessDenied).toMatchObject({ rule: "agent-refused" });
    expect(row.status).toBe("PENDING");
  });
});

describe("the cooldown after a decline", () => {
  const backdate = (person: Person, days: number) =>
    ownerSql(`UPDATE "GuildMember" SET "mayAskAgainAt" = now() + interval '${days} days' WHERE "personId" = $1::uuid`, [person.id]);

  it("a week's wait by default: mayAskAgainAt is 7 days out, asking sooner is refused, then allowed", async () => {
    const row = await ask(p.asker);
    await decline(row);
    const after = await rowOf(p.asker);
    expect(Math.round((after.mayAskAgainAt!.getTime() - after.decidedAt!.getTime()) / DAY)).toBe(7);
    expect((await refusal(ask(p.asker))) as TooManyRequests).toMatchObject({ scope: "cooldown" });
    expect((await rowOf(p.asker)).status).toBe("DECLINED");
    await backdate(p.asker, 1);
    expect((await refusal(ask(p.asker))) as TooManyRequests).toMatchObject({ scope: "cooldown" });
    await backdate(p.asker, -1);
    const again = await ask(p.asker);
    expect(again).toMatchObject({ status: "PENDING", mayAskAgainAt: null, decidedById: null });
  });

  it("the officer can let them ask again straight away", async () => {
    const row = await ask(p.asker);
    await decline(row, undefined, officer(), "now");
    expect((await rowOf(p.asker)).mayAskAgainAt).toBeNull();
    expect((await ask(p.asker)).status).toBe("PENDING");
    expect(JSON.stringify((await audit("join.decline"))[0]!.change)).toContain("now");
  });

  it.each([["missing", undefined], ["a day count", 7], ["another word", "never"]])("refuses an askAgain that's %s", async (_, askAgain) => {
    const row = await ask(p.asker);
    expect(await refusal(declineRequest(directory, officer(), { memberId: row.id, requestedAt: row.requestedAt, askAgain } as never))).toBeTruthy();
    expect((await rowOf(p.asker)).status).toBe("PENDING");
  });

  it("is checked before the attempts limiter, so waiting it out costs no attempts", async () => {
    const row = await ask(p.asker);
    await decline(row);
    for (let i = 0; i < 25; i++) expect((await refusal(ask(p.asker))) as TooManyRequests).toMatchObject({ scope: "cooldown" });
    await backdate(p.asker, -1);
    expect((await ask(p.asker)).status).toBe("PENDING");
  });

  it("doesn't follow a withdraw, and is per guild", async () => {
    await ask(p.asker);
    await withdrawRequest(directory, as(p.asker), guild.id);
    expect((await ask(p.asker)).status).toBe("PENDING");
    const other = await ask(p.asker2);
    await decline(other);
    expect((await ask(p.asker2, "EVERY_RAID", guild2)).status).toBe("PENDING");
  });

  it("a new request clears the old post's ids and outcome flag", async () => {
    const row = await ask(p.asker);
    await decline(row, undefined, officer(), "now");
    await prisma.guildMember.update({ where: { id: row.id }, data: { requestChannelId: "1", requestMessageId: "2", outcomeUnseen: true } });
    const again = await ask(p.asker);
    expect(again).toMatchObject({ requestChannelId: null, requestMessageId: null, outcomeUnseen: false });
  });
});

describe("the request on the post", () => {
  it("a press for an older request of the same person is StaleRequest, deciding nothing", async () => {
    const first = await ask(p.asker);
    await withdrawRequest(directory, as(p.asker), guild.id);
    await new Promise((r) => setTimeout(r, 5));
    const second = await ask(p.asker);
    expect(second.id).toBe(first.id);
    expect(await refusal(approve(first))).toBeInstanceOf(StaleRequest);
    expect(await refusal(decline(first))).toBeInstanceOf(StaleRequest);
    expect((await rowOf(p.asker)).status).toBe("PENDING");
    await approve(second);
  });

  it.each([["missing", undefined], ["a string", "yesterday"], ["a different time", new Date(0)]])("a requestedAt that's %s is refused", async (_, requestedAt) => {
    const row = await ask(p.asker);
    expect(await refusal(approveRequest(directory, officer(), { memberId: row.id, requestedAt, type: "TRIAL" } as never))).toBeTruthy();
    expect((await rowOf(p.asker)).status).toBe("PENDING");
  });

  it("accepts requestedAt as milliseconds, as the button id carries it", async () => {
    const row = await ask(p.asker);
    await approveRequest(directory, officer(), { memberId: row.id, requestedAt: row.requestedAt.getTime(), type: "FREE_LANCER" });
    expect((await rowOf(p.asker)).status).toBe("APPROVED");
  });
});

describe("auto-approve", () => {
  it("approves in the request's transaction: Trial for Raider, in one join.request row; a Freelancer request waits for an officer", async () => {
    await updateGuildSettings(directory, as(p.leader), guild.id, { autoApprove: true });
    const a = await ask(p.asker, "EVERY_RAID");
    const b = await ask(p.asker2, "WHEN_FREE");
    expect([a.status, b.status]).toEqual(["APPROVED", "PENDING"]);
    expect(a.decidedById).toBeNull();
    const rows = await audit("join.request");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actorPersonId: p.asker.id, targetIds: expect.arrayContaining([a.id]) });
    expect(JSON.stringify(rows[0]!.change)).toContain('"status":"APPROVED"');
    expect(JSON.stringify(rows[0]!.change)).toContain('"auto":true');
    expect(JSON.stringify(rows[1]!.change)).toContain('"status":"PENDING"');
    expect(JSON.stringify(rows[1]!.change)).not.toContain('"auto"');
    expect(await audit("join.approve")).toHaveLength(0);
    expect(await prisma.teamMember.findMany({ where: { personId: { in: [p.asker.id, p.asker2.id] } } })).toMatchObject([{ personId: p.asker.id, teamId: team.id, type: "TRIAL" }]);
    await flush();
    expect(events.filter((e) => e.kind === "record" && e.action === "join.request")).toHaveLength(2);
    await expectClaimsMatchMemberships();
  });

  // Approved with no team means Freelancer, and becoming one takes an officer (security, 2027-01-01).
  it.each(["no team", "several teams"])("waits for an officer with %s to choose from, except for someone holding a mapped role", async (which) => {
    await updateGuildSettings(directory, as(p.leader), guild.id, { autoApprove: true });
    if (which === "no team") await prisma.team.update({ where: { id: team.id }, data: { removedAt: new Date() } });
    else await makeForeverTeam(guild, { name: "Alt Raid" });
    expect(await ask(p.asker, "EVERY_RAID")).toMatchObject({ status: "PENDING", decidedType: null });
    directory.join(SERVER, p.asker2.discordId, [ROLE.officer]);
    expect(await ask(p.asker2, "EVERY_RAID")).toMatchObject({ status: "APPROVED", decidedType: "FREE_LANCER", decidedTeamId: null });
    expect(await prisma.teamMember.count({ where: { personId: { in: [p.asker.id, p.asker2.id] } } })).toBe(0);
  });

  // Owner, 2026-12-30: leaders and officers are treated as Raiders.
  it("starts someone holding a mapped role as a Raider, not a Trial", async () => {
    await updateGuildSettings(directory, as(p.leader), guild.id, { autoApprove: true });
    directory.join(SERVER, p.asker.discordId, [ROLE.officer]);
    const a = await ask(p.asker, "EVERY_RAID");
    const b = await ask(p.asker2, "EVERY_RAID");
    expect([a.decidedType, b.decidedType]).toEqual(["RAIDER", "TRIAL"]);
  });

  it("off by default", async () => {
    expect((await ask(p.asker)).status).toBe("PENDING");
  });

  // Owner, 2026-12-30: a Guild Leader or Officer by role never waits for approval, auto-approve or not.
  it("approves someone holding a mapped role at once, as a Raider, even with auto-approve off", async () => {
    directory.join(SERVER, p.asker.discordId, [ROLE.officer]);
    const a = await ask(p.asker, "EVERY_RAID");
    expect(a).toMatchObject({ status: "APPROVED", decidedType: "RAIDER", decidedById: null });
    const [row] = await audit("join.request");
    expect(JSON.stringify(row!.change)).toContain('"byRole":true');
    expect((await ask(p.asker2, "EVERY_RAID")).status).toBe("PENDING");
  });

  it("reads the role as they ask: a role taken away first means a normal request", async () => {
    directory.join(SERVER, p.asker.discordId, [ROLE.officer]);
    directory.join(SERVER, p.asker.discordId, []);
    expect((await ask(p.asker, "EVERY_RAID")).status).toBe("PENDING");
  });

  it("a clash still refuses, approving nothing", async () => {
    await updateGuildSettings(directory, as(p.leader), guild.id, { autoApprove: true });
    const a = await ask(p.asker);
    const ch = await prisma.character.findFirstOrThrow({ where: { personId: p.asker.id } });
    await makeCharacter(p.asker2, { firstName: ch.firstName, lastName: ch.lastName });
    expect(await refusal(ask(p.asker2))).toBeTruthy();
    expect(await prisma.guildMember.count({ where: { personId: p.asker2.id } })).toBe(0);
    expect(a.status).toBe("APPROVED");
  });
});

describe("guild settings", () => {
  it("a guild leader sets the officer channel and auto-approve; audited with ids and values only; a no-op writes nothing", async () => {
    const g = await updateGuildSettings(directory, as(p.leader), guild.id, { alertsChannelId: "433333333333333333", autoApprove: true });
    expect(g).toMatchObject({ alertsChannelId: "433333333333333333", autoApprove: true });
    const [s] = await audit("guild.settings");
    expect(s).toMatchObject({ guildId: guild.id });
    expect(JSON.stringify(s!.change)).toContain("433333333333333333");
    await updateGuildSettings(directory, as(p.leader), guild.id, { autoApprove: true });
    expect(await audit("guild.settings")).toHaveLength(1);
    await updateGuildSettings(directory, as(p.leader), guild.id, { alertsChannelId: null });
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).alertsChannelId).toBeNull();
  });

  it.each(["member", "officer", "owner", "officerB", "asker"] as const)("refuses a %s", async (who) => {
    expect(await refusal(updateGuildSettings(directory, as(p[who]), guild.id, { autoApprove: true }))).toBeInstanceOf(AccessDenied);
    expect((await prisma.guild.findUniqueOrThrow({ where: { id: guild.id } })).autoApprove).toBe(false);
  });

  it.each([["a word", "general"], ["a number", 433333333333333333], ["empty", ""], ["a mention", "<#433333333333333333>"]])("refuses a channel id that's %s", async (_, alertsChannelId) => {
    expect(await refusal(updateGuildSettings(directory, as(p.leader), guild.id, { alertsChannelId } as never))).toBeTruthy();
    expect(await audit("guild.settings")).toHaveLength(0);
  });

  it("refuses an autoApprove that isn't a boolean", async () => {
    expect(await refusal(updateGuildSettings(directory, as(p.leader), guild.id, { autoApprove: "yes" } as never))).toBeTruthy();
  });
});

describe("markOutcomeSeen", () => {
  it("clears only the person's own flag for that guild, and works with a cold cache", async () => {
    const row = await ask(p.asker);
    await approve(row);
    const other = await ask(p.asker2);
    await decline(other);
    await prisma.guildMember.updateMany({ where: { id: { in: [row.id, other.id] } }, data: { outcomeUnseen: true } });
    directory.setReady(SERVER, false);
    await markOutcomeSeen(directory, as(p.asker), guild.id);
    expect((await rowOf(p.asker)).outcomeUnseen).toBe(false);
    expect((await rowOf(p.asker2)).outcomeUnseen).toBe(true);
  });
});
