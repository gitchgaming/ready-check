import { setFeatures } from "@ready-check/core/features.js";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import { GHOST_BATCH_LIMIT, GHOST_PRESETS, GHOST_PREFIX, addGhosts } from "@ready-check/core/ghosts.js";
import { SPECS } from "@ready-check/core/specs.js";
import { claimNamesInGuild } from "@ready-check/core/characters.js";
import { makeCharacter, makeForeverTeam, makeGuildMember, makePerson } from "../../../../../test/forever.js";
import { expectClaimsMatchMemberships } from "../../../../../test/characters.js";
import { STAGING, buildGhostWorld, ghostFreelancers, ghostRowCount, ghostsOn, realRows, type GhostWorld } from "./setup.js";

// C6 task 4: the ghost maker. Seeded presets give the same pool every time,
// with valid Forever names unique in the guild, and never clash with
// existing characters or an earlier batch.

const NAME_PART = /^\p{L}{2,12}$/u;
const HYBRIDS = ["DRUID", "PALADIN", "SHAMAN", "PRIEST", "WARRIOR"];

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

const add = (preset: (typeof GHOST_PRESETS)[number], extra: { count?: number; seed?: string; teamId?: string } = {}) =>
  addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: extra.teamId ?? world.teamA.id, preset, ...extra }, STAGING);

const nameKey = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`.toLocaleLowerCase();

/** Every character name of the guild's members that haven't left, real and ghost. */
async function guildNames() {
  const characters = await prisma.character.findMany({
    where: { person: { guildMembers: { some: { guildId: world.guild.id, status: { not: "LEFT" } } } } },
  });
  return characters.map(nameKey);
}

/** Names and classes of a team's ghosts, in a stable order, for comparing runs. */
async function pool(teamId = world.teamA.id) {
  return (await ghostsOn(teamId))
    .flatMap((m) => m.characters.map((rc) => `${rc.character.firstName} ${rc.character.lastName} ${rc.character.class} ${m.type}`))
    .sort();
}

it("offers the five presets", () => {
  expect([...GHOST_PRESETS].sort()).toEqual(["alts", "full40", "hybrids", "shortHealers", "trialsFreelancers"]);
  expect(GHOST_BATCH_LIMIT).toBe(50);
});

describe("every ghost", () => {
  it.each(GHOST_PRESETS)("from %s is a test player, an approved member and on the team (or a guild Freelancer), with valid characters", async (preset) => {
    const people = await add(preset, { count: 8 });
    expect(people).toHaveLength(8);
    const ghosts = await ghostsOn(world.teamA.id);
    const freelancers = await ghostFreelancers(world.guild.id);
    expect([...ghosts.map((m) => m.personId), ...freelancers].sort()).toEqual(people.map((p) => p.id).sort());

    for (const { person, characters } of ghosts) {
      expect(person.isTest).toBe(true);
      expect(person.discordId.startsWith(GHOST_PREFIX)).toBe(true);
      const membership = await prisma.guildMember.findUniqueOrThrow({
        where: { guildId_personId: { guildId: world.guild.id, personId: person.id } },
      });
      expect(membership.status).toBe("APPROVED");

      expect(characters.length).toBeGreaterThan(0);
      expect(characters.filter((rc) => rc.isMain)).toHaveLength(1);
      for (const { character } of characters) {
        expect(character.firstName).toMatch(NAME_PART);
        expect(character.lastName).toMatch(NAME_PART);
        const main = character.specs.filter((s) => s.slot === "MAIN");
        expect(main, `${character.firstName} has one main spec`).toHaveLength(1);
        for (const spec of character.specs) {
          expect(SPECS[character.class], `${character.class} ${spec.spec}`).toContainEqual({ spec: spec.spec, role: spec.role });
        }
      }
    }
  });

  it("has a different id from every other ghost", async () => {
    const people = await add("full40");
    expect(new Set(people.map((p) => p.discordId)).size).toBe(people.length);
  });
});

describe("name claims (E1)", () => {
  it("claims every ghost character's name in the guild, as a real character's would be", async () => {
    // The world's real members were made by factories, which take no claims: claim theirs first.
    for (const m of await prisma.guildMember.findMany({ where: { guildId: world.guild.id } })) {
      await prisma.$transaction((tx) => claimNamesInGuild(tx, m.personId, world.guild.id));
    }
    await add("full40");
    await add("alts", { count: 5 });
    await expectClaimsMatchMemberships();
  });
});

describe("presets", () => {
  it("full40 makes 40 Raiders covering tanks, healers, damage and all nine classes", async () => {
    await add("full40");
    const ghosts = await ghostsOn(world.teamA.id);
    expect(ghosts).toHaveLength(40);
    expect(new Set(ghosts.map((m) => m.type))).toEqual(new Set(["RAIDER"]));
    const mains = ghosts.map((m) => m.characters.find((rc) => rc.isMain)!.character);
    const roles = mains.map((c) => c.specs.find((s) => s.slot === "MAIN")!.role);
    for (const role of ["TANK", "HEALER", "DAMAGE"]) expect(roles, role).toContain(role);
    expect(new Set(mains.map((c) => c.class)).size).toBe(9);
  });

  it("full40 includes long (12-letter) and accented names", async () => {
    await add("full40");
    const parts = (await ghostsOn(world.teamA.id)).flatMap((m) =>
      m.characters.flatMap((rc) => [rc.character.firstName, rc.character.lastName]),
    );
    expect(parts.some((p) => p.length === 12)).toBe(true);
    expect(parts.some((p) => /[^\p{ASCII}]/u.test(p))).toBe(true);
  });

  it("shortHealers has fewer healers than a balanced pool of the same size", async () => {
    const healers = async (teamId: string) =>
      (await ghostsOn(teamId)).filter(
        (m) => m.characters.find((rc) => rc.isMain)!.character.specs.find((s) => s.slot === "MAIN")!.role === "HEALER",
      ).length;
    await add("full40", { count: 20, teamId: world.teamA.id });
    await add("shortHealers", { count: 20, teamId: world.teamB.id });
    expect(await healers(world.teamB.id)).toBeLessThan(await healers(world.teamA.id));
  });

  it("hybrids gives every main a hybrid class and an off-spec in another role", async () => {
    await add("hybrids", { count: 10 });
    for (const m of await ghostsOn(world.teamA.id)) {
      const main = m.characters.find((rc) => rc.isMain)!.character;
      expect(HYBRIDS).toContain(main.class);
      const mainRole = main.specs.find((s) => s.slot === "MAIN")!.role;
      const off = main.specs.find((s) => s.slot === "OFF");
      expect(off, main.firstName).toBeDefined();
      expect(off!.role).not.toBe(mainRole);
    }
  });

  it("alts gives every ghost a main and at least one alt on the roster", async () => {
    await add("alts", { count: 6 });
    for (const m of await ghostsOn(world.teamA.id)) {
      expect(m.characters.length).toBeGreaterThan(1);
      expect(m.characters.filter((rc) => rc.isMain)).toHaveLength(1);
    }
  });

  it("trialsFreelancers places Trials, and makes guild Freelancers", async () => {
    await add("trialsFreelancers", { count: 10 });
    const types = new Set((await ghostsOn(world.teamA.id)).map((m) => m.type));
    expect(types.has("TRIAL")).toBe(true);
    expect(types.has("FREE_LANCER")).toBe(false);
    expect(await ghostFreelancers(world.guild.id)).toHaveLength(5);
  });

  // Owner feedback, staging: the presets follow the switches.
  it("with Freelancers off, trialsFreelancers places only Trials; with alts off, no preset makes an alt", async () => {
    setFeatures({ freelancers: false, alts: false });
    try {
      await add("trialsFreelancers", { count: 6 });
      await add("full40", { count: 30 });
      const placed = await ghostsOn(world.teamA.id);
      expect(placed.filter((m) => m.type === "TRIAL")).toHaveLength(6);
      expect(await ghostFreelancers(world.guild.id)).toHaveLength(0);
      for (const { characters } of placed) expect(characters.filter((c) => !c.isMain)).toEqual([]);
    } finally {
      setFeatures();
    }
  });
});

describe("seeds", () => {
  it("give the same pool every time", async () => {
    await add("full40", { seed: "wednesday" });
    const first = await pool();
    world = await buildGhostWorld();
    await add("full40", { seed: "wednesday" });
    expect(await pool()).toEqual(first);
  });

  it("give different pools for different seeds", async () => {
    await add("full40", { seed: "wednesday" });
    const first = await pool();
    world = await buildGhostWorld();
    await add("full40", { seed: "thursday" });
    expect(await pool()).not.toEqual(first);
  });
});

describe("names", () => {
  it("are unique in the guild ignoring case, across two batches with the same seed", async () => {
    await add("full40", { seed: "same" });
    await add("full40", { seed: "same", teamId: world.teamB.id });
    const names = await guildNames();
    expect(new Set(names).size).toBe(names.length);
  });

  it("never clash with a real member's character, even one taking a name the seed would make", async () => {
    await add("full40", { seed: "clash", count: 5 });
    const taken = (await ghostsOn(world.teamA.id))[0].characters[0].character;
    world = await buildGhostWorld();
    const real = await makePerson({ discordId: "300000000000000001" });
    await makeGuildMember(world.guild, real);
    await makeCharacter(real, { firstName: taken.firstName.toLocaleUpperCase(), lastName: taken.lastName.toLocaleLowerCase() });

    await add("full40", { seed: "clash", count: 5 });
    const names = await guildNames();
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("limits and access", () => {
  it("makes up to 50 at once", async () => {
    expect(await add("full40", { count: 50 })).toHaveLength(50);
  });

  it("refuses more than 50 with a RangeError, writing nothing", async () => {
    const before = await ghostRowCount();
    await expect(add("full40", { count: 51 })).rejects.toBeInstanceOf(RangeError);
    expect(await ghostRowCount()).toEqual(before);
  });

  it("is for officers: a member is refused on staging, writing nothing", async () => {
    const before = await ghostRowCount();
    await expect(
      addGhosts(world.directory, world.asMember, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40" }, STAGING),
    ).rejects.toBeInstanceOf(AccessDenied);
    expect(await ghostRowCount()).toEqual(before);
  });

  it("refuses a team from another guild", async () => {
    const otherTeam = await makeForeverTeam(world.otherGuild, { name: "Elsewhere" });
    await expect(
      addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: otherTeam.id, preset: "full40" }, STAGING),
    ).rejects.toBeInstanceOf(AccessDenied);
  });
});

describe("the batch's audit entry", () => {
  it("is one entry for the whole batch, by the officer, listing the new people", async () => {
    const people = await add("full40", { count: 12 });
    const entries = await prisma.auditLog.findMany({ where: { action: "ghosts.add" } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actor: "PERSON", actorPersonId: world.officer.id, guildId: world.guild.id });
    expect([...entries[0].targetIds].sort()).toEqual(people.map((p) => p.id).sort());
  });

  it("leaves every real person's rows as they were", async () => {
    const before = await realRows();
    await add("alts", { count: 10 });
    expect(await realRows()).toEqual(before);
  });
});
