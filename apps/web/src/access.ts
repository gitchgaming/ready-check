import type { Context, Handler, Hono } from "hono";
import { AccessDenied, authorize, siteGuildRefusal, type Action, type Actor, type Target } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { findSession, type SignedInPerson } from "@ready-check/core/sessions.js";
import { resolveViewAs, stopViewAs } from "@ready-check/core/viewAs.js";
import { runViewingAs, type ViewAsScope } from "@ready-check/core/viewAsScope.js";
import { clearSessionCookie, sessionToken } from "./auth/cookies.js";
import type { SiteDirectory } from "./directory.js";

// D4: every route the site answers names who may use it, in one table, so a
// new route can't forget access control. guardedRoute registers a route
// only if the table names it, and checks the session and the action before
// the handler runs; the router test walks the app for anything else.

/** Every route, as "METHOD /path" (Hono's pattern), and its action. */
export const ROUTE_ACTIONS: Readonly<Record<string, RouteAction>> = Object.freeze({
  "GET /health": "public",
  "GET /robots.txt": "public",
  "GET /auth/signin": "public",
  "GET /auth/callback": "public",
  "POST /auth/signout": "public",
  "GET /api/session": "public",
  "GET /api/home": "site.enter",
  // D5: the guild setup page.
  "GET /api/setup": "site.enter",
  "GET /api/guilds/:guildId/setup": "guild.viewSetup",
  "GET /api/guilds/:guildId/roles/:roleId/holders": "guild.viewSetup",
  "GET /api/guilds/:guildId/roles/:roleId/unmap-preview": "guild.viewSetup",
  "POST /api/guilds": "guild.create",
  "PATCH /api/guilds/:guildId": "guild.editBasics",
  "PUT /api/guilds/:guildId/leader-roles/:roleId": "guild.mapLeaderRole",
  "DELETE /api/guilds/:guildId/leader-roles/:roleId": "guild.mapLeaderRole",
  "PUT /api/guilds/:guildId/officer-roles/:roleId": "guild.mapOfficerRole",
  "DELETE /api/guilds/:guildId/officer-roles/:roleId": "guild.mapOfficerRole",
  // E4: the officer channel and auto-approve.
  "PUT /api/guilds/:guildId/settings": "guild.settings",
  "PUT /api/guilds/:guildId/raider-sign-in": "guild.raiderSignIn",
  "PUT /api/guilds/:guildId/setup-step": "guild.setupProgress",
  "PUT /api/guilds/:guildId/join-post": "join.post",
  "PUT /api/teams/:teamId/schedule-post": "raid.manage",
  "POST /api/guilds/:guildId/join-post/repost": "join.post",
  "POST /api/teams/:teamId/schedule-post/repost": "raid.manage",
  // D6: live updates. "session" here, and site.enter in the handler, so a
  // cold cache still opens the stream (it answers 403 for anything else).
  "GET /api/events": "session",
  // View as (staging only): "session" here, and the real person's site.enter
  // and site.viewAs in core, so a leader seen as someone else can still pick
  // another or come back (Security's condition 5).
  "GET /api/view-as": "session",
  "POST /api/view-as": "session",
  "DELETE /api/view-as": "session",
  "PUT /api/view-as/officer": "session",
  // E6.1: the roster page (officers until E10).
  "GET /api/guilds/:guildId/teams": "roster.view",
  "GET /api/teams/:teamId/roster": "roster.view",
  // The plan's piece 2: create and rename teams on the setup page.
  "POST /api/guilds/:guildId/teams": "team.manage",
  "PATCH /api/teams/:teamId": "team.manage",
  // The setup wizard's raid steps: a team's weekly nights and raids, with titles.
  "GET /api/teams/:teamId/nights": "raid.view",
  "POST /api/teams/:teamId/nights": "raid.manage",
  "DELETE /api/nights/:teamNightId": "raid.manage",
  "POST /api/nights/:teamNightId/raids": "raid.manage",
  "PATCH /api/raids/:teamRaidId": "raid.manage",
  "POST /api/raids/:teamRaidId/move": "raid.manage",
  "DELETE /api/raids/:teamRaidId": "raid.manage",
  "PATCH /api/nights/:teamNightId": "raid.manage",
  "GET /api/teams/:teamId/schedule": "night.view",
  "GET /api/teams/:teamId/past": "night.view",
  "POST /api/teams/:teamId/raids": "raid.manage",
  "GET /api/raid-nights/:raidNightId": "night.view",
  "GET /api/raid-nights/:raidNightId/lineup": "lineup.manage",
  "PUT /api/raid-nights/:raidNightId/lineup": "lineup.manage",
  "GET /api/raid-nights/:raidNightId/raids/:raidId/lineup": "night.view",
  "POST /api/raid-nights/:raidNightId/lineup/post-now": "lineup.manage",
  "POST /api/raid-nights/:raidNightId/lineup/undo-lock": "lineup.manage",
  "PATCH /api/raid-nights/:raidNightId": "raid.manage",
  "POST /api/raid-nights/:raidNightId/cancel": "raid.manage",
  "POST /api/raid-nights/:raidNightId/restore": "raid.manage",
  "DELETE /api/raid-nights/:raidNightId": "raid.removeOneOff",
  "PUT /api/raid-nights/:raidNightId/me": "signup.own",
  // The My character page: the person's own characters and nights.
  // The player page (officers): one place, and the officer note on their main.
  "GET /api/places/:teamMemberId/player": "roster.manage",
  "GET /api/places/:teamMemberId/quick": "roster.view",
  "PUT /api/places/:teamMemberId/note": "note.write",
  // A Freelancer's, by their membership.
  "GET /api/members/:memberId/player": "roster.manage",
  "GET /api/members/:memberId/quick": "roster.view",
  "PUT /api/members/:memberId/note": "note.write",
  "GET /api/me": "character.manageOwn",
  "PATCH /api/characters/:characterId": "character.manageOwn",
  "PUT /api/raid-nights/:raidNightId/people/:teamMemberId": "attendance.manage",
  "PUT /api/raid-nights/:raidNightId/marks/:teamMemberId": "attendance.manage",
  // A Freelancer: signed up or not, brought in from the bench or not, and attendance.
  "PUT /api/raid-nights/:raidNightId/members/:memberId": "attendance.manage",
  "PUT /api/raid-nights/:raidNightId/members/:memberId/mark": "attendance.manage",
  "POST /api/dated-raids/:raidId/close": "raid.manage",
  "POST /api/dated-raids/:raidId/reopen": "raid.manage",
  "PUT /api/dated-raids/:raidId/result": "raid.manage",
  "GET /api/raid-nights/:raidNightId/who": "night.view",
  "PUT /api/raid-nights/:raidNightId/who/:memberId": "raid.manage",
  "POST /api/raid-nights/:raidNightId/raids/:raidId/fill": "raid.manage",
  "GET /api/dated-raids/:raidId/who": "night.view",
  "PUT /api/dated-raids/:raidId/who": "raid.manage",
  "POST /api/dated-raids/:raidId/move": "raid.manage",
  "POST /api/dated-raids/:raidId/restore": "raid.manage",
  "DELETE /api/dated-raids/:raidId": "raid.removeOneOff",
  // E6.3: the requests page.
  "GET /api/guilds/:guildId/requests": "join.decide",
  "POST /api/requests/:memberId/approve": "join.decide",
  "POST /api/requests/:memberId/decline": "join.decide",
  // Feature 4, slice 1: Add, Take off, and Undo.
  "GET /api/teams/:teamId/candidates": "roster.manage",
  "POST /api/teams/:teamId/places": "roster.manage",
  "POST /api/places/:teamMemberId/end": "roster.manage",
  "POST /api/places/:teamMemberId/restore": "roster.manage",
  "POST /api/places/:teamMemberId/undo-add": "roster.manage",
  "GET /api/places/:teamMemberId/undo": "roster.manage",
  // Slice 2: Change between Raider and Trial, and its Undo.
  "POST /api/places/:teamMemberId/type": "roster.manage",
  "POST /api/places/:teamMemberId/undo-type": "roster.manage",
  // Slice 3: Remove from the guild, what it would end first.
  "GET /api/guilds/:guildId/members/:personId/removal": "member.remove",
  "POST /api/guilds/:guildId/members/:personId/remove": "member.remove",
  // The Archive: who an officer removed, one of them for their player page, and Reinstate.
  "GET /api/guilds/:guildId/archive": "member.reinstate",
  "GET /api/members/:memberId/archived": "member.reinstate",
  "POST /api/members/:memberId/reinstate": "member.reinstate",
});

/**
 * public: anyone, signed in or not. session: signed in, nothing more.
 * Anything else is an action from ACTION_RULES, checked after site.enter.
 */
export type RouteAction = Action | "public" | "session";

/** The site's pages; the client's own list (client/src/pages.ts) must match. */
export const PAGE_PATHS = ["/", "/setup", "/settings", "/roster", "/player", "/requests", "/schedule", "/night", "/lineup", "/me", "/signin-failed", "/privacy", "/terms", "/guide"] as const;

/** What guarded routes check against: set once by createSite, never by a request. */
export type SiteContext = {
  directory: SiteDirectory;
  allowedServerIds: readonly string[];
  now: () => Date;
};

export type SignedIn = {
  sessionId: string;
  person: SignedInPerson;
  discordId: string;
  /** The session's stored View as choice (only resolveViewAs makes it count). */
  viewAs?: { personId: string; guildId: string } | null;
  /** Set while seen as a test person: who is really signed in, and the scope every check runs in. */
  real?: { id: string; displayName: string; discordId: string };
  scope?: ViewAsScope;
};

const SITE_KEY = "readyCheckSite";
const SIGNED_IN_KEY = "readyCheckSignedIn";

/** Makes the context available to every route of the app. */
export function provideSiteContext(app: Hono, context: SiteContext): void {
  app.use(async (c, next) => {
    c.set(SITE_KEY as never, context as never);
    await next();
  });
}

export function siteContext(c: Context): SiteContext {
  const context = c.get(SITE_KEY as never) as SiteContext | undefined;
  if (!context) throw new Error("The site's context is missing: createSite provides it.");
  return context;
}

/** The signed-in person a guarded route was checked for. */
export function signedIn(c: Context): SignedIn {
  const found = c.get(SIGNED_IN_KEY as never) as SignedIn | undefined;
  if (!found) throw new Error("signedIn() is only for routes that need a session.");
  return found;
}

/**
 * The request's session: null with no cookie, "ended" when its cookie no
 * longer matches a session (that cookie is cleared).
 */
export async function currentSession(c: Context): Promise<SignedIn | "ended" | null> {
  const token = sessionToken(c);
  if (!token) return null;
  const found = await findSession(token, siteContext(c).now());
  if (found) return found;
  clearSessionCookie(c);
  return "ended";
}

/**
 * The person a request acts as: the signed-in person, or the test person
 * they chose to view the site as, once every View as check passes (core's
 * resolveViewAs, which clears the choice when one fails). Call it only after
 * site.enter passed for the real person.
 */
export async function actingFor(c: Context, real: SignedIn): Promise<SignedIn> {
  if (!real.viewAs) return real;
  const { directory, allowedServerIds } = siteContext(c);
  const resolved = await resolveViewAs(
    directory,
    { id: real.person.id, discordId: real.discordId },
    { sessionId: real.sessionId, viewAsPersonId: real.viewAs.personId, viewAsGuildId: real.viewAs.guildId },
    allowedServerIds,
  );
  if (!resolved) return { ...real, viewAs: null };
  return {
    sessionId: real.sessionId,
    person: { id: resolved.ghost.id, displayName: resolved.ghost.displayName },
    discordId: resolved.ghost.discordId,
    viewAs: real.viewAs,
    real: { id: real.person.id, displayName: real.person.displayName, discordId: real.discordId },
    scope: resolved.scope,
  };
}

export const actorFor = (found: SignedIn): Actor => ({
  kind: "person",
  person: { id: found.person.id, discordId: found.discordId },
});

/** What the pages are told about a refusal; never the internal rule. */
export type SiteReason = "not_open" | "starting" | "not_allowed";

export function siteReason(rule: string): SiteReason {
  if (rule === "cache-not-ready") return "starting";
  if (rule === "no-allowlist" || rule === "not-allowed") return "not_open";
  return "not_allowed";
}

/**
 * Whether a target stays inside the listed servers (D5): a server it names
 * must be listed, and so must the server of a guild it names. A guild that
 * doesn't exist fails here too. Without this, the owner of an unlisted
 * server who gets in through a listed one could reach its guilds.
 */
async function outsideAllowlist(c: Context, target: Target): Promise<boolean> {
  const { allowedServerIds } = siteContext(c);
  if (target.serverId !== undefined && !allowedServerIds.includes(target.serverId)) return true;
  if (target.guildId !== undefined) {
    const guild = await prisma.guild.findUnique({ where: { id: target.guildId }, select: { serverId: true } });
    if (!guild || !allowedServerIds.includes(guild.serverId)) return true;
  }
  return false;
}

/** Why site.enter refuses this person, or undefined when they're in. */
export async function siteRefusal(c: Context, found: SignedIn): Promise<SiteReason | undefined> {
  return refusal(c, found, "site.enter", {});
}

async function refusal(c: Context, found: SignedIn, action: Action, target: Target): Promise<SiteReason | undefined> {
  const { directory, allowedServerIds } = siteContext(c);
  try {
    await authorize(directory, actorFor(found), action, target, { allowedServerIds });
    return undefined;
  } catch (err) {
    if (err instanceof AccessDenied) return siteReason(err.rule);
    throw err;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const registered = new WeakMap<object, Set<string>>();

/** The routes guardedRoute registered on this app, as "METHOD /path". */
export function guardedRoutes(app: Hono): ReadonlySet<string> {
  return registered.get(app) ?? new Set();
}

/**
 * Registers a route under its entry in ROUTE_ACTIONS (or `table`, which only
 * the testing entry passes), and throws at startup when there's none. A
 * route that isn't public answers 401 signed_out without a session, and 403
 * not_allowed (with a reason) when site.enter or its own action refuses.
 * The target, when the action needs one, comes from `target`, never from
 * the handler.
 */
export function guardedRoute(
  app: Hono,
  method: Method,
  path: string,
  handler: Handler,
  options: { target?: (c: Context) => Target | Promise<Target>; table?: Readonly<Record<string, RouteAction>> } = {},
): void {
  const key = `${method} ${path}`;
  const table: Readonly<Record<string, RouteAction>> = options.table ?? ROUTE_ACTIONS;
  const action = Object.hasOwn(table, key) ? table[key] : undefined;
  if (!action) throw new Error(`${key} has no entry in ROUTE_ACTIONS: name the action it needs.`);
  let routes = registered.get(app);
  if (!routes) registered.set(app, (routes = new Set()));
  routes.add(key);

  if (action === "public") {
    app.on(method, path, handler);
    return;
  }
  app.on(method, path, async (c, next) => {
    const real = await currentSession(c);
    if (!real || real === "ended") return c.json({ error: "signed_out" }, 401);
    // Set first, so a target may name the signed-in person (GET /api/me's own data).
    c.set(SIGNED_IN_KEY as never, real as never);
    if (action === "session") return handler(c, next);
    // site.enter for the real person first; only then may View as count (Security's condition 1).
    let reason = await refusal(c, real, "site.enter", {});
    // Kept out themselves: a stored View as choice goes too.
    if (reason && reason !== "starting" && real.viewAs) await stopViewAs(real.sessionId, real.person.id);
    const found = reason ? real : await actingFor(c, real);
    c.set(SIGNED_IN_KEY as never, found as never);
    return runViewingAs(found.scope, async () => {
      // Seen as someone else, the site answers exactly as it would them.
      if (!reason && found.scope) reason = await refusal(c, found, "site.enter", {});
      if (!reason && action !== "site.enter") {
        const target = (await options.target?.(c)) ?? {};
        reason = (await outsideAllowlist(c, target)) ? "not_allowed" : await refusal(c, found, action, target);
        // Below officer, only a guild that lets raiders sign in (Security, raider sign-in).
        if (!reason) {
          const { directory, allowedServerIds } = siteContext(c);
          if (await siteGuildRefusal(directory, actorFor(found), target, { allowedServerIds })) reason = "not_allowed";
        }
      }
      if (reason) return c.json({ error: "not_allowed", reason }, 403);
      return handler(c, next);
    });
  });
}
