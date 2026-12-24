import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { accessAfterUnmap } from "@ready-check/core/siteAccess.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "./directory.js";

// D5: the unmap preview's dry run. Who would fail site.enter once this
// mapping is gone, whether that includes the person asking, and whether it
// was the guild's last leader role. It changes nothing; it counts only people
// with a Person row, and never ghosts.

const S1 = "111111111111111111";
const S2 = "222222222222222222";
const LEADER = "501";
const OFFICER = "502";
const COUNCIL = "503";
const TWO_OFFICER = "601";

let directory: FakeDirectory;
let guild: Guild;
let two: Guild;
let leader: Person;
let officer: Person;
let both: Person;
let owner: Person;
const listed = [S1, S2];

beforeEach(async () => {
  await resetForever();
  leader = await makePerson({ discordId: "900000000000000001" });
  officer = await makePerson({ discordId: "900000000000000002" });
  both = await makePerson({ discordId: "900000000000000003" });
  owner = await makePerson({ discordId: "900000000000000004" });
  guild = await makeGuild({ serverId: S1, name: "One" });
  two = await makeGuild({ serverId: S2, name: "Two" });
  await makeGuildRole(guild, leader, { roleId: LEADER, level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: OFFICER, level: "OFFICER" });
  await makeGuildRole(guild, leader, { roleId: COUNCIL, level: "OFFICER" });
  await makeGuildRole(two, leader, { roleId: TWO_OFFICER, level: "OFFICER" });
  for (const p of [leader, officer, both]) await makeGuildMember(guild, p);
  directory = new FakeDirectory()
    .join(S1, leader.discordId, [LEADER])
    .join(S1, officer.discordId, [OFFICER])
    .join(S1, both.discordId, [OFFICER, COUNCIL])
    .join(S1, owner.discordId, [LEADER])
    .setOwner(S1, owner.discordId)
    .join(S2, officer.discordId, [])
    .join(S2, leader.discordId, [TWO_OFFICER]);
});

const preview = (roleId: string, actor: Person, allowedServerIds: readonly string[] = listed) =>
  accessAfterUnmap(directory, guild.id, roleId, { allowedServerIds, actorPersonId: actor.id });

describe("accessAfterUnmap", () => {
  it("names who would lose access, keeping anyone with another mapped role", async () => {
    const result = await preview(OFFICER, leader);
    expect(result.losesAccess).toEqual([officer.id]);
    expect(result.includesActor).toBe(false);
  });

  it("keeps a guild leader who is also an officer in another listed guild", async () => {
    // The leader loses guild One's leader role but is an officer of Two.
    const result = await preview(LEADER, owner);
    expect(result.losesAccess).not.toContain(leader.id);
  });

  it("drops that rescue when the other server isn't listed", async () => {
    const result = await preview(LEADER, owner, [S1]);
    expect(result.losesAccess).toContain(leader.id);
  });

  it("says when it includes the person asking", async () => {
    const result = await preview(LEADER, leader, [S1]);
    expect(result.includesActor).toBe(true);
  });

  it("never counts the server owner, who keeps access without a role", async () => {
    const result = await preview(LEADER, owner, [S1]);
    expect(result.losesAccess).not.toContain(owner.id);
    expect(result.includesActor).toBe(false);
  });

  it("keeps someone who still holds another of the guild's mapped roles", async () => {
    const result = await preview(COUNCIL, both);
    expect(result.losesAccess).not.toContain(both.id);
    expect(result.includesActor).toBe(false);
  });

  it("skips ghosts and holders with no Person", async () => {
    directory
      .join(S1, "ghost:00000000-0000-4000-8000-000000000001", [OFFICER])
      .join(S1, "900000000000000099", [OFFICER]);
    const result = await preview(OFFICER, leader);
    expect(result.losesAccess).toEqual([officer.id]);
  });

  it("says when it's the guild's last leader role", async () => {
    expect((await preview(LEADER, owner)).leavesNoLeaderRole).toBe(true);
    expect((await preview(OFFICER, owner)).leavesNoLeaderRole).toBe(false);
    await makeGuildRole(guild, leader, { roleId: "504", level: "GUILD_LEADER" });
    expect((await preview(LEADER, owner)).leavesNoLeaderRole).toBe(false);
  });

  it("changes nothing", async () => {
    await preview(LEADER, leader, [S1]);
    expect(await prisma.guildRole.count({ where: { guildId: guild.id } })).toBe(3);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("is empty for a role this guild doesn't map", async () => {
    const result = await preview(TWO_OFFICER, leader);
    expect(result.losesAccess).toEqual([]);
    expect(result.includesActor).toBe(false);
  });
});
