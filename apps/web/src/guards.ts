import type { Context, MiddlewareHandler } from "hono";

// The origin guard (phase 0c, D3): a request that changes something must come
// from the site's own pages, so another site can't make a signed-in browser
// post here (cross-site request forgery). SameSite=Lax cookies already stop
// most of it; this is the second lock.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The one origin allowed to send changes: SITE_URL's, or else the request's own. */
export function allowedOrigin(c: Context, siteOrigin?: string): string {
  return siteOrigin ?? new URL(c.req.url).origin;
}

export function originGuard(siteOrigin?: string): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const origin = c.req.header("origin");
    const sameOrigin =
      origin !== undefined ? origin === allowedOrigin(c, siteOrigin) : c.req.header("sec-fetch-site") === "same-origin";
    if (!sameOrigin) return c.json({ error: "cross_site" }, 403);
    return next();
  };
}
