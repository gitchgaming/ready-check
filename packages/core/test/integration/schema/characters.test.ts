import { beforeEach, describe, expect, it } from "vitest";
import { UNIQUE, expectRefused, makeCharacter, makeGuild, makePerson, prisma, resetC1 } from "./rules.js";

beforeEach(resetC1);

describe("Character names", () => {
  // Names are unique only within a guild, among its members' characters.
  // That spans tables, so core checks it (phase 1); the database allows any.
  it("can repeat across people, since uniqueness is per guild", async () => {
    await makeCharacter((await makePerson()).id, { firstName: "Thrallgrim", lastName: "Stormborn" });
    await makeCharacter((await makePerson()).id, { firstName: "Thrallgrim", lastName: "Stormborn" });
    expect(await prisma.character.count()).toBe(2);
  });

  it("keep accented letters as typed (Arthás stays Arthás)", async () => {
    const row = await makeCharacter((await makePerson()).id, { firstName: "Arthás", lastName: "Menethîl" });
    expect(await prisma.character.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      firstName: "Arthás",
      lastName: "Menethîl",
    });
  });
});

describe("CharacterSpec", () => {
  async function character() {
    return makeCharacter((await makePerson()).id);
  }

  it("allows one main spec and one off-spec per character", async () => {
    const { id: characterId } = await character();
    await prisma.characterSpec.create({ data: { characterId, spec: "Restoration", role: "HEALER", slot: "MAIN" } });
    await prisma.characterSpec.create({ data: { characterId, spec: "Feral", role: "TANK", slot: "OFF" } });
    expect(await prisma.characterSpec.count({ where: { characterId } })).toBe(2);
  });

  it("refuses a second main spec", async () => {
    const { id: characterId } = await character();
    await prisma.characterSpec.create({ data: { characterId, spec: "Restoration", role: "HEALER", slot: "MAIN" } });
    await expectRefused(
      prisma.characterSpec.create({ data: { characterId, spec: "Balance", role: "DAMAGE", slot: "MAIN" } }),
      UNIQUE,
    );
  });

  it("refuses a second off-spec", async () => {
    const { id: characterId } = await character();
    await prisma.characterSpec.create({ data: { characterId, spec: "Feral", role: "TANK", slot: "OFF" } });
    await expectRefused(
      prisma.characterSpec.create({ data: { characterId, spec: "Balance", role: "DAMAGE", slot: "OFF" } }),
      UNIQUE,
    );
  });

  it("refuses the same spec as both main and off", async () => {
    const { id: characterId } = await character();
    await prisma.characterSpec.create({ data: { characterId, spec: "Restoration", role: "HEALER", slot: "MAIN" } });
    await expectRefused(
      prisma.characterSpec.create({ data: { characterId, spec: "Restoration", role: "HEALER", slot: "OFF" } }),
      UNIQUE,
    );
  });

  it("is per character: two characters can each have a main", async () => {
    const a = await character();
    const b = await character();
    await prisma.characterSpec.create({ data: { characterId: a.id, spec: "Restoration", role: "HEALER", slot: "MAIN" } });
    await prisma.characterSpec.create({ data: { characterId: b.id, spec: "Restoration", role: "HEALER", slot: "MAIN" } });
    expect(await prisma.characterSpec.count()).toBe(2);
  });
});

describe("GuildCharacterNote", () => {
  it("is one per guild per character, and each guild keeps its own", async () => {
    const { id: characterId } = await makeCharacter((await makePerson()).id);
    const guild = await makeGuild({ serverId: "server-1" });
    const other = await makeGuild({ serverId: "server-2" });
    await prisma.guildCharacterNote.create({ data: { guildId: guild.id, characterId, officerNote: "Solid healer" } });
    await prisma.guildCharacterNote.create({ data: { guildId: other.id, characterId, officerNote: "Late twice" } });
    await expectRefused(
      prisma.guildCharacterNote.create({ data: { guildId: guild.id, characterId, officerNote: "Again" } }),
      UNIQUE,
    );
  });
});
