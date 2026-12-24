import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { InvalidDiscordId, personForDiscordUser } from "@ready-check/core/sessions.js";
import { resetForever } from "../../../../../test/forever.js";

// D2: sign-in finds or creates the Person for a Discord user. Only real
// Discord ids (snowflakes) get in, so a ghost: id never can.

beforeEach(resetForever);

describe("personForDiscordUser", () => {
  it("creates the person the first time, named by their global name", async () => {
    const person = await personForDiscordUser({ id: "123456789012345678", username: "ana", globalName: "Ana" });
    expect(person).toMatchObject({ discordId: "123456789012345678", displayName: "Ana", isTest: false });
  });

  it("falls back to the username", async () => {
    expect((await personForDiscordUser({ id: "123456789012345678", username: "ana", globalName: null })).displayName).toBe("ana");
    expect((await personForDiscordUser({ id: "223456789012345678", username: "bo" })).displayName).toBe("bo");
  });

  it("finds the same person again and updates their name", async () => {
    const first = await personForDiscordUser({ id: "123456789012345678", username: "ana", globalName: "Ana" });
    const again = await personForDiscordUser({ id: "123456789012345678", username: "ana", globalName: "Ana the Bold" });
    expect(again.id).toBe(first.id);
    expect(again.displayName).toBe("Ana the Bold");
    expect(await prisma.person.count()).toBe(1);
  });

  it.each(["12345678901234567", "12345678901234567890"])("accepts a %s-shaped snowflake", async (id) => {
    await expect(personForDiscordUser({ id, username: "x" })).resolves.toMatchObject({ discordId: id });
  });

  it.each([
    "ghost:0b7f6c1e-3a52-4d5e-9a61-0f2d9c4b8e11",
    "1234567890123456",
    "123456789012345678901",
    "",
    " 123456789012345678",
    "123456789012345678\n",
    "12345678901234567a",
  ])("refuses %j, writing nothing", async (id) => {
    await expect(personForDiscordUser({ id, username: "x" })).rejects.toBeInstanceOf(InvalidDiscordId);
    expect(await prisma.person.count()).toBe(0);
  });
});
