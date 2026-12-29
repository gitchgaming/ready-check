import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import type { Character } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { fakeAutocomplete, fakeChatInput, fakeClient, fakeGuild, fakeMember, type FakeGuild } from "../../../../test/discord.js";
import { makeCharacter, makeGuild, makeGuildMember, makePerson, resetForever } from "../../../../test/forever.js";

// The small /profile: fix a character's name or specs, privately.

const SERVER = "300000000000000001";
const ME = "310000000000000003";
const OTHER = "310000000000000004";
let server: FakeGuild;
let client: ReturnType<typeof fakeClient>;
let grom: Character;
let theirs: Character;
const commands = () => new Map(commandList({}).map((c) => [c.data.name, c]));
const as = (userId: string) => ({ guild: server as never, userId, client, member: server.members.cache.get(userId) ?? null });
async function run<T>(i: T): Promise<T> {
  await routeInteraction(i as never, client as never, commands());
  return i;
}
const profile = (options: Record<string, unknown> = {}, userId = ME) => run(fakeChatInput({ commandName: "profile", options, ...as(userId) }));
const said = (i: { replies: { content?: string }[] }) => i.replies.at(-1)!.content!;

beforeEach(async () => {
  await resetForever();
  resetMembersCached();
  const guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  const me = await makePerson({ discordId: ME, displayName: "Me" });
  const other = await makePerson({ discordId: OTHER, displayName: "Other" });
  await makeGuildMember(guild, me);
  await makeGuildMember(guild, other);
  grom = await makeCharacter(me, { firstName: "Grom", lastName: "Shieldd", class: "WARRIOR" }, { spec: "Protection", role: "TANK" });
  theirs = await makeCharacter(other, { firstName: "Jaina", lastName: "Frost", class: "MAGE" }, { spec: "Frost", role: "DAMAGE" });
  await prisma.characterNameClaim.createMany({ data: [{ guildId: guild.id, characterId: theirs.id, nameKey: "jaina frost" }, { guildId: guild.id, characterId: grom.id, nameKey: "grom shieldd" }] });
  server = fakeGuild({ id: SERVER, members: [fakeMember({ id: ME, name: "Me" }), fakeMember({ id: OTHER, name: "Other" })] });
  client = fakeClient({ guilds: [server as never] });
  markMembersCached(SERVER);
});

describe("/profile", () => {
  it("lists my characters, and fixes a name and specs", async () => {
    expect(said(await profile())).toBe("### Your characters\n- **Grom Shieldd** · Warrior · Protection (Tank)\n-# Fix a name or spec with /profile character: and the parts to change.");
    const specs = (await run(fakeAutocomplete({ commandName: "profile", focused: "off", options: { off: "" }, ...as(ME) }))).responses.at(-1)!;
    expect(specs[0]).toEqual({ name: "No off-spec", value: "none" });
    expect(specs.map((s) => s.value)).toContain("Arms");
    const fixed = await profile({ character: grom.id, last: "Shield", off: "Arms" });
    expect(said(fixed)).toContain("Saved. Your character is now **Grom Shield**.");
    expect(said(fixed)).toContain("- **Grom Shield** · Warrior · Protection (Tank), off-spec Arms (Damage)");
    expect(said(await profile({ character: grom.id, off: "none" }))).toContain("- **Grom Shield** · Warrior · Protection (Tank)\n");
  });

  it("refuses a bad name, a taken name, a spec from another class and someone else's character", async () => {
    expect(said(await profile({ character: grom.id, first: "G" }))).toBe("First name: 2 to 12 letters, as the game shows them. Accents are fine.");
    expect(said(await profile({ character: grom.id, first: "Jaina", last: "Frost" }))).toBe("That name is taken in one of your guilds. Check the spelling.");
    expect(said(await profile({ character: grom.id, main: "Frost" }))).toBe("Pick a spec from the list for that character's class, and an off-spec that isn't the same.");
    expect(said(await profile({ character: theirs.id, first: "Mine" }))).toBe("That isn't one of your characters.");
    expect((await prisma.character.findUniqueOrThrow({ where: { id: theirs.id } })).firstName).toBe("Jaina");
  });
});
