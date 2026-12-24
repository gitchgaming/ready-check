import { expect, it } from "vitest";
import { testingRefusal } from "../../src/testing/guard.js";

// D7 (security): the testing site empties its database, so it starts only on
// a local test database under NODE_ENV=test.
const ok = { NODE_ENV: "test", DATABASE_URL: "postgresql://ready_check_app:app@127.0.0.1:54329/ready_check_e2e" };

it("starts on the browser tests' own database", () => {
  expect(testingRefusal(ok)).toBeUndefined();
  expect(testingRefusal({ ...ok, DATABASE_URL: "postgresql://postgres@localhost:5432/ready_check_e2e" })).toBeUndefined();
});

it.each([
  ["staging's private URL", "postgresql://postgres:secret@postgres.railway.internal:5432/railway"],
  ["a Railway proxy URL", "postgresql://postgres:secret@monorail.proxy.rlwy.net:12345/railway"],
  ["the dev database", "postgresql://postgres:postgres@localhost:5432/ready_check"],
  ["a local database with another name", "postgresql://postgres@127.0.0.1:5432/railway"],
  ["a test-like name on another host", "postgresql://postgres@db.example.com:5432/ready_check_e2e"],
  ["SQLite", "file:/data/prod.db"],
  ["nothing", ""],
])("refuses %s", (_label, url) => {
  expect(testingRefusal({ ...ok, DATABASE_URL: url })).toBeDefined();
});

it.each([undefined, "production", "development"])("refuses NODE_ENV=%s", (nodeEnv) => {
  expect(testingRefusal({ ...ok, NODE_ENV: nodeEnv })).toBeDefined();
});
