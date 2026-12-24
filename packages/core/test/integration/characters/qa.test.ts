import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { InvalidGuildInput } from "@ready-check/core/guilds.js";
import {
  CharacterNameTaken,
  CharacterOnRoster,
  CharacterRemoved,
  InvalidCharacterName,
  InvalidCharacterSpecs,
  LastCharacter,
  CHARACTER_LIMIT as MAX_CHARACTERS,
  TooManyCharacters,
  claimNamesInGuild,
  createCharacter,
  editCharacter,
  listOwnCharacters,
  releaseNamesInGuild,
  removeCharacter,
  setTimezone,
} from "@ready-check/core/characters.js";
import type { Character, Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import {
  makeForeverTeam,
  makeGuild,
  makeGuildMember,
  makePerson,
  makeRosterCharacter,
  makeTeamMember,
  resetForever,
} from "../../../../../test/forever.js";
import { expectClaimsMatchMemberships } from "../../../../../test/characters.js";
import { FakeDirectory } from "../access/directory.js";

// E1: characters in core. Create, edit and remove a character; a person's
// timezone. Names are cleaned (unit tests in test/unit/characters.test.ts),
// keyed, and claimed in every guild where their owner is PENDING or
// APPROVED, under a unique index, so two people can't hold one name in a
// guild even in a race. One advisory lock per person covers everything
// about their characters. Every change is audited with no names in AuditLog.

const SERVER = "111111111111111111";

let directory: FakeDirectory;
let alice: Person;
let bob: Person;
let guildA: Guild;
let guildB: Guild;
const as = (person: Person): Actor => ({ kind: "person", person });
const NIL = "00000000-0000-0000-0000-000000000000";

const input = (person: Person, over: Record<string, unknown> = {}) => ({
  personId: person.id,
  firstName: "Thrallgrim",
  lastName: "Stormborn",
  wowClass: "SHAMAN",
  main: "Restoration",
  ...over,
});

let events: ChangeEvent[] = [];
let stopListening: () => void;

beforeEach(async () => {
  await resetForever();
  alice = await makePerson({ discordId: "900000000000000001", displayName: "Alice" });
  bob = await makePerson({ discordId: "900000000000000002", displayName: "Bob" });
  guildA = await makeGuild({ serverId: SERVER, name: "Guild A" });
  guildB = await makeGuild({ serverId: SERVER, name: "Guild B" });
  directory = new FakeDirectory().join(SERVER, alice.discordId).join(SERVER, bob.discordId);
  events = [];
  stopListening = onChange((e) => events.push(e));
});

afterEach(() => stopListening());

/** Waits for announcements, which run on the next tick. */
const flush = () => new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));

async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}

const audit = (action?: string) => prisma.auditLog.findMany({ where: action ? { action } : {}, orderBy: { at: "asc" } });
const create = (person: Person, over: Record<string, unknown> = {}) => createCharacter(directory, as(person), input(person, over));

describe("createCharacter", () => {
  it("stores the cleaned name, its key, the class and specs", async () => {
    const c = await create(alice, { firstName: "  zul", lastName: "KY ", wowClass: "DRUID", main: "Feral (bear)", off: "Feral (cat)" });
    const row = await prisma.character.findUniqueOrThrow({ where: { id: c.id }, include: { specs: true } });
    expect(row).toMatchObject({ personId: alice.id, firstName: "Zul", lastName: "Ky", nameKey: "zul ky", class: "DRUID", removedAt: null });
    expect(row.specs.map((s) => [s.slot, s.spec, s.role]).sort()).toEqual([
      ["MAIN", "Feral (bear)", "TANK"],
      ["OFF", "Feral (cat)", "DAMAGE"],
    ]);
  });

  it("refuses a bad name or specs before writing anything", async () => {
    expect(await refusal(create(alice, { firstName: "Z" }))).toBeInstanceOf(InvalidCharacterName);
    expect(await refusal(create(alice, { lastName: "Zul'jin" }))).toBeInstanceOf(InvalidCharacterName);
    expect(await refusal(create(alice, { main: "Holy" }))).toBeInstanceOf(InvalidCharacterSpecs);
    expect(await refusal(create(alice, { wowClass: "DEATHKNIGHT" }))).toBeInstanceOf(InvalidCharacterSpecs);
    expect(await prisma.character.count()).toBe(0);
    expect(await audit()).toHaveLength(0);
  });

  it("checks access before the input: a stranger learns nothing from validation", async () => {
    const err = await refusal(createCharacter(directory, as(bob), input(alice, { firstName: "Z" })));
    expect(err).toBeInstanceOf(AccessDenied);
    expect((err as AccessDenied).rule).toBe("not-self");
    expect(await prisma.character.count()).toBe(0);
  });

  it("claims the name in every guild where the person is PENDING or APPROVED, and only there", async () => {
    await makeGuildMember(guildA, alice, { status: "PENDING" });
    await makeGuildMember(guildB, alice, { status: "APPROVED" });
    const guildC = await makeGuild({ serverId: SERVER, name: "Guild C" });
    const guildD = await makeGuild({ serverId: SERVER, name: "Guild D" });
    await makeGuildMember(guildC, alice, { status: "DECLINED" });
    await makeGuildMember(guildD, alice, { status: "LEFT", leftAt: new Date() });
    const c = await create(alice);
    const claims = await prisma.characterNameClaim.findMany({ where: { characterId: c.id } });
    expect(claims.map((x) => x.guildId).sort()).toEqual([guildA.id, guildB.id].sort());
    expect(claims.every((x) => x.nameKey === "thrallgrim stormborn")).toBe(true);
    await expectClaimsMatchMemberships();
  });

  it("takes no claim for a person in no guild, and lets two such people share a name", async () => {
    await create(alice);
    await create(bob);
    expect(await prisma.characterNameClaim.count()).toBe(0);
    expect(await prisma.character.count()).toBe(2);
  });

  it("audits character.create with ids and non-personal values only; the name goes in AuditText", async () => {
    const c = await create(alice, { firstName: "Lars", lastName: "Secretname", wowClass: "WARRIOR", main: "Arms", off: "Protection" });
    const [row] = await audit("character.create");
    expect(row).toMatchObject({ actor: "PERSON", actorPersonId: alice.id, guildId: null, subjectIds: [alice.id], targetIds: [c.id] });
    const logged = JSON.stringify(row);
    expect(logged).not.toContain("Lars");
    expect(logged).not.toContain("Secretname");
    expect(logged).not.toContain("secretname");
    expect(JSON.stringify(row!.change)).toContain("WARRIOR");
    expect(JSON.stringify(row!.change)).toContain("Arms");
    const texts = await prisma.auditText.findMany({ where: { auditLogId: row!.id } });
    expect(texts.map((t) => t.kind)).toContain("characterName");
    expect(texts.map((t) => t.text).join(" ")).toContain("Lars");
  });

  it("announces the change after it commits", async () => {
    const c = await create(alice);
    await flush();
    expect(events).toContainEqual(expect.objectContaining({ kind: "record", action: "character.create", targetIds: [c.id] }));
  });
});

describe("the 10-character cap", () => {
  it(`allows ${MAX_CHARACTERS} live characters and refuses the next`, async () => {
    expect(MAX_CHARACTERS).toBe(10);
    for (let i = 0; i < 10; i++) await create(alice, { firstName: `Char${"abcdefghij"[i]}` });
    expect(await refusal(create(alice, { firstName: "Eleventh" }))).toBeInstanceOf(TooManyCharacters);
    expect(await prisma.character.count({ where: { personId: alice.id } })).toBe(10);
  });

  it("doesn't count removed characters", async () => {
    const made: Character[] = [];
    for (let i = 0; i < 10; i++) made.push(await create(alice, { firstName: `Char${"abcdefghij"[i]}` }));
    await removeCharacter(directory, as(alice), made[0]!.id);
    await create(alice, { firstName: "Eleventh" });
    expect(await prisma.character.count({ where: { personId: alice.id, removedAt: null } })).toBe(10);
  });

  it("holds under a race: two creates at 9 give exactly 10", async () => {
    for (let i = 0; i < 9; i++) await create(alice, { firstName: `Char${"abcdefghi"[i]}` });
    const results = await Promise.allSettled([create(alice, { firstName: "Racera" }), create(alice, { firstName: "Racerb" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(TooManyCharacters);
    expect(await prisma.character.count({ where: { personId: alice.id, removedAt: null } })).toBe(10);
  });

  it("holds under a wider race: five creates at 8 give exactly 10", async () => {
    for (let i = 0; i < 8; i++) await create(alice, { firstName: `Char${"abcdefgh"[i]}` });
    const results = await Promise.allSettled(["Ra", "Rb", "Rc", "Rd", "Re"].map((f) => create(alice, { firstName: f })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(await prisma.character.count({ where: { personId: alice.id, removedAt: null } })).toBe(10);
  });

  it("is per person: one person's cap doesn't touch another's", async () => {
    for (let i = 0; i < 10; i++) await create(alice, { firstName: `Char${"abcdefghij"[i]}` });
    await create(bob);
    expect(await prisma.character.count({ where: { personId: bob.id } })).toBe(1);
  });
});

describe("names unique within a guild", () => {
  beforeEach(async () => {
    await makeGuildMember(guildA, alice, { status: "APPROVED" });
    await makeGuildMember(guildA, bob, { status: "PENDING" });
  });

  it("refuses the same name in the same guild, ignoring capitals", async () => {
    await create(alice);
    const err = await refusal(create(bob, { firstName: "THRALLGRIM", lastName: "stormborn" }));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect((err as CharacterNameTaken).guildId).toBe(guildA.id);
    expect(await prisma.character.count({ where: { personId: bob.id } })).toBe(0);
    expect(await audit("character.create")).toHaveLength(1);
    await expectClaimsMatchMemberships();
  });

  it("says only that the name is taken, never whose it is", async () => {
    const theirs = await create(alice);
    const err = (await refusal(create(bob))) as CharacterNameTaken;
    const text = `${err.message} ${String(err)} ${JSON.stringify(err)}`;
    expect(err.message).toMatch(/^That name is taken in this guild\.?$/);
    for (const leak of [alice.id, alice.discordId, "Alice", theirs.id]) expect(text).not.toContain(leak);
  });

  it("allows the same name with a different accent", async () => {
    await create(alice, { firstName: "Arthas" });
    await create(bob, { firstName: "Arthás" });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guildA.id } })).toBe(2);
  });

  it("allows the same name in another guild", async () => {
    await create(alice);
    await makeGuildMember(guildB, (await makePerson({ discordId: "900000000000000003" })), { status: "APPROVED" });
    const carol = await prisma.person.findFirstOrThrow({ where: { discordId: "900000000000000003" } });
    directory.join(SERVER, carol.discordId);
    await createCharacter(directory, as(carol), input(carol));
    await expectClaimsMatchMemberships();
  });

  it("in a race between two people, exactly one wins and no half-written row is left", async () => {
    for (let round = 0; round < 5; round++) {
      const firstName = `Race${"abcde"[round]}`;
      const results = await Promise.allSettled([create(alice, { firstName }), create(bob, { firstName: firstName.toUpperCase() })]);
      const won = results.filter((r) => r.status === "fulfilled");
      expect(won, `round ${round}`).toHaveLength(1);
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(lost.reason).toBeInstanceOf(CharacterNameTaken);
      expect(await prisma.character.count({ where: { nameKey: `${firstName.toLowerCase()} stormborn` } })).toBe(1);
    }
    expect(await audit("character.create")).toHaveLength(5);
    await expectClaimsMatchMemberships();
  });

  it("refuses a create when the name clashes in either of the person's guilds, and claims in neither", async () => {
    const carol = await makePerson({ discordId: "900000000000000003" });
    directory.join(SERVER, carol.discordId);
    await makeGuildMember(guildB, carol, { status: "APPROVED" });
    await makeGuildMember(guildB, bob, { status: "APPROVED" });
    await createCharacter(directory, as(carol), input(carol));
    // Bob is in A (pending) and B (approved); the name is free in A but taken in B.
    const err = await refusal(create(bob));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect((err as CharacterNameTaken).guildId).toBe(guildB.id);
    expect(await prisma.characterNameClaim.count({ where: { guildId: guildA.id } })).toBe(0);
    expect(await prisma.character.count({ where: { personId: bob.id } })).toBe(0);
    await expectClaimsMatchMemberships();
  });

  it("announces nothing for a create that rolled back", async () => {
    await create(alice);
    await flush();
    events = [];
    await refusal(create(bob));
    await flush();
    expect(events).toEqual([]);
  });
});

describe("editCharacter", () => {
  let mine: Character;
  beforeEach(async () => {
    await makeGuildMember(guildA, alice, { status: "APPROVED" });
    await makeGuildMember(guildA, bob, { status: "APPROVED" });
    mine = await create(alice, { wowClass: "WARRIOR", main: "Arms", off: "Protection" });
  });
  const edit = (who: Person, id: string, over: Record<string, unknown>) => editCharacter(directory, as(who), id, over);

  it("renames, moving every claim to the new key in one go", async () => {
    await makeGuildMember(guildB, alice, { status: "PENDING" });
    await claimNamesInTx(alice, guildB);
    await edit(alice, mine.id, { firstName: "Garrosh" });
    const claims = await prisma.characterNameClaim.findMany({ where: { characterId: mine.id } });
    expect(claims).toHaveLength(2);
    expect(claims.every((c) => c.nameKey === "garrosh stormborn")).toBe(true);
    await expectClaimsMatchMemberships();
  });

  it("refuses a rename into a clash and changes nothing", async () => {
    await create(bob, { firstName: "Garrosh" });
    const err = await refusal(edit(alice, mine.id, { firstName: "garrosh" }));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect((err as CharacterNameTaken).characterId).toBe(mine.id);
    expect(await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).toMatchObject({ firstName: "Thrallgrim", nameKey: "thrallgrim stormborn" });
    expect((await prisma.characterNameClaim.findFirstOrThrow({ where: { characterId: mine.id } })).nameKey).toBe("thrallgrim stormborn");
    expect(await audit("character.edit")).toHaveLength(0);
    await expectClaimsMatchMemberships();
  });

  it("frees the old name on a rename out of it", async () => {
    await edit(alice, mine.id, { firstName: "Garrosh" });
    await create(bob); // Thrallgrim Stormborn, free again in guild A
    await expectClaimsMatchMemberships();
  });

  it("treats a capitals-only change that stores the same as a no-op: no audit row, no announce", async () => {
    await flush();
    events = [];
    await edit(alice, mine.id, { firstName: "THRALLGRIM", lastName: "stormborn" });
    await flush();
    expect(await audit("character.edit")).toHaveLength(0);
    expect(events).toEqual([]);
  });

  it("treats an edit that changes nothing as a no-op", async () => {
    await edit(alice, mine.id, { main: "Arms", off: "Protection" });
    await edit(alice, mine.id, {});
    expect(await audit("character.edit")).toHaveLength(0);
  });

  it("changes specs and audits before and after, with no name in the row", async () => {
    await edit(alice, mine.id, { main: "Fury" });
    const [row] = await audit("character.edit");
    expect(row).toMatchObject({ subjectIds: [alice.id], targetIds: [mine.id], guildId: null });
    expect(row!.change).toMatchObject({ before: { main: "Arms" }, after: { main: "Fury" } });
    expect(JSON.stringify(row)).not.toMatch(/thrallgrim|stormborn/i);
  });

  it("clears the off-spec with off: null", async () => {
    await edit(alice, mine.id, { off: null });
    expect(await prisma.characterSpec.findMany({ where: { characterId: mine.id, slot: "OFF" } })).toHaveLength(0);
    expect(await prisma.characterSpec.findMany({ where: { characterId: mine.id, slot: "MAIN" } })).toHaveLength(1);
  });

  it("refuses an off-spec equal to the main", async () => {
    const err = await refusal(edit(alice, mine.id, { off: "Arms" }));
    expect((err as InvalidCharacterSpecs).reason).toBe("off-same-as-main");
  });

  it("refuses a class change without explicit specs, so an old off-spec never carries over", async () => {
    expect(((await refusal(edit(alice, mine.id, { wowClass: "PALADIN" }))) as InvalidCharacterSpecs).reason).toBe("specs-required");
    expect(((await refusal(edit(alice, mine.id, { wowClass: "PALADIN", main: "Protection" }))) as InvalidCharacterSpecs).reason).toBe("specs-required");
    expect((await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).class).toBe("WARRIOR");
  });

  it("changes class with explicit specs", async () => {
    await edit(alice, mine.id, { wowClass: "PALADIN", main: "Holy", off: null });
    const row = await prisma.character.findUniqueOrThrow({ where: { id: mine.id }, include: { specs: true } });
    expect(row.class).toBe("PALADIN");
    expect(row.specs.map((s) => [s.slot, s.spec])).toEqual([["MAIN", "Holy"]]);
  });

  it("refuses a class change while on an active roster, naming the teams", async () => {
    const team = await makeForeverTeam(guildA);
    await makeRosterCharacter(await makeTeamMember(team, alice), mine);
    const err = await refusal(edit(alice, mine.id, { wowClass: "PALADIN", main: "Holy", off: null }));
    expect(err).toBeInstanceOf(CharacterOnRoster);
    expect((err as CharacterOnRoster).teamIds).toEqual([team.id]);
  });

  it("refuses a removed character, and never brings it back", async () => {
    const spare = await create(alice, { firstName: "Spare" });
    await removeCharacter(directory, as(alice), spare.id);
    const err = await refusal(edit(alice, spare.id, { firstName: "Revived" }));
    // Your own removed character: CharacterRemoved (someone else's reads as not-self).
    expect(err).toBeInstanceOf(CharacterRemoved);
    const row = await prisma.character.findUniqueOrThrow({ where: { id: spare.id } });
    expect(row.removedAt).not.toBeNull();
    expect(row.firstName).toBe("Spare");
    expect(await prisma.characterNameClaim.count({ where: { characterId: spare.id } })).toBe(0);
  });

  it("refuses someone else's character as not-self, whoever asks", async () => {
    const err = await refusal(edit(bob, mine.id, { firstName: "Stolen" }));
    expect(err).toBeInstanceOf(AccessDenied);
    expect((err as AccessDenied).rule).toBe("not-self");
  });
});

describe("removeCharacter", () => {
  let mine: Character;
  beforeEach(async () => {
    mine = await create(alice);
  });
  const remove = (who: Person, id: string) => removeCharacter(directory, as(who), id);

  it("removes softly: the row stays with removedAt, its claims go and its name is free", async () => {
    await create(alice, { firstName: "Second" });
    await makeGuildMember(guildA, alice, { status: "APPROVED" });
    await claimNamesInTx(alice, guildA);
    await makeGuildMember(guildA, bob, { status: "APPROVED" });
    await remove(alice, mine.id);
    expect((await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).removedAt).not.toBeNull();
    expect(await prisma.characterNameClaim.count({ where: { characterId: mine.id } })).toBe(0);
    await create(bob);
    await expectClaimsMatchMemberships();
    const [row] = await audit("character.remove");
    expect(row).toMatchObject({ subjectIds: [alice.id], targetIds: [mine.id], guildId: null });
  });

  it("removing twice writes one audit row and changes nothing more", async () => {
    await create(alice, { firstName: "Second" });
    await remove(alice, mine.id);
    const at = (await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).removedAt;
    await remove(alice, mine.id); // a no-op, not an error
    expect((await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).removedAt).toEqual(at);
    expect(await audit("character.remove")).toHaveLength(1);
  });

  it("refuses while on an active roster, naming the teams, and allows it once that place has ended", async () => {
    await create(alice, { firstName: "Second" });
    const team = await makeForeverTeam(guildA);
    const place = await makeTeamMember(team, alice);
    const rostered = await makeRosterCharacter(place, mine);
    const err = await refusal(remove(alice, mine.id));
    expect(err).toBeInstanceOf(CharacterOnRoster);
    expect((err as CharacterOnRoster).teamIds).toEqual([team.id]);
    expect((await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).removedAt).toBeNull();
    await prisma.rosterCharacter.update({ where: { id: rostered.id }, data: { endedAt: new Date() } });
    await remove(alice, mine.id);
  });

  it.each(["PENDING", "APPROVED"] as const)("refuses the last live character while %s in a guild", async (status) => {
    await makeGuildMember(guildA, alice, { status });
    await claimNamesInTx(alice, guildA);
    expect(await refusal(remove(alice, mine.id))).toBeInstanceOf(LastCharacter);
    expect((await prisma.character.findUniqueOrThrow({ where: { id: mine.id } })).removedAt).toBeNull();
  });

  it("allows the last character when the person is in no guild, or only DECLINED or LEFT", async () => {
    await makeGuildMember(guildA, alice, { status: "DECLINED" });
    await makeGuildMember(guildB, alice, { status: "LEFT", leftAt: new Date() });
    await remove(alice, mine.id);
  });

  it("refuses someone else's removed character as not-self, for edit and remove", async () => {
    await create(alice, { firstName: "Second" });
    await remove(alice, mine.id);
    for (const work of [remove(bob, mine.id), editCharacter(directory, as(bob), mine.id, { firstName: "Stolen" })]) {
      const err = await refusal(work);
      expect(err).toBeInstanceOf(AccessDenied);
      expect((err as AccessDenied).rule).toBe("not-self");
    }
  });

  it("refuses someone else's character as not-self", async () => {
    const err = await refusal(remove(bob, mine.id));
    expect(err).toBeInstanceOf(AccessDenied);
    expect((err as AccessDenied).rule).toBe("not-self");
  });
});

describe("ids", () => {
  it.each([
    ["a missing id", "00000000-0000-4000-8000-00000000abcd"],
    ["the nil UUID", NIL],
    ["an id that isn't a UUID", "not-a-uuid"],
    ["an SQL-ish id", "' OR 1=1 --"],
    ["an empty id", ""],
  ])("refuses %s the same way as someone else's character, never a crash", async (_, id) => {
    for (const work of [editCharacter(directory, as(alice), id, { firstName: "Zul" }), removeCharacter(directory, as(alice), id)]) {
      const err = await refusal(work);
      expect(err).toBeInstanceOf(AccessDenied);
      expect((err as AccessDenied).rule).toBe("not-self");
    }
  });
});

describe("who may", () => {
  it("lets a pending person manage their own characters and nobody else's", async () => {
    await makeGuildMember(guildA, alice, { status: "PENDING" });
    const c = await create(alice);
    await editCharacter(directory, as(alice), c.id, { main: "Elemental" });
    expect(await refusal(createCharacter(directory, as(alice), input(bob)))).toBeInstanceOf(AccessDenied);
  });

  it("works while the server's member cache is cold (own data)", async () => {
    directory.setReady(SERVER, false);
    const c = await create(alice);
    await editCharacter(directory, as(alice), c.id, { main: "Elemental" });
    await setTimezone(directory, as(alice), { personId: alice.id, timezone: "Europe/Paris" });
  });

  it("lets the agent act for its officer on the officer's own records, and no one else's", async () => {
    const agent: Actor = { kind: "agent", officer: alice };
    const c = await createCharacter(directory, agent, input(alice));
    expect((await audit("character.create"))[0]).toMatchObject({ actor: "AGENT", actorPersonId: alice.id });
    await editCharacter(directory, agent, c.id, { main: "Elemental" });
    expect(await refusal(createCharacter(directory, agent, input(bob)))).toBeInstanceOf(AccessDenied);
  });

  it("refuses the system actor", async () => {
    const system: Actor = { kind: "system", job: "raid.sync" };
    expect(await refusal(createCharacter(directory, system, input(alice)))).toBeInstanceOf(AccessDenied);
    expect(await refusal(setTimezone(directory, system, { personId: alice.id, timezone: "UTC" }))).toBeInstanceOf(AccessDenied);
  });

  it("refuses a forgotten person, even on their own records", async () => {
    const c = await create(alice);
    await prisma.person.update({ where: { id: alice.id }, data: { forgottenAt: new Date() } });
    for (const work of [
      create(alice, { firstName: "Again" }),
      editCharacter(directory, as(alice), c.id, { main: "Elemental" }),
      removeCharacter(directory, as(alice), c.id),
      setTimezone(directory, as(alice), { personId: alice.id, timezone: "UTC" }),
      listOwnCharacters(directory, as(alice), alice.id),
    ]) {
      expect(await refusal(work)).toBeInstanceOf(AccessDenied);
    }
  });
});

describe("setTimezone", () => {
  const set = (timezone: unknown) => setTimezone(directory, as(alice), { personId: alice.id, timezone });

  it("stores a zone as Intl resolves it, and audits it", async () => {
    await set("europe/london");
    expect((await prisma.person.findUniqueOrThrow({ where: { id: alice.id } })).timezone).toBe("Europe/London");
    const [row] = await audit("profile.timezone");
    expect(row).toMatchObject({ subjectIds: [alice.id], guildId: null });
    // After the security review, the zone goes in AuditText (Forget me can clear it), not change.
    expect(JSON.stringify(row!.change)).not.toContain("Europe/London");
    const texts = await prisma.auditText.findMany({ where: { auditLogId: row!.id } });
    expect(texts).toEqual([expect.objectContaining({ kind: "timezone", text: "Europe/London" })]);
  });

  it("clears it with null, so views use guild time", async () => {
    await set("Asia/Tokyo");
    await set(null);
    expect((await prisma.person.findUniqueOrThrow({ where: { id: alice.id } })).timezone).toBeNull();
  });

  it.each(["Mars/Olympus", "+05:00", "", 5, "Europe/London\u202e"])("refuses %j", async (zone) => {
    expect(await refusal(set(zone))).toBeInstanceOf(InvalidGuildInput);
    expect((await prisma.person.findUniqueOrThrow({ where: { id: alice.id } })).timezone).toBeNull();
  });

  it("refuses someone else's timezone", async () => {
    const err = await refusal(setTimezone(directory, as(bob), { personId: alice.id, timezone: "UTC" }));
    expect((err as AccessDenied).rule).toBe("not-self");
  });
});

describe("listOwnCharacters", () => {
  it("returns the live characters with their specs, oldest first", async () => {
    const first = await create(alice);
    const second = await create(alice, { firstName: "Second", wowClass: "MAGE", main: "Frost" });
    const gone = await create(alice, { firstName: "Gone" });
    await removeCharacter(directory, as(alice), gone.id);
    const list = await listOwnCharacters(directory, as(alice), alice.id);
    expect(list.map((c) => c.id)).toEqual([first.id, second.id]);
    expect(list[1]!.specs.map((s) => s.spec)).toEqual(["Frost"]);
  });

  it("refuses another person's list", async () => {
    expect(await refusal(listOwnCharacters(directory, as(bob), alice.id))).toBeInstanceOf(AccessDenied);
  });
});

/** As E3's join will: inside one transaction. */
async function claimNamesInTx(person: Person, guild: Guild) {
  await prisma.$transaction((tx) => claimNamesInGuild(tx, person.id, guild.id));
}

describe("claimNamesInGuild and releaseNamesInGuild", () => {
  it("claims every live character of the person, and not removed ones", async () => {
    const a = await create(alice);
    const b = await create(alice, { firstName: "Second" });
    const gone = await create(alice, { firstName: "Gone" });
    await removeCharacter(directory, as(alice), gone.id);
    await makeGuildMember(guildA, alice, { status: "PENDING" });
    await claimNamesInTx(alice, guildA);
    const claims = await prisma.characterNameClaim.findMany({ where: { guildId: guildA.id } });
    expect(claims.map((c) => c.characterId).sort()).toEqual([a.id, b.id].sort());
    await expectClaimsMatchMemberships();
  });

  it("is safe to run twice", async () => {
    await create(alice);
    await makeGuildMember(guildA, alice, { status: "PENDING" });
    await claimNamesInTx(alice, guildA);
    await claimNamesInTx(alice, guildA);
    expect(await prisma.characterNameClaim.count()).toBe(1);
  });

  it("throws CharacterNameTaken naming the person's own clashing character, and rolls back every claim", async () => {
    await makeGuildMember(guildA, bob, { status: "APPROVED" });
    await create(bob, { firstName: "Second" });
    await create(alice); // Thrallgrim Stormborn, free in A
    const clash = await create(alice, { firstName: "Second" });
    const before = await prisma.characterNameClaim.count();
    const err = await refusal(
      prisma.$transaction(async (tx) => {
        await tx.guildMember.create({ data: { guildId: guildA.id, personId: alice.id, status: "PENDING" } });
        await claimNamesInGuild(tx, alice.id, guildA.id);
      }),
    );
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect((err as CharacterNameTaken).guildId).toBe(guildA.id);
    expect((err as CharacterNameTaken).characterId).toBe(clash.id);
    expect(await prisma.characterNameClaim.count()).toBe(before);
    expect(await prisma.guildMember.count({ where: { personId: alice.id } })).toBe(0);
    await expectClaimsMatchMemberships();
  });

  it("releases only that guild's claims", async () => {
    await create(alice);
    await makeGuildMember(guildA, alice, { status: "APPROVED" });
    await makeGuildMember(guildB, alice, { status: "APPROVED" });
    await claimNamesInTx(alice, guildA);
    await claimNamesInTx(alice, guildB);
    await prisma.$transaction(async (tx) => {
      await tx.guildMember.update({ where: { guildId_personId: { guildId: guildA.id, personId: alice.id } }, data: { status: "LEFT", leftAt: new Date() } });
      await releaseNamesInGuild(tx, alice.id, guildA.id);
    });
    expect((await prisma.characterNameClaim.findMany()).map((c) => c.guildId)).toEqual([guildB.id]);
    await expectClaimsMatchMemberships();
  });

  it("releases only that person's claims", async () => {
    await makeGuildMember(guildA, alice, { status: "APPROVED" });
    await makeGuildMember(guildA, bob, { status: "APPROVED" });
    await create(alice);
    await create(bob, { firstName: "Other" });
    await prisma.$transaction((tx) => releaseNamesInGuild(tx, alice.id, guildA.id));
    expect((await prisma.characterNameClaim.findMany({ include: { character: true } })).map((c) => c.character.personId)).toEqual([bob.id]);
  });
});

describe("one lock per person: a create racing a join", () => {
  // E3's join adds a PENDING row and claims the person's characters in one
  // transaction; createCharacter reads the person's guilds and claims in
  // each. Without one shared lock, each can miss the other's row.
  const join = (person: Person, guild: Guild) =>
    prisma.$transaction(async (tx) => {
      await tx.guildMember.create({ data: { guildId: guild.id, personId: person.id, status: "PENDING" } });
      await claimNamesInGuild(tx, person.id, guild.id);
    });

  it.each(["create first", "join first"])("leaves every live character claimed (%s)", async (order) => {
    for (let round = 0; round < 6; round++) {
      await resetForever();
      alice = await makePerson({ discordId: "900000000000000001" });
      const guild = await makeGuild({ serverId: SERVER, name: `Race ${round}` });
      await create(alice, { firstName: "Existing" });
      const work = order === "create first" ? [create(alice), join(alice, guild)] : [join(alice, guild), create(alice)];
      await Promise.all(work);
      await expectClaimsMatchMemberships();
      expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id } })).toBe(2);
    }
  });

  it("leaves a renamed character claimed under its new key when a join races the rename", async () => {
    const c = await create(alice);
    for (let round = 0; round < 4; round++) {
      const guild = await makeGuild({ serverId: SERVER, name: `Rename ${round}` });
      await Promise.all([editCharacter(directory, as(alice), c.id, { firstName: `Renam${"abcd"[round]}` }), join(alice, guild)]);
      await expectClaimsMatchMemberships();
    }
  });
});
