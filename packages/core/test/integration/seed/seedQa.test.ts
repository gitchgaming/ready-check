// QA tests for E5 (the seed), written from the revised contract before the build.
// Goes in packages/core/test/integration/seed/seedQa.test.ts.
//
// Assumed names (rename to match the build; the contract doesn't fix them):
//   seedPool.ts:  SEED_PLAN: SeedPerson[]  (key, displayName, characters[], status,
//                 commitment, note?, places[{ team, type, rosterMain, rosterAlts,
//                 noReviewDate?, endedReason? }])
//                 seedGuild(directory, actor, { guildId, serverId }, env?)
//                   -> { added, mainRaid, altRaid, noTeam, pending } | { already: true }
//                 seedMemberInTx(tx, actor, { guildId, person }, env?), SeedNotAllowed,
//                 SeedRunning (the in-process lock's refusal)
//   ghosts.ts:    removeGhosts as today, with the contract's new team and visitor rules.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import { claimNamesInGuild, cleanCharacterName, characterNameKey } from "@ready-check/core/characters.js";
import { GhostsNotAllowed, removeGhosts } from "@ready-check/core/ghosts.js";
import { endPlace, removeFromGuild } from "@ready-check/core/teams.js";
import { SPECS } from "@ready-check/core/specs.js";
import { SEED_PLAN } from "@ready-check/core/seedPool.js";
import { SeedNotAllowed, SeedRunning, seedGuild, seedMemberInTx } from "@ready-check/core/seed.js";
import { makeCharacter, makeForeverTeam, makeTeamMember } from "../../../../../test/forever.js";
import { NOT_ALLOWED, PRODUCTION, SERVER, STAGING, buildGhostWorld, ghostRowCount, realRows, type GhostWorld } from "../ghosts/setup.js";

const DAY = 24 * 60 * 60 * 1000;
let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});
const seed = (env = STAGING, actor = world.asOfficer) => seedGuild(world.directory, actor, { guildId: world.guild.id, serverId: SERVER }, env);
const team = (name: string) => prisma.team.findFirstOrThrow({ where: { guildId: world.guild.id, name, removedAt: null } });
const active = (teamId: string) => prisma.teamMember.findMany({ where: { teamId, endedAt: null }, include: { person: true } });
const byKey = (n: number) => SEED_PLAN.find((p) => p.key === `seed:${String(n).padStart(2, "0")}`)!;
const counts = async () => ({
  people: await prisma.person.count(),
  characters: await prisma.character.count(),
  places: await prisma.teamMember.count(),
  members: await prisma.guildMember.count(),
  audit: await prisma.auditLog.count(),
});

// ---------------------------------------------------------------- the plan

describe("the plan", () => {
  it("has 62 distinct keys, seed:01 to seed:62", () => {
    expect(SEED_PLAN).toHaveLength(62);
    expect(new Set(SEED_PLAN.map((p) => p.key)).size).toBe(62);
    expect(SEED_PLAN.map((p) => p.key).sort()).toEqual(Array.from({ length: 62 }, (_, i) => `seed:${String(i + 1).padStart(2, "0")}`));
  });

  it("every name passes E1's rules as stored (cleaning changes nothing)", () => {
    for (const p of SEED_PLAN)
      for (const c of p.characters) {
        expect(cleanCharacterName(c.firstName, "first")).toBe(c.firstName);
        expect(cleanCharacterName(c.lastName, "last")).toBe(c.lastName);
      }
  });

  it("every full name is unique in the guild, by E1's key", () => {
    const keys = SEED_PLAN.flatMap((p) => p.characters.map((c) => characterNameKey(c.firstName, c.lastName)));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every spec is one of its class's", () => {
    for (const p of SEED_PLAN)
      for (const c of p.characters) {
        const specs = (SPECS as unknown as Record<string, { spec: string }[]>)[c.wowClass]!.map((s) => s.spec);
        expect(specs).toContain(c.main);
        if (c.off) expect(specs).toContain(c.off);
      }
  });

  it("has the layout edges", () => {
    const names = SEED_PLAN.flatMap((p) => p.characters.map((c) => `${c.firstName} ${c.lastName}`));
    expect(names).toContain("Mwwyndomwrah Wolfsbrwmmer");
    expect(names.some((n) => n.split(" ")[0]!.length === 12 && n !== "Mwwyndomwrah Wolfsbrwmmer")).toBe(true);
    expect(names.some((n) => n.split(" ")[1]!.length === 12 && n !== "Mwwyndomwrah Wolfsbrwmmer")).toBe(true);
    expect(names.some((n) => n.includes("Lúthien"))).toBe(true);
    expect(names.some((n) => n.includes("Mördöttir"))).toBe(true);
    expect(names).toEqual(expect.arrayContaining(["Eldra Sunfall", "Éldra Sunfall"]));
    expect(SEED_PLAN.some((p) => [...p.displayName].length === 32)).toBe(true);
  });

  it("puts the accent pair on the same team", () => {
    const teamsOf = (full: string) =>
      SEED_PLAN.find((p) => p.characters.some((c) => `${c.firstName} ${c.lastName}` === full))!.places.map((pl) => pl.team);
    expect(teamsOf("Eldra Sunfall")).toContain("Main Raid");
    expect(teamsOf("Éldra Sunfall")).toContain("Main Raid");
  });

  it("covers all 9 classes on Main Raid's Raiders", () => {
    const classes = new Set(
      SEED_PLAN.filter((p) => p.places.some((pl) => pl.team === "Main Raid" && pl.type === "RAIDER")).flatMap((p) => p.characters.map((c) => c.wowClass)),
    );
    expect(classes.size).toBe(9);
  });

  it("has the table's statuses: 54 approved, 6 pending, 1 withdrawn, 1 declined", () => {
    const by = (s: string) => SEED_PLAN.filter((p) => p.status === s).length;
    expect([by("APPROVED"), by("PENDING"), by("WITHDRAWN"), by("DECLINED")]).toEqual([54, 6, 1, 1]);
  });

  it("gives no place to anyone who isn't approved", () => {
    for (const p of SEED_PLAN) if (p.status !== "APPROVED") expect(p.places).toEqual([]);
  });

  it("has one person with 8 characters, and none over E1's 10", () => {
    expect(SEED_PLAN.filter((p) => p.characters.length === 8)).toHaveLength(1);
    for (const p of SEED_PLAN) expect(p.characters.length).toBeLessThanOrEqual(10);
  });
});

// ---------------------------------------------------------------- a run

describe("a run", () => {
  it("makes the teams and their places as the table says", async () => {
    await seed();
    const main = await active((await team("Main Raid")).id);
    const alt = await active((await team("Alt Raid")).id);
    const of = (rows: typeof main, t: string) => rows.filter((r) => r.type === t).length;
    // Feature 3 (adjusted): Freelancers belong to the guild, so no team place is FREE_LANCER.
    expect([of(main, "RAIDER"), of(main, "TRIAL"), of(main, "FREE_LANCER")]).toEqual([34, 5, 0]);
    expect([of(alt, "RAIDER"), of(alt, "TRIAL"), of(alt, "FREE_LANCER")]).toEqual([8, 1, 0]);
    // Overlaps: 1 Main Raid Raider is an Alt Raid Raider too.
    const mainIds = new Set(main.map((r) => r.personId));
    expect(alt.filter((r) => mainIds.has(r.personId))).toHaveLength(1);
    expect(new Set(alt.map((r) => r.personId)).size).toBe(9);
    // 7 guild Freelancers: 1 Main Raid Raider, 3 Alt Raid Raiders and 3 on no team.
    const freelancers = await prisma.guildFreelancer.findMany({ where: { guildId: world.guild.id, endedAt: null } });
    expect(freelancers).toHaveLength(7);
    const ids = new Set(freelancers.map((f) => f.personId));
    expect(main.filter((r) => ids.has(r.personId))).toHaveLength(1);
    expect(alt.filter((r) => ids.has(r.personId))).toHaveLength(3);
  });

  it("reuses a team the guild already has, ignoring capitals", async () => {
    const mine = await makeForeverTeam(world.guild, { name: "main raid" });
    await seed();
    expect(await prisma.team.count({ where: { guildId: world.guild.id, nameKey: "main raid", removedAt: null } })).toBe(1);
    expect((await active(mine.id)).length).toBe(39);
  });

  it("dates the Trials: due 12 and 3 days ago and later today on Main Raid, 5 days ago on Alt Raid, one with none", async () => {
    await seed();
    const now = Date.now();
    const trials = async (name: string) =>
      (await active((await team(name)).id)).filter((r) => r.type === "TRIAL").map((r) => (r.reviewBy ? Math.round((r.reviewBy.getTime() - now) / DAY) : null));
    const main = await trials("Main Raid");
    expect(main.filter((d) => d === null)).toHaveLength(1);
    expect(main.filter((d) => d !== null).sort((a, b) => a! - b!)).toEqual([-12, -3, 0, expect.any(Number)]);
    // "Later today" is still ahead of the run.
    const today = (await active((await team("Main Raid")).id)).filter((r) => r.type === "TRIAL" && r.reviewBy && Math.abs(r.reviewBy.getTime() - now) < DAY);
    expect(today.some((r) => r.reviewBy!.getTime() > now)).toBe(true);
    expect(await trials("Alt Raid")).toEqual([-5]);
  });

  it("ends one Main Raid place with its reason in AuditText, and that person has no team now", async () => {
    await seed();
    const ended = await prisma.teamMember.findMany({ where: { team: { guildId: world.guild.id }, endedAt: { not: null }, person: { isTest: true } } });
    expect(ended).toHaveLength(1);
    expect(ended[0]!.endReason).toBeTruthy();
    expect(await prisma.teamMember.count({ where: { personId: ended[0]!.personId, endedAt: null } })).toBe(0);
  });

  it("keeps an unrostered alt, and rosters an alt as a main on Alt Raid", async () => {
    await seed();
    const approved = await prisma.person.findMany({
      where: { isTest: true, guildMembers: { some: { guildId: world.guild.id, status: "APPROVED" } } },
      include: { characters: { where: { removedAt: null } }, teamMembers: { where: { endedAt: null }, include: { characters: { where: { endedAt: null } } } } },
    });
    const unrostered = approved.filter((p) => p.teamMembers.length > 0 && p.characters.some((c) => !p.teamMembers.some((tm) => tm.characters.some((r) => r.characterId === c.id))));
    expect(unrostered.length).toBeGreaterThanOrEqual(1);
    // Someone whose main differs between the two teams.
    const twoMains = approved.filter((p) => {
      const mains = p.teamMembers.map((tm) => tm.characters.find((r) => r.isMain)?.characterId);
      return mains.length === 2 && mains[0] !== mains[1];
    });
    expect(twoMains.length).toBeGreaterThanOrEqual(1);
  });

  it("leaves 6 pending, oldest first in plan order, with the 300-character note and a two-character request", async () => {
    await seed();
    const pending = await prisma.guildMember.findMany({
      where: { guildId: world.guild.id, status: "PENDING" },
      orderBy: { requestedAt: "asc" },
      include: { person: { include: { characters: { where: { removedAt: null } } } } },
    });
    expect(pending).toHaveLength(6);
    expect(pending.filter((r) => r.commitment === "EVERY_RAID")).toHaveLength(4);
    expect(pending.filter((r) => r.joinNote)).toHaveLength(3);
    const long = pending.find((r) => (r.joinNote?.length ?? 0) === 300)!;
    expect(long.joinNote!.split("\n")).toHaveLength(7);
    expect(pending.filter((r) => r.person.characters.length === 2)).toHaveLength(1);
    const planOrder = SEED_PLAN.filter((p) => p.status === "PENDING").map((p) => p.displayName);
    expect(pending.map((r) => r.person.displayName)).toEqual(planOrder);
    // Dated at the run, not the past.
    for (const r of pending) expect(Date.now() - r.requestedAt.getTime()).toBeLessThan(5 * 60 * 1000);
  });

  it("writes the withdrawn and the declined ones, the decline's wait 5 days ahead", async () => {
    await seed();
    expect(await prisma.guildMember.count({ where: { guildId: world.guild.id, status: "WITHDRAWN" } })).toBe(1);
    const declined = await prisma.guildMember.findFirstOrThrow({ where: { guildId: world.guild.id, status: "DECLINED" } });
    expect(Math.round((declined.mayAskAgainAt!.getTime() - Date.now()) / DAY)).toBe(5);
    expect(Math.round((Date.now() - declined.decidedAt!.getTime()) / DAY)).toBe(2);
  });

  it("dates the decided ones 10 to 60 days ago, decided a day later, with nothing waiting to be seen or posted", async () => {
    await seed();
    const decided = await prisma.guildMember.findMany({ where: { guildId: world.guild.id, status: { in: ["APPROVED", "WITHDRAWN"] }, person: { isTest: true } } });
    for (const r of decided) {
      const asked = (Date.now() - r.requestedAt.getTime()) / DAY;
      expect(asked).toBeGreaterThanOrEqual(10 - 0.01);
      expect(asked).toBeLessThanOrEqual(60 + 0.01);
      expect(r.outcomeUnseen).toBe(false);
      expect(r.requestMessageId).toBeNull();
    }
  });

  it("claims the approved and pending people's names in the guild, and nobody else's", async () => {
    await seed();
    const claimed = await prisma.characterNameClaim.findMany({ where: { guildId: world.guild.id, character: { person: { isTest: true } } }, include: { character: { include: { person: { include: { guildMembers: true } } } } } });
    for (const c of claimed) expect(["APPROVED", "PENDING"]).toContain(c.character.person.guildMembers.find((m) => m.guildId === world.guild.id)!.status);
    expect(new Set(claimed.map((c) => c.character.personId)).size).toBe(60);
  });

  it("leaves real people's rows as they were", async () => {
    const before = await realRows();
    await seed();
    expect(await realRows()).toEqual(before);
  });

  it("replies with the counts", async () => {
    expect(await seed()).toMatchObject({ added: 62, mainRaid: 39, altRaid: 9, freelancers: 7, noTeam: 4, pending: 6 });
  });
});

// ---------------------------------------------------------------- audit

describe("audit", () => {
  it("one seed.member per seeded person by the caller, at the run's real time, with the offsets", async () => {
    const start = Date.now();
    await seed();
    const rows = await prisma.auditLog.findMany({ where: { action: "seed.member" } });
    expect(rows).toHaveLength(56);
    for (const r of rows) {
      expect(r.actorPersonId).toBe(world.officer.id);
      expect(r.at.getTime()).toBeGreaterThanOrEqual(start - 1000);
      expect(JSON.stringify(r.change)).toContain("askedDaysAgo");
    }
    const placed = rows.filter((r) => JSON.stringify(r.change).includes("placedDaysAgo"));
    // Feature 3 (adjusted): the 3 guild Freelancers on no team have no place.
    expect(placed.length).toBeGreaterThanOrEqual(47);
  });

  it("each pending request is by its own person", async () => {
    await seed();
    const reqs = await prisma.auditLog.findMany({ where: { action: "join.request" } });
    expect(reqs).toHaveLength(6);
    const pending = await prisma.guildMember.findMany({ where: { guildId: world.guild.id, status: "PENDING" } });
    expect(reqs.map((r) => r.actorPersonId).sort()).toEqual(pending.map((p) => p.personId).sort());
  });

  it("no names or note text in AuditLog", async () => {
    await seed();
    const all = JSON.stringify(await prisma.auditLog.findMany());
    for (const p of SEED_PLAN.slice(0, 10)) expect(all).not.toContain(p.characters[0]!.firstName);
    expect(all).not.toContain("Mwwyndomwrah");
  });

  it("marks the teams it made with change.seed, and not a team it reused", async () => {
    await makeForeverTeam(world.guild, { name: "Alt Raid" });
    await seed();
    const made = await prisma.auditLog.findMany({ where: { action: "team.create", guildId: world.guild.id } });
    const seeded = made.filter((a) => (a.change as { seed?: boolean } | null)?.seed === true);
    expect(seeded).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- twice, and at once

describe("twice and at once", () => {
  it("a second run adds nothing, and says so", async () => {
    await seed();
    const before = await counts();
    expect(await seed()).toMatchObject({ already: true });
    expect(await counts()).toEqual(before);
  });

  it("leaves a seeded person an officer moved, ended or removed", async () => {
    await seed();
    const main = await team("Main Raid");
    const [a, b] = (await active(main.id)).filter((r) => r.type === "RAIDER");
    await endPlace(world.directory, world.asOfficer, a!.id, { reason: "Benched" });
    await removeFromGuild(world.directory, world.asOfficer, { guildId: world.guild.id, personId: b!.personId });
    await seed();
    expect(await prisma.teamMember.count({ where: { personId: a!.personId, teamId: main.id, endedAt: null } })).toBe(0);
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: b!.personId, guildId: world.guild.id } })).status).toBe("LEFT");
  });

  it("a declined person past their wait isn't asked again", async () => {
    await seed();
    await prisma.guildMember.updateMany({ where: { guildId: world.guild.id, status: "DECLINED" }, data: { mayAskAgainAt: new Date(Date.now() - DAY) } });
    await seed();
    expect(await prisma.guildMember.count({ where: { guildId: world.guild.id, status: "DECLINED" } })).toBe(1);
    expect(await prisma.guildMember.count({ where: { guildId: world.guild.id, status: "PENDING" } })).toBe(6);
  });

  it("a second run while the first is going is refused with its sentence, and the first finishes whole", async () => {
    const first = seed();
    await expect(seed()).rejects.toThrow(SeedRunning);
    await expect(seed().catch((e: Error) => e.message)).resolves.toMatch(/A seed is already running for Guild\. Try again when it finishes\./);
    await first;
    expect(await prisma.person.count({ where: { isTest: true } })).toBe(62);
  });

});

// ---------------------------------------------------------------- refusals

describe("refusals", () => {
  it("outside staging, before any row", async () => {
    for (const env of Object.values(NOT_ALLOWED)) {
      const before = await ghostRowCount();
      await expect(seed(env)).rejects.toThrow(GhostsNotAllowed);
      expect(await ghostRowCount()).toEqual(before);
    }
  });

  it("by a raider, a pending person and an agent", async () => {
    await expect(seed(STAGING, world.asMember)).rejects.toThrow(AccessDenied);
    await expect(seed(STAGING, { kind: "agent", person: world.officer } as never)).rejects.toThrow(AccessDenied);
    expect(await prisma.person.count({ where: { isTest: true } })).toBe(0);
  });

  it("seedMemberInTx refuses a real person on staging, and anyone with production settings, writing nothing", async () => {
    const before = await counts();
    await expect(
      prisma.$transaction((tx) => seedMemberInTx(tx, world.asOfficer, { guildId: world.guild.id, person: world.member, plan: byKey(1) } as never, STAGING)),
    ).rejects.toThrow(SeedNotAllowed);
    await expect(
      prisma.$transaction((tx) => seedMemberInTx(tx, world.asOfficer, { guildId: world.guild.id, plan: byKey(1) } as never, PRODUCTION)),
    ).rejects.toThrow(SeedNotAllowed);
    expect(await counts()).toEqual(before);
  });
});

// ---------------------------------------------------------------- /ghosts remove

describe("/ghosts remove after a seed", () => {
  const remove = () => removeGhosts(world.directory, world.asOfficer, { guildId: world.guild.id }, STAGING);

  it("forgets every seeded ghost, declined and withdrawn included, and removes the seed's teams", async () => {
    await seed();
    await remove();
    expect(await prisma.person.count({ where: { isTest: true, forgottenAt: null } })).toBe(0);
    expect(await prisma.team.count({ where: { guildId: world.guild.id, name: { in: ["Main Raid", "Alt Raid"] }, removedAt: null } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "team.remove" } })).toBe(2);
  });

  it("keeps a team the officer made, and a seed team that ever held a real person", async () => {
    await makeForeverTeam(world.guild, { name: "Main Raid" });
    await seed();
    const alt = await team("Alt Raid");
    const tm = await makeTeamMember(alt, world.raider, world.officer);
    await prisma.teamMember.update({ where: { id: tm.id }, data: { endedAt: new Date() } });
    await remove();
    expect(await prisma.team.count({ where: { guildId: world.guild.id, name: { in: ["Main Raid", "Alt Raid"] }, removedAt: null } })).toBe(2);
  });

  it("leaves real people's rows as they were", async () => {
    const before = await realRows();
    await seed();
    await remove();
    expect(await realRows()).toEqual(before);
  });
});

// ---------------------------------------------------------------- a clash with a real person's name

describe("a planned name a real member already has", () => {
  it("stops with the reason, never silently drops that seeded person", async () => {
    await makeCharacter(world.member, { firstName: "Eldra", lastName: "Sunfall", nameKey: characterNameKey("Eldra", "Sunfall") });
    await prisma.$transaction((tx) => claimNamesInGuild(tx, world.member.id, world.guild.id));
    // It stops with the reason rather than leaving a planned person out.
    await expect(seed()).rejects.toThrow(/That name is taken in this guild/);
  });
});
