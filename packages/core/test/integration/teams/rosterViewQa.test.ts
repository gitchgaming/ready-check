// QA for E6.1 (core): roster.view is officers-only until E10, and getRoster's
// new addedAt and reviewDue. Goes in packages/core/test/integration/teams/.
// Written against main before the build; the matrix line goes in
// access/expectations.ts as roster.view: officer, raidLead, leader,
// officerNoRow? (see the note in the review), bOfficer and bLeader refused.
import { beforeEach, describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, checkAccess, type Actor } from "@ready-check/core/accessControl.js";
import { getRoster, listTeams } from "@ready-check/core/teams.js";
import { makeCharacter, makeRosterCharacter, makeTeamMember } from "../../../../../test/forever.js";
import { buildWorld, type Persona, type World } from "../access/world.js";

let world: World;
beforeEach(async () => {
  world = await buildWorld();
});
const as = (p: Persona): Actor => ({ kind: "person", person: world.people[p] });

describe("roster.view is for officers and guild leaders", () => {
  const refused: Persona[] = ["outsider", "visitor", "declined", "left", "pending", "member", "teamMember", "endedTeamMember", "bOfficer", "bLeader", "owner"];
  const allowed: Persona[] = ["officer", "raidLead", "leader"];

  it.each(refused)("refuses %s for listTeams and getRoster", async (p) => {
    await expect(listTeams(world.directory, as(p), world.guildA.id)).rejects.toThrow(AccessDenied);
    await expect(getRoster(world.directory, as(p), world.teamA1.id)).rejects.toThrow(AccessDenied);
    expect(await checkAccess(world.directory, as(p), "roster.view", { guildId: world.guildA.id })).toBe(false);
  });

  it.each(allowed)("lets %s in", async (p) => {
    await expect(listTeams(world.directory, as(p), world.guildA.id)).resolves.toBeDefined();
    await expect(getRoster(world.directory, as(p), world.teamA1.id)).resolves.toBeDefined();
  });

  it("an officer of guild A can't read guild B's team", async () => {
    await expect(getRoster(world.directory, as("officer"), world.teamB1.id)).rejects.toThrow(AccessDenied);
  });

  it("a non-UUID team or guild id is refused, never a crash", async () => {
    await expect(getRoster(world.directory, as("officer"), "not-a-uuid")).rejects.toThrow(AccessDenied);
    await expect(listTeams(world.directory, as("officer"), "'; drop table")).rejects.toThrow(AccessDenied);
  });

  it("signup.own is unchanged: a team member still has it", async () => {
    expect(await checkAccess(world.directory, as("teamMember"), "signup.own", { teamId: world.teamA1.id })).toBe(true);
  });
});

describe("addedAt and reviewDue", () => {
  /** A Trial on team A1 in guild A's timezone, its review date set to `reviewBy`. */
  async function trial(reviewBy: Date | null, type: "TRIAL" | "RAIDER" | "FREE_LANCER" = "TRIAL", addedAt = new Date(Date.now() - 3 * 86400000)) {
    const person = world.people.member;
    const tm = await makeTeamMember(world.teamA1, person, world.people.officer, { type, reviewBy, addedAt });
    const c = await makeCharacter(person, { firstName: "Revi", lastName: "Ewdue" });
    await makeRosterCharacter(tm, c);
    const roster = await getRoster(world.directory, as("officer"), world.teamA1.id);
    return { tm, entry: roster.find((e) => e.teamMemberId === tm.id)! as (typeof roster)[number] & { addedAt: Date | string; reviewDue: boolean } };
  }
  const zone = () => world.guildA.timezone;
  const today = () => DateTime.now().setZone(zone());

  it("addedAt is the place's start", async () => {
    const start = new Date(Date.now() - 10 * 86400000);
    const { entry } = await trial(null, "TRIAL", start);
    expect(new Date(entry.addedAt).getTime()).toBe(start.getTime());
  });

  it("a review date earlier today, in the guild's timezone, is due", async () => {
    const earlier = today().startOf("day").plus({ minutes: 1 });
    const { entry } = await trial(earlier.toJSDate());
    expect(entry.reviewDue).toBe(true);
  });

  it("a review date later today is due too (due means today or earlier)", async () => {
    const later = today().endOf("day").minus({ minutes: 1 });
    const { entry } = await trial(later.toJSDate());
    expect(entry.reviewDue).toBe(true);
  });

  it("tomorrow's isn't due", async () => {
    const tomorrow = today().plus({ days: 1 }).startOf("day").plus({ minutes: 1 });
    const { entry } = await trial(tomorrow.toJSDate());
    expect(entry.reviewDue).toBe(false);
  });

  it("uses the guild's timezone, not the server clock's", async () => {
    await prisma.guild.update({ where: { id: world.guildA.id }, data: { timezone: "Pacific/Kiritimati" } });
    // Just after midnight tomorrow in UTC+14 can still be today in UTC.
    const kiriTomorrow = DateTime.now().setZone("Pacific/Kiritimati").plus({ days: 1 }).startOf("day").plus({ minutes: 1 });
    const { entry } = await trial(kiriTomorrow.toJSDate());
    expect(entry.reviewDue).toBe(false);
  });

  it("no review date is never due", async () => {
    expect((await trial(null)).entry.reviewDue).toBe(false);
  });

  it("is false for Raiders (the schema keeps their review date empty) and guild Freelancers", async () => {
    expect((await trial(null, "RAIDER")).entry.reviewDue).toBe(false);
    // Feature 3 (adjusted): a Freelancer is the guild's, listed with no review date.
    await prisma.guildFreelancer.create({ data: { guildId: world.guildA.id, personId: world.people.endedTeamMember.id } });
    const roster = await getRoster(world.directory, as("officer"), world.teamA1.id);
    const listed = roster.filter((e) => e.freelancer);
    expect(listed).toHaveLength(1);
    expect(listed.every((e) => !e.reviewDue && e.reviewBy === null)).toBe(true);
  });

  it("entries still carry no Discord ids, notes or join notes", async () => {
    await trial(null);
    const raw = JSON.stringify(await getRoster(world.directory, as("officer"), world.teamA1.id));
    for (const p of Object.values(world.people)) expect(raw).not.toContain(p.discordId);
    expect(raw).not.toMatch(/joinNote|officerNote/);
  });
});
