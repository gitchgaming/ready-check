import { beforeEach, describe, expect, it } from "vitest";
import { UNIQUE, expectRefused, makeGuild, makePerson, makeTeam, prisma, resetC1 } from "./rules.js";

beforeEach(resetC1);

describe("Guild", () => {
  it("has a name unique within its server, and the same name on another server", async () => {
    await makeGuild({ serverId: "server-1", name: "Horde Raiders" });
    await makeGuild({ serverId: "server-2", name: "Horde Raiders" });
    await expectRefused(makeGuild({ serverId: "server-1", name: "Horde Raiders" }), UNIQUE);
  });

  it("can share a server with other guilds", async () => {
    await makeGuild({ serverId: "server-1", name: "First" });
    await makeGuild({ serverId: "server-1", name: "Second" });
    expect(await prisma.guild.count({ where: { serverId: "server-1" } })).toBe(2);
  });
});

describe("GuildRole", () => {
  it("maps a role once per guild", async () => {
    const guild = await makeGuild();
    const mapper = await makePerson();
    await prisma.guildRole.create({ data: { guildId: guild.id, roleId: "role-officer", level: "OFFICER", mappedById: mapper.id } });
    await expectRefused(
      prisma.guildRole.create({ data: { guildId: guild.id, roleId: "role-officer", level: "GUILD_LEADER", mappedById: mapper.id } }),
      UNIQUE,
    );
  });

  it("maps several roles at one level, and one role for two guilds", async () => {
    const guild = await makeGuild({ serverId: "server-1" });
    const other = await makeGuild({ serverId: "server-1" });
    const mapper = await makePerson();
    await prisma.guildRole.create({ data: { guildId: guild.id, roleId: "role-officer", level: "OFFICER", mappedById: mapper.id } });
    await prisma.guildRole.create({ data: { guildId: guild.id, roleId: "role-raid-lead", level: "OFFICER", mappedById: mapper.id } });
    await prisma.guildRole.create({ data: { guildId: other.id, roleId: "role-officer", level: "OFFICER", mappedById: mapper.id } });
    expect(await prisma.guildRole.count()).toBe(3);
  });
});

describe("GuildMember", () => {
  it("is one row per person per guild, so asking again reuses the row", async () => {
    const guild = await makeGuild();
    const person = await makePerson();
    const row = await prisma.guildMember.create({ data: { guildId: guild.id, personId: person.id } });
    await expectRefused(prisma.guildMember.create({ data: { guildId: guild.id, personId: person.id } }), UNIQUE);

    // Declined, then asking again: the same row goes back to pending.
    await prisma.guildMember.update({ where: { id: row.id }, data: { status: "DECLINED" } });
    await prisma.guildMember.update({ where: { id: row.id }, data: { status: "PENDING" } });
    expect(await prisma.guildMember.count()).toBe(1);
  });

  it("lets one person belong to several guilds", async () => {
    const person = await makePerson();
    for (const guild of [await makeGuild(), await makeGuild()]) {
      await prisma.guildMember.create({ data: { guildId: guild.id, personId: person.id } });
    }
    expect(await prisma.guildMember.count({ where: { personId: person.id } })).toBe(2);
  });
});

describe("Team", () => {
  it("has a name unique within its guild, and the same name in another guild", async () => {
    const guild = await makeGuild();
    const other = await makeGuild();
    await makeTeam(guild.id, "Mythic");
    await makeTeam(other.id, "Mythic");
    await expectRefused(makeTeam(guild.id, "Mythic"), UNIQUE);
  });
});

describe("Guild names ignoring case (D5)", () => {
  // Rule: guild_name_ci. A unique index on (serverId, lower(name)), so
  // "Ascend" and "ascend" can't share a server, even when two creates race.
  it("refuses the same name in other capitals in the same server", async () => {
    await makeGuild({ serverId: "server-1", name: "Ascend" });
    await expectRefused(makeGuild({ serverId: "server-1", name: "ASCEND" }), UNIQUE);
  });

  it("allows it in another server", async () => {
    await makeGuild({ serverId: "server-1", name: "Ascend" });
    await makeGuild({ serverId: "server-2", name: "ascend" });
    expect(await prisma.guild.count()).toBe(2);
  });

  // Accented capitals (É and é) are core's to fold: the database's lower()
  // follows its locale, which is C in the tests and may differ on Railway, and
  // an explicit collation such as pg_c_utf8 breaks restores into a database
  // that isn't UTF8. See guilds/guilds.test.ts.
});
