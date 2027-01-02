import { beforeEach, describe, expect, it } from "vitest";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { features } from "@ready-check/core/features.js";
import { createSite } from "../../src/app.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";
import { FakeSiteDirectory } from "../siteDirectory.js";

// D4 through the API: who /api/session says is in, what /api/home shows each
// of them, and that it never shows people or a guild outside the allowlist.

const S1 = "111111111111111111"; // listed, guild One and guild Three
const S2 = "222222222222222222"; // not listed, guild Two
const S3 = "333333333333333333"; // listed, no guild, owned by the owner
const S4 = "444444444444444444"; // not listed, no guild, owned by the owner
const ROLE = { leader: "501", officer: "502", unnamed: "503", twoOfficer: "504" };

type People = Record<"officer" | "leader" | "owner" | "member" | "stranger", Person>;
let people: People;
let guildOne: Guild;
let guildTwo: Guild;
let guildThree: Guild;
let directory: FakeSiteDirectory;

beforeEach(async () => {
  await resetForever();
  people = {
    officer: await makePerson({ discordId: "900000000000000001", displayName: "Olivia Officer" }),
    leader: await makePerson({ discordId: "900000000000000002", displayName: "Lars Leader" }),
    owner: await makePerson({ discordId: "900000000000000003", displayName: "Owen Owner" }),
    member: await makePerson({ discordId: "900000000000000004", displayName: "Mia Member" }),
    stranger: await makePerson({ discordId: "900000000000000005", displayName: "Sam Stranger" }),
  };
  guildOne = await makeGuild({ serverId: S1, name: "Guild One" });
  guildTwo = await makeGuild({ serverId: S2, name: "Guild Two" });
  guildThree = await makeGuild({ serverId: S1, name: "Guild Three" });
  await makeGuildRole(guildOne, people.leader, { roleId: ROLE.leader, level: "GUILD_LEADER" });
  await makeGuildRole(guildOne, people.leader, { roleId: ROLE.officer, level: "OFFICER" });
  await makeGuildRole(guildOne, people.leader, { roleId: ROLE.unnamed, level: "OFFICER" });
  await makeGuildRole(guildTwo, people.leader, { roleId: ROLE.twoOfficer, level: "OFFICER" });
  for (const p of [people.officer, people.leader, people.member]) await makeGuildMember(guildOne, p);

  directory = new FakeSiteDirectory();
  directory
    .nameServer(S1, "Main Server")
    .nameServer(S2, "Other Server")
    .nameServer(S3, "New Server")
    .nameServer(S4, "Unlisted Server")
    .nameRole(S1, ROLE.leader, "Guild Master")
    .nameRole(S1, ROLE.officer, "Officer");
  directory
    .join(S1, people.officer.discordId, [ROLE.officer])
    .join(S1, people.leader.discordId, [ROLE.leader])
    .join(S1, people.owner.discordId)
    .join(S1, people.member.discordId)
    .setOwner(S1, people.owner.discordId)
    .join(S2, people.officer.discordId, [ROLE.twoOfficer])
    .join(S3, people.owner.discordId)
    .setOwner(S3, people.owner.discordId)
    .join(S4, people.owner.discordId)
    .setOwner(S4, people.owner.discordId);
});

const site = (allowedServerIds: readonly string[] = [S1, S3]) => createSite({ directory, allowedServerIds, logError: () => {} });

async function cookieFor(person: Person) {
  const { token } = await createSession(person.id);
  return `__Host-rc_session=${token}`;
}
const get = async (app: ReturnType<typeof site>, path: string, cookie?: string) => {
  const res = await app.request(path, { headers: cookie ? { cookie } : {} });
  return { res, body: (await res.json()) as Record<string, unknown> };
};
const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));

describe("GET /api/session", () => {
  it("says signed out with no cookie", async () => {
    expect((await get(site(), "/api/session")).body).toEqual({ signedIn: false, features: features() });
  });

  it("says the session ended for a cookie with no session, and clears it", async () => {
    const cookie = await cookieFor(people.officer);
    await prisma.session.deleteMany();
    const { res, body } = await get(site(), "/api/session", cookie);
    expect(body).toEqual({ signedIn: false, ended: true, features: features() });
    const cleared = res.headers.getSetCookie().find((c) => c.startsWith("__Host-rc_session="));
    expect(cleared).toMatch(/Max-Age=0/i);
  });

  it.each(["officer", "leader", "owner"] as const)("is open for the %s", async (who) => {
    const { body } = await get(site(), "/api/session", await cookieFor(people[who]));
    expect(body).toEqual({ signedIn: true, person: { id: people[who].id, displayName: people[who].displayName }, me: { id: people[who].id, displayName: people[who].displayName }, viewing: null, canViewAs: false, access: "open", features: { multipleGuilds: true, multipleTeams: true, alts: true, raidersOnSite: false }, pages: expect.any(Array), waiting: expect.any(Number), pill: expect.any(String), setup: SETUP[who] });
  });

  // The setup banner: the first guild whose required setup isn't saved, at a step this person may do.
  const SETUP = {
    officer: { guildId: "00000000-0000-4000-8003-000000000001", next: "team" },
    leader: { guildId: "00000000-0000-4000-8003-000000000001", next: "team" },
    // The owner can't add a team, so the banner skips to a guild with no Guild Leader role.
    owner: { guildId: "00000000-0000-4000-8003-000000000003", next: "roles" },
  };

  it.each(["member", "stranger"] as const)("is closed, not open yet, for a %s", async (who) => {
    const { body } = await get(site(), "/api/session", await cookieFor(people[who]));
    expect(body).toMatchObject({ signedIn: true, access: "closed", reason: "not_open" });
  });

  it("is closed for everyone while nothing is listed", async () => {
    const { body } = await get(site([]), "/api/session", await cookieFor(people.leader));
    expect(body).toMatchObject({ signedIn: true, access: "closed", reason: "not_open" });
  });

  it("is closed, starting, while the listed servers' cache is cold", async () => {
    directory.setReady(S1, false);
    const { body } = await get(site([S1]), "/api/session", await cookieFor(people.officer));
    expect(body).toMatchObject({ signedIn: true, access: "closed", reason: "starting" });
  });
});

describe("GET /api/home refusals", () => {
  it("answers 401 signed_out without a session", async () => {
    const { res, body } = await get(site(), "/api/home");
    expect(res.status).toBe(401);
    expect(body).toEqual({ error: "signed_out" });
  });

  it("answers 401 for a cookie whose session is gone", async () => {
    const cookie = await cookieFor(people.officer);
    await prisma.session.deleteMany();
    expect((await get(site(), "/api/home", cookie)).res.status).toBe(401);
  });

  it("answers 403 not_open for a member, without the internal rule", async () => {
    const { res, body } = await get(site(), "/api/home", await cookieFor(people.member));
    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "not_allowed", reason: "not_open" });
  });

  it("answers 403 not_open with no allowlist", async () => {
    const { res, body } = await get(site([]), "/api/home", await cookieFor(people.leader));
    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "not_allowed", reason: "not_open" });
  });

  it("answers 403 starting while the cache is cold", async () => {
    directory.setReady(S1, false);
    const { res, body } = await get(site([S1]), "/api/home", await cookieFor(people.officer));
    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "not_allowed", reason: "starting" });
  });

  it("refuses an officer of a guild in an unlisted server only", async () => {
    // The officer holds guild Two's role on S2, which isn't listed.
    directory.removeRole(S1, people.officer.discordId, ROLE.officer);
    expect((await get(site(), "/api/home", await cookieFor(people.officer))).res.status).toBe(403);
  });

  it("re-reads standing on every request: a lost role is refused next time", async () => {
    const app = site();
    const cookie = await cookieFor(people.officer);
    expect((await get(app, "/api/home", cookie)).res.status).toBe(200);
    directory.removeRole(S1, people.officer.discordId, ROLE.officer);
    expect((await get(app, "/api/home", cookie)).res.status).toBe(403);
  });
});

describe("GET /api/home", () => {
  const guildOneCard = (canViewRoster = false, canDecide = canViewRoster) => ({
    id: guildOne.id,
    name: "Guild One",
    serverName: "Main Server",
    leaderRoles: [{ id: ROLE.leader, name: "Guild Master" }],
    officerRoles: byId([
      { id: ROLE.officer, name: "Officer" },
      { id: ROLE.unnamed, name: null },
    ]),
    canViewRoster,
    canDecide,
    // Guild One has no teams, so its setup isn't finished.
    hasTeams: false,
  });
  const normalise = (body: Record<string, unknown>) => {
    const guilds = byId(body.guilds as { id: string; officerRoles: { id: string }[]; leaderRoles: { id: string }[] }[]).map(
      (g) => ({ ...g, officerRoles: byId(g.officerRoles), leaderRoles: byId(g.leaderRoles) }),
    );
    // Home's own view (`today`) has its own tests.
    const { today: _today, ...rest } = body;
    return { ...rest, guilds, rosterGuilds: byId(body.rosterGuilds as { id: string }[]), ownedServersWithoutGuild: byId(body.ownedServersWithoutGuild as { id: string }[]) };
  };

  it.each(["officer", "leader"] as const)("shows the %s their guild, with role names", async (who) => {
    const { res, body } = await get(site(), "/api/home", await cookieFor(people[who]));
    expect(res.status).toBe(200);
    expect(normalise(body)).toEqual({ guilds: [guildOneCard(true)], rosterGuilds: [{ id: guildOne.id, name: guildOne.name }], ownedServersWithoutGuild: [] });
  });

  it("shows the server owner every guild on their listed server, and their listed server with no guild", async () => {
    const { body } = await get(site(), "/api/home", await cookieFor(people.owner));
    expect(normalise(body)).toEqual({
      guilds: byId([
        guildOneCard(),
        { id: guildThree.id, name: "Guild Three", serverName: "Main Server", leaderRoles: [], officerRoles: [], canViewRoster: false, canDecide: false, hasTeams: false },
      ]),
      // The owner is no officer, so no roster opens for them.
      rosterGuilds: [],
      ownedServersWithoutGuild: [{ id: S3, name: "New Server" }],
    });
  });

  // Owner feedback, 2026-12-28: the home page links to the roster page, only where it opens (roster.view, officers from E6.1).
  it("offers the roster page only where the person may view the guild's roster", async () => {
    const roster = async (who: keyof typeof people) =>
      Object.fromEntries(((await get(site(), "/api/home", await cookieFor(people[who]))).body.guilds as { id: string; canViewRoster: boolean }[]).map((g) => [g.id, g.canViewRoster]));
    expect(await roster("officer")).toEqual({ [guildOne.id]: true });
    expect(await roster("leader")).toEqual({ [guildOne.id]: true });
    const owner = await roster("owner");
    expect(Object.keys(owner).sort()).toEqual([guildOne.id, guildThree.id].sort());
    for (const id of Object.keys(owner)) expect(owner[id], "the owner is no officer, so roster.view refuses them").toBe(false);
  });

  it("names the menu's pages in the session: Roster only where roster.view passes (E6.1)", async () => {
    const pages = async (who: keyof typeof people) => (await get(site(), "/api/session", await cookieFor(people[who]))).body.pages;
    expect(await pages("officer")).toEqual(["home", "schedule", "roster", "requests", "setup", "me"]);
    expect(await pages("leader")).toEqual(["home", "schedule", "roster", "requests", "setup", "me"]);
    expect(await pages("owner")).toEqual(["home", "setup", "me"]);
  });

  it("lets the owner of only a new server in, to see it", async () => {
    const newOwner = await makePerson({ discordId: "900000000000000009", displayName: "Nora New" });
    directory.join(S3, newOwner.discordId).setOwner(S3, newOwner.discordId);
    const { res, body } = await get(site(), "/api/home", await cookieFor(newOwner));
    expect(res.status).toBe(200);
    expect(normalise(body)).toEqual({ guilds: [], rosterGuilds: [], ownedServersWithoutGuild: [{ id: S3, name: "New Server" }] });
  });

  it("never shows a guild from an unlisted server, even to its officer", async () => {
    const { body } = await get(site(), "/api/home", await cookieFor(people.officer));
    expect(JSON.stringify(body)).not.toContain(guildTwo.id);
    expect(JSON.stringify(body)).not.toContain("Guild Two");
    expect(JSON.stringify(body)).not.toContain("Other Server");
  });

  it("shows the unlisted guild once its server is listed", async () => {
    const { body } = await get(site([S1, S2]), "/api/home", await cookieFor(people.officer));
    expect((body.guilds as { id: string }[]).map((g) => g.id).sort()).toEqual([guildOne.id, guildTwo.id].sort());
  });

  it("never lists people", async () => {
    for (const who of ["officer", "leader", "owner"] as const) {
      const text = JSON.stringify((await get(site(), "/api/home", await cookieFor(people[who]))).body);
      for (const p of Object.values(people)) {
        expect(text, who).not.toContain(p.displayName);
        expect(text, who).not.toContain(p.discordId);
        expect(text, who).not.toContain(p.id);
      }
    }
  });

  it("is never cached", async () => {
    const { res } = await get(site(), "/api/home", await cookieFor(people.officer));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the site without Discord", () => {
  it("refuses everyone with starting when its directory knows no server", async () => {
    const app = createSite({ directory: new FakeSiteDirectory().setReady(S1, false), allowedServerIds: [S1], logError: () => {} });
    const { res, body } = await get(app, "/api/home", await cookieFor(people.owner));
    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "not_allowed", reason: "starting" });
  });
});

describe("a stale cookie on a guarded route", () => {
  it("is cleared with the 401", async () => {
    const cookie = await cookieFor(people.officer);
    await prisma.session.deleteMany();
    const { res } = await get(site(), "/api/home", cookie);
    const cleared = res.headers.getSetCookie().find((c) => c.startsWith("__Host-rc_session="));
    expect(cleared).toMatch(/Max-Age=0/i);
  });
});

describe("the closed session", () => {
  it("says whether they're in a listed server, so the officer hint can help", async () => {
    const member = (await get(site(), "/api/session", await cookieFor(people.member))).body;
    const stranger = (await get(site(), "/api/session", await cookieFor(people.stranger))).body;
    expect(member).toMatchObject({ access: "closed", inAllowedServer: true });
    expect(stranger).toMatchObject({ access: "closed", inAllowedServer: false });
  });

  it("says why it's closed to them, about themselves only", async () => {
    const why = async (p: Person) => ((await get(site(), "/api/session", await cookieFor(p))).body as { why?: string }).why;
    // Approved, but their guild's raiders can't sign in.
    expect(await why(people.member)).toBe("raiders_off");
    // A request waiting.
    await prisma.guildMember.updateMany({ where: { personId: people.member.id }, data: { status: "PENDING" } });
    expect(await why(people.member)).toBe("waiting");
    // Declined, left, removed or never joined all read the same.
    for (const status of ["DECLINED", "LEFT", "WITHDRAWN"] as const) {
      await prisma.guildMember.updateMany({ where: { personId: people.member.id }, data: { status } });
      expect(await why(people.member)).toBe("not_member");
    }
    expect(await why(people.owner)).toBeUndefined(); // the owner gets in, so there's nothing to explain
    // In no listed server; a membership in an unlisted server's guild doesn't count.
    await makeGuildMember(guildTwo, people.stranger);
    directory.join(S2, people.stranger.discordId);
    expect(await why(people.stranger)).toBe("no_server");
  });
});
