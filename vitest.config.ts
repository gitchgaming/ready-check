import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { TEST_DATABASE_URL } from "./test/testDatabase.js";

// Tests run the workspaces' TypeScript sources directly, so core's package
// name resolves to its src/ rather than its built dist/.
const coreSrc = fileURLToPath(new URL("./packages/core/src/", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [{ find: /^@ready-check\/core\/(.*)\.js$/, replacement: `${coreSrc}$1.ts` }],
  },
  test: {
    // Each workspace keeps its tests in its own test/; the shared harness
    // (database factories, discord.js fakes, the test world) is in test/.
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // One Postgres database shared by every test file, so files run one at a time.
    env: { DATABASE_URL: TEST_DATABASE_URL },
    globalSetup: ["test/globalSetup.ts"],
    fileParallelism: false,
    coverage: {
      provider: "v8",
      include: ["packages/core/src/**/*.ts", "apps/bot/src/**/*.ts"],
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
      ],
      reporter: ["text", "html"],
    },
  },
});
