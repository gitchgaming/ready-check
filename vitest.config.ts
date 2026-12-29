import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests run the workspaces' TypeScript sources directly, so core's package
// name resolves to its src/ rather than its built dist/; the same for the site.
const coreSrc = fileURLToPath(new URL("./packages/core/src/", import.meta.url));
const webSrc = fileURLToPath(new URL("./apps/web/src/", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@ready-check\/core\/(.*)\.js$/, replacement: `${coreSrc}$1.ts` },
      { find: /^@ready-check\/web\/(.*)\.js$/, replacement: `${webSrc}$1.ts` },
    ],
  },
  test: {
    // Each workspace keeps its tests in its own test/; the shared harness
    // (database factories, discord.js fakes, the test world) is in test/.
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "tools/*/test/**/*.test.ts"],
    // Each test file gets its own Postgres database, copied from a template that
    // globalSetup migrates once per run, so files run in parallel.
    globalSetup: ["test/globalSetup.ts"],
    setupFiles: ["test/databasePerFile.ts"],
    // The three switches are on in tests, as everything was built with them;
    // each switch's own tests turn it off (setFeatures in core's features.ts).
    env: { FEATURE_FREELANCERS: "1", FEATURE_MULTIPLE_GUILDS: "1", FEATURE_MULTIPLE_TEAMS: "1", FEATURE_ALTS: "1" },
    coverage: {
      provider: "v8",
      include: ["packages/core/src/**/*.ts", "apps/bot/src/**/*.ts", "apps/web/src/**/*.ts"],
      // Generated client, and entry points that need a live Discord connection.
      exclude: [
        "packages/core/src/generated/**",
        "apps/bot/src/index.ts",
        "apps/bot/src/clear-global-commands.ts",
        "apps/bot/src/deploy-commands.ts",
        "apps/bot/src/deploy-emojis.ts",
        "apps/bot/src/deploy-branch.ts",
        "apps/bot/src/deploy-staging.ts",
        "apps/bot/src/stop-staging.ts",
        "apps/bot/src/prepare-db.ts",
        "apps/bot/src/backup-before-deploy.ts",
        "apps/bot/src/write-release-info.ts",
        "apps/bot/src/lib/railway.ts",
        "apps/web/src/main.ts",
      ],
      reporter: ["text", "html"],
    },
  },
});
