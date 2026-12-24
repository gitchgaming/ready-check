import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSite, ROBOTS_TXT, type SiteOptions } from "../../src/app.js";
import { cacheControlFor, SECURITY_HEADERS } from "../../src/headers.js";

// Built pages for the tests: an index.html and one hashed asset.
function builtPages(): string {
  const dir = mkdtempSync(join(tmpdir(), "site-pages-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Ready Check</title>");
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log('hi')");
  return dir;
}

function site(options: SiteOptions = {}) {
  return createSite({
    staticDir: builtPages(),
    logError: () => {},
    routes: (app) => {
      app.post("/boom", () => {
        throw new Error("kaboom");
      });
    },
    ...options,
  });
}

function expectSecurityHeaders(res: Response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(res.headers.get(name), name).toBe(value);
  }
}

describe("the site's security headers", () => {
  it("has no inline script or style and can't be framed", () => {
    const csp = SECURITY_HEADERS["Content-Security-Policy"];
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
  });

  const cases: [string, string, number][] = [
    ["a page", "/", 200],
    ["one of the app's own routes", "/guilds/setup", 200],
    ["a built asset", "/assets/index-abc123.js", 200],
    ["the health check", "/health", 200],
    ["robots.txt", "/robots.txt", 200],
    ["a missing asset", "/assets/missing.js", 404],
    ["an unknown API route", "/api/nothing", 404],
  ];

  it.each(cases)("are on %s (%s)", async (_what, path, status) => {
    const res = await site().request(path);
    expect(res.status).toBe(status);
    expectSecurityHeaders(res);
    expect(res.headers.get("Cache-Control")).toBe(cacheControlFor(path));
  });

  it("are on an error", async () => {
    const res = await site().request("/boom", { method: "POST" });
    expect(res.status).toBe(500);
    expectSecurityHeaders(res);
    expect(res.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("are on a 404 when there are no built pages", async () => {
    const res = await createSite().request("/");
    expect(res.status).toBe(404);
    expectSecurityHeaders(res);
  });
});

describe("cacheControlFor", () => {
  it("never stores the API or the health check", () => {
    expect(cacheControlFor("/api/session")).toBe("no-store");
    expect(cacheControlFor("/api")).toBe("no-store");
    expect(cacheControlFor("/health")).toBe("no-store");
  });

  it("keeps hashed assets and rechecks pages", () => {
    expect(cacheControlFor("/assets/index-abc.js")).toBe("public, max-age=31536000, immutable");
    expect(cacheControlFor("/")).toBe("no-cache");
    expect(cacheControlFor("/apiary")).toBe("no-cache");
  });
});

describe("the site's routes", () => {
  it("answers the health check", async () => {
    const res = await site().request("/health");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("asks search engines to stay away", async () => {
    const res = await site().request("/robots.txt");
    expect(await res.text()).toBe(ROBOTS_TXT);
    expect(ROBOTS_TXT).toContain("Disallow: /");
  });

  it("serves the app's page for its own routes", async () => {
    const res = await site().request("/guilds/setup");
    expect(await res.text()).toContain("<title>Ready Check</title>");
  });

  it("never serves a file outside the built pages", async () => {
    for (const path of ["/../package.json", "/%2e%2e/package.json", "/assets/..%2f..%2fpackage.json"]) {
      const res = await site().request(path);
      expect(await res.text(), path).not.toContain('"name"');
    }
  });
});

describe("a request that throws", () => {
  it("logs and answers 500 without the error in production", async () => {
    const logError = vi.fn();
    const res = await site({ production: true, logError }).request("/boom", { method: "POST" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({ message: "kaboom" }), "/boom");
  });

  it("names the error but never its stack elsewhere", async () => {
    const res = await site().request("/boom", { method: "POST" });
    const body = await res.text();
    expect(body).toContain("kaboom");
    expect(body).not.toMatch(/\bat .*\.ts:\d+/);
  });
});
