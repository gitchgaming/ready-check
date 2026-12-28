// TESTS AND PLAYWRIGHT ONLY (never built): the testing site empties and
// reseeds its database, so it refuses to start against anything but a
// local test database, under NODE_ENV=test. Run by hand with the dev .env,
// or under `railway run`, it stops before touching anything. The check
// itself is core's, shared with E5's seed step.
import { testingRefusal } from "@ready-check/core/testDatabase.js";

export { TEST_DATABASE_NAMES, testingRefusal } from "@ready-check/core/testDatabase.js";

/** Stops the process, before anything is touched, unless this is a local test database. */
export function refuseUnlessTestDatabase(env: NodeJS.ProcessEnv = process.env): void {
  const refusal = testingRefusal(env);
  if (!refusal) return;
  console.error(`The testing site won't start: ${refusal}. It empties its database, so it runs only on a local test database under NODE_ENV=test.`);
  process.exit(1);
}
