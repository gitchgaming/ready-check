import { existsSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { bodyLimit } from "hono/body-limit";
import { guardedRoute, provideSiteContext } from "./access.js";
import { authRoutes, type SiteAuth } from "./auth/routes.js";
import { EMPTY_DIRECTORY, type SiteDirectory } from "./directory.js";
import { homeRoutes } from "./home.js";
import { rosterRoutes } from "./roster.js";
import { manageRoutes } from "./manage.js";
import { archiveRoutes } from "./archive.js";
import { raidRoutes } from "./raids.js";
import { scheduleRoutes } from "./schedule.js";
import { lineupRoutes } from "./lineups.js";
import { lineupPostRoutes } from "./lineupPosts.js";
import { viewAsRoutes } from "./viewAs.js";
import { meRoutes } from "./me.js";
import { playerRoutes } from "./players.js";
import { postRoutes } from "./posts.js";
import { requestRoutes } from "./requests.js";
import { setupRoutes, type EndSessions } from "./setup.js";
import { originGuard } from "./guards.js";
import { API_LIMIT, rateLimitGuard, type Limit } from "./rateLimit.js";
import { applySecurityHeaders } from "./headers.js";
import { eventRoutes, type EventsOptions } from "./events.js";

/** The largest request body the API and sign-in accept: the site shares the bot's process. */
export const MAX_BODY_BYTES = 64 * 1024;

/** robots.txt: nothing on the site is for search engines (see X-Robots-Tag). */
export const ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

export type SiteOptions = {
  /** The built pages (Vite's output); unset or missing, only the API and health check answer. */
  staticDir?: string;
  /**
   * A 500 names the error (never its stack) only when this is set, which
   * startSite does only in development and tests; by default, as in
   * production, it says only "server_error".
   */
  showErrorDetails?: boolean;
  /** Where a failed request is reported; the bot's log by default. */
  logError?: (error: unknown, path: string) => void;
  /** More routes, added before the pages' catch-all (tests use it to add a route that throws). */
  routes?: (app: Hono) => void;
  /** Discord sign-in; without it, sign-in says it's unavailable (D2). */
  auth?: SiteAuth;
  /** SITE_URL's origin: the only one allowed to send changes (D3). Unset, the request's own. */
  siteOrigin?: string;
  /** The clock for rate limits and sessions when there's no auth (tests move it). */
  now?: () => Date;
  /** The member cache and its names (D4); without one, nobody gets in. */
  directory?: SiteDirectory;
  /** ALLOWED_SERVER_IDS, parsed once at startup (D4); empty, nobody gets in. */
  allowedServerIds?: readonly string[];
  /** What ends former holders' sessions after a role change (D5); core's endSessionsIfRefused by default. */
  endSessionsIfRefused?: EndSessions;
  /** Live updates' timings and limits (D6); tests shorten them. */
  events?: EventsOptions;
  /**
   * The rate limits (D3), each defaulting to its constant. Only the testing
   * entry raises them (D7: every browser test shares 127.0.0.1); startSite's
   * real entry never passes them.
   */
  limits?: { api?: Limit; signIn?: Limit; callbacks?: Limit; streamOpens?: Limit };
};

/**
 * The site and its API as a Hono app (phase 0c, D1). It holds no Discord
 * client: the bot's process starts it beside the bot (`startSite`), and its
 * own entry point (`main.ts`) runs it alone for tests and Playwright.
 */
export function createSite(options: SiteOptions = {}): Hono {
  const logError = options.logError ?? ((error, path) => console.error(`Site request ${path} failed:`, error));
  const app = new Hono();

  // First, so it also reaches 404s and errors (onError and notFound answer
  // inside it).
  app.use(async (c, next) => {
    await next();
    applySecurityHeaders(c.res.headers, c.req.path, c.res.status);
  });

  const clock = options.auth?.now ?? options.now ?? (() => new Date());
  const site = {
    directory: options.directory ?? EMPTY_DIRECTORY,
    allowedServerIds: Object.freeze([...(options.allowedServerIds ?? [])]),
    now: clock,
  };
  provideSiteContext(app, site);

  guardedRoute(app, "GET", "/health", (c) => c.json({ ok: true }));
  guardedRoute(app, "GET", "/robots.txt", (c) => c.text(ROBOTS_TXT));

  // Origin guard, then rate limit, then body limit: a cross-site request
  // never counts toward anyone's limit, and an oversized body still does.
  app.use(originGuard(options.siteOrigin));
  // The live-update stream has its own limit on opens (events.ts), so a
  // flaky connection's reconnects never use up its pages' API limit.
  const apiLimit = rateLimitGuard({ ...(options.limits?.api ?? API_LIMIT), now: () => clock().getTime() });
  app.use("/api/*", (c, next) => (c.req.path === "/api/events" ? next() : apiLimit(c, next)));
  const limit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: "too_large" }, 413) });
  app.use("/api/*", limit);
  app.use("/auth/*", limit);

  authRoutes(app, options.auth, options.limits);
  homeRoutes(app);
  setupRoutes(app, options.endSessionsIfRefused);
  rosterRoutes(app);
  manageRoutes(app);
  archiveRoutes(app);
  raidRoutes(app);
  scheduleRoutes(app);
  lineupRoutes(app);
  lineupPostRoutes(app);
  meRoutes(app);
  viewAsRoutes(app);
  playerRoutes(app);
  postRoutes(app);
  requestRoutes(app);
  const opens = options.limits?.streamOpens;
  eventRoutes(app, {
    ...options.events,
    ...(opens ? { opensPerWindow: opens.limit, opensWindowMs: opens.windowMs } : {}),
    site,
    logError,
  });
  options.routes?.(app);

  // Any other /api path is a 404, and nothing under /api or /auth is ever
  // answered with a page.
  app.all("/api", (c) => c.json({ error: "not_found" }, 404));
  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));
  app.all("/auth/*", (c) => c.json({ error: "not_found" }, 404));

  // No hidden file or folder (.env, .git) is ever served, even if one lands
  // among the built pages.
  app.use("/*", async (c, next) => {
    if (/(^|[/\\])\./.test(decodeSafely(c.req.path))) return c.json({ error: "not_found" }, 404);
    return next();
  });

  const staticDir = options.staticDir;
  if (staticDir && existsSync(join(staticDir, "index.html"))) {
    app.use("/*", serveStatic({ root: staticDir }));
    // Every other page is the app's own route (TanStack Router, from D2),
    // so it gets index.html; a missing asset is still a 404.
    app.get("/*", async (c, next) => {
      if (c.req.path.startsWith("/assets/")) return next();
      return serveStatic({ root: staticDir, path: "index.html" })(c, next);
    });
  }

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((error, c) => {
    logError(error, c.req.path);
    const body = options.showErrorDetails ? { error: "server_error", message: String(error) } : { error: "server_error" };
    return c.json(body, 500);
  });

  return app;
}

/** A path with its percent-escapes decoded (repeatedly, so %252e is caught too), or as it was if they're malformed. */
function decodeSafely(path: string): string {
  let current = path;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}
