import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.js";

// The user guide's screenshots (`npm run guide:shots`, after `npm run build`):
// e2e/guide/shots.spec.ts takes each website shot at desktop and phone size
// on the browser tests' world, and draws the Discord ones from the bot's own
// messages. It writes apps/web/client/public/guide/shots/ and the guide's
// shots.ts. Never part of `npm run e2e`, as it writes into the repository.

const shared = { timezoneId: "America/Chicago", locale: "en-US", deviceScaleFactor: 2 };

export default defineConfig({
  ...base,
  testDir: "e2e/guide",
  testIgnore: [],
  reporter: "list",
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...shared, viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { ...devices["Pixel 7"], ...shared, viewport: { width: 390, height: 844 } } },
  ],
});
