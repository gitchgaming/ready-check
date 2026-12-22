import { describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { FILE_DB_PREFIX, TEMPLATE_DB } from "../../../../test/testDatabase.js";

// The harness's promise to every other test file: a database of its own,
// migrated and empty, never the template.
describe("each test file's database", () => {
  it("is this file's own copy of the template, migrated and empty", async () => {
    const [{ name }] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    expect(name.startsWith(FILE_DB_PREFIX)).toBe(true);
    expect(name).not.toBe(TEMPLATE_DB);
    expect(await prisma.raidTeam.count()).toBe(0);
  });
});
