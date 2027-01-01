import { fetchApiOrMissing, type ClosedReason } from "../session.js";
import { noteOwnChange } from "../live.js";

// The lineup builder's calls and shapes (core's lineups.ts), out of the .tsx.
// Dates arrive as ISO strings.

export type SpecRole = "TANK" | "HEALER" | "DAMAGE";
export type SpotSpec = "MAIN" | "OFF";
export type PersonState = "IN" | "OUT" | "GONE" | "FORGOTTEN";
export type LineupState = "NEW" | "DRAFT" | "PUBLISHED" | "PUBLISHED_DRAFT";
export type RaidPublishState = "NONE" | "PUBLISHED" | "CHANGED";
export type RaidStamp = { at: string; by: string | null };

/** subs: whether it takes subs (more than one boss). */
export type LineupRaid = { id: string; instance: string; size: number; subs: boolean; name: string; label: string; groups: number };
export type LineupCard = { key: string; instance: string; name: string; short: string; raidIds: string[] };

export type LineupPerson = {
  key: string;
  name: string | null;
  wowClass: string | null;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  lead: "GUILD_LEADER" | "OFFICER" | null;
  role: SpecRole;
  spec: string | null;
  offRole: SpecRole | null;
  offSpec: string | null;
  state: PersonState;
  outAt: string | null;
  mark: "NO_SHOW" | "EXCUSED" | null;
  attendance: { satOut: number | null; satOutLast: string | null; noShows: number; noShowLast: string | null; calledOut: number; held: number };
  /** The raids they're saved to this lockout: they can't go in another copy of one (who's already saved). */
  saved: SavedTo[];
};
/** A raid someone is saved to this lockout, and the night whose Who was in saved them. */
export type SavedTo = { raidId: string; raidNightId: string; instance: string; raidName: string };

/** group 0 is a sub (the raid's Subs), whose slot is their place in the list. */
export type Spot = { raidId: string; group: number; slot: number; key: string; spec: SpotSpec };

/** A sub's group, and the most subs a raid holds (core's SUB_GROUP and SUBS_MAX). */
export const SUB_GROUP = 0;
export const SUBS_MAX = 10;
export const isSub = (s: { group: number }): boolean => s.group === SUB_GROUP;

export type SheetData = {
  night: { id: string; startsAt: string; lengthMinutes: number; kind: "MANDATORY" | "OFF_NIGHT"; cancelled: boolean; started: boolean };
  /** Each raid with saves this lockout: characters saved to it, and how many of them aren't in tonight. */
  raidSaved: Record<string, { saved: number; out: number }>;
  guildId: string;
  teamId: string;
  teamName: string;
  timezone: string;
  raids: LineupRaid[];
  cards: LineupCard[];
  people: LineupPerson[];
  spots: Spot[];
  carried: string[];
  version: number;
  state: LineupState;
  savedAt: string | null;
  savedBy: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  raidStatus: Record<string, RaidPublishState>;
  raidPublished: Record<string, RaidStamp>;
  /** The raids locked in (core's "final"), in the night's order. */
  final: string[];
  finalBy: Record<string, RaidStamp>;
  postAt: string;
  /** Where each raid's Discord post stands (the Discord post's own answer); null where there's none to say. */
  discord?: { blocker: string | null; raids: { raidId: string; state: "draft" | "waiting" | "due" | "up"; final: boolean; early: boolean }[] } | null;
  raidersSee: boolean;
  waiting: number;
};

export type PublishedSpot = {
  group: number;
  slot: number;
  person: { name: string | null; wowClass: string | null; type: LineupPerson["type"]; lead: LineupPerson["lead"]; role: SpecRole; spec: string | null; offRole: SpecRole | null; offSpec: string | null; spec_: SpotSpec; me: boolean } | null;
};

export type PublishedData = {
  night: { id: string; startsAt: string; lengthMinutes: number; kind: "MANDATORY" | "OFF_NIGHT"; cancelled: boolean };
  timezone: string;
  teamName: string;
  teamId: string;
  guildId: string;
  raid: LineupRaid;
  card: { name: string; raids: number };
  supply: { tanks: number; healers: number; damage: number; canTank: number; canHeal: number };
  spots: PublishedSpot[];
  subs: PublishedSpot[];
  publishedAt: string;
  publishedBy: string | null;
};

export type NightLineupSummary = {
  publishedRaidIds: string[];
  state: LineupState | null;
  toFill: number | null;
  unpublished: string[] | null;
  mine: { card: string; raidId: string | null; raid: string | null; group: number | null; os: string | null; state: "placed" | "sub" | "not_placed" | "no_lineup" }[] | null;
};

/** Reads the sheet again (live updates), its data when it answered. */
export type Refetch = () => Promise<SheetData | undefined>;

export const getSheet = (nightId: string) => fetchApiOrMissing<SheetData>(`/api/raid-nights/${nightId}/lineup`);
export const getPublished = (nightId: string, raidId: string) => fetchApiOrMissing<PublishedData>(`/api/raid-nights/${nightId}/raids/${raidId}/lineup`);

export type SaveResult = { version: number; state: LineupState; savedAt: string; publishedAt: string | null; published: string[]; raidStatus: Record<string, RaidPublishState>; final: string[] };
export type SaveAnswer =
  | { status: "ok"; data: SaveResult }
  | { status: "refused"; code: string; names?: string[]; raidIds?: string[]; savedBy?: string | null; savedAt?: string | null; version?: number; savedTo?: SavedTo[] }
  | { status: "signedOut" }
  | { status: "closed"; reason: ClosedReason }
  | { status: "busy" }
  | { status: "unreachable" };

/** What a save does besides saving the draft: Publish night, publishing raids by name, locking in and unlocking. */
export type SaveMode = { publish?: boolean; publishRaids?: string[]; finalOn?: string[]; finalOff?: string[] };

/** Save draft, Publish night, one raid's Publish, Lock in or Unlock: the refusal keeps core's detail (who's in the way, who saved). */
export async function saveSheet(nightId: string, guildId: string, body: { version: number; order: string[]; spots: Spot[] } & SaveMode): Promise<SaveAnswer> {
  return sendSheet(`/api/raid-nights/${nightId}/lineup`, "PUT", guildId, body);
}

/** Undo a lock-in, for a few minutes after it: raiders see what they saw before, and the raid is unlocked (UX). */
export async function undoLockSheet(nightId: string, guildId: string, body: { version: number; raidId: string }): Promise<SaveAnswer> {
  return sendSheet(`/api/raid-nights/${nightId}/lineup/undo-lock`, "POST", guildId, body);
}

async function sendSheet(url: string, method: "PUT" | "POST", guildId: string, body: unknown): Promise<SaveAnswer> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: "unreachable" };
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) return { status: "signedOut" };
  if (res.status === 403) return { status: "closed", reason: (json.reason as ClosedReason | undefined) ?? "not_allowed" };
  if (res.status === 429) return { status: "busy" };
  if (res.ok) {
    noteOwnChange(guildId);
    return { status: "ok", data: json as SaveResult };
  }
  if (typeof json.error === "string") {
    return {
      status: "refused",
      code: json.error,
      ...(Array.isArray(json.names) ? { names: json.names.map(String) } : {}),
      ...(Array.isArray(json.raidIds) ? { raidIds: json.raidIds.map(String) } : {}),
      ...("savedBy" in json ? { savedBy: (json.savedBy as string | null) ?? null } : {}),
      ...("savedAt" in json ? { savedAt: (json.savedAt as string | null) ?? null } : {}),
      ...(typeof json.version === "number" ? { version: json.version } : {}),
    };
  }
  return { status: "unreachable" };
}

/** Post to Discord now: one published raid, or the night's locked-in raids. */
export async function postNow(nightId: string, raidId?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/raid-nights/${nightId}/lineup/post-now`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(raidId ? { raidId } : {}),
    });
    // Kept while an earlier night is up: it goes up once that night's posts come down.
    if (res.ok) return ((await res.json().catch(() => ({}))) as { blocker?: unknown }).blocker === "other_night_up" ? { ok: false, error: "other_night_up" } : { ok: true };
    const json = (await res.json().catch(() => ({}))) as { error?: unknown };
    return { ok: false, error: typeof json.error === "string" ? json.error : "other" };
  } catch {
    return { ok: false, error: "other" };
  }
}
