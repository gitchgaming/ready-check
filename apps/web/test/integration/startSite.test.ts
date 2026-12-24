import { afterEach, describe, expect, it, vi } from "vitest";
import { logUnhandledRejections, showsErrorDetails, startSite, type RunningSite } from "../../src/start.js";

// The site shares the bot's process (phase 0c), so nothing it does may stop
// that process: not a request that throws, not a port that's taken.
const running: RunningSite[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((site) => site.close()));
  vi.restoreAllMocks();
});

async function start(options: Parameters<typeof startSite>[0] = {}) {
  const site = await startSite({ port: 0, hostname: "127.0.0.1", logError: () => {}, ...options });
  if (site) running.push(site);
  return site;
}

describe("startSite", () => {
  it("serves on its port", async () => {
    const site = await start();
    expect(site).not.toBeNull();
    const res = await fetch(`http://127.0.0.1:${site!.port}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("keeps serving after a request throws", async () => {
    const site = await start({
      routes: (app) => {
        app.get("/boom", () => {
          throw new Error("kaboom");
        });
        app.get("/boom-later", async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          throw new Error("kaboom, later");
        });
      },
    });
    const base = `http://127.0.0.1:${site!.port}`;
    expect((await fetch(`${base}/boom`)).status).toBe(500);
    expect((await fetch(`${base}/boom-later`)).status).toBe(500);
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it("logs and gives up, without throwing, when its port is taken", async () => {
    const first = await start();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const second = await start({ port: first!.port });
    expect(second).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("carries on without it"), expect.anything());
  });
});

describe("error details", () => {
  it("show only in development and tests", () => {
    expect(showsErrorDetails({ NODE_ENV: "development" })).toBe(true);
    expect(showsErrorDetails({ NODE_ENV: "test" })).toBe(true);
    expect(showsErrorDetails({ NODE_ENV: "production" })).toBe(false);
    expect(showsErrorDetails({ NODE_ENV: "staging" })).toBe(false);
    expect(showsErrorDetails({})).toBe(false);
  });

  it("stay hidden from a real server outside development and tests", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const site = await start({
        routes: (app) => {
          app.get("/boom", () => {
            throw new Error("kaboom");
          });
        },
      });
      const res = await fetch(`http://127.0.0.1:${site!.port}/boom`);
      expect(await res.json()).toEqual({ error: "server_error" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("logUnhandledRejections", () => {
  it("logs a promise rejected with nobody waiting, instead of stopping the process", () => {
    const log = vi.fn();
    const before = process.listenerCount("unhandledRejection");
    const stop = logUnhandledRejections(log);
    expect(process.listenerCount("unhandledRejection")).toBe(before + 1);
    try {
      const reason = new Error("nobody awaited me");
      process.emit("unhandledRejection", reason, Promise.resolve());
      expect(log).toHaveBeenCalledWith(reason);
    } finally {
      stop();
    }
    expect(process.listenerCount("unhandledRejection")).toBe(before);
  });
});
