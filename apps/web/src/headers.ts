// The security headers on every response the site sends: pages, assets, the
// API, 404s and errors alike (phase 0c, D1). The plan's Security section and
// the 0c security review set them.

/**
 * Only this site's own scripts, styles, images and connections; no inline
 * script or style, no plugins, no framing, and forms post only here. Images
 * may be data: URLs (small icons inlined by the build) and Discord server
 * icons from its CDN (the wizard's server card; setup.ts's discordImage).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https://cdn.discordapp.com",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Browser features the site never uses, turned off for it and anything it loads. */
export const PERMISSIONS_POLICY = [
  "camera=()",
  "microphone=()",
  "geolocation=()",
  "payment=()",
  "usb=()",
  "browsing-topics=()",
].join(", ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  // A year, once a browser has seen the site over HTTPS (Railway's addresses
  // are HTTPS only). Not preloaded: the address may still change.
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  // The older header for browsers that ignore frame-ancestors.
  "X-Frame-Options": "DENY",
  // Never send a page's address (which can carry a sign-in code) to another site.
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": PERMISSIONS_POLICY,
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  // Kept out of search engines until the security review at the end of phase 1.
  "X-Robots-Tag": "noindex, nofollow",
};

/**
 * How long a browser may keep a response. The API and the health check are
 * never stored; built assets carry a content hash in their name, so they may
 * be kept for good; pages are checked again on every visit.
 */
export function cacheControlFor(path: string): string {
  if (path === "/api" || path.startsWith("/api/") || path.startsWith("/auth/") || path === "/health") return "no-store";
  if (path.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  return "no-cache";
}

export function applySecurityHeaders(headers: Headers, path: string, status = 200): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  // A refusal (cross-site, rate-limited) is never stored, whatever the path.
  headers.set("Cache-Control", status === 403 || status === 429 ? "no-store" : cacheControlFor(path));
}
