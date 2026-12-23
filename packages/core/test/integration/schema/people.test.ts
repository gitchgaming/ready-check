import { beforeEach, describe, expect, it } from "vitest";
import { UNIQUE, expectRefused, makePerson, prisma, resetC1 } from "./rules.js";

beforeEach(resetC1);

describe("Person", () => {
  it("allows one row per Discord id", async () => {
    await makePerson({ discordId: "111111111111111111" });
    await makePerson({ discordId: "222222222222222222" });
    await expectRefused(makePerson({ discordId: "111111111111111111" }), UNIQUE);
  });

  it("keeps Discord ids past JavaScript's safe whole-number range exactly, as text", async () => {
    const discordId = "1234567890123456789";
    const person = await makePerson({ discordId });
    expect((await prisma.person.findUniqueOrThrow({ where: { id: person.id } })).discordId).toBe(discordId);
  });
});

describe("Session", () => {
  it("is deleted with its person", async () => {
    const person = await makePerson();
    const other = await makePerson();
    const expiresAt = new Date("2027-01-01T00:00:00Z");
    await prisma.session.create({ data: { personId: person.id, tokenHash: "hash-a", expiresAt } });
    await prisma.session.create({ data: { personId: person.id, tokenHash: "hash-b", expiresAt } });
    await prisma.session.create({ data: { personId: other.id, tokenHash: "hash-c", expiresAt } });

    await prisma.person.delete({ where: { id: person.id } });

    expect(await prisma.session.findMany({ select: { tokenHash: true } })).toEqual([{ tokenHash: "hash-c" }]);
  });
});
