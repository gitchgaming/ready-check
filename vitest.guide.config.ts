import { defineConfig } from "vitest/config";
import base from "./vitest.config.js";

// The user guide's Discord messages (e2e/guide/discord.capture.ts), drawn by
// the bot's own code on the tests' own database. Part of `npm run guide:shots`.
export default defineConfig({
  ...base,
  test: { ...base.test, include: ["e2e/guide/**/*.capture.ts"], env: { ...base.test?.env, FEATURE_RAIDERS_ON_SITE: "1" } },
});
