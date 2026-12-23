import { describe, expect, it } from "vitest";
import { databaseName, maintenanceUrl, pgTool, redactUrl, withDatabaseName } from "../../src/lib/postgres.js";

const url = "postgresql://postgres:s3cret@postgres.railway.internal:5432/railway";

describe("redactUrl", () => {
  it("hides the password, so boot logs never show it", () => {
    expect(redactUrl(url)).toBe("postgresql://postgres:***@postgres.railway.internal:5432/railway");
    expect(redactUrl("postgresql://postgres@localhost:5432/ci")).toBe("postgresql://postgres@localhost:5432/ci");
  });
});

describe("database names", () => {
  it("reads and swaps the database a URL names, keeping the server and credentials", () => {
    expect(databaseName(url)).toBe("railway");
    expect(withDatabaseName(url, "railway_restore")).toBe(
      "postgresql://postgres:s3cret@postgres.railway.internal:5432/railway_restore",
    );
    expect(maintenanceUrl(url)).toBe("postgresql://postgres:s3cret@postgres.railway.internal:5432/postgres");
  });

  it("refuses a URL without a database", () => {
    expect(() => databaseName("postgresql://postgres@localhost:5432")).toThrow(/must name its database/);
  });
});

describe("pgTool", () => {
  it("uses PG_BIN when set, else PATH", () => {
    expect(pgTool("pg_dump", { PG_BIN: "/opt/pg/bin" })).toBe("/opt/pg/bin/pg_dump");
    expect(pgTool("psql", {})).toBe("psql");
  });
});
