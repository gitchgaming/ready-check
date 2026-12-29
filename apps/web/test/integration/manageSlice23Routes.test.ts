import { beforeEach, describe, expect, it } from "vitest";
import type { Guild, Person, Team, TeamMember } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { createSite } from "../../src/app.js";
import { makeCharacter, makeForeverTeam, makeGuild, makeGuildMember, makeGuildRole, makePerson, makeRosterCharacter, makeTeamMember, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// Feature 4, slices 2 and 3 on the site: Change type and its Undo, and
// Remove from the guild with what it ends first.

const S1 = "111111111111111111";
const ROLE = { leader: "501", officer: "502" };
let officer: Person;
let rae: Person;
let guild: Guild;
let main: Team;
let place: TeamMember;
let directory: FakeSiteDirectory;

beforeEach(async () => {
  await resetForever();
  officer = await makePerson({ discordId: "900000000000000001", displayName: "Olivia Officer" });
  const leader = await makePerson({ discordId: "900000000000000002", displayName: "Lars Leader" });
  rae = await makePerson({ discordId: "900000000000000006", displayName: "Rae Raider" });
  guild = await makeGuild({ serverId: S1, name: "Ascend" });
  await makeGuildRole(guild, leader, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guild, leader, { roleId: ROLE.officer, level: "OFFICER" });
  for (const p of [officer, rae]) await makeGuildMember(guild, p);
  main = await makeForeverTeam(guild, { name: "Main Raid" });
  place = await makeTeamMember(main, rae, officer);
  await makeRosterCharacter(place, await makeCharacter(rae, { firstName: "Rae", lastName: "Shield" }));
  directory = new FakeSiteDirectory().join(S1, officer.discordId, [ROLE.officer]).join(S1, leader.discordId, [ROLE.leader]).join(S1, rae.discordId);
});

const site = () => createSite({ directory, allowedServerIds: [S1], logError: () => {} });
async function call(method: "GET" | "POST", path: string, who: Person, body?: object) {
  const headers: Record<string, string> = { cookie: `__Host-rc_session=${(await createSession(who.id)).token}`, origin: "http://localhost" };
  if (body) headers["content-type"] = "application/json";
  const res = await site().request(path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("Change type on the site", () => {
  it("makes a Raider a Trial, checks the Undo, and undoes it", async () => {
    const changed = await call("POST", `/api/places/${place.id}/type`, officer, { type: "TRIAL", version: place.version });
    expect(changed.status).toBe(200);
    const version = changed.body.version as number;
    expect((await call("GET", `/api/places/${place.id}/undo?kind=type&version=${version}`, officer)).body).toEqual({ ok: true });
    expect((await call("POST", `/api/places/${place.id}/undo-type`, officer, { version })).body).toEqual({ ok: true });
    expect((await prisma.teamMember.findUniqueOrThrow({ where: { id: place.id } })).type).toBe("RAIDER");
  });

  it("refuses a stale version with 409 stale, a bad body with 400, and a raider with 403", async () => {
    expect(await call("POST", `/api/places/${place.id}/type`, officer, { type: "TRIAL", version: place.version + 3 })).toMatchObject({ status: 409, body: { error: "stale" } });
    expect((await call("POST", `/api/places/${place.id}/type`, officer, { type: "FREE_LANCER", version: place.version })).status).toBe(400);
    expect((await call("POST", `/api/places/${place.id}/type`, rae, { type: "TRIAL", version: place.version })).status).toBe(403);
  });
});

describe("Remove from the guild on the site", () => {
  it("shows what it ends, then removes with that list's version and fingerprint", async () => {
    const preview = await call("GET", `/api/guilds/${guild.id}/members/${rae.id}/removal`, officer);
    expect(preview.body).toMatchObject({ ok: true, teams: ["Main Raid"], freelancer: false });
    const { version, fingerprint } = preview.body as { version: number; fingerprint: string };
    expect((await call("POST", `/api/guilds/${guild.id}/members/${rae.id}/remove`, officer, { version, fingerprint, reason: "Moved on" })).body).toEqual({ ok: true });
    expect((await prisma.guildMember.findFirstOrThrow({ where: { personId: rae.id } })).status).toBe("LEFT");
  });

  it("refuses a changed list with 409, and says why it isn't offered for an officer", async () => {
    const preview = await call("GET", `/api/guilds/${guild.id}/members/${rae.id}/removal`, officer);
    const { version } = preview.body as { version: number };
    expect(await call("POST", `/api/guilds/${guild.id}/members/${rae.id}/remove`, officer, { version, fingerprint: "0000" })).toMatchObject({ status: 409, body: { error: "removal_changed" } });
    expect((await call("GET", `/api/guilds/${guild.id}/members/${officer.id}/removal`, officer)).body).toEqual({ ok: false, refusal: "self" });
    expect((await call("POST", `/api/guilds/${guild.id}/members/${rae.id}/remove`, officer, { version })).status).toBe(400);
  });
});
