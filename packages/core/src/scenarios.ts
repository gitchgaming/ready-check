import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { authorize, AccessDenied, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit } from "./audit.js";
import { GHOST_LOCK_PATH, GhostsNotAllowed, ghostsAllowed, removeGhosts, type Env } from "./ghosts.js";
import { seedGuild } from "./seed.js";
import { cleanNewNight, lockTeamForRaids, makeNightInTx, RaidRefused } from "./raidNights.js";
import { numberLockouts } from "./raidNumbers.js";
import { instanceSize, type RaidInstance } from "./raidInstances.js";
import { lineupSheet, saveLineup, SUB_GROUP, type LineupPerson, type LineupRaid, type SheetSpot } from "./lineups.js";
import { setAttendanceFor, setBroughtIn, setSignUpFor } from "./callOuts.js";
import { freelancerWhere } from "./nightRoster.js";
import { NothingToChange } from "./teams.js";
import type { SpecRole } from "./generated/prisma/client.js";

// Staging's test scenarios (`/ghosts scenario`): each one clears what the last
// one made, fills the server's guild with the seed's ghosts (seed.ts, without
// the people who'd ask to join, so no requests post), and sets up one or two
// nights in the state a manual test needs, through core's own functions
// wherever they allow it: call-outs, sign-ups, bringing in, saving and
// locking lineups. Only a night that has already started is written with a
// past "now", as no door makes one. Every night a scenario makes carries a
// `scenario.night` audit row, which is how the next load or a clear finds it.
// It never touches anything but ghosts and its own nights and raids: the
// guild, its settings, its weekly nights and its other raids stay as the owner
// set them, and only ghosts are placed in its lineups. One exception, as with
// `/ghosts remove`: with several teams on, a team the seed made that only ever
// held ghosts goes with them, and whatever was on it.
// Ghosts only, so staging only (ghostsAllowed), and officers only.

export const SCENARIOS = {
  "lineup-new": {
    title: "Lineup to build",
    summary: "A Mandatory night with three raids and nobody placed: 3 raiders called out, and 3 Freelancers signed up, 1 of them brought in.",
  },
  "lineup-half-done": {
    title: "Lineup half done",
    summary: "A Mandatory night, part built: Main group (Hyjal) locked in, Team A published then changed, Team B a draft of 6, and someone in Main group called out since the lock.",
  },
  "night-started": {
    title: "Raid night under way",
    summary: "A Mandatory night under way: Main group (Hyjal) and Team A locked in before the start (Team A with 2 subs and a brought-in Freelancer), Team B with no lineup, 2 called out before the start and 1 from Main group after the lock. Nobody marked yet.",
  },
  "optional-started": {
    title: "Optional night under way",
    summary: "An Optional night under way: 30 signed up, Main group (Hyjal) and Team A locked in (26 spots), and 4 Freelancers signed up with no spot.",
  },
} as const;

/** The team's own nights take every time the scenario tried: nothing was loaded (what it had made is cleared again). */
export class ScenarioBlocked extends Error {
  constructor() {
    super("Your team's own nights are in the way, so nothing was loaded, and the last setup was removed. Move one, then try again.");
    this.name = "ScenarioBlocked";
  }
}

export type ScenarioName = keyof typeof SCENARIOS;
export const SCENARIO_NAMES = Object.keys(SCENARIOS) as ScenarioName[];
export const isScenario = (raw: unknown): raw is ScenarioName => typeof raw === "string" && Object.hasOwn(SCENARIOS, raw);

export interface ScenarioNight {
  id: string;
  kind: "MANDATORY" | "OFF_NIGHT";
  startsAt: Date;
}

export interface ScenarioResult {
  scenario: ScenarioName;
  guildName: string;
  teamName: string;
  /** The night to open first. */
  night: ScenarioNight;
  ghosts: number;
  cleared: ClearResult;
}

export interface ClearResult {
  nights: number;
  ghosts: number;
}

/** Each scenario's raids, all titled so their names stay the same however often one is loaded. */
const RAIDS: { instance: RaidInstance; title: string }[] = [
  { instance: "HYJAL", title: "Main group" },
  { instance: "BARROW", title: "Team A" },
  { instance: "BARROW", title: "Team B" },
];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function guard(actor: Actor, env: Env, lockPath: string): void {
  if (!ghostsAllowed(env, lockPath)) throw new GhostsNotAllowed();
  if (actor.kind !== "person") throw new AccessDenied("ghosts.manage", "agent-refused");
}

/**
 * Clears what scenarios made in the guild: every ghost (as `/ghosts remove`
 * does) and every night with a `scenario.night` row that's still there,
 * removed with its raids. Nothing else.
 */
export async function clearScenario(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
): Promise<ClearResult> {
  guard(actor, env, lockPath);
  await authorize(directory, actor, "ghosts.manage", { guildId: input.guildId });
  // Each scenario.night row names its night first, then the raids it made.
  const made = await prisma.auditLog.findMany({ where: { guildId: input.guildId, action: "scenario.night" }, select: { targetIds: true } });
  const madeRaids = made.flatMap((a) => a.targetIds.slice(1));
  const nights = await prisma.raidNight.findMany({
    where: { id: { in: made.map((a) => a.targetIds[0]!).filter(Boolean) }, guildId: input.guildId, removedAt: null },
    select: { id: true, teamId: true, weekStart: true },
  });
  // The scenario's own raids wherever they are now (a result may have moved one to a night of the team's).
  const strays = await prisma.raid.findMany({ where: { id: { in: madeRaids }, guildId: input.guildId, removedAt: null }, select: { id: true, teamId: true, weekStart: true } });
  const teams = new Set([...nights.map((n) => n.teamId), ...strays.map((r) => r.teamId)]);
  for (const teamId of teams) {
    const mine = nights.filter((n) => n.teamId === teamId);
    await withAudit(actor, { action: "scenario.clear", guildId: input.guildId, teamId, targetIds: mine.map((n) => n.id) }, async (tx) => {
      const team = await lockTeamForRaids(tx, teamId);
      const now = new Date();
      const gone = { removedAt: now, removedReason: "REMOVED" as const, version: { increment: 1 } };
      // Its own raids, and raids a tester added straight to its nights (their
      // raid.add row names the night). Anything moved onto them from the team's
      // own nights stays, with No night yet, as removing a one-off night leaves it.
      const added = await tx.auditLog.findMany({ where: { guildId: input.guildId, action: "raid.add", targetIds: { hasSome: mine.map((n) => n.id) } }, select: { targetIds: true } });
      const addedHere = added.map((a) => a.targetIds[0]!).filter(Boolean);
      await tx.raid.updateMany({ where: { teamId, removedAt: null, id: { in: [...madeRaids, ...addedHere] } }, data: gone });
      for (const n of mine) await tx.raidNight.update({ where: { id: n.id }, data: gone });
      const weeks = [...mine.map((n) => n.weekStart), ...strays.filter((r) => r.teamId === teamId).map((r) => r.weekStart)];
      await numberLockouts(tx, team, weeks, now);
    });
  }
  const ghosts = await removeGhosts(directory, actor, { guildId: input.guildId }, env, lockPath);
  return { nights: nights.length, ghosts };
}

/** Clears the last scenario, then loads this one into the server's guild. */
export async function loadScenario(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; serverId: string; scenario: ScenarioName },
  env: Env = process.env,
  lockPath: string = GHOST_LOCK_PATH,
  now = new Date(),
): Promise<ScenarioResult> {
  guard(actor, env, lockPath);
  if (!isScenario(input.scenario)) throw new RangeError("No such scenario.");
  await authorize(directory, actor, "ghosts.manage", { guildId: input.guildId });
  const cleared = await clearScenario(directory, actor, { guildId: input.guildId }, env, lockPath);
  const guild = await prisma.guild.findUniqueOrThrow({ where: { id: input.guildId } });
  await seedGuild(directory, actor, { guildId: guild.id, serverId: input.serverId, asks: false, signUps: false }, env, lockPath);
  // The team the seed's Main Raid went to: the guild's one team while several teams is off.
  const teams = await prisma.team.findMany({
    where: { guildId: guild.id, removedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { _count: { select: { members: { where: { endedAt: null, person: { isTest: true } } } } } },
  });
  const team = teams.reduce((best, t) => (t._count.members > best._count.members ? t : best), teams[0]!);
  const s = new Builder(directory, actor, guild.id, team.id, guild.timezone, now);
  let night: ScenarioNight;
  try {
    night = await SETUPS[input.scenario](s);
  } catch (err) {
    // Leave nothing half loaded: the ghosts and any night it made go again.
    if (err instanceof ScenarioBlocked) await clearScenario(directory, actor, { guildId: guild.id }, env, lockPath);
    throw err;
  }
  // Counted as Clear counts them (removeGhosts), so the two replies agree (QA).
  const ghosts = await prisma.person.count({ where: { isTest: true, forgottenAt: null, guildMembers: { some: { guildId: guild.id } } } });
  return { scenario: input.scenario, guildName: guild.name, teamName: team.name, night, ghosts, cleared };
}

// ---------------------------------------------------------------- the scenarios

const SETUPS: Record<ScenarioName, (s: Builder) => Promise<ScenarioNight>> = {
  async "lineup-new"(s) {
    const night = await s.night("MANDATORY", s.tomorrowAt(20, 0));
    await s.callOut(night, 3);
    const free = await s.signUpFreelancers(night, 3);
    await s.bringIn(night, free.slice(0, 1));
    return night;
  },

  async "lineup-half-done"(s) {
    const night = await s.night("MANDATORY", s.tomorrowAt(20, 0));
    await s.callOut(night, 3);
    const free = await s.signUpFreelancers(night, 3);
    await s.bringIn(night, free.slice(0, 1));
    const sheet = await s.sheet(night);
    const [hyjal, teamA, teamB] = byTitle(sheet, "Main group", "Team A", "Team B");
    const pool = new Pool(sheet.people, await s.ghostKeys());
    const hyjalSpots = pool.fill(hyjal!, { TANK: 2, HEALER: 5, DAMAGE: 13 });
    const teamASpots = [...pool.fill(teamA!, { TANK: 1, HEALER: 2, DAMAGE: 7 }), ...pool.subs(teamA!, 2)];
    // Hyjal locked in (which publishes it), Team A published as it is.
    let version = await s.save(night, sheet, [...hyjalSpots, ...teamASpots], { finalOn: [hyjal!.id], publishRaids: [teamA!.id] });
    // Then Team A changed since (one damage swapped for someone new), and Team B a draft of 6.
    const swapped = pool.swapOne(teamASpots, "DAMAGE");
    const teamBSpots = pool.fill(teamB!, { TANK: 1, HEALER: 1, DAMAGE: 4 });
    version = await s.save(night, { ...sheet, version }, [...hyjalSpots, ...swapped, ...teamBSpots]);
    // Someone in the locked raid calls out after the lock.
    await s.callOutKeys(night, [hyjalSpots.find((x) => x.group === 2)!.key]);
    return night;
  },

  async "night-started"(s) {
    const startsAt = s.startedAgo(45);
    const night = await s.night("MANDATORY", startsAt);
    const before = new Date(startsAt.getTime() - 2 * 60 * MINUTE);
    const free = await s.signUpFreelancers(night, 2);
    await s.bringIn(night, free.slice(0, 1));
    const sheet = await s.sheet(night, before);
    const [hyjal, teamA] = byTitle(sheet, "Main group", "Team A");
    const pool = new Pool(sheet.people, await s.ghostKeys());
    // The brought-in Freelancer plays in Team A.
    const brought = sheet.people.find((p) => p.type === "FREE_LANCER" && p.state === "IN");
    if (brought) pool.reserve(brought.key);
    const hyjalSpots = pool.fill(hyjal!, { TANK: 2, HEALER: 5, DAMAGE: 13 });
    const teamASpots = [...pool.fill(teamA!, { TANK: 1, HEALER: 2, DAMAGE: brought ? 6 : 7 }), ...pool.subs(teamA!, 2)];
    if (brought) teamASpots.push(spot(teamA!, 2, 5, brought.key));
    await s.save(night, sheet, [...hyjalSpots, ...teamASpots], { finalOn: [hyjal!.id, teamA!.id] }, before);
    // Two called out before it began, who are in no raid, and one from Hyjal after the lock.
    await s.callOutKeys(night, pool.take(["DAMAGE", "HEALER"]), new Date(startsAt.getTime() - 3 * 60 * MINUTE));
    await s.callOutKeys(night, [hyjalSpots.find((x) => x.group === 3)!.key], new Date(startsAt.getTime() - 60 * MINUTE));
    return night;
  },

  async "optional-started"(s) {
    const startsAt = s.startedAgo(30);
    const night = await s.night("OFF_NIGHT", startsAt, RAIDS.slice(0, 2));
    const before = new Date(startsAt.getTime() - 2 * 60 * MINUTE);
    await s.signUpRaiders(night, 26);
    await s.signUpFreelancers(night, 4);
    const sheet = await s.sheet(night, before);
    const [hyjal, teamA] = byTitle(sheet, "Main group", "Team A");
    const pool = new Pool(sheet.people, await s.ghostKeys());
    const hyjalSpots = pool.fill(hyjal!, { TANK: 2, HEALER: 4, DAMAGE: 12 });
    const teamASpots = pool.fill(teamA!, { TANK: 1, HEALER: 2, DAMAGE: 5 });
    await s.save(night, sheet, [...hyjalSpots, ...teamASpots], { finalOn: [hyjal!.id, teamA!.id] }, before);
    return night;
  },
};

// ---------------------------------------------------------------- building blocks

type Sheet = Awaited<ReturnType<typeof lineupSheet>>;

/** The sheet's raids by their titles (two titled Barrows have no set order between them). */
const byTitle = (sheet: Sheet, ...titles: string[]): LineupRaid[] =>
  titles.map((t) => sheet.raids.find((r) => r.name === t) ?? sheet.raids.find((r) => r.name.startsWith(t))!);

const spot = (raid: LineupRaid, group: number, slot: number, key: string): SheetSpot => ({ raidId: raid.id, group, slot, key, spec: "MAIN" });

/** People not yet placed, taken by role in the sheet's order. */
class Pool {
  private left: LineupPerson[];
  /** Only ghosts (`ghostKeys`, their memberships): a real person on the team is never placed. */
  constructor(people: readonly LineupPerson[], ghostKeys: ReadonlySet<string>) {
    this.left = people.filter((p) => p.state === "IN" && p.type !== "FREE_LANCER" && ghostKeys.has(p.key));
  }

  reserve(key: string): void {
    this.left = this.left.filter((p) => p.key !== key);
  }

  private takeOne(role: SpecRole): string | undefined {
    const i = this.left.findIndex((p) => p.role === role);
    const at = i >= 0 ? i : this.left.findIndex(() => true);
    if (at < 0) return undefined;
    return this.left.splice(at, 1)[0]!.key;
  }

  take(roles: SpecRole[]): string[] {
    return roles.map((r) => this.takeOne(r)).filter((k): k is string => k !== undefined);
  }

  /** Fills a raid's groups in order, tanks first, then healers, then damage. */
  fill(raid: LineupRaid, counts: Record<SpecRole, number>): SheetSpot[] {
    const keys = [...this.take(Array(counts.TANK).fill("TANK")), ...this.take(Array(counts.HEALER).fill("HEALER")), ...this.take(Array(counts.DAMAGE).fill("DAMAGE"))];
    return keys.slice(0, raid.groups * 5).map((key, i) => spot(raid, Math.floor(i / 5) + 1, (i % 5) + 1, key));
  }

  subs(raid: LineupRaid, n: number): SheetSpot[] {
    if (!raid.subs) return [];
    return this.take(Array(n).fill("DAMAGE")).map((key, i) => spot(raid, SUB_GROUP, i + 1, key));
  }

  /** The same spots with the last one of this role given to someone not placed yet. */
  swapOne(spots: SheetSpot[], role: SpecRole): SheetSpot[] {
    const replacement = this.takeOne(role);
    if (!replacement) return spots;
    const last = spots.map((x, i) => [x, i] as const).filter(([x]) => x.group !== SUB_GROUP).at(-1);
    if (!last) return spots;
    return spots.map((x, i) => (i === last[1] ? { ...x, key: replacement } : x));
  }
}

class Builder {
  constructor(
    private directory: MemberDirectory,
    private actor: Actor,
    private guildId: string,
    private teamId: string,
    private timezone: string,
    private now: Date,
  ) {}

  /** Tomorrow at this local time, in the guild's timezone. */
  tomorrowAt(hour: number, minute: number): Date {
    return DateTime.fromJSDate(this.now).setZone(this.timezone).plus({ days: 1 }).set({ hour, minute, second: 0, millisecond: 0 }).toJSDate();
  }

  /** About this many minutes ago, on a quarter hour. */
  startedAgo(minutes: number): Date {
    const at = this.now.getTime() - minutes * MINUTE;
    return new Date(at - (at % (15 * MINUTE)));
  }

  /**
   * Makes a one-off night with the scenario's raids, at `startsAt` or the
   * first of the next few days at that time that's free (the team's own
   * nights stay as they are), audited as `scenario.night`. One that starts
   * before now is made as if added a day before it.
   */
  async night(kind: "MANDATORY" | "OFF_NIGHT", startsAt: Date, raids = RAIDS): Promise<ScenarioNight> {
    const past = startsAt.getTime() <= this.now.getTime();
    // A coming night moves a day at a time; one under way moves earlier by quarter hours, so it's still under way.
    for (let tries = 0; tries < 7; tries++) {
      const local = past
        ? DateTime.fromMillis(startsAt.getTime() - tries * 15 * MINUTE).setZone(this.timezone)
        : DateTime.fromJSDate(startsAt).setZone(this.timezone).plus({ days: tries });
      const at = local.toJSDate();
      const wanted = cleanNewNight({ kind, date: local.toISODate(), hour: local.hour, minute: local.minute, lengthMinutes: 180 });
      const addedAt = past ? new Date(at.getTime() - DAY) : this.now;
      try {
        return await withAudit(
          this.actor,
          (n: ScenarioNight & { raidIds: string[] }) => ({ action: "scenario.night", guildId: this.guildId, teamId: this.teamId, targetIds: [n.id, ...n.raidIds], change: { kind, started: past } }),
          async (tx) => {
            const team = await lockTeamForRaids(tx, this.teamId);
            const row = await makeNightInTx(tx, team, wanted, addedAt);
            const raidIds: string[] = [];
            for (const r of raids) {
              const raid = await tx.raid.create({ data: { guildId: team.guildId, teamId: team.id, raidNightId: row.id, instance: r.instance, size: instanceSize(r.instance), title: r.title, weekStart: row.weekStart } });
              raidIds.push(raid.id);
            }
            await numberLockouts(tx, team, [row.weekStart], this.now);
            return { id: row.id, kind: row.kind, startsAt: row.startsAt, raidIds };
          },
        ).then(({ id, kind: k, startsAt: s }) => ({ id, kind: k, startsAt: s }));
      } catch (err) {
        if (err instanceof RaidRefused && (err.code === "overlap" || err.code === "night_taken")) continue;
        throw err;
      }
    }
    throw new ScenarioBlocked();
  }

  /** The memberships of the guild's live ghosts. */
  async ghostKeys(): Promise<Set<string>> {
    const rows = await prisma.guildMember.findMany({ where: { guildId: this.guildId, person: { isTest: true, forgottenAt: null } }, select: { id: true } });
    return new Set(rows.map((r) => r.id));
  }

  sheet(night: ScenarioNight, at = this.now): Promise<Sheet> {
    return lineupSheet(this.directory, this.actor, { raidNightId: night.id }, at);
  }

  /** Saves the sheet with these spots; returns the new version. */
  async save(night: ScenarioNight, sheet: Pick<Sheet, "version" | "cards">, spots: SheetSpot[], extra: { finalOn?: string[]; publishRaids?: string[] } = {}, at = this.now): Promise<number> {
    const order = sheet.cards.flatMap((c) => c.raidIds);
    const saved = await saveLineup(this.directory, this.actor, { raidNightId: night.id, version: sheet.version, order, spots, ...extra }, at);
    return saved.version;
  }

  /** Ghost Raiders and Trials on the team, oldest place first. */
  private async places(): Promise<{ id: string; personId: string; memberId: string }[]> {
    const places = await prisma.teamMember.findMany({
      where: { teamId: this.teamId, endedAt: null, person: { isTest: true, forgottenAt: null } },
      orderBy: [{ addedAt: "asc" }, { id: "asc" }],
      select: { id: true, personId: true },
    });
    const members = await prisma.guildMember.findMany({ where: { guildId: this.guildId, personId: { in: places.map((p) => p.personId) } }, select: { id: true, personId: true } });
    const memberOf = new Map(members.map((m) => [m.personId, m.id]));
    return places.map((p) => ({ ...p, memberId: memberOf.get(p.personId)! }));
  }

  /** The last `n` of the team's ghosts call out (the ones least likely to be placed first). */
  async callOut(night: ScenarioNight, n: number): Promise<void> {
    const places = await this.places();
    for (const p of places.slice(-n)) await this.out(night, p.id);
  }

  /** These people (by membership) call out; `at` backdates the call-out on a night under way. */
  async callOutKeys(night: ScenarioNight, memberIds: string[], at?: Date): Promise<void> {
    const places = await this.places();
    for (const id of memberIds) {
      const place = places.find((p) => p.memberId === id);
      if (!place) throw new Error("A scenario call-out named someone who isn't a ghost on the team.");
      await this.out(night, place.id, at);
    }
  }

  private async out(night: ScenarioNight, teamMemberId: string, at?: Date): Promise<void> {
    await setAttendanceFor(this.directory, this.actor, { raidNightId: night.id, teamMemberId, out: true }).catch(ignoreNothing);
    // Made after the start (no door calls out before it in the past), so stamped
    // as the scenario says it happened. Ghosts' rows only, on a scenario night.
    if (at) await prisma.callOut.updateMany({ where: { raidNightId: night.id, teamMemberId, endedAt: null }, data: { createdAt: at } });
  }

  /** The first `n` of the team's ghosts sign up (an Optional night). */
  async signUpRaiders(night: ScenarioNight, n: number): Promise<void> {
    for (const p of (await this.places()).slice(0, n)) {
      await setSignUpFor(this.directory, this.actor, { raidNightId: night.id, teamMemberId: p.id, on: true }).catch(ignoreNothing);
    }
  }

  /** The guild's first `n` ghost Freelancers sign up; returns their memberships. */
  async signUpFreelancers(night: ScenarioNight, n: number): Promise<string[]> {
    const free = freelancerWhere(this.guildId);
    const members = await prisma.guildMember.findMany({
      where: { ...free, person: { ...free.person, isTest: true } },
      orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
      take: n,
      select: { id: true },
    });
    for (const m of members) await setSignUpFor(this.directory, this.actor, { raidNightId: night.id, memberId: m.id, on: true }).catch(ignoreNothing);
    return members.map((m) => m.id);
  }

  async bringIn(night: ScenarioNight, memberIds: string[]): Promise<void> {
    for (const memberId of memberIds) await setBroughtIn(this.directory, this.actor, { raidNightId: night.id, memberId, in: true }).catch(ignoreNothing);
  }
}

function ignoreNothing(err: unknown): void {
  if (!(err instanceof NothingToChange)) throw err;
}
