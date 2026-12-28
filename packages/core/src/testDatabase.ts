// The browser tests' guard (D7), shared by the testing site, which empties
// its database, and E5's seed step, which writes past dates: both run only
// on a local test database under NODE_ENV=test.

/** The only databases the testing site may empty or seed. */
export const TEST_DATABASE_NAMES = ["ready_check_e2e", "ready_check_test"] as const;
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Why this isn't a local test database under NODE_ENV=test, or undefined when it is. */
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

/** The prefix of Vitest's per-file copies of ready_check_test (test/databasePerFile.ts). */
const PER_FILE_PREFIX = "ready_check_test_f_";

/** Whether the database a connection is really on is a test database, by its own name. */
export function isTestDatabaseName(name: string): boolean {
  return (TEST_DATABASE_NAMES as readonly string[]).includes(name) || name.startsWith(PER_FILE_PREFIX);
}
