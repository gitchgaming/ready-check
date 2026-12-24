import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { createSite, ROBOTS_TXT, type SiteOptions } from "../../src/app.js";
import { cacheControlFor, SECURITY_HEADERS } from "../../src/headers.js";

/** What a browser sends on a request from the site itself (D3's origin guard). */
const SAME_ORIGIN = { "sec-fetch-site": "same-origin" };

// Built pages for the tests: an index.html, one hashed asset and a hidden
// file, inside a folder whose parent holds a secret the site must never serve.
const SECRET = "secret-outside-the-pages";
function builtPages(): string {
  const parent = mkdtempSync(join(tmpdir(), "site-"));
  writeFileSync(join(parent, "package.json"), SECRET);
  const dir = join(parent, "public");
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Ready Check</title>");
  writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log('hi')");
  writeFileSync(join(dir, ".env"), SECRET);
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
    ["the bare API path", "/api", 404],
    ["a hidden file", "/.env", 404],
  ];

  it.each(cases)("are on %s (%s)", async (_what, path, status) => {
    const res = await site().request(path);
    expect(res.status).toBe(status);
    expectSecurityHeaders(res);
    expect(res.headers.get("Cache-Control")).toBe(cacheControlFor(path));
  });

  it("are on an error", async () => {
    const res = await site().request("/boom", { method: "POST", headers: SAME_ORIGIN });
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
    const paths = [
      "/../package.json",
      "/%2e%2e/package.json",
      "/%252e%252e/package.json",
      "/..%5cpackage.json",
      "/assets/..%2f..%2fpackage.json",
      "/assets/%2e%2e%5c..%5cpackage.json",
    ];
    for (const path of paths) {
      const res = await site().request(path);
      expect(await res.text(), path).not.toContain(SECRET);
    }
  });

  it("never serves a hidden file, however it's spelled", async () => {
    for (const path of ["/.env", "/%2eenv", "/%252eenv", "/assets/../.env"]) {
      const res = await site().request(path);
      expect(await res.text(), path).not.toContain(SECRET);
    }
  });

  it("answers JSON, not a page, anywhere under /api", async () => {
    for (const path of ["/api", "/api/", "/api/nothing", "/auth/nothing"]) {
      const res = await site().request(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("Content-Type"), path).toContain("application/json");
    }
  });

  it("answers HEAD on a page, and refuses other methods there", async () => {
    const head = await site().request("/guilds/setup", { method: "HEAD" });
    expect(head.status).toBe(200);
    expectSecurityHeaders(head);
    for (const method of ["POST", "OPTIONS", "DELETE"]) {
      // Same-origin, so the origin guard (D3) lets it reach the routes.
      const res = await site().request("/guilds/setup", { method, headers: SAME_ORIGIN });
      expect(res.status, method).toBe(404);
      expectSecurityHeaders(res);
    }
  });
});

describe("a request that throws", () => {
  it("logs and answers 500 without the error by default, as in production", async () => {
    const logError = vi.fn();
    const res = await site({ logError }).request("/boom", { method: "POST", headers: SAME_ORIGIN });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({ message: "kaboom" }), "/boom");
  });

  it("names the error, but never its stack, when details are on", async () => {
    const res = await site({ showErrorDetails: true }).request("/boom", { method: "POST", headers: SAME_ORIGIN });
    const body = await res.text();
    expect(body).toContain("kaboom");
    expect(body).not.toMatch(/\bat .*\.ts:\d+/);
  });
});

describe("the pages' HTML", () => {
  it("has no inline script or style, which the CSP would block", () => {
    const html = readFileSync(fileURLToPath(new URL("../../client/index.html", import.meta.url)), "utf8");
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style\b/);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).toContain('name="robots" content="noindex, nofollow"');
  });
});
