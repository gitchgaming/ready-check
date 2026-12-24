import { beforeEach, describe, expect, it } from "vitest";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { createSession } from "@ready-check/core/sessions.js";
import { addToTeam, changeType, createTeam } from "@ready-check/core/teams.js";
import { createCharacter } from "@ready-check/core/characters.js";
import { createSite } from "../../src/app.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// E2's staging-only roster: 404 unless staging views are on, guarded like
// every route, and it shows teams and rosters through core without any
// Discord id.

const S1 = "111111111111111111";
const OFFICER_ROLE = "502";
let officer: Person;
let raider: Person;
let guild: Guild;
let directory: FakeSiteDirectory;

beforeEach(async () => {
  await resetForever();
  officer = await makePerson({ discordId: "900000000000000001", displayName: "Olivia" });
  raider = await makePerson({ discordId: "900000000000000002", displayName: "Rae" });
  guild = await makeGuild({ serverId: S1, name: "Ascend" });
  await makeGuildRole(guild, officer, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, officer);
  await makeGuildMember(guild, raider);
  directory = new FakeSiteDirectory();
  directory.join(S1, officer.discordId, [OFFICER_ROLE]).join(S1, raider.discordId);
});

const site = (stagingViews: boolean) => createSite({ directory, allowedServerIds: [S1], stagingViews, logError: () => {} });
const cookieFor = async (person: Person) => `__Host-rc_session=${(await createSession(person.id)).token}`;

describe("GET /api/staging/roster", () => {
  it("answers 404 outside staging, even to an officer", async () => {
    const res = await site(false).request("/api/staging/roster", { headers: { cookie: await cookieFor(officer) } });
    expect(res.status).toBe(404);
  });

  it("answers 401 signed out and 403 to someone site.enter refuses", async () => {
    expect((await site(true).request("/api/staging/roster")).status).toBe(401);
    const res = await site(true).request("/api/staging/roster", { headers: { cookie: await cookieFor(raider) } });
    expect(res.status).toBe(403);
  });

  it("shows each team's roster, a Trial's review date to officers, and no Discord ids", async () => {
    const actor = { kind: "person" as const, person: officer };
    const team = await createTeam(directory, actor, { guildId: guild.id, name: "Main Raid" });
    const main = await createCharacter(directory, { kind: "person", person: raider }, {
      personId: raider.id, firstName: "Zul", lastName: "Ky", wowClass: "DRUID", main: "Restoration",
    });
    const place = await addToTeam(directory, actor, { teamId: team.id, personId: raider.id, type: "RAIDER", characterIds: [main.id], mainId: main.id });
    await changeType(directory, actor, place.id, "TRIAL");

    const res = await site(true).request("/api/staging/roster", { headers: { cookie: await cookieFor(officer) } });
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain(raider.discordId);
    expect(raw).not.toContain(officer.discordId);
    const body = JSON.parse(raw) as { guilds: { name: string; teams: { name: string; counts: unknown; roster: { type: string; reviewBy: string | null; characters: { firstName: string; isMain: boolean }[] }[] }[] }[] };
    expect(body.guilds).toHaveLength(1);
    const [t] = body.guilds[0]!.teams;
    expect(t).toMatchObject({ name: "Main Raid", counts: { raiders: 0, trials: 1, freelancers: 0 } });
    expect(t!.roster[0]).toMatchObject({ type: "TRIAL", characters: [{ firstName: "Zul", isMain: true }] });
    expect(t!.roster[0]!.reviewBy).not.toBeNull();
  });
});
