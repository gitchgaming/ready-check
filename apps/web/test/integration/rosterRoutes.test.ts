import { beforeEach, describe, expect, it } from "vitest";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// E6.1: the roster page's routes, behind roster.view (officers until E10).

const S1 = "111111111111111111";
const S2 = "222222222222222222"; // not listed
const ROLE = { leader: "501", officer: "502", threeOfficer: "503", twoOfficer: "504" };
const DAY = 86_400_000;

let people: Record<"officer" | "leader" | "owner" | "threeOfficer" | "twoOfficer" | "raider", Person>;
let guildOne: Guild;
let guildTwo: Guild;
let main: Team;
let directory: FakeSiteDirectory;

beforeEach(async () => {
  await resetForever();
  people = {
    officer: await makePerson({ discordId: "900000000000000001", displayName: "Olivia Officer" }),
    leader: await makePerson({ discordId: "900000000000000002", displayName: "Lars Leader" }),
    owner: await makePerson({ discordId: "900000000000000003", displayName: "Owen Owner" }),
    threeOfficer: await makePerson({ discordId: "900000000000000004", displayName: "Tia Three" }),
    twoOfficer: await makePerson({ discordId: "900000000000000005", displayName: "Tom Two" }),
    raider: await makePerson({ discordId: "900000000000000006", displayName: "Rae Raider" }),
  };
  guildOne = await makeGuild({ serverId: S1, name: "Guild One" });
  const guildThree = await makeGuild({ serverId: S1, name: "Guild Three" });
  guildTwo = await makeGuild({ serverId: S2, name: "Guild Two" });
  await makeGuildRole(guildOne, people.leader, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guildOne, people.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(guildThree, people.leader, { roleId: ROLE.threeOfficer, level: "OFFICER" });
  await makeGuildRole(guildTwo, people.leader, { roleId: ROLE.twoOfficer, level: "OFFICER" });
  for (const p of [people.officer, people.leader, people.raider]) await makeGuildMember(guildOne, p);
  main = await makeForeverTeam(guildOne, { name: "Main Raid" });
  const raider = await makeTeamMember(main, people.raider, people.officer, { type: "TRIAL", addedAt: new Date(Date.now() - 10 * DAY), reviewBy: new Date(Date.now() - DAY) });
  await makeRosterCharacter(raider, await makeCharacter(people.raider, { firstName: "Rae", lastName: "Shield" }), { isMain: true });
  directory = new FakeSiteDirectory()
    .join(S1, people.officer.discordId, [ROLE.officer])
    .join(S1, people.leader.discordId, [ROLE.leader])
    .join(S1, people.owner.discordId)
    .setOwner(S1, people.owner.discordId)
    .join(S1, people.threeOfficer.discordId, [ROLE.threeOfficer])
    .join(S1, people.raider.discordId)
    .join(S2, people.twoOfficer.discordId, [ROLE.twoOfficer]);
});

const site = () => createSite({ directory, allowedServerIds: [S1], logError: () => {} });
const get = async (path: string, who?: Person) => {
  const headers: Record<string, string> = {};
  if (who) headers.cookie = `__Host-rc_session=${(await createSession(who.id)).token}`;
  const res = await site().request(path, { headers });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("GET /api/guilds/:guildId/teams", () => {
  it("lists the guild's teams and counts for its officers and leaders", async () => {
    for (const who of [people.officer, people.leader]) {
      const { status, body } = await get(`/api/guilds/${guildOne.id}/teams`, who);
      expect(status).toBe(200);
      expect(body).toEqual({ guild: { id: guildOne.id, name: "Guild One" }, teams: [{ id: main.id, name: "Main Raid", counts: { raiders: 0, trials: 1, freelancers: 0 } }] });
    }
  });

  it("refuses the signed out, the owner who's no officer, another guild's officer, and an id that isn't a UUID", async () => {
    expect((await get(`/api/guilds/${guildOne.id}/teams`)).status).toBe(401);
    expect((await get(`/api/guilds/${guildOne.id}/teams`, people.owner)).status).toBe(403);
    expect((await get(`/api/guilds/${guildOne.id}/teams`, people.threeOfficer)).status).toBe(403);
    expect((await get(`/api/guilds/not-a-uuid/teams`, people.officer)).status).toBe(403);
    expect((await get(`/api/guilds/${guildTwo.id}/teams`, people.officer)).status).toBe(403);
  });
});

describe("GET /api/teams/:teamId/roster", () => {
  it("gives the team, its counts and its roster, with the place's start and whether a review is due", async () => {
    const { status, body } = await get(`/api/teams/${main.id}/roster`, people.officer);
    expect(status).toBe(200);
    expect(body.team).toEqual({ id: main.id, name: "Main Raid", guildId: guildOne.id, counts: { raiders: 0, trials: 1, freelancers: 0 } });
    const [place] = body.roster as Record<string, unknown>[];
    expect(place).toMatchObject({ type: "TRIAL", reviewDue: true, displayName: "Rae Raider" });
    expect(typeof place!.addedAt).toBe("string");
    expect(JSON.stringify(body)).not.toContain(people.raider.discordId);
  });

  it("refuses another guild's officer, an unknown team and an id that isn't a UUID; a removed team is gone", async () => {
    expect((await get(`/api/teams/${main.id}/roster`)).status).toBe(401);
    expect((await get(`/api/teams/${main.id}/roster`, people.threeOfficer)).status).toBe(403);
    expect((await get(`/api/teams/00000000-0000-4000-8000-000000000001/roster`, people.officer)).status).toBe(403);
    expect((await get(`/api/teams/x/roster`, people.officer)).status).toBe(403);
    await prisma.team.update({ where: { id: main.id }, data: { removedAt: new Date() } });
    expect(await get(`/api/teams/${main.id}/roster`, people.officer)).toEqual({ status: 404, body: { error: "team_removed" } });
  });
});
