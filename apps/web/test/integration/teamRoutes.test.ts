import { beforeEach, describe, expect, it } from "vitest";
import type { Guild, Person, Team } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { removeTeam } from "@ready-check/core/teams.js";
import { createSite } from "../../src/app.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// The plan's piece 2: create and rename teams on the setup page, behind team.manage.

const S1 = "111111111111111111";
const ROLE = { leader: "501", officer: "502", threeOfficer: "503" };

let people: Record<"officer" | "leader" | "owner" | "threeOfficer" | "raider", Person>;
let guild: Guild;
let main: Team;
let directory: FakeSiteDirectory;

beforeEach(async () => {
  await resetForever();
  people = {
    officer: await makePerson({ discordId: "900000000000000001", displayName: "Olivia Officer" }),
    leader: await makePerson({ discordId: "900000000000000002", displayName: "Lars Leader" }),
    owner: await makePerson({ discordId: "900000000000000003", displayName: "Owen Owner" }),
    threeOfficer: await makePerson({ discordId: "900000000000000004", displayName: "Tia Three" }),
    raider: await makePerson({ discordId: "900000000000000006", displayName: "Rae Raider" }),
  };
  guild = await makeGuild({ serverId: S1, name: "Guild One" });
  const three = await makeGuild({ serverId: S1, name: "Guild Three" });
  await makeGuildRole(guild, people.leader, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guild, people.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(three, people.leader, { roleId: ROLE.threeOfficer, level: "OFFICER" });
  for (const p of [people.officer, people.leader, people.raider]) await makeGuildMember(guild, p);
  main = await makeForeverTeam(guild, { name: "Main Raid" });
  directory = new FakeSiteDirectory()
    .join(S1, people.officer.discordId, [ROLE.officer])
    .join(S1, people.leader.discordId, [ROLE.leader])
    .join(S1, people.owner.discordId)
    .setOwner(S1, people.owner.discordId)
    .join(S1, people.threeOfficer.discordId, [ROLE.threeOfficer])
    .join(S1, people.raider.discordId);
});

const site = () => createSite({ directory, allowedServerIds: [S1], logError: () => {} });
const send = async (method: string, path: string, body: unknown, who?: Person) => {
  const headers: Record<string, string> = { origin: "http://localhost", "content-type": "application/json" };
  if (who) headers.cookie = `__Host-rc_session=${(await createSession(who.id)).token}`;
  const res = await site().request(path, { method, headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const create = (name: unknown, who: Person = people.officer, guildId = guild.id) => send("POST", `/api/guilds/${guildId}/teams`, { name }, who);
const rename = (name: unknown, who: Person = people.officer, teamId = main.id) => send("PATCH", `/api/teams/${teamId}`, { name }, who);

describe("POST /api/guilds/:guildId/teams", () => {
  it("creates a team for an officer and a guild leader, cleaned as guild names are, and audits it", async () => {
    const made = await create("  Alt   Raid ");
    expect(made.status).toBe(201);
    expect(made.body).toEqual({ team: { id: expect.any(String), name: "Alt Raid" } });
    expect((await create("Weekend Raid", people.leader)).status).toBe(201);
    expect(await prisma.auditLog.count({ where: { action: "team.create" } })).toBe(2);
  });

  it("refuses a name another live team has (ignoring capitals), a bad name and a body that isn't an object", async () => {
    expect(await create("main raid")).toEqual({ status: 409, body: { error: "name_taken" } });
    expect(await create("x")).toEqual({ status: 400, body: { error: "invalid", field: "name" } });
    expect(await create(42)).toEqual({ status: 400, body: { error: "invalid", field: "name" } });
    expect((await send("POST", `/api/guilds/${guild.id}/teams`, "[1]", people.officer)).status).toBe(400);
    // A removed team's name is free again.
    await removeTeam(directory, { kind: "person", person: people.leader }, main.id);
    expect((await create("Main Raid")).status).toBe(201);
  });

  it("refuses the signed out, a raider, the owner who's no officer, and another guild's officer", async () => {
    expect((await send("POST", `/api/guilds/${guild.id}/teams`, { name: "Alt Raid" })).status).toBe(401);
    for (const who of [people.raider, people.owner, people.threeOfficer]) expect((await create("Alt Raid", who)).status).toBe(403);
    expect((await create("Alt Raid", people.officer, "not-a-uuid")).status).toBe(403);
    expect(await prisma.team.count()).toBe(1);
  });
});

describe("PATCH /api/teams/:teamId", () => {
  it("renames, a same-name rename changes nothing, and both answer with the team", async () => {
    expect(await rename("Main Raid Tuesday")).toEqual({ status: 200, body: { team: { id: main.id, name: "Main Raid Tuesday" } } });
    expect(await rename("Main Raid Tuesday")).toEqual({ status: 200, body: { team: { id: main.id, name: "Main Raid Tuesday" } } });
    expect(await prisma.auditLog.count({ where: { action: "team.rename" } })).toBe(1);
    // A change of capitals only is a rename of its own.
    expect((await rename("Main raid tuesday")).body).toEqual({ team: { id: main.id, name: "Main raid tuesday" } });
  });

  it("refuses another team's name, a bad name, and a removed team", async () => {
    await makeForeverTeam(guild, { name: "Alt Raid" });
    expect(await rename("ALT RAID")).toEqual({ status: 409, body: { error: "name_taken" } });
    expect((await rename("")).status).toBe(400);
    await removeTeam(directory, { kind: "person", person: people.leader }, main.id);
    expect(await rename("Main Raid Again")).toEqual({ status: 404, body: { error: "team_removed" } });
  });

  it("refuses the signed out, a raider, the owner and another guild's officer, and an unknown team", async () => {
    expect((await send("PATCH", `/api/teams/${main.id}`, { name: "X Raid" })).status).toBe(401);
    for (const who of [people.raider, people.owner, people.threeOfficer]) expect((await rename("X Raid", who)).status).toBe(403);
    expect((await rename("X Raid", people.officer, "00000000-0000-4000-8000-000000000999")).status).toBe(403);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: main.id } })).name).toBe("Main Raid");
  });
});
