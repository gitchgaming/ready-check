import type { NightLineupSummary } from "../lineup/api.js";
import { fetchApiOrMissing, sendApi, type ApiResult, type ChangeResult } from "../session.js";

// The Schedule and Night pages' calls and shapes, out of the .tsx so their
// generics never read as words on the page. Dates arrive as ISO strings.

export type NightKind = "MANDATORY" | "OFF_NIGHT";
export type SpecRole = "TANK" | "HEALER" | "DAMAGE";

export type NamedRaid = { id: string; instance: string; name: string; kind: string; size: number; title: string | null };
/** What's true of a raid wherever it's seen from (core's lockoutRaids.ts says what each means). */
export type LiveRaid = NamedRaid & {
  weekly: boolean;
  bosses: number | null;
  /** Where it is now; null is No night yet. */
  now: { nightId: string; startsAt: string } | null;
  movedFrom: string | null;
  controls: "OPEN" | "CLOSED" | "CANCELLED" | null;
  backTo: string | null;
  removable: boolean;
};
export type RaidResult = "CLEARED" | "NOT_FINISHED" | "NO_KILLS" | "NOT_FILLED_IN";
/** A raid on one of its nights. */
export type PageRaid = LiveRaid & { cancelled: boolean; closed: boolean; here: boolean; before: number | null; down: number | null; result: RaidResult | null };
/** A raid across its lockout. */
export type LockoutRaid = LiveRaid & { usual: number | null; down: number | null; state: RaidResult | "NOT_STARTED" | "CLOSED" | "CANCELLED" };
/** A lockout's night, as Move lists it. */
export type MoveNight = { id: string; kind: NightKind; startsAt: string; cancelled: boolean; started: boolean; ended: boolean; raids: number };

export type PageNight = {
  id: string;
  kind: NightKind;
  startsAt: string;
  endsAt: string;
  lengthMinutes: number;
  movedFrom: string | null;
  weekly: boolean;
  cancelled: boolean;
  started: boolean;
  ended: boolean;
  raids: PageRaid[];
  counts: { in: number; out: number; bench: number; signedUp: number };
  /** Officers only, once a Mandatory night has started. */
  noShows?: number;
  /** `freelancer`: they sign up for either kind; `broughtIn`: an officer took them off a Mandatory night's bench. */
  mine: { out: boolean; signedUp: boolean; freelancer: boolean; broughtIn: boolean } | null;
};

export type ScheduleData = {
  teamId: string;
  teamName: string;
  timezone: string;
  reset: { weekday: number; hour: number; minute: number; timezone: string };
  can: { manage: boolean; removeOffNight: boolean };
  onTeam: boolean;
  instances: { code: string; name: string; size: number }[];
  weekly: { id: string; weekday: number; hour: number; minute: number; lengthMinutes: number; raids: NamedRaid[] }[];
  weeks: ScheduleWeek[];
};
export type ScheduleWeek = { weekStart: string; nights: PageNight[]; raids: LockoutRaid[] };

/** Whether a lockout has ended: seven days on from its start. */
export const lockoutGone = (weekStart: string) => new Date(weekStart).getTime() + 7 * 86_400_000 <= Date.now();

export type NightPerson = {
  /** Their place; null for a Freelancer, whom `memberId` (their membership) names instead. */
  teamMemberId: string | null;
  memberId: string | null;
  name: string | null;
  wowClass: string | null;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  /** A Freelancer brought in to a Mandatory night; false on its bench. */
  broughtIn: boolean;
  lead: "GUILD_LEADER" | "OFFICER" | null;
  role: SpecRole;
  spec: string | null;
  offRole: SpecRole | null;
  offSpec: string | null;
  out: boolean;
  outAt: string | null;
  outByMe: boolean;
  signedUp: boolean;
  signedUpAt: string | null;
  me: boolean;
  /** They've left the team since this night. */
  left: boolean;
  /** Their place then has ended, so its answer can't change. */
  placeEnded: boolean;
};

export type NightData = {
  night: PageNight;
  guildId: string;
  teamId: string;
  teamName: string;
  timezone: string;
  weekStart: string;
  weekDays: string[];
  nights: MoveNight[];
  people: NightPerson[];
  /** You, when you're a Freelancer who hasn't signed up for a Mandatory night (so you're not in `people`). */
  notUp: { name: string | null; wowClass: string | null } | null;
  can: { manage: boolean; attendance: boolean; removeOffNight: boolean };
  /** Once a night has started: attendance marks, by `rowKey`. The guild sees them; only officers set them. */
  marks?: Record<string, "NO_SHOW" | "EXCUSED">;
  instances: { code: string; name: string; size: number }[];
  /** The night's lineup: officers get the draft's state; everyone what's published and their own place in it. */
  lineup: NightLineupSummary | null;
};

export type Mark = "THERE" | "NO_SHOW" | "EXCUSED";
export type Refresh = () => Promise<void>;
/** What a row is known by: a place, or a Freelancer's membership. */
export const rowKey = (p: Pick<NightPerson, "teamMemberId" | "memberId">): string => p.teamMemberId ?? p.memberId ?? "";
export const markCall = (nightId: string, p: NightPerson, mark: Mark): Promise<Sent> =>
  sendApi("PUT", p.teamMemberId ? `/api/raid-nights/${nightId}/marks/${p.teamMemberId}` : `/api/raid-nights/${nightId}/members/${p.memberId}/mark`, { mark });

export type Missing = ApiResult<never> | { status: "notFound" };
export const getSchedule = (teamId: string) => fetchApiOrMissing<ScheduleData>(`/api/teams/${teamId}/schedule`);
export type PastLockouts = { weeks: ScheduleWeek[]; older: number };
/** The lockouts before this one, newest first, from before `before`. */
export const getPast = (teamId: string, before?: string) => fetchApiOrMissing<PastLockouts>(`/api/teams/${teamId}/past${before ? `?before=${encodeURIComponent(before)}` : ""}`);
export const getNight = (nightId: string) => fetchApiOrMissing<NightData>(`/api/raid-nights/${nightId}`);

export type NewRaid = { kind: NightKind; date: string; hour: number; minute: number; lengthMinutes: number; instance: string; title?: string };
export type Sent = ChangeResult<unknown>;
/** Says how a change went (a toast), then refetches. */
/** What an Undo calls: the change that puts it back. */
export type UndoCall = () => Promise<Sent>;
/** brief: the small message that hides by itself after 3 s. */
export type Settle = (sent: Sent, done: string, undo?: UndoCall, brief?: boolean) => Promise<void>;

/** A weekly raid's usual night, from the next lockout on. */
export const moveWeeklyRaidCall = (raidId: string, toTeamNightId: string): Promise<Sent> => sendApi("POST", `/api/raids/${raidId}/move`, { toTeamNightId });
export const addRaidCall = (teamId: string, raid: NewRaid): Promise<Sent> => sendApi("POST", `/api/teams/${teamId}/raids`, raid);
export type NightWhen = { date: string; hour: number; minute: number; lengthMinutes: number; kind: NightKind };
export const moveNightCall = (nightId: string, to: NightWhen): Promise<Sent> =>
  sendApi("PATCH", `/api/raid-nights/${nightId}`, to);
export const nightStateCall = (nightId: string, action: "cancel" | "restore"): Promise<Sent> => sendApi("POST", `/api/raid-nights/${nightId}/${action}`);
export const removeNightCall = (nightId: string): Promise<Sent> => sendApi("DELETE", `/api/raid-nights/${nightId}`);
export const raidStateCall = (raidId: string, action: "close" | "reopen" | "restore"): Promise<Sent> => sendApi("POST", `/api/dated-raids/${raidId}/${action}`);
export const resultCall = (raidId: string, raidNightId: string, bossesDown: number | null): Promise<Sent> => sendApi("PUT", `/api/dated-raids/${raidId}/result`, { raidNightId, bossesDown });
/** Who was in a raid on one of its nights (core's raidSaves.ts). */
export type WhoPerson = { key: string; name: string | null; wowClass: string | null; spec: string | null; from: "LINEUP" | "SUB" | "ADDED" | "TEAM"; in: boolean; usual: boolean; away: "CALLED_OUT" | "NO_SHOW" | "EXCUSED" | "NOT_IN" | null; savedTo: string | null };
export type WhoWasIn = { raidId: string; raidNightId: string; name: string; size: number; kill: boolean; edited: boolean; people: WhoPerson[]; others: WhoPerson[] };
export const getWho = (raidId: string, raidNightId: string) => fetchApiOrMissing<WhoWasIn>(`/api/dated-raids/${raidId}/who?night=${raidNightId}`);
export const whoCall = (raidId: string, raidNightId: string, keys: string[] | null): Promise<ChangeResult<WhoWasIn>> => sendApi("PUT", `/api/dated-raids/${raidId}/who`, { raidNightId, keys });
export const moveRaidCall = (raidId: string, to: { toNightId: string } | { newNight: NightWhen }): Promise<Sent> => sendApi("POST", `/api/dated-raids/${raidId}/move`, to);
export const removeRaidCall = (raidId: string): Promise<Sent> => sendApi("DELETE", `/api/dated-raids/${raidId}`);
export const mineCall = (nightId: string, state: { out: boolean } | { signedUp: boolean }): Promise<Sent> => sendApi("PUT", `/api/raid-nights/${nightId}/me`, state);
/** An officer's change for someone. A Freelancer on a Mandatory night is brought in, or sent back to the bench, instead of called out. */
export const personCall = (nightId: string, p: NightPerson, state: { out: boolean } | { signedUp: boolean }): Promise<Sent> =>
  p.teamMemberId
    ? sendApi("PUT", `/api/raid-nights/${nightId}/people/${p.teamMemberId}`, state)
    : sendApi("PUT", `/api/raid-nights/${nightId}/members/${p.memberId}`, "out" in state ? { in: !state.out } : state);
export const updateWeeklyCall = (teamNightId: string, change: { hour?: number; minute?: number; lengthMinutes?: number }): Promise<Sent> =>
  sendApi("PATCH", `/api/nights/${teamNightId}`, change);

// ---------------------------------------------------------------- times, always in the guild's zone with its name

const parts = (iso: string | Date, zone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }).formatToParts(typeof iso === "string" ? new Date(iso) : iso);

/** The zone's generic short name, like CT, or an offset where there's none. */
export function zoneName(zone: string, style: "shortGeneric" | "longGeneric" = "shortGeneric"): string {
  try {
    return parts(new Date(), zone, { timeZoneName: style }).find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

function clockParts(iso: string, zone: string): { time: string; half: string } {
  const p = parts(iso, zone, { hour: "numeric", minute: "2-digit", hour12: true });
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { time: `${get("hour")}:${get("minute")}`, half: get("dayPeriod").toUpperCase() };
}

/** "8:00 PM". */
export function clockOf(iso: string, zone: string): string {
  const c = clockParts(iso, zone);
  return `${c.time} ${c.half}`;
}

/** "8:00–11:00 PM", or "10:00 PM–1:00 AM" across a half of the day. */
export function rangeOf(startIso: string, endIso: string, zone: string): string {
  const a = clockParts(startIso, zone);
  const b = clockParts(endIso, zone);
  return a.half === b.half ? `${a.time}–${b.time} ${b.half}` : `${a.time} ${a.half}–${b.time} ${b.half}`;
}

/** "Wednesday, Dec 30". */
export function dayOf(iso: string, zone: string, weekday: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday, month: "short", day: "numeric" }).format(new Date(iso));
}

/** "Wednesday", or "Wed" in small supporting text (owner, 2026-12-31). */
export function weekdayOf(iso: string, zone: string, weekday: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday }).format(new Date(iso));
}

/** "Dec 29". */
export function shortDate(iso: string, zone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric" }).format(new Date(iso));
}

/** The local date (yyyy-MM-dd) of a moment in the zone. */
export function localDate(iso: string, zone: string): string {
  const p = parts(iso, zone, { year: "numeric", month: "2-digit", day: "2-digit" });
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The local hour and minute of a moment in the zone. */
export function localTime(iso: string, zone: string): { hour: number; minute: number } {
  const p = parts(iso, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value ?? "0");
  return { hour: get("hour") % 24, minute: get("minute") };
}

/** A yyyy-MM-dd date as "Thursday, Dec 31" (noon UTC, so no zone moves the day). */
export function dateLabel(date: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));
}

/** "8:00 PM" for a local time. */
export function clockAt(hour: number, minute: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** The half-hour start times of a day. */
export const START_TIMES = Array.from({ length: 48 }, (_, i) => ({ hour: Math.floor(i / 2), minute: (i % 2) * 30 }));
/** Lengths offered: 1 to 6 hours in half hours (the spec), 3 hours to start. */
export const LENGTHS = Array.from({ length: 11 }, (_, i) => 60 + i * 30);
export const LENGTH_DEFAULT = 180;

/** Today's date in the zone, and the next 120 days, for Add raid's date. */
export function comingDates(zone: string, days = 120): string[] {
  const today = localDate(new Date().toISOString(), zone);
  const base = new Date(`${today}T12:00:00Z`).getTime();
  return Array.from({ length: days }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

/** The end of a local start plus a length, as a clock ("11:00 PM"). */
export function endClock(hour: number, minute: number, lengthMinutes: number): string {
  const total = (hour * 60 + minute + lengthMinutes) % (24 * 60);
  return clockAt(Math.floor(total / 60), total % 60);
}

/** "8:00–11:00 PM" for a local start and a length, or "10:00 PM–1:00 AM" across a half of the day. */
export function rangeAt(hour: number, minute: number, lengthMinutes: number): string {
  const end = (hour * 60 + minute + lengthMinutes) % 1440;
  const [a, b] = [clockAt(hour, minute), clockAt(Math.floor(end / 60), end % 60)];
  const [aTime, aHalf] = a.split(" ") as [string, string];
  const [bTime, bHalf] = b.split(" ") as [string, string];
  return aHalf === bHalf ? `${aTime}–${bTime} ${bHalf}` : `${a}–${b}`;
}

/** What a result says when it was refused: the refusal's code, or a status. */
export function refusedCode(result: Sent): string | undefined {
  if (result.status === "ok") return undefined;
  if (result.status === "conflict" || result.status === "invalid") return result.code ?? "bad_input";
  if (result.status === "notFound") return "not_found";
  return result.status;
}

/** "in a day", "in 3 hours", from now. */
export function fromNow(iso: string): string {
  const minutes = (new Date(iso).getTime() - Date.now()) / 60_000;
  const words = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  if (Math.abs(minutes) < 60) return words.format(Math.round(minutes), "minute");
  if (Math.abs(minutes) < 24 * 60) return words.format(Math.round(minutes / 60), "hour");
  return words.format(Math.round(minutes / (24 * 60)), "day");
}

/** A started night's Who was in, every raid at once (core's nightWho.ts). */
export type NightWhoRaid = {
  raidId: string;
  name: string;
  instance: string;
  size: number;
  kill: boolean;
  edited: boolean;
  lineup: boolean;
  shown: boolean;
  /** By guild membership, in the list's order. */
  in: string[];
  /** Officers only. */
  subs: string[];
};
export type NightWhoPerson = {
  key: string;
  teamMemberId: string | null;
  name: string | null;
  wowClass: string | null;
  spec: string | null;
  /** Officers only. */
  excusable?: boolean;
  saves?: { raidId: string; raidName: string; instance: string }[];
};
export type NightWho = { raidNightId: string; started: boolean; canChange: boolean; raids: NightWhoRaid[]; people: Record<string, NightWhoPerson> };
export const getNightWho = (nightId: string) => fetchApiOrMissing<NightWho>(`/api/raid-nights/${nightId}/who`);
export const nightWhoCall = (nightId: string, key: string, from: string | null, to: string | null): Promise<ChangeResult<NightWho>> =>
  sendApi("PUT", `/api/raid-nights/${nightId}/who/${key}`, { from, to });
export const fillRaidCall = (nightId: string, raidId: string): Promise<ChangeResult<NightWho>> => sendApi("POST", `/api/raid-nights/${nightId}/raids/${raidId}/fill`);
