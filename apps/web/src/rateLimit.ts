import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";

/**
 * A fixed-window counter per key, in memory (one process). D2 uses it on
 * sign-in, whose callback calls Discord: Discord bans an IP that makes too
 * many failed requests, and the bot shares that IP. D3 extends it to the API.
 */
export function createRateLimiter(options: { limit: number; windowMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return {
    /** Counts one request for the key; false once the key is over its limit for this window. */
    hit(key: string): boolean {
      const t = now();
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (t - w.start >= options.windowMs) windows.delete(k);
      }
      const w = windows.get(key);
      if (!w || t - w.start >= options.windowMs) {
        windows.set(key, { start: t, count: 1 });
        return true;
      }
      w.count += 1;
      return w.count <= options.limit;
    },
  };
}

/**
 * The client's address. Behind Railway's proxy it's the last X-Forwarded-For
 * entry, the one the proxy itself added (anything before it is whatever the
 * client sent). Without the header, the socket's address.
 */
export function clientAddress(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    const last = forwarded.split(",").pop()?.trim();
    if (last) return last;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}
