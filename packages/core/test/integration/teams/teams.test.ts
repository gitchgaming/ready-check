import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { createCharacter, removeCharacter } from "@ready-check/core/characters.js";
import { GhostsNotAllowed } from "@ready-check/core/ghosts.js";
import { addFreelancer } from "@ready-check/core/freelancers.js";
import {
  InvalidPlaceType,
  AlreadyOnTeam,
  CannotRemove,
  InvalidRoster,
  NotATrial,
  NotApprovedMember,
  TRIAL_REVIEW_DAYS,
  TeamNameTaken,
  TeamRemoved,
  addToTeam,
  changeType,
  createTeam,
  endPlace,
  getRoster,
  listTeams,
  placeGhostInTx,
  previewRemoveTeam,
  removeFromGuild,
  removeTeam,
  renameTeam,
  restoreTeam,
  setReviewBy,
  setRosterCharacters,
} from "@ready-check/core/teams.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { expectClaimsMatchMemberships, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

// E2: teams, places and rosters, and removing someone from the guild.

const SERVER = "111111111111111111";
const LEADER_ROLE = "501";
const OFFICER_ROLE = "502";

let directory: FakeDirectory;
let guild: Guild;
let leader: Person;
let officer: Person;
let raider: Person;
let pending: Person;
let owner: Person;
const as = (person: Person): Actor => ({ kind: "person", person });
const agent = (person: Person): Actor => ({ kind: "agent", officer: person });

async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}

async function character(person: Person, firstName = "Zul") {
  return createCharacter(directory, as(person), { personId: person.id, firstName, lastName: "Ky", wowClass: "WARRIOR", main: "Protection" });
}

/** Every active roster row belongs to an active place of an approved member, with a live character, and each active place has one main. */
async function expectRostersValid() {
  const places = await prisma.teamMember.findMany({ where: { endedAt: null }, include: { team: true, characters: { where: { endedAt: null }, include: { character: true } } } });
  for (const p of places) {
    expect(p.team.removedAt, "active place on a removed team").toBeNull();
    const m = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: p.team.guildId, personId: p.personId } } });
    expect(m?.status, "active place for someone not approved").toBe("APPROVED");
    expect(p.characters.filter((c) => c.isMain)).toHaveLength(1);
    for (const rc of p.characters) expect(rc.character.removedAt).toBeNull();
  }
  const orphans = await prisma.rosterCharacter.count({ where: { endedAt: null, teamMember: { endedAt: { not: null } } } });
  expect(orphans).toBe(0);
}

beforeEach(async () => {
  await resetForever();
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  owner = await makePerson({ discordId: "900000000000000009" });
  leader = await makePerson({ discordId: "900000000000000001" });
  officer = await makePerson({ discordId: "900000000000000002" });
  raider = await makePerson({ discordId: "900000000000000003" });
  pending = await makePerson({ discordId: "900000000000000004" });
  await makeGuildRole(guild, leader, { roleId: LEADER_ROLE, level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: OFFICER_ROLE, level: "OFFICER" });
  for (const p of [leader, officer, raider, owner]) await makeGuildMember(guild, p);
  await makeGuildMember(guild, pending, { status: "PENDING" });
  directory = new FakeDirectory()
    .join(SERVER, owner.discordId)
    .setOwner(SERVER, owner.discordId)
    .join(SERVER, leader.discordId, [LEADER_ROLE])
    .join(SERVER, officer.discordId, [OFFICER_ROLE])
    .join(SERVER, raider.discordId)
    .join(SERVER, pending.discordId);
});

describe("teams", () => {
  it("are created, renamed and unique per guild ignoring capitals", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "  Main   Raid " });
    expect(team).toMatchObject({ name: "Main Raid", nameKey: "main raid" });
    expect(await refusal(createTeam(directory, as(officer), { guildId: guild.id, name: "MAIN RAID" }))).toBeInstanceOf(TeamNameTaken);
    await renameTeam(directory, as(officer), team.id, "Main Raid");
    expect(await prisma.auditLog.count({ where: { action: "team.rename" } })).toBe(0);
    await renameTeam(directory, as(officer), team.id, "Alt Raid");
    expect((await listTeams(directory, as(officer), guild.id)).map((t) => t.name)).toEqual(["Alt Raid"]);
  });

  it("one of two racing creates of the same name wins, accents folded as core folds them", async () => {
    const results = await Promise.allSettled([
      createTeam(directory, as(officer), { guildId: guild.id, name: "Élite" }),
      createTeam(directory, as(leader), { guildId: guild.id, name: "ÉLITE" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(TeamNameTaken);
  });

  // The rank badges: Guild Leader over Officer, from the guild's mapped roles only (owner, 2026-12-30).
  it("rosters name who holds a mapped role", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    const ch = await character(raider);
    await addToTeam(directory, as(officer), { teamId: team.id, personId: raider.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id });
    const lead = async () => (await getRoster(directory, as(officer), team.id))[0]!.lead;
    expect(await lead()).toBeNull();
    directory.join(SERVER, raider.discordId, ["999"]);
    expect(await lead()).toBeNull();
    directory.join(SERVER, raider.discordId, [OFFICER_ROLE]);
    expect(await lead()).toBe("OFFICER");
    directory.join(SERVER, raider.discordId, [OFFICER_ROLE, LEADER_ROLE]);
    expect(await lead()).toBe("GUILD_LEADER");
  });

  it("are removed softly, ending places, and restored with them", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    const ch = await character(raider);
    await addToTeam(directory, as(officer), { teamId: team.id, personId: raider.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id });
    expect(await previewRemoveTeam(directory, as(officer), team.id)).toEqual({ places: 1 });
    expect(await removeTeam(directory, as(officer), team.id)).toEqual({ places: 1 });
    expect(await removeTeam(directory, as(officer), team.id)).toEqual({ places: 0 });
    expect(await prisma.auditLog.count({ where: { action: "team.remove" } })).toBe(1);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: "team.remove" } })).subjectIds).toEqual([raider.id]);
    expect(await listTeams(directory, as(officer), guild.id)).toEqual([]);
    expect(await refusal(getRoster(directory, as(officer), team.id))).toBeInstanceOf(TeamRemoved);
    expect(await refusal(renameTeam(directory, as(officer), team.id, "Other"))).toBeInstanceOf(TeamRemoved);
    // Its name is free again, so restoring waits until it is.
    const clash = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    expect(await refusal(restoreTeam(directory, as(officer), team.id))).toBeInstanceOf(TeamNameTaken);
    await renameTeam(directory, as(officer), clash.id, "Other");
    expect(await restoreTeam(directory, as(officer), team.id)).toMatchObject({ restored: 1, skipped: 0 });
    expect((await getRoster(directory, as(officer), team.id)).map((p) => p.personId)).toEqual([raider.id]);
    await expectRostersValid();
  });

  it("are restored without people who left or whose characters are gone", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    const other = await makePerson({ discordId: "900000000000000005" });
    await makeGuildMember(guild, other);
    directory.join(SERVER, other.discordId);
    const a = await character(raider);
    const b = await character(other, "Mor");
    await character(other, "Ash");
    await addToTeam(directory, as(officer), { teamId: team.id, personId: raider.id, type: "RAIDER", characterIds: [a.id], mainId: a.id });
    await addToTeam(directory, as(officer), { teamId: team.id, personId: other.id, type: "RAIDER", characterIds: [b.id], mainId: b.id });
    await removeTeam(directory, as(officer), team.id);
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: raider.id });
    await removeCharacter(directory, as(other), b.id);
    expect(await restoreTeam(directory, as(officer), team.id)).toMatchObject({ restored: 0, skipped: 2 });
    await expectRostersValid();
  });

  it("are removed and restored only by a person, never the agent", async () => {
    const team = await createTeam(directory, agent(officer), { guildId: guild.id, name: "Main Raid" });
    expect(((await refusal(removeTeam(directory, agent(officer), team.id))) as AccessDenied).rule).toBe("agent-refused");
    expect(((await refusal(previewRemoveTeam(directory, agent(officer), team.id))) as AccessDenied).rule).toBe("agent-refused");
  });
});

describe("places", () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" })).id;
  });

  it("are only for approved members", async () => {
    const ch = await character(pending);
    expect(await refusal(addToTeam(directory, as(officer), { teamId, personId: pending.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id }))).toBeInstanceOf(
      NotApprovedMember,
    );
    expect(((await refusal(addToTeam(directory, as(pending), { teamId, personId: pending.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id }))) as AccessDenied).rule).toBe("below-officer");
  });

  it("are one per person per team, any number of teams, and a Trial gets 28 days", async () => {
    const ch = await character(raider);
    const second = await createTeam(directory, as(officer), { guildId: guild.id, name: "Alt Raid" });
    const place = await addToTeam(directory, as(officer), { teamId, personId: raider.id, type: "TRIAL", characterIds: [ch.id], mainId: ch.id });
    const days = (place.reviewBy!.getTime() - place.addedAt.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(TRIAL_REVIEW_DAYS);
    expect(await refusal(addToTeam(directory, as(officer), { teamId, personId: raider.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id }))).toBeInstanceOf(AlreadyOnTeam);
    // Feature 3: a Freelancer belongs to the guild, so a team place is Raider or Trial; the main on the second team is another character.
    expect(await refusal(addToTeam(directory, as(officer), { teamId: second.id, personId: raider.id, type: "FREE_LANCER", characterIds: [ch.id], mainId: ch.id }))).toBeInstanceOf(InvalidPlaceType);
    const alt = await character(raider, "Mor");
    await addToTeam(directory, as(officer), { teamId: second.id, personId: raider.id, type: "RAIDER", characterIds: [alt.id, ch.id], mainId: alt.id });
    // Moving off Trial clears the date; setting one on a Raider is refused.
    const moved = await changeType(directory, as(officer), place.id, "RAIDER");
    expect(moved.reviewBy).toBeNull();
    expect(await refusal(setReviewBy(directory, as(officer), place.id, new Date(Date.now() + 86_400_000)))).toBeInstanceOf(NotATrial);
    await expectRostersValid();
  });

  it("take only the person's own live characters, with the main among them", async () => {
    const mine = await character(raider);
    const alt = await character(raider, "Mor");
    const theirs = await character(officer, "Ash");
    const add = (characterIds: string[], mainId: string) => addToTeam(directory, as(officer), { teamId, personId: raider.id, type: "RAIDER", characterIds, mainId });
    expect(((await refusal(add([], mine.id))) as InvalidRoster).reason).toBe("empty");
    expect(((await refusal(add([mine.id], alt.id))) as InvalidRoster).reason).toBe("main-missing");
    expect(((await refusal(add([mine.id, mine.id], mine.id))) as InvalidRoster).reason).toBe("duplicate");
    expect(((await refusal(add([mine.id, theirs.id], mine.id))) as InvalidRoster).reason).toBe("not-theirs");
    const place = await add([mine.id], mine.id);
    await setRosterCharacters(directory, as(officer), place.id, { characterIds: [mine.id, alt.id], mainId: alt.id });
    const roster = await getRoster(directory, as(officer), teamId);
    expect(roster[0]!.characters.map((c) => [c.firstName, c.isMain])).toEqual([["Mor", true], ["Zul", false]]);
    await endPlace(directory, as(officer), place.id, { reason: "Not this tier" });
    await endPlace(directory, as(officer), place.id);
    expect(await prisma.auditLog.count({ where: { action: "roster.end" } })).toBe(1);
    // Ended, the characters can be removed again (E1's hand-off).
    await removeCharacter(directory, as(raider), alt.id);
    await expectRostersValid();
  });

  it("can't land on a team being removed, or for someone being removed (races, both orders)", async () => {
    for (let round = 0; round < 3; round++) {
      const team = await createTeam(directory, as(officer), { guildId: guild.id, name: `Race ${"abc"[round]}` });
      const person = await makePerson({ discordId: `90000000000000010${round}` });
      await makeGuildMember(guild, person);
      directory.join(SERVER, person.discordId);
      const ch = await character(person, `Run${"abc"[round]}`);
      const add = () => addToTeam(directory, as(officer), { teamId: team.id, personId: person.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id });
      const work = round === 0 ? [add(), removeTeam(directory, as(leader), team.id)] : round === 1 ? [removeTeam(directory, as(leader), team.id), add()] : [add(), removeFromGuild(directory, as(officer), { guildId: guild.id, personId: person.id })];
      await Promise.allSettled(work);
      await expectRostersValid();
    }
    await expectClaimsMatchMemberships();
  });
});

describe("removeFromGuild", () => {
  it("ends places, releases names, keeps who approved them, and refuses the agent", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    const ch = await character(raider);
    await addToTeam(directory, as(officer), { teamId: team.id, personId: raider.id, type: "RAIDER", characterIds: [ch.id], mainId: ch.id });
    expect(((await refusal(removeFromGuild(directory, agent(officer), { guildId: guild.id, personId: raider.id }))) as AccessDenied).rule).toBe("agent-refused");
    const before = await prisma.guildMember.findUniqueOrThrow({ where: { guildId_personId: { guildId: guild.id, personId: raider.id } } });
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: raider.id, reason: "Left for another guild" });
    const after = await prisma.guildMember.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toMatchObject({ status: "LEFT", removedById: officer.id, decidedById: before.decidedById });
    const place = await prisma.teamMember.findFirstOrThrow({ where: { personId: raider.id } });
    expect(place).toMatchObject({ endReason: "REMOVED_FROM_GUILD", endedById: officer.id });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "member.remove" }, include: { texts: true } });
    expect(JSON.stringify(row.change)).not.toContain("another guild");
    expect(row.texts).toEqual([expect.objectContaining({ kind: "reason", text: "Left for another guild" })]);
    await expectClaimsMatchMemberships();
    await expectRostersValid();
  });

  it("removes someone who left Discord, and a pending person", async () => {
    directory.leave(SERVER, raider.discordId);
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: raider.id });
    await removeFromGuild(directory, as(officer), { guildId: guild.id, personId: pending.id });
  });

  it("refuses self, non-members, the owner, role holders and equal standing", async () => {
    const reason = async (by: Person, target: Person) => ((await refusal(removeFromGuild(directory, as(by), { guildId: guild.id, personId: target.id }))) as CannotRemove).reason;
    expect(await reason(officer, officer)).toBe("self");
    const stranger = await makePerson({ discordId: "900000000000000007" });
    expect(await reason(officer, stranger)).toBe("not-member");
    expect(await reason(officer, owner)).toBe("owner");
    expect(await reason(officer, leader)).toBe("holds-role");
    expect(await reason(leader, officer)).toBe("holds-role");
  });
});

describe("the ghost path", () => {
  const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
  const NO_LOCK = "/nonexistent/no-ghosts";
  it("refuses a real person on staging, and anyone anywhere else", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    const ch = await character(raider);
    const input = { teamId: team.id, personId: raider.id, type: "RAIDER" as const, characterIds: [ch.id], mainId: ch.id };
    await expect(prisma.$transaction((tx) => placeGhostInTx(tx, officer.id, input, STAGING, NO_LOCK))).rejects.toThrow(/Only ghosts/);
    await expect(prisma.$transaction((tx) => placeGhostInTx(tx, officer.id, input, { RAILWAY_ENVIRONMENT_NAME: "production" }, NO_LOCK))).rejects.toThrow(GhostsNotAllowed);
  });
});

describe("getRoster", () => {
  it("lists Raiders, then Trials, then Freelancers, each A to Z by roster main", async () => {
    const team = await createTeam(directory, as(officer), { guildId: guild.id, name: "Main Raid" });
    const people = [];
    for (const [i, [name, type]] of ([["Zed", "RAIDER"], ["Amy", "FREE_LANCER"], ["Bob", "TRIAL"], ["Ann", "RAIDER"]] as const).entries()) {
      const p = await makePerson({ discordId: `90000000000000020${i}` });
      await makeGuildMember(guild, p);
      directory.join(SERVER, p.discordId);
      const ch = await character(p, name);
      // Feature 3: a Freelancer is the guild's, listed on every team after its Raiders and Trials.
      if (type === "FREE_LANCER") await addFreelancer(directory, as(officer), { guildId: guild.id, personId: p.id });
      else await addToTeam(directory, as(officer), { teamId: team.id, personId: p.id, type, characterIds: [ch.id], mainId: ch.id });
      people.push(p);
    }
    const roster = await getRoster(directory, as(officer), team.id);
    expect(roster.map((p) => p.characters[0]!.firstName)).toEqual(["Ann", "Zed", "Bob", "Amy"]);
    // E6.1: a member is refused until E10.
    await expect(getRoster(directory, as(raider), team.id)).rejects.toThrow(AccessDenied);
  });
});
