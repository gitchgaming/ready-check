import type { PageNight } from "./schedule/api.js";
import { guildOfPath, noteOwnChange } from "./live.js";

export type Person = { id: string; displayName: string };
/** E6.1: the pages the menu offers this person, as the server works them out. */
export type MenuPage = "home" | "schedule" | "roster" | "requests" | "setup" | "me";
export type ClosedReason = "not_open" | "starting" | "not_allowed";
/** Why it's closed to them (about themselves only), for the words: see the closed page in text.ts. */
export type ClosedWhy = "raiders_off" | "waiting" | "not_member" | "no_server";
/** The plan's switches, as the server was started with them (all off until it says). */
export type Features = { multipleGuilds: boolean; multipleTeams: boolean; alts: boolean; raidersOnSite: boolean };

let shown: Features = { multipleGuilds: false, multipleTeams: false, alts: false, raidersOnSite: false };
/** The switches from the last session answer: pages hide what's switched off. */
export const siteFeatures = (): Features => shown;

/** The setup banner's guild and next required wizard step (null guild: the owner's server has none yet). */
export type SetupStep = "guild" | "roles" | "team" | "joins" | "posts" | "nights" | "raids";
export type SetupNext = { guildId: string | null; next: SetupStep };

/** View as (staging only): who a guild leader is seeing the site as, for the amber bar. */
export type Viewing = { personId: string; name: string; wowClass: string | null; rank: "OFFICER" | "RAIDER" | "TRIAL" | "FREELANCER" | "PENDING" | "VISITOR"; team: string | null; guildName: string };
export type ViewAsState = { viewing: Viewing | null; canViewAs: boolean; me: Person };

export type SessionState =
  | { status: "loading" }
  | { status: "signedOut"; ended: boolean }
  | { status: "unreachable" }
  | { status: "busy"; retryAfter: number }
  | { status: "open"; person: Person; pages: MenuPage[]; waiting: number; pill: string | null; setup: SetupNext | null; viewAs: ViewAsState }
  | { status: "closed"; person: Person; reason: ClosedReason; inAllowedServer: boolean; why?: ClosedWhy; viewAs: ViewAsState };

/** Seconds from a 429's Retry-After, at least 1 and at most 5 minutes. */
export function retryAfterSeconds(res: Response): number {
  const n = Number(res.headers.get("Retry-After"));
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.ceil(n), 300) : 30;
}

export async function getJson(path: string): Promise<Response | null> {
  try {
    return await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } });
  } catch {
    return null;
  }
}

/** Who's signed in and whether the site is open to them (the cookie itself is never readable by scripts). */
export async function fetchSession(): Promise<SessionState> {
  const res = await getJson("/api/session");
  if (!res) return { status: "unreachable" };
  if (res.status === 429) return { status: "busy", retryAfter: retryAfterSeconds(res) };
  if (!res.ok) return { status: "unreachable" };
  const body = (await res.json()) as {
    signedIn: boolean;
    ended?: boolean;
    person?: Person;
    access?: "open" | "closed";
    reason?: ClosedReason;
    inAllowedServer?: boolean;
    pages?: MenuPage[];
    waiting?: number;
    pill?: string | null;
    setup?: SetupNext | null;
    features?: Partial<Features>;
    me?: Person;
    viewing?: Viewing | null;
    canViewAs?: boolean;
    why?: ClosedWhy;
  };
  // Every answer names the switches, signed out too (the public guide follows them).
  if (body.features) shown = { multipleGuilds: body.features?.multipleGuilds === true, multipleTeams: body.features?.multipleTeams === true, alts: body.features?.alts === true, raidersOnSite: body.features?.raidersOnSite === true };
  if (!body.signedIn || !body.person) return { status: "signedOut", ended: body.ended === true };
  const viewAs: ViewAsState = { viewing: body.viewing ?? null, canViewAs: body.canViewAs === true, me: body.me ?? body.person };
  if (body.access === "open") return { status: "open", person: body.person, pages: body.pages ?? ["home"], waiting: body.waiting ?? 0, pill: body.pill ?? null, setup: body.setup ?? null, viewAs };
  return {
    status: "closed",
    viewAs,
    person: body.person,
    reason: body.reason ?? "not_open",
    inAllowedServer: body.inAllowedServer === true,
    why: body.why,
  };
}

export type HomeRole = { id: string; name: string | null };
export type HomeGuild = {
  id: string;
  name: string;
  serverName: string | null;
  leaderRoles: HomeRole[];
  officerRoles: HomeRole[];
  /** Whether this person can open the roster page for this guild (roster.view). */
  canViewRoster: boolean;
  /** E6.3: whether this person can decide this guild's join requests (join.decide). */
  canDecide: boolean;
  /** False while setup hasn't added a team. */
  hasTeams?: boolean;
};
export type HomeWarning = "no_officer_channel" | "officer_channel_perms" | "join_post_hidden" | "join_post_perms" | "schedule_post_perms";
/** Home's own view: their team's next night, their own next four, and for officers what needs them. */
export type HomeToday = {
  guild: { id: string; name: string };
  team: { id: string; name: string } | null;
  timezone: string;
  onTeam: boolean;
  /** In the guild with no team: their nights are ones to sign up for. */
  freelancer: boolean;
  rank: "GUILD_LEADER" | "OFFICER" | "RAIDER" | "TRIAL" | "FREELANCER" | null;
  next: PageNight | null;
  mine: PageNight[];
  needs: { waiting: number; oldestWaitingSince: string | null; trialsDue: number; trialsDueNames: string[]; warnings: HomeWarning[] } | null;
};
export type HomeData = {
  guilds: HomeGuild[];
  /** Every guild whose roster and schedule they may read, a raider's too (the Roster and Schedule pages' picker). */
  rosterGuilds: { id: string; name: string }[];
  ownedServersWithoutGuild: { id: string; name: string | null }[];
  today: HomeToday | null;
};

export type ApiResult<T> =
  | { status: "ok"; data: T }
  | { status: "signedOut" }
  | { status: "closed"; reason: ClosedReason }
  | { status: "busy"; retryAfter: number }
  | { status: "unreachable" };

/** fetchApi, but a 404 is its own answer (staging-only routes answer 404 elsewhere). */
export async function fetchApiOrMissing<T>(path: string): Promise<ApiResult<T> | { status: "notFound" }> {
  const res = await getJson(path);
  if (res?.status === 404) return { status: "notFound" };
  return res ? readApi<T>(res) : { status: "unreachable" };
}

/** A GET from the site's API, with its refusals spelled out for the pages. */
export async function fetchApi<T>(path: string): Promise<ApiResult<T>> {
  const res = await getJson(path);
  return res ? readApi<T>(res) : { status: "unreachable" };
}

async function readApi<T>(res: Response): Promise<ApiResult<T>> {
  if (res.status === 401) return { status: "signedOut" };
  if (res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as { reason?: ClosedReason };
    return { status: "closed", reason: body.reason ?? "not_allowed" };
  }
  if (res.status === 429) return { status: "busy", retryAfter: retryAfterSeconds(res) };
  if (!res.ok) return { status: "unreachable" };
  return { status: "ok", data: (await res.json()) as T };
}

/**
 * The sign-in link that brings someone back to `next`. Only a plain path on
 * this site is kept (the server checks again with safeReturnPath); anything
 * else becomes the front page.
 */
export function signInHref(next: string): string {
  const safe = /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/.test(next) ? next : "/";
  return `/auth/signin?${new URLSearchParams({ next: safe })}`;
}

/** The page someone is on, to come back to after signing in. */
export function currentPath(): string {
  // Through globalThis, so the tests' type-check (no DOM types) can read this file's types.
  const { location } = globalThis as unknown as { location: { pathname: string; search: string } };
  return location.pathname + location.search;
}

/** What a change answered: ok with its body, or why not, for the pages to say. */
export type ChangeResult<T> =
  | { status: "ok"; data: T }
  | { status: "signedOut" }
  | { status: "closed"; reason: ClosedReason }
  | { status: "busy"; retryAfter: number }
  | { status: "unreachable" }
  | { status: "invalid"; field: string; code?: string }
  | { status: "nameTaken" }
  | { status: "nightsWontMove"; why: "clash" | "other_week" | "past"; team: string; date: string }
  | { status: "conflict"; code?: string }
  | { status: "notMappable"; reason: "everyone" | "managed" | "missing" }
  | { status: "cantPost"; missing: ChannelPermission[] }
  | { status: "notFound" };

/** A change to the site's API (POST, PATCH, PUT or DELETE), with its answers spelled out. */
export async function sendApi<T>(method: string, path: string, body?: unknown): Promise<ChangeResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { status: "unreachable" };
  }
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    reason?: string;
    field?: string;
  } & Record<string, unknown>;
  if (res.status === 401) return { status: "signedOut" };
  if (res.status === 403) return { status: "closed", reason: (json.reason as ClosedReason | undefined) ?? "not_allowed" };
  if (res.status === 429) return { status: "busy", retryAfter: retryAfterSeconds(res) };
  if (res.status === 400) return { status: "invalid", field: json.field ?? "", ...(json.error ? { code: json.error } : {}) };
  if (res.status === 404) return { status: "notFound" };
  if (res.status === 409 && json.error === "nights_wont_move") {
    const why = json.why === "clash" || json.why === "other_week" || json.why === "past" ? json.why : "clash";
    return { status: "nightsWontMove", why, team: String(json.team ?? ""), date: String(json.date ?? "") };
  }
  if (res.status === 409) return json.error === "name_taken" ? { status: "nameTaken" } : { status: "conflict", ...(json.error ? { code: json.error } : {}) };
  if (res.status === 422 && json.error === "bot_cannot_post") {
    const missing = Array.isArray(json.missing) ? (json.missing as ChannelPermission[]) : [];
    return { status: "cantPost", missing };
  }
  if (res.status === 422) {
    const reason = json.reason === "everyone" || json.reason === "managed" ? json.reason : "missing";
    return { status: "notMappable", reason };
  }
  if (!res.ok) return { status: "unreachable" };
  // The stream will echo this change; it's this page's own, so it isn't shown as someone else's (D6).
  noteOwnChange(guildOfPath(path));
  return { status: "ok", data: json as T };
}

// D5's guild setup.
export type Level = "GUILD_LEADER" | "OFFICER";
export type SetupData = {
  servers: {
    id: string;
    name: string | null;
    /** The server's icon on Discord's CDN, or null (the card shows the first letter). */
    icon: string | null;
    youOwn: boolean;
    guilds: { id: string; name: string; yourStanding: "OWNER" | Level }[];
  }[];
};
export type MappedRole = { roleId: string; name: string | null; holders: number };
export type ServerRole = {
  id: string;
  name: string;
  position: number;
  /** #rrggbb, or null for a role with no colour. */
  color: string | null;
  mappable: boolean;
  reason?: "everyone" | "managed";
  mappedAs?: Level;
  youHold: boolean;
  holders: number;
};
export type ChannelPermission = "view" | "send" | "history";
/** E4: a text channel the officer channel may be, and what the bot lacks there. */
export type SetupChannel = {
  id: string;
  name: string | null;
  missing: ChannelPermission[];
  everyoneCanView: boolean;
  /** Whether the bot may Embed Links there, which the lineup posts need (they're embeds). */
  embedLinks?: boolean;
  /** Hidden from @everyone and visible to a mapped role, from Discord's permissions (the channels list only). */
  officerOnly?: boolean;
  /** Its Discord category, shown under a search result; null when none (or not known). */
  category?: string | null;
  /** The saved channel only: mapped roles that can't view it. */
  hiddenFrom?: { roleId: string; name: string }[];
};
export type GuildSetup = {
  /** setupStep: the furthest wizard step opened while setup is unfinished; null once Done is reached. */
  guild: { id: string; name: string; timezone: string; serverId: string; serverName: string | null; setupStep: SetupStep | null };
  can: { mapLeaderRoles: boolean; mapOfficerRoles: boolean; editSettings: boolean; manageTeams: boolean; editPosts: boolean; raiderSignIn: boolean };
  mappings: { leader: MappedRole[]; officer: MappedRole[] };
  roles: ServerRole[];
  settings: { autoApprove: boolean; raidersSignIn: boolean; channel: SetupChannel | null };
  /** Discord posts: where the bot keeps the Ask to join post and each team's schedule post. */
  posts: {
    join: { channel: SetupChannel | null; message: string | null; posted: boolean; postedAt: string | null };
    teams: { id: string; name: string; channel: SetupChannel | null; posted: boolean; postedAt: string | null }[];
  };
  /** Only for those who may change the settings. */
  channels?: SetupChannel[];
};
export type Holders = { holders: { displayName: string }[]; more: number };
export type UnmapPreview = { losesAccess: number; includesYou: boolean; leavesNoLeaderRole: boolean };

/** The officer home's data (D4), as a query (D6 refetches it). */
export function fetchHome(): Promise<ApiResult<HomeData>> {
  return fetchApi<HomeData>("/api/home").catch((): ApiResult<HomeData> => ({ status: "unreachable" }));
}
