import { timingSafeEqual } from "node:crypto";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  createSession,
  deleteSession,
  findSession,
  InvalidDiscordId,
  personForDiscordUser,
  SESSION_MAX_MS,
  SessionRefused,
} from "@ready-check/core/sessions.js";
import type { AuthConfig } from "../config.js";
import { checkAccess, type Action } from "@ready-check/core/accessControl.js";
import { SETUP_STEPS, type SetupStep } from "@ready-check/core/guilds.js";
import { prisma } from "@ready-check/core/db.js";
import { features } from "@ready-check/core/features.js";
import { actingFor, actorFor, currentSession, guardedRoute, siteContext, siteRefusal, type SignedIn } from "../access.js";
import { ghostsAllowed } from "@ready-check/core/ghostSwitch.js";
import { stopViewAs, viewAsSummary } from "@ready-check/core/viewAs.js";
import { runViewingAs } from "@ready-check/core/viewAsScope.js";
import { addressKey, clientAddress, createRateLimiter, type Limit } from "../rateLimit.js";
import { clearSessionCookie, COOKIE_BASE, SESSION_COOKIE, sessionToken } from "./cookies.js";
import { authorizeUrl, createPkce, type DiscordOAuth, randomState, safeReturnPath } from "./oauth.js";

export { clearSessionCookie, SESSION_COOKIE, sessionToken };
export const OAUTH_COOKIE = "__Host-rc_oauth";
/** How long a sign-in may take between leaving for Discord and coming back. */
export const OAUTH_WINDOW_MS = 10 * 60 * 1000;

export type SiteAuth = { config: AuthConfig; discord: DiscordOAuth; now?: () => Date };

export type SignInFailure =
  | "cancelled"
  | "expired"
  | "mismatch"
  | "discord_error"
  | "refused"
  | "rate_limited"
  | "server_error"
  | "unavailable";

/** Sign-in starts and callbacks per address: 20 in 10 minutes. */
export const SIGN_IN_LIMIT = { limit: 20, windowMs: 10 * 60 * 1000 };
/** Callbacks from everyone together, each of which calls Discord: 300 in 10 minutes. */
export const CALLBACK_TOTAL_LIMIT = { limit: 300, windowMs: 10 * 60 * 1000 };

type OAuthState = { state: string; verifier: string; next: string; issuedAt: number };

/**
 * Signs a person in: a new session (and token) every time, replacing any
 * session the browser already had. The fake sign-in for tests uses this too.
 */
export async function startSession(c: Context, personId: string, now: Date): Promise<void> {
  const old = sessionToken(c);
  if (old) await deleteSession(old);
  const { token } = await createSession(personId, now);
  setCookie(c, SESSION_COOKIE, token, { ...COOKIE_BASE, maxAge: Math.floor(SESSION_MAX_MS / 1000) });
}

function failed(c: Context, reason: SignInFailure, next: string) {
  deleteCookie(c, OAUTH_COOKIE, COOKIE_BASE);
  const params = new URLSearchParams({ reason, next: safeReturnPath(next) });
  return c.redirect(`/signin-failed?${params}`, 302);
}

function readOAuthCookie(c: Context): OAuthState | null {
  const raw = getCookie(c, OAUTH_COOKIE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<OAuthState>;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.verifier !== "string" ||
      typeof parsed.next !== "string" ||
      typeof parsed.issuedAt !== "number"
    ) {
      return null;
    }
    return parsed as OAuthState;
  } catch {
    return null;
  }
}

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Sign-in, its callback, sign-out and the session the pages read (D2). */
export function authRoutes(
  app: Hono,
  auth: SiteAuth | undefined,
  limits: { signIn?: Limit; callbacks?: Limit } = {},
): void {
  const now = () => auth?.now?.() ?? new Date();
  const perAddress = createRateLimiter({ ...(limits.signIn ?? SIGN_IN_LIMIT), now: () => now().getTime() });
  const callbacks = createRateLimiter({ ...(limits.callbacks ?? CALLBACK_TOTAL_LIMIT), now: () => now().getTime() });
  const overLimit = (c: Context) => !perAddress.hit(addressKey(clientAddress(c)));

  guardedRoute(app, "GET", "/auth/signin", (c) => {
    const next = safeReturnPath(c.req.query("next"));
    if (!auth) return failed(c, "unavailable", next);
    if (overLimit(c)) return failed(c, "rate_limited", next);
    const state = randomState();
    const { verifier, challenge } = createPkce();
    const cookie: OAuthState = { state, verifier, next, issuedAt: now().getTime() };
    setCookie(c, OAUTH_COOKIE, Buffer.from(JSON.stringify(cookie)).toString("base64url"), {
      ...COOKIE_BASE,
      maxAge: OAUTH_WINDOW_MS / 1000,
    });
    const url = authorizeUrl({ clientId: auth.config.clientId, redirectUri: auth.config.redirectUri, state, challenge });
    return c.redirect(url.toString(), 302);
  });

  guardedRoute(app, "GET", "/auth/callback", async (c) => {
    const saved = readOAuthCookie(c);
    const next = saved?.next ?? "/";
    if (!auth) return failed(c, "unavailable", next);
    if (overLimit(c) || !callbacks.hit("all")) return failed(c, "rate_limited", next);
    const error = c.req.query("error");
    if (error) return failed(c, error === "access_denied" ? "cancelled" : "discord_error", next);
    if (!saved || now().getTime() - saved.issuedAt > OAUTH_WINDOW_MS || now().getTime() < saved.issuedAt) {
      return failed(c, "expired", next);
    }
    const state = c.req.query("state");
    const code = c.req.query("code");
    if (!state || !sameState(state, saved.state)) return failed(c, "mismatch", next);
    if (!code) return failed(c, "discord_error", next);

    let user;
    try {
      const { accessToken } = await auth.discord.exchangeCode({
        code,
        verifier: saved.verifier,
        redirectUri: auth.config.redirectUri,
      });
      try {
        user = await auth.discord.fetchUser(accessToken);
      } finally {
        // Discord's token has done its job; a failed revoke only logs.
        await auth.discord.revoke(accessToken).catch((err: unknown) => {
          console.error("Revoking Discord's access token failed:", err instanceof Error ? err.message : err);
        });
      }
    } catch (err) {
      console.error("Discord sign-in failed:", err instanceof Error ? err.message : err);
      return failed(c, "discord_error", next);
    }

    try {
      const person = await personForDiscordUser(user);
      await startSession(c, person.id, now());
    } catch (err) {
      if (err instanceof SessionRefused || err instanceof InvalidDiscordId) return failed(c, "refused", next);
      // The database down, say: log it and land on the friendly page like any other failure.
      console.error("Finishing sign-in failed:", err instanceof Error ? err.message : err);
      return failed(c, "server_error", next);
    }
    deleteCookie(c, OAUTH_COOKIE, COOKIE_BASE);
    return c.redirect(safeReturnPath(next), 302);
  });

  guardedRoute(app, "POST", "/auth/signout", async (c) => {
    const token = sessionToken(c);
    if (token) await deleteSession(token);
    clearSessionCookie(c);
    return c.redirect("/", 303);
  });

  // Who's signed in, and whether the site is open to them (D4). A cookie
  // whose session is gone says so (ended), and is cleared. Every answer names
  // the deployment's switches, so the public guide's words follow them too (QA).
  guardedRoute(app, "GET", "/api/session", async (c) => {
    const found = await currentSession(c);
    if (found === "ended") return c.json({ signedIn: false, ended: true, features: features() });
    if (!found) return c.json({ signedIn: false, features: features() });
    const { directory, allowedServerIds } = siteContext(c);
    const real = await siteRefusal(c, found);
    // View as: once the real person is in, the page is drawn as the test person, with the bar (viewing).
    if (real !== undefined && real !== "starting" && found.viewAs) await stopViewAs(found.sessionId, found.person.id);
    const acting = real === undefined ? await actingFor(c, found) : found;
    const viewing = acting.scope ? await viewAsSummary(acting.scope) : undefined;
    const me = acting.real ? { id: acting.real.id, displayName: acting.real.displayName } : found.person;
    const viewAs = { viewing: viewing ?? null, canViewAs: real === undefined && !acting.scope && (await canViewAs(c, found)) };
    const refusal = await runViewingAs(acting.scope, async () => (acting.scope ? siteRefusal(c, acting) : real));
    if (refusal === undefined)
      return c.json({ signedIn: true, person: acting.person, me, ...viewAs, access: "open", features: features(), ...(await runViewingAs(acting.scope, () => menuPages(c, acting))) });
    // Whether mapping a role could help them: they're in a listed server.
    const servers = allowedServerIds.filter((id) => directory.ready(id) && directory.isMember(id, acting.discordId));
    const inAllowedServer = servers.length > 0;
    const why = refusal === "starting" ? undefined : await closedWhy(acting.person.id, servers);
    return c.json({ signedIn: true, person: acting.person, me, ...viewAs, access: "closed", reason: refusal, inAllowedServer, features: features(), ...(why ? { why } : {}) });
  });
}

/**
 * Why the site is closed to them, about themselves only, so the page can say
 * what to do: approved in a guild whose raiders can't sign in, a request
 * waiting, not a member of any guild in their servers (never joined, declined,
 * left or removed alike), or in no server that uses Ready Check.
 */
export type ClosedWhy = "raiders_off" | "waiting" | "not_member" | "no_server";
async function closedWhy(personId: string, serverIds: string[]): Promise<ClosedWhy> {
  if (serverIds.length === 0) return "no_server";
  const rows = await prisma.guildMember.findMany({
    where: { personId, guild: { serverId: { in: serverIds } }, status: { in: ["APPROVED", "PENDING"] } },
    select: { status: true },
  });
  if (rows.some((r) => r.status === "APPROVED")) return "raiders_off";
  if (rows.some((r) => r.status === "PENDING")) return "waiting";
  return "not_member";
}

/** Whether the account menu offers View as: ghosts allowed, and they lead a guild in a listed server (site.viewAs). */
async function canViewAs(c: Context, found: SignedIn): Promise<boolean> {
  if (!ghostsAllowed()) return false;
  const { directory, allowedServerIds } = siteContext(c);
  const guilds = await prisma.guild.findMany({ where: { serverId: { in: [...allowedServerIds] } }, select: { id: true } });
  for (const g of guilds) if (await checkAccess(directory, actorFor(found), "site.viewAs", { guildId: g.id }, { allowedServerIds })) return true;
  return false;
}

/**
 * The menu's pages for someone let in: Home and My character for everyone;
 * Schedule where raid.view or a team's night.view passes; Roster
 * where roster.view passes for a guild in a listed server; Requests where
 * join.decide does, with the number waiting across those guilds; Settings
 * (the setup page) where guild.viewSetup does, or for the owner of a listed
 * server, who sets the guild up there. Raiders (the switch) see Home,
 * Schedule, Roster and My character.
 */
async function menuPages(c: Context, found: SignedIn): Promise<{ pages: MenuPage[]; waiting: number; pill: string | null; setup: SetupNext | null }> {
  const { directory, allowedServerIds } = siteContext(c);
  const actor = actorFor(found);
  const guilds = await prisma.guild.findMany({ where: { serverId: { in: [...allowedServerIds] } }, select: { id: true }, orderBy: { createdAt: "asc" } });
  let roster = false;
  let schedule = false;
  let setup = allowedServerIds.some((id) => directory.ready(id) && directory.ownerId(id) === found.discordId);
  const deciding: string[] = [];
  for (const g of guilds) {
    roster ||= await checkAccess(directory, actor, "roster.view", { guildId: g.id });
    schedule ||= await checkAccess(directory, actor, "raid.view", { guildId: g.id });
    setup ||= await checkAccess(directory, actor, "guild.viewSetup", { guildId: g.id });
    if (await checkAccess(directory, actor, "join.decide", { guildId: g.id })) deciding.push(g.id);
  }
  if (!schedule && guilds.length > 0) {
    // Anyone approved in a guild, on a team or a Freelancer, sees its teams' schedules (night.view).
    const teams = await prisma.team.findMany({ where: { removedAt: null, guild: { id: { in: guilds.map((g) => g.id) }, members: { some: { personId: found.person.id, status: "APPROVED" } } } }, select: { id: true } });
    for (const t of teams) schedule ||= await checkAccess(directory, actor, "night.view", { teamId: t.id });
  }
  const waiting = deciding.length ? await prisma.guildMember.count({ where: { guildId: { in: deciding }, status: "PENDING" } }) : 0;
  const pill = await pillFor(c, found, guilds.map((g) => g.id));
  const pages: MenuPage[] = [
    "home",
    ...(schedule ? (["schedule"] as const) : []),
    ...(roster ? (["roster"] as const) : []),
    ...(deciding.length ? (["requests"] as const) : []),
    ...(setup ? (["setup"] as const) : []),
    "me",
  ];
  return { pages, waiting, pill, setup: await setupNext(c, found, guilds.map((g) => g.id)) };
}

/** The setup banner's next step: a required wizard step not saved yet. */
export type SetupNext = { guildId: string | null; next: Exclude<SetupStep, "done"> };

/** Who may do each step, so the banner only asks someone who can act on it. */
const STEP_ACTION = {
  guild: "guild.editBasics",
  roles: "guild.mapLeaderRole",
  team: "team.manage",
  joins: "guild.settings",
  posts: "raid.manage",
  nights: "raid.manage",
  raids: "raid.manage",
} as const satisfies Record<Exclude<SetupStep, "done">, Action>;

/**
 * Every signed-in page's banner (owner, 2026-12-30): the first guild, oldest
 * first, that hasn't reached the wizard's Done, or whose required setup
 * (Roles, Team, Join requests) isn't saved, and whose next step this person may do;
 * else, while no listed server has a guild, the owner of one.
 */
async function setupNext(c: Context, found: SignedIn, guildIds: string[]): Promise<SetupNext | null> {
  const { directory, allowedServerIds } = siteContext(c);
  const actor = actorFor(found);
  for (const id of guildIds) {
    const guild = await prisma.guild.findUniqueOrThrow({
      where: { id },
      select: { setupStep: true, alertsChannelId: true, roles: { where: { level: "GUILD_LEADER" }, select: { id: true }, take: 1 }, teams: { where: { removedAt: null }, select: { id: true }, take: 1 } },
    });
    // Where the wizard carries on (owner, 2026-12-30): the step they left off at, or an
    // earlier required step still not saved; with Done reached (null), only an unsaved required step.
    const unsaved = guild.roles.length === 0 ? "roles" : guild.teams.length === 0 ? "team" : !guild.alertsChannelId ? "joins" : null;
    const stored = guild.setupStep as Exclude<SetupStep, "done"> | null;
    const next = unsaved && (!stored || SETUP_STEPS.indexOf(unsaved) < SETUP_STEPS.indexOf(stored)) ? unsaved : stored;
    if (next && (await checkAccess(directory, actor, STEP_ACTION[next], { guildId: id }))) return { guildId: id, next };
  }
  // A new owner, with no guild in any listed server yet; an owner who has one isn't asked about their other servers.
  if (guildIds.length > 0) return null;
  for (const serverId of allowedServerIds) {
    if (!directory.ready(serverId) || directory.ownerId(serverId) !== found.discordId) continue;
    if ((await prisma.guild.count({ where: { serverId } })) === 0) return { guildId: null, next: "guild" };
  }
  return null;
}

/**
 * The top bar's pill, "Ascend · Main Raid": the guild they're on a team in
 * (else the first they may see the setup of), and that team (else its first).
 */
async function pillFor(c: Context, found: SignedIn, guildIds: string[]): Promise<string | null> {
  if (guildIds.length === 0) return null;
  const { directory } = siteContext(c);
  const actor = actorFor(found);
  const place = await prisma.teamMember.findFirst({
    where: { personId: found.person.id, endedAt: null, team: { removedAt: null, guildId: { in: guildIds } } },
    orderBy: { addedAt: "asc" },
    include: { team: { include: { guild: { select: { name: true } } } } },
  });
  if (place) return guildAndTeam(place.team.guild.name, place.team.name);
  for (const id of guildIds) {
    if (!(await checkAccess(directory, actor, "guild.viewSetup", { guildId: id }))) continue;
    const guild = await prisma.guild.findUniqueOrThrow({ where: { id }, include: { teams: { where: { removedAt: null }, orderBy: { createdAt: "asc" }, take: 1 } } });
    return guild.teams[0] ? guildAndTeam(guild.name, guild.teams[0].name) : guild.name;
  }
  return null;
}

/** "Ascend · Main Raid", or the name once when setup named the team after the guild. */
const guildAndTeam = (guild: string, team: string) => (guild.toLocaleLowerCase("en") === team.toLocaleLowerCase("en") ? guild : `${guild} · ${team}`);

export type MenuPage = "home" | "schedule" | "roster" | "requests" | "setup" | "me";
