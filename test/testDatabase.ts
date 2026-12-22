// The Postgres database the tests use. TEST_DATABASE_URL overrides it (CI sets
// it to its Postgres service); the default is a server on this machine.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5432/ready_check_test";
