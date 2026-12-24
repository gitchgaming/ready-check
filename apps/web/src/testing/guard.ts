// TESTS AND PLAYWRIGHT ONLY (never built): the testing site empties and
// reseeds its database, so it refuses to start against anything but a
// local test database, under NODE_ENV=test. Run by hand with the dev .env,
// or under `railway run`, it stops before touching anything.

/** The only databases the testing site may empty. */
export const TEST_DATABASE_NAMES = ["ready_check_e2e", "ready_check_test"] as const;
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Why the testing site mustn't run here, or undefined when it may. */
export function testingRefusal(env: NodeJS.ProcessEnv): string | undefined {
  if (env.NODE_ENV !== "test") return "NODE_ENV isn't test";
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL ?? "");
  } catch {
    return "DATABASE_URL isn't a URL";
  }
  if (!url.protocol.startsWith("postgres")) return "DATABASE_URL isn't Postgres";
  if (!LOCAL_HOSTS.includes(url.hostname)) return "the database isn't on this machine";
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!(TEST_DATABASE_NAMES as readonly string[]).includes(name)) return "the database isn't a test database";
  return undefined;
}

/** Stops the process, before anything is touched, unless this is a local test database. */
export function refuseUnlessTestDatabase(env: NodeJS.ProcessEnv = process.env): void {
  const refusal = testingRefusal(env);
  if (!refusal) return;
  console.error(`The testing site won't start: ${refusal}. It empties its database, so it runs only on a local test database under NODE_ENV=test.`);
  process.exit(1);
}
