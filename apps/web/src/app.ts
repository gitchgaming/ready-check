import { existsSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { applySecurityHeaders } from "./headers.js";

/** robots.txt: nothing on the site is for search engines (see X-Robots-Tag). */
export const ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

export type SiteOptions = {
  /** The built pages (Vite's output); unset or missing, only the API and health check answer. */
  staticDir?: string;
  /** Production hides error details; elsewhere a 500 names the error, never its stack. */
  production?: boolean;
  /** Where a failed request is reported; the bot's log by default. */
  logError?: (error: unknown, path: string) => void;
  /** More routes, added before the pages' catch-all (tests use it to add a route that throws). */
  routes?: (app: Hono) => void;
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
    applySecurityHeaders(c.res.headers, c.req.path);
  });

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/robots.txt", (c) => c.text(ROBOTS_TXT));

  options.routes?.(app);

  // The API's routes arrive from D2 on; until then every /api path is a 404.
  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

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
    const body = options.production ? { error: "server_error" } : { error: "server_error", message: String(error) };
    return c.json(body, 500);
  });

  return app;
}
