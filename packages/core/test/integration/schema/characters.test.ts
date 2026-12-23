import { beforeEach, describe, expect, it } from "vitest";
import { UNIQUE, expectRefused, makeCharacter, makeGuild, makePerson, prisma, resetC1 } from "./rules.js";

beforeEach(resetC1);

describe("Character names", () => {
  it("are unique per realm, ignoring capitals", async () => {
    const holder = await makePerson();
    const claimer = await makePerson();
    await makeCharacter(holder.id, { name: "Thrallgrim", realm: "Forever" });
    await expectRefused(makeCharacter(claimer.id, { name: "thrallgrim", realm: "Forever" }), UNIQUE);
    await expectRefused(makeCharacter(claimer.id, { name: "THRALLGRIM", realm: "Forever" }), UNIQUE);
    // The holder can't add it twice either.
    await expectRefused(makeCharacter(holder.id, { name: "Thrallgrim", realm: "Forever" }), UNIQUE);
  });

  it("can repeat on another realm", async () => {
    const person = await makePerson();
    await makeCharacter(person.id, { name: "Thrallgrim", realm: "Forever" });
    await makeCharacter(person.id, { name: "Thrallgrim", realm: "Eternal" });
    expect(await prisma.character.count()).toBe(2);
  });

  it("keep accents apart, as the game does (Arthás and Arthas are two names)", async () => {
    await makeCharacter((await makePerson()).id, { name: "Arthas" });
    await makeCharacter((await makePerson()).id, { name: "Arthás" });
    // Lower case still applies to accented letters.
    await expectRefused(makeCharacter((await makePerson()).id, { name: "ARTHÁS" }), UNIQUE);
  });

  it("don't clash with a character released by “forget me”, so it can be claimed again", async () => {
    const forgotten = await makePerson();
    const returning = await makePerson();
    await makeCharacter(forgotten.id, { name: "Thrallgrim", released: true });
    await makeCharacter(returning.id, { name: "Thrallgrim" });
    // Released twice over is fine too: released rows never count.
    await makeCharacter((await makePerson()).id, { name: "thrallgrim", released: true });
    expect(await prisma.character.count()).toBe(3);
  });

  it("clash again if a released character is taken back while its name is in use", async () => {
    const forgotten = await makePerson();
    const released = await makeCharacter(forgotten.id, { name: "Thrallgrim", released: true });
    await makeCharacter((await makePerson()).id, { name: "Thrallgrim" });
    await expectRefused(prisma.character.update({ where: { id: released.id }, data: { released: false } }), UNIQUE);
  });

  it("are checked on rename, not only on insert", async () => {
    await makeCharacter((await makePerson()).id, { name: "Thrallgrim" });
    const other = await makeCharacter((await makePerson()).id, { name: "Healbot" });
    await expectRefused(prisma.character.update({ where: { id: other.id }, data: { name: "THRALLGRIM" } }), UNIQUE);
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
