import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { CharacterNameTaken, InvalidCharacterName, createCharacter } from "@ready-check/core/characters.js";
import { cleanReason } from "@ready-check/core/teams.js";
import {
  AlreadyPending,
  GuildGone,
  InvalidJoin,
  NotPending,
  TooManyRequests,
  joinState,
  requestToJoin,
  resetJoinAttempts,
  withdrawRequest,
} from "@ready-check/core/joins.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeCharacter, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { expectClaimsMatchMemberships } from "../../../../../test/characters.js";
import { ownerSql } from "../../../../../test/testDatabase.js";
import { FakeDirectory } from "../access/directory.js";

// E3: asking to join a guild (core). The contract is
// /mnt/project-files/rework/e3-join-contract.md, with its review changes:
// fromServerId must be the guild's server; the lock order is guild row
// (FOR UPDATE), then the person, then the membership row; every attempt
// that passes access counts (20 an hour, in memory); 5 requests a day per
// person from the audit log; 200 pending per guild, exactly; a withdrawn
// request becomes WITHDRAWN and frees the names.

const SERVER = "111111111111111111";
const OTHER = "222222222222222222";
const ROLE = { leader: "501", officer: "502" };
const NOTE_MAX = 300;

let directory: FakeDirectory;
let guild: Guild;
let guild2: Guild; // a second guild in the same server
let guildB: Guild; // another server's guild
let p: Record<"owner" | "leader" | "officer" | "member" | "pending" | "declined" | "left" | "visitor" | "visitor2" | "outsider" | "forgotten", Person>;
const as = (person: Person): Actor => ({ kind: "person", person });
let events: ChangeEvent[] = [];
let stop: () => void;

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  const keys = Object.keys({ owner: 0, leader: 0, officer: 0, member: 0, pending: 0, declined: 0, left: 0, visitor: 0, visitor2: 0, outsider: 0, forgotten: 0 });
  p = {} as typeof p;
  for (const [i, k] of keys.entries()) {
    p[k as keyof typeof p] = await makePerson({
      discordId: `9100000000000000${String(i + 10)}`,
      displayName: `Person ${k}`,
      ...(k === "forgotten" ? { forgottenAt: new Date() } : {}),
    });
  }
  guild = await makeGuild({ serverId: SERVER, name: "Forever" });
  guild2 = await makeGuild({ serverId: SERVER, name: "Alts" });
  guildB = await makeGuild({ serverId: OTHER, name: "Other" });
  await makeGuildRole(guild, p.owner, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guild, p.leader, { roleId: ROLE.officer, level: "OFFICER" });
  for (const k of ["leader", "officer", "member"] as const) await makeGuildMember(guild, p[k]);
  await makeGuildMember(guild, p.pending, { status: "PENDING" });
  await makeGuildMember(guild, p.declined, { status: "DECLINED", decidedAt: new Date(), decidedById: p.officer.id });
  await makeGuildMember(guild, p.left, { status: "LEFT", leftAt: new Date(), removedById: p.officer.id });
  directory = new FakeDirectory().setOwner(SERVER, p.owner.discordId).join(SERVER, p.owner.discordId);
  directory.join(SERVER, p.leader.discordId, [ROLE.leader]).join(SERVER, p.officer.discordId, [ROLE.officer]);
  for (const k of ["member", "pending", "declined", "left", "visitor", "visitor2", "forgotten"] as const) directory.join(SERVER, p[k].discordId);
  directory.join(OTHER, p.outsider.discordId);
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
const NEW: { firstName: string; lastName: string; wowClass: string; main: string; off?: string } = { firstName: "Zul", lastName: "Ky", wowClass: "ROGUE", main: "Subtlety" };
type Input = Parameters<typeof requestToJoin>[2];
const ask = (person: Person, over: Partial<Input> = {}, g: Guild = guild) =>
  requestToJoin(directory, as(person), { guildId: g.id, fromServerId: g.serverId, commitment: "EVERY_RAID", ...over } as Input);
/** Asks with a new character (someone who has none). */
const askNew = (person: Person, character: Partial<typeof NEW> = {}, over: Partial<Input> = {}, g: Guild = guild) =>
  ask(person, { character: { ...NEW, ...character }, ...over }, g);
const rowOf = (person: Person, g: Guild = guild) => prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: g.id, personId: person.id } } });
const claimsOf = (person: Person, g: Guild = guild) => prisma.characterNameClaim.findMany({ where: { guildId: g.id, character: { personId: person.id } } });
/** Nothing of theirs was written: no row (or the old one, unchanged), no character, no claim, no join audit. */
async function expectNothingWritten(person: Person, before: unknown = null) {
  expect(await rowOf(person)).toEqual(before);
  expect(await prisma.character.count({ where: { personId: person.id } })).toBe(0);
  expect(await prisma.characterNameClaim.count({ where: { character: { personId: person.id } } })).toBe(0);
  expect(await prisma.auditLog.count({ where: { action: { in: ["join.request", "character.create"] }, subjectIds: { has: person.id } } })).toBe(0);
}

describe("a first request with a new character", () => {
  it("makes the PENDING row, the character with its specs and its claim, two audit rows, and announces after commit", async () => {
    const row = await askNew(p.visitor, { off: "Combat" }, { note: "Hi, I raid on weekends.", commitment: "WHEN_FREE" });
    expect(row).toMatchObject({ guildId: guild.id, personId: p.visitor.id, status: "PENDING", commitment: "WHEN_FREE", joinNote: "Hi, I raid on weekends." });
    const [ch, ...more] = await prisma.character.findMany({ where: { personId: p.visitor.id }, include: { specs: true } });
    expect(more).toHaveLength(0);
    expect(ch).toMatchObject({ firstName: "Zul", lastName: "Ky", class: "ROGUE", removedAt: null });
    expect(ch!.specs.map((s) => [s.slot, s.spec]).sort()).toEqual([["MAIN", "Subtlety"], ["OFF", "Combat"]]);
    expect((await claimsOf(p.visitor)).map((c) => c.characterId)).toEqual([ch!.id]);

    const [join] = await audit("join.request");
    expect(join).toMatchObject({ guildId: guild.id, actorPersonId: p.visitor.id, subjectIds: [p.visitor.id], targetIds: [row.id] });
    const change = JSON.stringify(join!.change);
    for (const part of ['"PENDING"', '"WHEN_FREE"', '"hasNote":true', '"newCharacter":true']) expect(change).toContain(part);
    expect(JSON.stringify(join)).not.toContain("weekends");
    expect(await prisma.auditText.count({ where: { auditLogId: join!.id, text: { contains: "weekends" } } })).toBe(0);
    const [made] = await audit("character.create");
    expect(made).toMatchObject({ targetIds: [ch!.id] });
    expect(JSON.stringify(made)).not.toContain("Zul");

    await flush();
    expect(events.some((e) => e.kind === "record" && e.action === "join.request" && e.guildId === guild.id)).toBe(true);
    await expectClaimsMatchMemberships();
  });

  it("with no note says hasNote false and stores null", async () => {
    const row = await askNew(p.visitor, {}, { note: "   " });
    expect(row.joinNote).toBeNull();
    expect(JSON.stringify((await audit("join.request"))[0]!.change)).toContain('"hasNote":false');
  });

  it("refuses to make a character the person doesn't need, and needs one when they have none", async () => {
    await makeCharacter(p.visitor, { firstName: "Have", lastName: "One" });
    expect(await refusal(askNew(p.visitor))).toMatchObject({ reason: "character-not-needed" });
    expect(await prisma.character.count({ where: { personId: p.visitor.id } })).toBe(1);
    expect(await rowOf(p.visitor)).toBeNull();
    const err = await refusal(ask(p.visitor2));
    expect(err).toBeInstanceOf(InvalidJoin);
    expect(await rowOf(p.visitor2)).toBeNull();
  });

  it("a removed character doesn't count: someone with only removed ones makes a new one", async () => {
    await makeCharacter(p.visitor, { firstName: "Gone", lastName: "One", removedAt: new Date() });
    await askNew(p.visitor);
    expect(await prisma.character.count({ where: { personId: p.visitor.id, removedAt: null } })).toBe(1);
  });
});

describe("someone who already has characters", () => {
  it("claims every live character's name in the guild, and not the removed ones", async () => {
    const a = await makeCharacter(p.visitor, { firstName: "Alpha", lastName: "One" });
    const b = await makeCharacter(p.visitor, { firstName: "Beta", lastName: "Two" });
    await makeCharacter(p.visitor, { firstName: "Gamma", lastName: "Three", removedAt: new Date() });
    const row = await ask(p.visitor);
    expect(row.status).toBe("PENDING");
    expect((await claimsOf(p.visitor)).map((c) => c.characterId).sort()).toEqual([a.id, b.id].sort());
    expect(JSON.stringify((await audit("join.request"))[0]!.change)).toContain('"newCharacter":false');
    expect(await audit("character.create")).toHaveLength(0);
    await expectClaimsMatchMemberships();
  });

  it("a clash on one of them rolls everything back and names that character", async () => {
    const theirs = await makeCharacter(p.member, { firstName: "Taken", lastName: "Name" });
    await makeCharacter(p.visitor, { firstName: "Free", lastName: "Name" });
    const clash = await makeCharacter(p.visitor, { firstName: "Taken", lastName: "Name" });
    // The member's name is claimed in guild (they're approved there).
    await prisma.characterNameClaim.create({ data: { guildId: guild.id, characterId: theirs.id, nameKey: theirs.nameKey } });
    const err = await refusal(ask(p.visitor));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect((err as CharacterNameTaken).characterId).toBe(clash.id);
    expect(await rowOf(p.visitor)).toBeNull();
    expect(await claimsOf(p.visitor)).toHaveLength(0);
  });
});

describe("who may ask", () => {
  it.each(["pending", "member", "officer", "leader"] as const)("refuses a %s, writing nothing", async (who) => {
    const before = await rowOf(p[who]);
    const err = await refusal(askNew(p[who]));
    expect(err).toBeInstanceOf(AccessDenied);
    expect(await rowOf(p[who])).toEqual(before);
    expect(await audit("join.request")).toHaveLength(0);
  });

  it("refuses someone not in the guild's server", async () => {
    expect(await refusal(askNew(p.outsider))).toBeInstanceOf(AccessDenied);
    await expectNothingWritten(p.outsider);
  });

  it("refuses while the server's cache is cold", async () => {
    directory.setReady(SERVER, false);
    expect((await refusal(askNew(p.visitor))) as AccessDenied).toMatchObject({ rule: "cache-not-ready" });
    await expectNothingWritten(p.visitor);
  });

  it("refuses a forgotten person in the access rule", async () => {
    expect((await refusal(askNew(p.forgotten))) as AccessDenied).toMatchObject({ rule: "forgotten" });
    await expectNothingWritten(p.forgotten);
  });

  it("refuses the agent, even for an officer", async () => {
    const agent: Actor = { kind: "agent", officer: p.officer };
    const err = await refusal(requestToJoin(directory, agent, { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID", character: NEW } as Input));
    expect(err).toMatchObject({ rule: "agent-refused" });
  });

  it("refuses a guild from another server (a forged id), before anything else", async () => {
    directory.join(OTHER, p.visitor.discordId);
    const err = await refusal(requestToJoin(directory, as(p.visitor), { guildId: guildB.id, fromServerId: SERVER, commitment: "EVERY_RAID", character: NEW } as Input));
    expect(err).toMatchObject({ reason: "wrong-server" });
    expect(await rowOf(p.visitor, guildB)).toBeNull();
    expect(await prisma.character.count({ where: { personId: p.visitor.id } })).toBe(0);
  });

  it.each([["not a UUID", "nope"], ["SQL", "' OR 1=1 --"], ["empty", ""], ["a deleted guild", "00000000-0000-4000-8000-000000000000"]])(
    "refuses a guild id that's %s without crashing",
    async (_, guildId) => {
      const err = await refusal(requestToJoin(directory, as(p.visitor), { guildId, fromServerId: SERVER, commitment: "EVERY_RAID", character: NEW } as Input));
      expect(err instanceof AccessDenied || err instanceof InvalidJoin || err instanceof GuildGone, String(err)).toBe(true);
      await expectNothingWritten(p.visitor);
    },
  );
});

describe("the request's fields", () => {
  it.each([["missing", undefined], ["lower case", "every_raid"], ["another enum's value", "RAIDER"], ["a number", 1]])("refuses a commitment that's %s", async (_, commitment) => {
    expect(await refusal(askNew(p.visitor, {}, { commitment } as Partial<Input>))).toMatchObject({ reason: "commitment" });
    await expectNothingWritten(p.visitor);
  });

  it.each([
    ["301 code points", "a".repeat(NOTE_MAX + 1)],
    ["a bidi override", "Hi \u202Eolleh"],
    ["a zero-width space", "Hi\u200Bthere"],
    ["a tab", "Hi\tthere"],
    ["a bell", "Hi\u0007"],
    ["not a string", 42],
  ])("refuses a note with %s", async (_, note) => {
    expect(await refusal(askNew(p.visitor, {}, { note } as Partial<Input>))).toMatchObject({ reason: "note" });
    await expectNothingWritten(p.visitor);
  });

  it("keeps newlines in the note, turning \\r\\n and \\r into \\n, trimmed and NFC", async () => {
    const row = await askNew(p.visitor, {}, { note: "  Line one\r\nLine two\rCafe\u0301  " });
    expect(row.joinNote).toBe("Line one\nLine two\nCaf\u00e9");
  });

  it("allows exactly 300 code points, counting an emoji as one", async () => {
    const note = "🐉".repeat(NOTE_MAX);
    const row = await askNew(p.visitor, {}, { note });
    expect([...row.joinNote!].length).toBe(NOTE_MAX);
  });

  it.each([
    ["a one-letter first name", { firstName: "Z" }, "first"],
    ["a 13-letter last name", { lastName: "Abcdefghijklm" }, "last"],
    ["a space", { firstName: "Zul Ky" }, "first"],
    ["a digit", { lastName: "Ky2" }, "last"],
  ])("refuses %s with E1's rule, writing nothing", async (_, character, field) => {
    const err = await refusal(askNew(p.visitor, character));
    expect(err).toBeInstanceOf(InvalidCharacterName);
    expect((err as InvalidCharacterName).field).toBe(field);
    await expectNothingWritten(p.visitor);
  });

  it("refuses a spec of another class, writing nothing", async () => {
    expect(await refusal(askNew(p.visitor, { main: "Frost" }))).toBeTruthy();
    await expectNothingWritten(p.visitor);
  });

  it("stores the name as the game shows it", async () => {
    await askNew(p.visitor, { firstName: "zUL", lastName: "éLAN" });
    expect(await prisma.character.findFirstOrThrow({ where: { personId: p.visitor.id } })).toMatchObject({ firstName: "Zul", lastName: "Élan" });
  });

  it("a name taken in the guild leaves nothing behind", async () => {
    await askNew(p.visitor);
    const err = await refusal(askNew(p.visitor2, { firstName: "ZUL", lastName: "ky" }));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    await expectNothingWritten(p.visitor2);
  });

  it("the same name is fine in another guild", async () => {
    await askNew(p.visitor);
    await askNew(p.visitor2, {}, {}, guild2);
    expect(await claimsOf(p.visitor2, guild2)).toHaveLength(1);
  });
});

describe("asking again", () => {
  it.each(["declined", "left"] as const)("a %s person's row is reset in place, with history in the audit log", async (who) => {
    const old = (await rowOf(p[who]))!;
    await prisma.guildMember.update({ where: { id: old.id }, data: { confirmedAsOfficerAt: new Date(), joinNote: "old note", commitment: "WHEN_FREE" } });
    const row = await askNew(p[who], {}, { commitment: "EVERY_RAID" });
    expect(row.id).toBe(old.id);
    expect(row).toMatchObject({
      status: "PENDING",
      commitment: "EVERY_RAID",
      joinNote: null,
      decidedById: null,
      decidedAt: null,
      leftAt: null,
      removedById: null,
    });
    // A leader's officer confirmation survives asking again.
    expect(row.confirmedAsOfficerAt).not.toBeNull();
    expect(row.requestedAt.getTime()).toBeGreaterThan(old.requestedAt.getTime());
    expect(await prisma.guildMember.count({ where: { guildId: guild.id, personId: p[who].id } })).toBe(1);
    expect(await audit("join.request")).toHaveLength(1);
  });

  it("someone who withdrew can ask again, and their row is the same one", async () => {
    const first = await askNew(p.visitor);
    await withdrawRequest(directory, as(p.visitor), guild.id);
    const again = await ask(p.visitor);
    expect(again.id).toBe(first.id);
    expect(again.status).toBe("PENDING");
    expect(await claimsOf(p.visitor)).toHaveLength(1);
    await expectClaimsMatchMemberships();
  });
});

describe("races", () => {
  it("two first requests at once: one PENDING row, one AlreadyPending, one character, no database error", async () => {
    const results = await Promise.allSettled([askNew(p.visitor), askNew(p.visitor), askNew(p.visitor)]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
    expect(ok).toHaveLength(1);
    // The later ones either see PENDING (AlreadyPending) or are refused at access; never a unique-index error.
    for (const err of refused) expect(err instanceof AlreadyPending || err instanceof AccessDenied || err instanceof InvalidJoin, String(err)).toBe(true);
    expect(refused.some((e) => e instanceof AlreadyPending)).toBe(true);
    expect(await prisma.guildMember.count({ where: { personId: p.visitor.id } })).toBe(1);
    expect(await prisma.character.count({ where: { personId: p.visitor.id } })).toBe(1);
    expect(await audit("join.request")).toHaveLength(1);
  });

  it("two people racing for the same name: one wins, the other gets CharacterNameTaken and nothing", async () => {
    const results = await Promise.allSettled([askNew(p.visitor), askNew(p.visitor2)]);
    const loser = results.findIndex((r) => r.status === "rejected");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results[loser] as PromiseRejectedResult).reason).toBeInstanceOf(CharacterNameTaken);
    await expectNothingWritten([p.visitor, p.visitor2][loser]!);
    await expectClaimsMatchMemberships();
  });

  it("one person asking two guilds at once gets both, without a deadlock", async () => {
    await makeCharacter(p.visitor, { firstName: "Both", lastName: "Guilds" });
    const [a, b] = await Promise.all([ask(p.visitor), ask(p.visitor, {}, guild2)]);
    expect([a.status, b.status]).toEqual(["PENDING", "PENDING"]);
    expect(await claimsOf(p.visitor)).toHaveLength(1);
    expect(await claimsOf(p.visitor, guild2)).toHaveLength(1);
  });

  it("a request racing E1's createCharacter: every live name ends up claimed where they're pending", async () => {
    await makeCharacter(p.visitor, { firstName: "First", lastName: "One" });
    await Promise.all([
      ask(p.visitor),
      createCharacter(directory, as(p.visitor), { personId: p.visitor.id, firstName: "Second", lastName: "One", wowClass: "MAGE", main: "Frost" }),
    ]);
    expect(await claimsOf(p.visitor)).toHaveLength(2);
    await expectClaimsMatchMemberships();
  });

  it("a request racing its own withdraw leaves a consistent row and claims", async () => {
    await makeCharacter(p.visitor, { firstName: "Race", lastName: "Me" });
    await ask(p.visitor);
    await Promise.allSettled([withdrawRequest(directory, as(p.visitor), guild.id), ask(p.visitor, {}, guild2)]);
    expect((await rowOf(p.visitor))!.status).toBe("WITHDRAWN");
    expect(await claimsOf(p.visitor)).toHaveLength(0);
    await expectClaimsMatchMemberships();
  });
});

describe("limits", () => {
  const backdate = (hours: number) =>
    ownerSql(`UPDATE "AuditLog" SET "at" = now() - interval '${hours} hours' WHERE "action" = 'join.request'`);

  it("the 6th request in 24 hours is refused, across guilds, counting withdrawn ones; older ones don't count", async () => {
    await makeCharacter(p.visitor, { firstName: "Many", lastName: "Asks" });
    for (let i = 0; i < 5; i++) {
      await ask(p.visitor, {}, i % 2 ? guild2 : guild);
      await withdrawRequest(directory, as(p.visitor), (i % 2 ? guild2 : guild).id);
    }
    const err = await refusal(ask(p.visitor));
    expect(err).toBeInstanceOf(TooManyRequests);
    expect((err as TooManyRequests).scope).toBe("person");
    expect((await rowOf(p.visitor))!.status).toBe("WITHDRAWN");
    await backdate(25);
    await ask(p.visitor);
  });

  it("the 5 a day hold exactly when the 5th and 6th race in two guilds", async () => {
    await makeCharacter(p.visitor, { firstName: "Race", lastName: "Daily" });
    for (let i = 0; i < 4; i++) {
      await ask(p.visitor);
      await withdrawRequest(directory, as(p.visitor), guild.id);
    }
    const results = await Promise.allSettled([ask(p.visitor), ask(p.visitor, {}, guild2)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ scope: "person" });
    expect(await audit("join.request")).toHaveLength(5);
  });

  it("someone else's requests don't count toward a person's 5", async () => {
    await makeCharacter(p.visitor, { firstName: "Mine", lastName: "Only" });
    for (let i = 0; i < 5; i++) {
      await ask(p.visitor);
      await withdrawRequest(directory, as(p.visitor), guild.id);
    }
    await askNew(p.visitor2);
  });

  it("the 201st pending request in a guild is refused; withdrawing one makes room", async () => {
    const people = Array.from({ length: 199 }, (_, i) => ({ id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`, discordId: `9200${i}`, displayName: `P${i}` }));
    await prisma.person.createMany({ data: people });
    await prisma.guildMember.createMany({ data: people.map((x) => ({ guildId: guild.id, personId: x.id, status: "PENDING" as const })) });
    // 199 + p.pending = 200 waiting.
    const err = await refusal(askNew(p.visitor));
    expect((err as TooManyRequests).scope).toBe("guild");
    await expectNothingWritten(p.visitor);
    await withdrawRequest(directory, as(p.pending), guild.id);
    await askNew(p.visitor);
  });

  it("the guild limit holds exactly when two requests race for the last place", async () => {
    const people = Array.from({ length: 198 }, (_, i) => ({ id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`, discordId: `9200${i}`, displayName: `P${i}` }));
    await prisma.person.createMany({ data: people });
    await prisma.guildMember.createMany({ data: people.map((x) => ({ guildId: guild.id, personId: x.id, status: "PENDING" as const })) });
    const results = await Promise.allSettled([askNew(p.visitor, { firstName: "Aaa" }), askNew(p.visitor2, { firstName: "Bbb" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.guildMember.count({ where: { guildId: guild.id, status: "PENDING" } })).toBe(200);
  });

  it("the 21st attempt in an hour is refused before the name is checked; a clash and a bad name each count", async () => {
    await askNew(p.visitor2); // takes "Zul Ky"
    for (let i = 0; i < 10; i++) expect(await refusal(askNew(p.visitor))).toBeInstanceOf(CharacterNameTaken);
    for (let i = 0; i < 10; i++) expect(await refusal(askNew(p.visitor, { firstName: "X" }))).toBeInstanceOf(InvalidCharacterName);
    // A free, valid name is refused now: the limit comes before the name.
    const err = await refusal(askNew(p.visitor, { firstName: "Fresh" }));
    expect((err as TooManyRequests).scope).toBe("attempts");
    await expectNothingWritten(p.visitor);
    // Another person isn't affected.
    await askNew(p.declined, { firstName: "Other" });
    resetJoinAttempts();
    await askNew(p.visitor, { firstName: "Fresh" });
  });

  it("refusals at access don't count as attempts", async () => {
    directory.setReady(SERVER, false);
    for (let i = 0; i < 25; i++) await refusal(askNew(p.visitor));
    directory.setReady(SERVER, true);
    await askNew(p.visitor);
  });
});

describe("withdrawRequest", () => {
  it("sets WITHDRAWN with decidedAt and no decider, frees the names, and is audited", async () => {
    const row = await askNew(p.visitor);
    expect(await claimsOf(p.visitor)).toHaveLength(1);
    const out = await withdrawRequest(directory, as(p.visitor), guild.id);
    const after = (await rowOf(p.visitor))!;
    expect(after).toMatchObject({ id: row.id, status: "WITHDRAWN", decidedById: null });
    expect(after.decidedAt).toBeInstanceOf(Date);
    expect(out).toBeTruthy();
    expect(await claimsOf(p.visitor)).toHaveLength(0);
    // Their character stays theirs.
    expect(await prisma.character.count({ where: { personId: p.visitor.id, removedAt: null } })).toBe(1);
    const [w] = await audit("join.withdraw");
    expect(w).toMatchObject({ guildId: guild.id, actorPersonId: p.visitor.id, targetIds: [row.id] });
    await expectClaimsMatchMemberships();
    // The freed name can now be taken by someone else.
    await askNew(p.visitor2);
  });

  it("a second withdraw is NotPending with no audit row", async () => {
    await askNew(p.visitor);
    await withdrawRequest(directory, as(p.visitor), guild.id);
    expect(await refusal(withdrawRequest(directory, as(p.visitor), guild.id))).toBeInstanceOf(NotPending);
    expect(await audit("join.withdraw")).toHaveLength(1);
  });

  it.each(["visitor", "member", "declined", "left", "officer"] as const)("a %s has nothing to withdraw", async (who) => {
    const before = await rowOf(p[who]);
    expect(await refusal(withdrawRequest(directory, as(p[who]), guild.id))).toBeInstanceOf(NotPending);
    expect(await rowOf(p[who])).toEqual(before);
    expect(await audit("join.withdraw")).toHaveLength(0);
  });

  it("works while the cache is cold", async () => {
    await askNew(p.visitor);
    directory.setReady(SERVER, false);
    await withdrawRequest(directory, as(p.visitor), guild.id);
    expect((await rowOf(p.visitor))!.status).toBe("WITHDRAWN");
  });

  it("refuses the agent and a forgotten person", async () => {
    expect(await refusal(withdrawRequest(directory, { kind: "agent", officer: p.officer }, guild.id))).toMatchObject({ rule: "agent-refused" });
    await prisma.guildMember.create({ data: { guildId: guild.id, personId: p.forgotten.id, status: "PENDING" } });
    expect(await refusal(withdrawRequest(directory, as(p.forgotten), guild.id))).toMatchObject({ rule: "forgotten" });
    expect((await rowOf(p.forgotten))!.status).toBe("PENDING");
  });

  it("only withdraws from the guild named", async () => {
    await makeCharacter(p.visitor, { firstName: "Two", lastName: "Guilds" });
    await ask(p.visitor);
    await ask(p.visitor, {}, guild2);
    await withdrawRequest(directory, as(p.visitor), guild2.id);
    expect((await rowOf(p.visitor))!.status).toBe("PENDING");
    expect(await claimsOf(p.visitor)).toHaveLength(1);
    expect(await claimsOf(p.visitor, guild2)).toHaveLength(0);
  });

  it("a guild id that isn't a UUID is a refusal, never a crash", async () => {
    const err = await refusal(withdrawRequest(directory, as(p.visitor), "nope"));
    expect(err instanceof NotPending || err instanceof AccessDenied, String(err)).toBe(true);
  });
});

describe("joinState", () => {
  const state = (person: Person, g: Guild = guild, fromServerId = g.serverId) => joinState(directory, as(person), { guildId: g.id, fromServerId });

  it("answers a first-time visitor, who has no row, as VISITOR", async () => {
    expect(await state(p.visitor)).toMatchObject({ standing: "VISITOR", cacheReady: true });
  });

  it("gives a pending person their requestedAt", async () => {
    const row = await askNew(p.visitor);
    const s = await state(p.visitor);
    expect(s).toMatchObject({ standing: "PENDING" });
    expect((s as { requestedAt: Date }).requestedAt.getTime()).toBe(row.requestedAt.getTime());
  });

  it.each([["declined", "VISITOR"], ["left", "VISITOR"], ["member", "MEMBER"], ["officer", "OFFICER"], ["leader", "GUILD_LEADER"]] as const)(
    "reads a %s as %s",
    async (who, standing) => {
      expect(await state(p[who])).toMatchObject({ standing });
    },
  );

  it("reads a withdrawn person as a visitor", async () => {
    await askNew(p.visitor);
    await withdrawRequest(directory, as(p.visitor), guild.id);
    expect(await state(p.visitor)).toMatchObject({ standing: "VISITOR" });
  });

  it("says when the cache is cold, rather than refusing", async () => {
    directory.setReady(SERVER, false);
    expect(await state(p.visitor)).toMatchObject({ cacheReady: false });
  });

  it("refuses another server's guild and answers GuildGone for a missing one", async () => {
    expect(await refusal(state(p.visitor, guildB, SERVER))).toMatchObject({ reason: "wrong-server" });
    expect(await refusal(joinState(directory, as(p.visitor), { guildId: "00000000-0000-4000-8000-000000000000", fromServerId: SERVER }))).toBeInstanceOf(GuildGone);
    const err = await refusal(joinState(directory, as(p.visitor), { guildId: "nope", fromServerId: SERVER }));
    expect(err instanceof GuildGone || err instanceof AccessDenied, String(err)).toBe(true);
  });

  it("refuses a forgotten person", async () => {
    expect(await refusal(state(p.forgotten))).toMatchObject({ rule: "forgotten" });
  });

  it("writes nothing", async () => {
    await state(p.visitor);
    expect(await audit()).toHaveLength(0);
    expect(await rowOf(p.visitor)).toBeNull();
  });
});

describe("E2's cleanReason, fixed in E3 for E4's Decline", () => {
  it("keeps newlines, turning \\r\\n into \\n, and still refuses a tab or a bidi mark", () => {
    expect(cleanReason("Full on\r\nhealers")).toBe("Full on\nhealers");
    expect(() => cleanReason("Full\ton healers")).toThrow();
    expect(() => cleanReason("Full \u202Eon healers")).toThrow();
  });
});
