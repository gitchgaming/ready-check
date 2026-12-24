import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import {
  CHARACTER_LIMIT,
  CharacterNameTaken,
  CharacterOnRoster,
  CharacterRemoved,
  InvalidCharacterName,
  InvalidCharacterSpecs,
  LastCharacter,
  TooManyCharacters,
  claimNamesInGuild,
  createCharacter,
  editCharacter,
  listOwnCharacters,
  releaseNamesInGuild,
  removeCharacter,
  setTimezone,
} from "@ready-check/core/characters.js";
import { InvalidGuildInput } from "@ready-check/core/guilds.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import {
  makeForeverTeam,
  makeGuild,
  makeGuildMember,
  makePerson,
  makeRosterCharacter,
  makeTeamMember,
  expectClaimsMatchMemberships,
  resetForever,
} from "../../../../../test/forever.js";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { FakeDirectory } from "../access/directory.js";

// E1: a person's own characters. Names are claimed in every guild where the
// person is pending or approved, so two members of a guild never share a
// full name (capitals ignored, accents kept).

const SERVER = "111111111111111111";

let directory: FakeDirectory;
let guild: Guild;
let zul: Person;
let other: Person;
const as = (person: Person): Actor => ({ kind: "person", person });
const warrior = (personId: string, firstName = "Zul", lastName = "Ky") => ({
  personId,
  firstName,
  lastName,
  wowClass: "WARRIOR",
  main: "Protection",
});

async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}

const auditRows = (action: string) => prisma.auditLog.findMany({ where: { action }, include: { texts: true } });

beforeEach(async () => {
  await resetForever();
  guild = await makeGuild({ serverId: SERVER });
  zul = await makePerson({ discordId: "900000000000000001" });
  other = await makePerson({ discordId: "900000000000000002" });
  directory = new FakeDirectory().join(SERVER, zul.discordId).join(SERVER, other.discordId);
});

describe("createCharacter", () => {
  it("stores the game's capitals, the key and the specs, and audits without the name in change", async () => {
    const ch = await createCharacter(directory, as(zul), { ...warrior(zul.id, "zul", "KY"), off: "Arms" });
    expect(ch).toMatchObject({ firstName: "Zul", lastName: "Ky", nameKey: "zul ky", class: "WARRIOR", removedAt: null });
    expect(ch.specs.map((s) => [s.slot, s.spec, s.role]).sort()).toEqual([
      ["MAIN", "Protection", "TANK"],
      ["OFF", "Arms", "DAMAGE"],
    ]);
    const [row] = await auditRows("character.create");
    expect(row).toMatchObject({ subjectIds: [zul.id], targetIds: [ch.id], guildId: null });
    expect(JSON.stringify(row!.change)).not.toContain("Zul");
    expect(row!.texts).toEqual([expect.objectContaining({ kind: "characterName", text: "Zul Ky" })]);
  });

  it("claims the name in each guild where they're pending or approved, and not where they left or were declined", async () => {
    const pending = await makeGuild({ serverId: SERVER, name: "Second" });
    const left = await makeGuild({ serverId: SERVER, name: "Third" });
    const declined = await makeGuild({ serverId: SERVER, name: "Fourth" });
    await makeGuildMember(guild, zul);
    await makeGuildMember(pending, zul, { status: "PENDING" });
    await makeGuildMember(left, zul, { status: "LEFT", leftAt: new Date() });
    await makeGuildMember(declined, zul, { status: "DECLINED" });
    await createCharacter(directory, as(zul), warrior(zul.id));
    expect((await prisma.characterNameClaim.findMany()).map((c) => c.guildId).sort()).toEqual([guild.id, pending.id].sort());
    await expectClaimsMatchMemberships();
  });

  it("refuses a name taken in a shared guild, capitals ignored, naming only their own character", async () => {
    await makeGuildMember(guild, zul);
    await makeGuildMember(guild, other);
    await createCharacter(directory, as(other), warrior(other.id));
    const err = await refusal(createCharacter(directory, as(zul), warrior(zul.id, "ZUL", "ky")));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect((err as CharacterNameTaken).guildId).toBe(guild.id);
    expect(JSON.stringify(err)).not.toContain(other.id);
    expect(await prisma.character.count({ where: { personId: zul.id } })).toBe(0);
    expect(await auditRows("character.create")).toHaveLength(1);
    await expectClaimsMatchMemberships();
  });

  it("allows the same name with a different accent, and the same name in a guild they don't share", async () => {
    const elsewhere = await makeGuild({ serverId: SERVER, name: "Elsewhere" });
    await makeGuildMember(guild, zul);
    await makeGuildMember(elsewhere, other);
    await createCharacter(directory, as(other), warrior(other.id));
    await createCharacter(directory, as(zul), warrior(zul.id));
    await makeGuildMember(elsewhere, await makePerson({ discordId: "900000000000000003" }));
    await createCharacter(directory, as(zul), warrior(zul.id, "Zül", "Ky"));
    await expectClaimsMatchMemberships();
  });

  it("one of two racing creates of the same name wins", async () => {
    await makeGuildMember(guild, zul);
    await makeGuildMember(guild, other);
    const results = await Promise.allSettled([
      createCharacter(directory, as(zul), warrior(zul.id)),
      createCharacter(directory, as(other), warrior(other.id, "zul", "ky")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(CharacterNameTaken);
    await expectClaimsMatchMemberships();
  });

  it(`allows ${CHARACTER_LIMIT} live characters and refuses one more, even when they race`, async () => {
    const letters = "abcdefghijklmnop";
    for (let i = 0; i < CHARACTER_LIMIT - 1; i++) await createCharacter(directory, as(zul), warrior(zul.id, `Zul${letters[i]}`));
    const results = await Promise.allSettled([
      createCharacter(directory, as(zul), warrior(zul.id, "Zulx")),
      createCharacter(directory, as(zul), warrior(zul.id, "Zuly")),
    ]);
    expect(results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason)).toEqual([
      expect.any(TooManyCharacters),
    ]);
    expect(await prisma.character.count({ where: { personId: zul.id, removedAt: null } })).toBe(CHARACTER_LIMIT);
  });

  it("refuses bad names and specs before writing", async () => {
    expect(await refusal(createCharacter(directory, as(zul), warrior(zul.id, "Z")))).toBeInstanceOf(InvalidCharacterName);
    expect(await refusal(createCharacter(directory, as(zul), { ...warrior(zul.id), main: "Holy" }))).toBeInstanceOf(InvalidCharacterSpecs);
    expect(await prisma.character.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("refuses someone else's id, a non-UUID, and a forgotten person, as access", async () => {
    for (const personId of [other.id, "not-a-uuid", "'; drop table"]) {
      const err = await refusal(createCharacter(directory, as(zul), warrior(personId)));
      expect(err).toBeInstanceOf(AccessDenied);
      expect((err as AccessDenied).rule).toBe("not-self");
    }
    await prisma.person.update({ where: { id: zul.id }, data: { forgottenAt: new Date() } });
    expect(((await refusal(createCharacter(directory, as(zul), warrior(zul.id)))) as AccessDenied).rule).toBe("forgotten");
  });

  it("refuses invalid input from someone else's id as access, before reading it", async () => {
    const err = await refusal(createCharacter(directory, as(zul), { ...warrior(other.id), firstName: "!" }));
    expect(err).toBeInstanceOf(AccessDenied);
  });
});

describe("editCharacter", () => {
  it("renames, moving its claims, and audits both names as text", async () => {
    await makeGuildMember(guild, zul);
    const ch = await createCharacter(directory, as(zul), warrior(zul.id));
    const renamed = await editCharacter(directory, as(zul), ch.id, { firstName: "mor" });
    expect(renamed).toMatchObject({ firstName: "Mor", lastName: "Ky", nameKey: "mor ky" });
    await expectClaimsMatchMemberships();
    const [row] = await auditRows("character.edit");
    expect(row!.texts.map((t) => t.text).sort()).toEqual(["Mor Ky", "Zul Ky"]);
  });

  it("a rename that clashes in any guild changes nothing", async () => {
    const second = await makeGuild({ serverId: SERVER, name: "Second" });
    await makeGuildMember(guild, zul);
    await makeGuildMember(second, zul);
    await makeGuildMember(second, other);
    await createCharacter(directory, as(other), warrior(other.id, "Mor"));
    const ch = await createCharacter(directory, as(zul), warrior(zul.id));
    const err = await refusal(editCharacter(directory, as(zul), ch.id, { firstName: "Mor" }));
    expect(err).toMatchObject({ name: "CharacterNameTaken", guildId: second.id, characterId: ch.id });
    expect((await prisma.character.findUniqueOrThrow({ where: { id: ch.id } })).firstName).toBe("Zul");
    await expectClaimsMatchMemberships();
  });

  it("writes nothing for no change, or capitals that store the same", async () => {
    const ch = await createCharacter(directory, as(zul), warrior(zul.id));
    await editCharacter(directory, as(zul), ch.id, {});
    await editCharacter(directory, as(zul), ch.id, { firstName: "ZUL", main: "Protection" });
    expect(await auditRows("character.edit")).toHaveLength(0);
  });

  it("changes specs, and a class only with both specs given", async () => {
    const ch = await createCharacter(directory, as(zul), { ...warrior(zul.id), off: "Arms" });
    const offCleared = await editCharacter(directory, as(zul), ch.id, { off: null });
    expect(offCleared.specs).toHaveLength(1);
    expect(((await refusal(editCharacter(directory, as(zul), ch.id, { wowClass: "DRUID", main: "Feral (bear)" }))) as InvalidCharacterSpecs).reason).toBe(
      "specs-required",
    );
    const druid = await editCharacter(directory, as(zul), ch.id, { wowClass: "DRUID", main: "Feral (bear)", off: "Feral (cat)" });
    expect(druid.class).toBe("DRUID");
    expect(druid.specs.map((s) => s.spec).sort()).toEqual(["Feral (bear)", "Feral (cat)"]);
    const [row] = (await auditRows("character.edit")).slice(-1);
    expect(row!.change).toMatchObject({ after: { class: "DRUID", main: "Feral (bear)", off: "Feral (cat)" } });
  });

  it("refuses a class change while the character is on a roster, naming the team", async () => {
    await makeGuildMember(guild, zul);
    const team = await makeForeverTeam(guild);
    const ch = await createCharacter(directory, as(zul), warrior(zul.id));
    await makeRosterCharacter(await makeTeamMember(team, zul), ch, { isMain: true });
    const err = await refusal(editCharacter(directory, as(zul), ch.id, { wowClass: "DRUID", main: "Feral (bear)", off: null }));
    expect(err).toBeInstanceOf(CharacterOnRoster);
    expect((err as CharacterOnRoster).teamIds).toEqual([team.id]);
    // A rename or a spec change is fine.
    await editCharacter(directory, as(zul), ch.id, { lastName: "Kai", off: "Arms" });
  });

  it("refuses a removed character, and anyone else's, missing or non-UUID id as not-self", async () => {
    const mine = await createCharacter(directory, as(zul), warrior(zul.id));
    await createCharacter(directory, as(zul), warrior(zul.id, "Mor"));
    const theirs = await createCharacter(directory, as(other), warrior(other.id));
    for (const id of [theirs.id, "00000000-0000-0000-0000-00000000abcd", "nope"]) {
      expect(((await refusal(editCharacter(directory, as(zul), id, { firstName: "Ab" }))) as AccessDenied).rule).toBe("not-self");
    }
    await removeCharacter(directory, as(zul), mine.id);
    expect(await refusal(editCharacter(directory, as(zul), mine.id, { firstName: "Ab" }))).toBeInstanceOf(CharacterRemoved);
  });
});

describe("removeCharacter", () => {
  it("is soft, frees the name, and a second remove does nothing", async () => {
    await makeGuildMember(guild, zul);
    await makeGuildMember(guild, other);
    const ch = await createCharacter(directory, as(zul), warrior(zul.id));
    await createCharacter(directory, as(zul), warrior(zul.id, "Mor"));
    await removeCharacter(directory, as(zul), ch.id);
    await removeCharacter(directory, as(zul), ch.id);
    expect((await prisma.character.findUniqueOrThrow({ where: { id: ch.id } })).removedAt).not.toBeNull();
    expect(await auditRows("character.remove")).toHaveLength(1);
    await expectClaimsMatchMemberships();
    await createCharacter(directory, as(other), warrior(other.id));
    expect((await listOwnCharacters(directory, as(zul), zul.id)).map((c) => c.firstName)).toEqual(["Mor"]);
  });

  it("refuses a rostered character and the last one while pending or approved", async () => {
    await makeGuildMember(guild, zul, { status: "PENDING" });
    const team = await makeForeverTeam(guild);
    const only = await createCharacter(directory, as(zul), warrior(zul.id));
    expect(await refusal(removeCharacter(directory, as(zul), only.id))).toBeInstanceOf(LastCharacter);
    const alt = await createCharacter(directory, as(zul), warrior(zul.id, "Mor"));
    await makeRosterCharacter(await makeTeamMember(team, zul), alt, { isMain: false });
    expect(await refusal(removeCharacter(directory, as(zul), alt.id))).toBeInstanceOf(CharacterOnRoster);
    await removeCharacter(directory, as(zul), only.id);
  });

  it("lets someone in no guild remove their last character", async () => {
    const only = await createCharacter(directory, as(zul), warrior(zul.id));
    await removeCharacter(directory, as(zul), only.id);
    expect(await listOwnCharacters(directory, as(zul), zul.id)).toEqual([]);
  });
});

describe("claimNamesInGuild and releaseNamesInGuild", () => {
  it("claim all of a person's live names or none, and release them", async () => {
    await createCharacter(directory, as(zul), warrior(zul.id));
    await createCharacter(directory, as(zul), warrior(zul.id, "Mor"));
    await makeGuildMember(guild, other);
    await createCharacter(directory, as(other), warrior(other.id, "Mor"));

    const err = await refusal(prisma.$transaction((tx) => claimNamesInGuild(tx, zul.id, guild.id)));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect(await prisma.characterNameClaim.count({ where: { character: { personId: zul.id } } })).toBe(0);

    const third = await makeGuild({ serverId: SERVER, name: "Third" });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, zul.id, third.id));
    expect(await prisma.characterNameClaim.count({ where: { guildId: third.id } })).toBe(2);
    await prisma.$transaction((tx) => releaseNamesInGuild(tx, zul.id, third.id));
    expect(await prisma.characterNameClaim.count({ where: { guildId: third.id } })).toBe(0);
  });
});

describe("setTimezone", () => {
  it("stores a zone as Intl resolves it, clears it with null, and audits only changes", async () => {
    expect(await setTimezone(directory, as(zul), { personId: zul.id, timezone: "US/Pacific" })).toBe(
      new Intl.DateTimeFormat("en-US", { timeZone: "US/Pacific" }).resolvedOptions().timeZone,
    );
    await setTimezone(directory, as(zul), { personId: zul.id, timezone: "US/Pacific" });
    expect(await auditRows("profile.timezone")).toHaveLength(1);
    expect(await setTimezone(directory, as(zul), { personId: zul.id, timezone: null })).toBeNull();
    expect((await prisma.person.findUniqueOrThrow({ where: { id: zul.id } })).timezone).toBeNull();
    expect(await refusal(setTimezone(directory, as(zul), { personId: zul.id, timezone: "Mars/Olympus" }))).toBeInstanceOf(InvalidGuildInput);
    expect(((await refusal(setTimezone(directory, as(zul), { personId: other.id, timezone: null }))) as AccessDenied).rule).toBe("not-self");
  });
});

describe("listOwnCharacters", () => {
  it("lists only their own live characters, main spec first", async () => {
    await createCharacter(directory, as(zul), { ...warrior(zul.id), off: "Arms" });
    await createCharacter(directory, as(other), warrior(other.id, "Mor"));
    const list = await listOwnCharacters(directory, as(zul), zul.id);
    expect(list.map((c) => c.firstName)).toEqual(["Zul"]);
    expect(list[0]!.specs.map((s) => s.slot)).toEqual(["MAIN", "OFF"]);
    expect(((await refusal(listOwnCharacters(directory, as(zul), other.id))) as AccessDenied).rule).toBe("not-self");
  });
});

describe("races and announcements", () => {
  let events: ChangeEvent[] = [];
  let stop: () => void = () => {};
  beforeEach(() => {
    events = [];
    stop = onChange((e) => void events.push(e));
  });
  afterEach(() => stop());
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it.each(["create first", "claim first"])("a create and a join's claim for the same person agree (%s)", async (order) => {
    await makeGuildMember(guild, other);
    await createCharacter(directory, as(other), warrior(other.id, "Mor"));
    await createCharacter(directory, as(zul), warrior(zul.id));
    // Zul joins (as E3 will) while adding a second character, Mor Ky, which Other already has.
    const join = () =>
      prisma.$transaction(async (tx) => {
        await tx.guildMember.create({ data: { guildId: guild.id, personId: zul.id, status: "PENDING", commitment: "EVERY_RAID" } });
        await claimNamesInGuild(tx, zul.id, guild.id);
      });
    const create = () => createCharacter(directory, as(zul), warrior(zul.id, "Mor"));
    const results = await Promise.allSettled(order === "create first" ? [create(), join()] : [join(), create()]);
    const refused = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason);
    expect(refused).toEqual([expect.any(CharacterNameTaken)]);
    await expectClaimsMatchMemberships();
  });

  it("two edits at once both land, and two removes write one audit row", async () => {
    const ch = await createCharacter(directory, as(zul), { ...warrior(zul.id), off: "Arms" });
    await createCharacter(directory, as(zul), warrior(zul.id, "Mor"));
    await Promise.all([
      editCharacter(directory, as(zul), ch.id, { firstName: "Ash" }),
      editCharacter(directory, as(zul), ch.id, { off: "Fury" }),
    ]);
    const after = await prisma.character.findUniqueOrThrow({ where: { id: ch.id }, include: { specs: true } });
    expect(after.firstName).toBe("Ash");
    expect(after.specs.find((s) => s.slot === "OFF")?.spec).toBe("Fury");
    await Promise.all([removeCharacter(directory, as(zul), ch.id), removeCharacter(directory, as(zul), ch.id)]);
    expect(await auditRows("character.remove")).toHaveLength(1);
  });

  it("announces a change once it commits, and nothing for one that rolled back or changed nothing", async () => {
    await makeGuildMember(guild, zul);
    await makeGuildMember(guild, other);
    const ch = await createCharacter(directory, as(other), warrior(other.id));
    await settle();
    expect(events).toEqual([expect.objectContaining({ action: "character.create", targetIds: [ch.id] })]);
    events.length = 0;
    await refusal(createCharacter(directory, as(zul), warrior(zul.id)));
    await editCharacter(directory, as(other), ch.id, { firstName: "zul" });
    await settle();
    expect(events).toEqual([]);
    for (let i = 0; i < CHARACTER_LIMIT - 1; i++) await createCharacter(directory, as(other), warrior(other.id, `Mor${"abcdefghij"[i]}`));
    await settle();
    events.length = 0;
    await refusal(createCharacter(directory, as(other), warrior(other.id, "Ash")));
    await settle();
    expect(events).toEqual([]);
  });
});

describe("the self rule", () => {
  it("refuses own-data actions that name nobody", async () => {
    const { checkAccess } = await import("@ready-check/core/accessControl.js");
    expect(await checkAccess(directory, as(zul), "character.manageOwn", {})).toBe(false);
    expect(await checkAccess(directory, as(zul), "profile.manageOwn", {})).toBe(false);
  });

  it("keeps the timezone out of the audit row's change", async () => {
    await setTimezone(directory, as(zul), { personId: zul.id, timezone: "Europe/Berlin" });
    const [row] = await auditRows("profile.timezone");
    expect(JSON.stringify(row!.change)).not.toContain("Berlin");
    expect(row!.texts).toEqual([expect.objectContaining({ kind: "timezone", text: "Europe/Berlin" })]);
  });
});
