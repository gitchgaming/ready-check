import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { featureOn } from "./features.js";
import { readLockouts } from "./lockoutRaids.js";
import { countedAt, freelancerCheck, whosIn } from "./nightRoster.js";
import { asUuid, endsAt } from "./raidNights.js";

// What a team's schedule post shows (piece 5): the next night, the ones
// after it, each one's raids with how far they are, and what this lockout
// has cleared. The bot draws it (lib/schedulePosts.ts); no names are read.

/** The longest a night runs, so ones that started and haven't ended are read too. */
const LONGEST_NIGHT_MS = 720 * 60_000;
/** How many nights Coming Up lists after Next Up. */
export const COMING_UP_MAX = 6;
/** The Discord post's Coming up: Mandatory nights after Next up. */
export const POST_RAID_NIGHTS_MAX = 4;
/** The Discord post's Optional nights after Next up. */
export const POST_OFF_NIGHTS_MAX = 2;

export interface PostRaid {
  instance: string;
  size: number;
  title: string | null;
  number: number | null;
  /** Not run on this night: cancelled, or closed before it. */
  cancelled: boolean;
  /** The earlier night it was moved from. */
  movedFrom: Date | null;
  /** Bosses down so far this lockout; null before its first result. */
  down: number | null;
  bosses: number | null;
}

export interface PostNight {
  id: string;
  startsAt: Date;
  /** When it ends: a night stays Next Up until then, so tonight's raid shows while it runs. */
  endsAt: Date;
  weekly: boolean;
  kind: "MANDATORY" | "OFF_NIGHT";
  /** Where an officer first moved it from (a raid night's post says "Moved from" its weekday). */
  movedFrom: Date | null;
  cancelled: boolean;
  raids: PostRaid[];
  /** Raiders and Trials (counted as in the state's totals) who called out of this night. */
  raidersOut: number;
  trialsOut: number;
  /** Who signed up for an Optional night (counted as in the state's totals). */
  signedUp: number;
  /** Who they are, for the post's names: the team's own by place, Freelancers by person id. */
  upIds: string[];
  upFreelancers: string[];
  /** Person ids: the Freelancers brought in from the bench of a Mandatory night, who count as in, and those still on it (freelancerPeople names them). */
  broughtIn: string[];
  bench: string[];
  /** The places that called out (counted ones), for the post's Called out list. */
  outIds: string[];
}

export interface SchedulePostState {
  teamId: string;
  teamName: string;
  guildId: string;
  guildName: string;
  timezone: string;
  serverId: string;
  channelId: string | null;
  messageId: string | null;
  /** The team's Raiders and Trials today. */
  raiders: number;
  trials: number;
  next: PostNight | undefined;
  /** Next up is its lockout's last night, of several. */
  lastBeforeReset: boolean;
  /** Raids of Next up's lockout cleared on another night. */
  cleared: Pick<PostRaid, "instance" | "size" | "title" | "number">[];
  coming: PostNight[];
  /** The Discord post's Coming up: the Mandatory nights after Next up (POST_RAID_NIGHTS_MAX). */
  raidNights: PostNight[];
  /** The Discord post's Optional nights after Next up (POST_OFF_NIGHTS_MAX). */
  offNights: PostNight[];
  /** Whether this guild's raiders can sign in to the site (the deployment's switch and the guild's own setting), so the post links there. */
  raidersSignIn: boolean;
}

/**
 * A team's schedule post as it stands now, for the bot to draw (system job
 * schedule.post: it reads one team, never people's names). Undefined for a
 * team that's gone or removed. Raiders and Trials count only live, approved,
 * unforgotten people with an active place; on a night that has started, those
 * who were on the team then.
 */
export async function schedulePostState(teamId: string, now = new Date()): Promise<SchedulePostState | undefined> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, include: { guild: true } });
  if (!team || team.removedAt) return undefined;
  const [placed, nights, then] = await Promise.all([
    prisma.teamMember.findMany({
      where: { teamId, type: { in: ["RAIDER", "TRIAL"] } },
      select: { id: true, personId: true, type: true, endedAt: true, person: { select: { forgottenAt: true, guildMembers: { where: { guildId: team.guildId, status: "APPROVED" }, select: { id: true } } } } },
    }),
    prisma.raidNight.findMany({
      where: { teamId, removedAt: null, startsAt: { gt: new Date(now.getTime() - LONGEST_NIGHT_MS) } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 60,
      include: {
        callOuts: { where: { endedAt: null }, select: { teamMemberId: true } },
        signUps: { where: { endedAt: null }, select: { personId: true, broughtInAt: true } },
      },
    }),
    countedAt(teamId),
  ]);
  const typeOf = new Map(placed.map((p) => [p.id, p.type]));
  const today = new Map(placed.filter((p) => !p.endedAt && !p.person.forgottenAt && p.person.guildMembers.length > 0).map((p) => [p.id, p.personId]));
  const count = (ids: Iterable<string>, type: string) => [...ids].filter((id) => typeOf.get(id) === type).length;
  const live = nights.filter((n) => endsAt(n) > now);
  const lockouts = await readLockouts(teamId, team.guild, [...new Set(live.map((n) => n.weekStart.getTime()))].map((t) => new Date(t)), now);
  const free = await freelancerCheck(prisma, team.guildId, live.flatMap((n) => n.signUps.map((u) => u.personId)));
  const shaped = live
    .map((n): PostNight => {
      const counted = n.startsAt <= now ? then(n.startsAt) : today;
      const who = whosIn(n, counted, (id) => free(id, n.startsAt <= now ? n.startsAt : undefined));
      return {
        id: n.id,
        startsAt: n.startsAt,
        endsAt: endsAt(n),
        weekly: n.teamNightId !== null,
        kind: n.kind,
        movedFrom: n.movedFrom,
        cancelled: n.cancelledAt !== null,
        raids: lockouts.on(n).map((r) => ({ instance: r.instance, size: r.size, title: r.title, number: r.number, cancelled: r.cancelled, movedFrom: r.movedFrom, down: r.down ?? r.before, bosses: r.bosses })),
        raidersOut: count(who.out, "RAIDER"),
        trialsOut: count(who.out, "TRIAL"),
        signedUp: who.signedUp.length + who.freelancers.length,
        upIds: who.signedUp,
        upFreelancers: who.freelancers,
        broughtIn: who.broughtIn,
        bench: who.bench,
        outIds: who.out,
      };
    })
    // An Optional night left with nothing on it isn't worth a place.
    .filter((n) => n.kind === "MANDATORY" || n.cancelled || nightExpectsPeople(n))
    // A night cancelled for another at the same time comes after it.
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || Number(a.cancelled) - Number(b.cancelled));
  const next = shaped[0];
  const later = shaped.slice(1);
  const week = next && live.find((n) => n.id === next.id)!.weekStart;
  const ofWeek = week ? await prisma.raidNight.findMany({ where: { teamId, weekStart: week, removedAt: null, cancelledAt: null }, select: { id: true }, orderBy: [{ startsAt: "asc" }, { id: "asc" }] }) : [];
  const onNext = new Set(next ? lockouts.on(live.find((n) => n.id === next.id)!).map((r) => r.id) : []);
  return {
    teamId,
    teamName: team.name,
    guildId: team.guildId,
    guildName: team.guild.name,
    timezone: team.guild.timezone,
    serverId: team.guild.serverId,
    channelId: team.channelId,
    messageId: team.messageId,
    raiders: count(today.keys(), "RAIDER"),
    trials: count(today.keys(), "TRIAL"),
    next,
    lastBeforeReset: ofWeek.length > 1 && ofWeek.at(-1)!.id === next?.id,
    cleared: week ? lockouts.inWeek(week).filter((r) => r.state === "CLEARED" && !onNext.has(r.id)) : [],
    coming: later.slice(0, COMING_UP_MAX),
    raidNights: later.filter((n) => n.kind === "MANDATORY").slice(0, POST_RAID_NIGHTS_MAX),
    offNights: later.filter((n) => n.kind === "OFF_NIGHT").slice(0, POST_OFF_NIGHTS_MAX),
    raidersSignIn: featureOn("raidersOnSite") && team.guild.raidersSignIn,
  };
}

/** Whether a night expects anyone: it isn't cancelled and holds a raid that isn't. A night with no raids expects nobody. */
export const nightExpectsPeople = (n: PostNight): boolean => !n.cancelled && n.raids.some((r) => !r.cancelled);

/** A team's schedule as the post shows it, plus the viewer's own call-outs (night.view). */
export async function viewSchedule(
  directory: MemberDirectory,
  actor: Actor,
  input: { teamId: unknown },
): Promise<{ state: SchedulePostState; timezone: string; myOut: Set<string>; onTeam: boolean } | undefined> {
  const teamId = asUuid(input.teamId);
  await authorize(directory, actor, "night.view", { teamId });
  const state = await schedulePostState(teamId);
  if (!state) return undefined;
  const person = actor.kind === "person" ? actor.person : undefined;
  const place = person ? await prisma.teamMember.findFirst({ where: { teamId, personId: person.id, endedAt: null, type: { in: ["RAIDER", "TRIAL"] } } }) : null;
  const ids = [state.next, ...state.coming].filter((n) => n !== undefined).map((n) => n.id);
  const mine = place ? await prisma.callOut.findMany({ where: { teamMemberId: place.id, raidNightId: { in: ids }, endedAt: null }, select: { raidNightId: true } }) : [];
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, include: { guild: { select: { timezone: true } } } });
  return { state, timezone: team.guild.timezone, myOut: new Set(mine.map((m) => m.raidNightId)), onTeam: place !== null };
}
