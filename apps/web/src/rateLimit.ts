import { isIPv4, isIPv6 } from "node:net";
import type { Context, MiddlewareHandler } from "hono";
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
    /** How many keys it holds (old ones are dropped once it passes 10,000). */
    size(): number {
      return windows.size;
    },
    /** Milliseconds until the key's window ends (0 if it has none). */
    retryAfterMs(key: string): number {
      const w = windows.get(key);
      return w ? Math.max(0, w.start + options.windowMs - now()) : 0;
    },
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
 * The key a limit counts under: an IPv4 address as is, an IPv6 address by its
 * /64 (one home or phone gets a whole /64, so single addresses would be free
 * to rotate), anything else as is.
 */
export function addressKey(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped && isIPv4(mapped[1]!)) return mapped[1]!;
  if (isIPv4(address) || !isIPv6(address)) return address;
  const [head = "", tail = ""] = address.toLowerCase().split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = address.includes("::") ? (tail ? tail.split(":") : []) : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups = [...headGroups, ...Array<string>(Math.max(missing, 0)).fill("0"), ...tailGroups];
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(":")}::/64`;
}

/** The API's limit per address: 300 requests in 5 minutes. */
export const API_LIMIT = { limit: 300, windowMs: 5 * 60 * 1000 };

/** Limits requests per address; over the limit, 429 with Retry-After. */
export function rateLimitGuard(options: { limit: number; windowMs: number; now: () => number }): MiddlewareHandler {
  const limiter = createRateLimiter(options);
  return async (c, next) => {
    const key = addressKey(clientAddress(c));
    if (!limiter.hit(key)) {
      c.header("Retry-After", String(Math.max(1, Math.ceil(limiter.retryAfterMs(key) / 1000))));
      return c.json({ error: "rate_limited" }, 429);
    }
    return next();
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
