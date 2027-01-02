import { defineConfig, devices } from "@playwright/test";

// The browser tests (D7): Chromium at phone and desktop sizes against the
// testing site (fake sign-in, fake Discord), which e2e/serve.ts starts on
// its own database. One worker, because every test shares that world and
// resets it first. Build the pages first: `npm run build`.

const PORT = Number(process.env.E2E_PORT ?? 4173);
const shared = { timezoneId: "America/Chicago", locale: "en-US" };

export default defineConfig({
  testDir: "e2e",
  // The guide's screenshots have their own config (playwright.guide.config.ts).
  testIgnore: ["guide/**"],
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Off by default, in CI too: a trace would hold a (fake) session cookie.
    // Debug one test with `npm run e2e -- --trace on`.
    trace: "off",
    video: "off",
    screenshot: "off",
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], ...shared } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, ...shared } },
  ],
  webServer: {
    command: "npx tsx --conditions=source e2e/serve.ts",
    url: `http://127.0.0.1:${PORT}/health`,
    // The plan's switches are on here, as the world has Freelancers and several teams.
    env: { PORT: String(PORT), NODE_ENV: "test", FEATURE_MULTIPLE_GUILDS: "1", FEATURE_MULTIPLE_TEAMS: "1", FEATURE_ALTS: "1", FEATURE_RAIDERS_ON_SITE: "1" },
    // Always a fresh server: one left running would serve an old build.
    reuseExistingServer: false,
    // SIGTERM, so serve.ts stops the embedded Postgres it started.
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    timeout: 120_000,
    stdout: "pipe",
  },
});
