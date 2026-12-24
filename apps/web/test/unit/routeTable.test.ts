import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { ACTION_RULES } from "@ready-check/core/accessControl.js";
import { createSite } from "../../src/app.js";
import { PAGE_PATHS, ROUTE_ACTIONS, guardedRoute } from "../../src/access.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// D4: every API route names its action in one table, so a new route can't
// forget access control. Catch-alls registered with app.all/app.use are the
// 404 handlers and middleware, not routes.

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const site = () => createSite({ directory: new FakeSiteDirectory(), allowedServerIds: [], logError: () => {} });

describe("ROUTE_ACTIONS", () => {
  it("names every API route the site registers", () => {
    const missing = site()
      .routes.filter((r) => METHODS.has(r.method) && (r.path === "/api" || r.path.startsWith("/api/")))
      .map((r) => `${r.method} ${r.path}`)
      .filter((key) => !(key in ROUTE_ACTIONS));
    expect(missing).toEqual([]);
  });

  it("names only real actions, or public or session", () => {
    const unknown = Object.entries(ROUTE_ACTIONS)
      .filter(([, action]) => action !== "public" && action !== "session" && !Object.hasOwn(ACTION_RULES, action))
      .map(([key]) => key);
    expect(unknown).toEqual([]);
  });

  it("has no entry for a route that doesn't exist", () => {
    const registered = new Set(site().routes.map((r) => `${r.method} ${r.path}`));
    const stale = Object.keys(ROUTE_ACTIONS).filter((key) => !key.includes("*") && !registered.has(key));
    expect(stale).toEqual([]);
  });

  it("keys entries as METHOD /path", () => {
    for (const key of Object.keys(ROUTE_ACTIONS)) expect(key).toMatch(/^(GET|POST|PUT|PATCH|DELETE|HEAD|ALL) \/\S*$/);
  });

  it("guards the home API with site.enter and leaves only the session read public", () => {
    expect(ROUTE_ACTIONS["GET /api/home"]).toBe("site.enter");
    expect(ROUTE_ACTIONS["GET /api/session"]).toBe("public");
    const publicApi = Object.entries(ROUTE_ACTIONS)
      .filter(([key, action]) => action === "public" && / \/api(\/|$)/.test(key))
      .map(([key]) => key);
    expect(publicApi).toEqual(["GET /api/session"]);
  });
});

describe("guardedRoute", () => {
  it("refuses at startup to register a route the table doesn't name", () => {
    expect(() => guardedRoute(new Hono(), "GET", "/api/not-in-the-table", (c) => c.json({}))).toThrow();
  });
});

describe("PAGE_PATHS", () => {
  it("lists the app's pages", () => {
    expect([...PAGE_PATHS].sort()).toEqual(["/", "/signin-failed"]);
  });
});
