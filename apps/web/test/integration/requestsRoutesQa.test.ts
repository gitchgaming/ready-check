// QA for E6.3 (site): the requests page's three routes, written from the
// contract before the build. Goes in apps/web/test/integration/. It seeds the
// browser tests' world with the E5 pool, whose 6 pending people asked
// through requestToJoin, and decides them through the site's routes.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { createSession } from "@ready-check/core/sessions.js";
import { approveRequest } from "@ready-check/core/joins.js";
import type { GuildMember } from "@ready-check/core/generated/prisma/client.js";
import { createSite } from "../../src/app.js";
import { ROUTE_ACTIONS } from "../../src/access.js";
import { resetAndSeed, type Seeded } from "../../src/testing/seed.js";
import { ALLOWED_SERVER_IDS, PEOPLE, SERVER, World, type Who } from "../../src/testing/world.js";

const world = new World();
let seeded: Seeded;
let pending: GuildMember[];
let mainRaid: string;

beforeEach(async () => {
  world.reset();
  // The seed's guard reads process.env; the real check is the connection's own database name.
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: "postgresql://app@localhost:5432/ready_check_test" });
  try {
    seeded = await resetAndSeed(world.directory());
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
  pending = await prisma.guildMember.findMany({ where: { guildId: seeded.guildIds.main, status: "PENDING" }, orderBy: [{ requestedAt: "asc" }, { id: "asc" }] });
  mainRaid = (await prisma.team.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, name: "Main Raid" } })).id;
});

const site = () => createSite({ directory: world.directory(), allowedServerIds: [...ALLOWED_SERVER_IDS], logError: () => {} });
const personOf = (who: Who) => prisma.person.findUniqueOrThrow({ where: { discordId: PEOPLE[who].discordId } });
const cookie = async (who: Who) => `__Host-rc_session=${(await createSession((await personOf(who)).id)).token}`;
const get = async (path: string, who?: Who) => site().request(path, who ? { headers: { cookie: await cookie(who) } } : {});
async function post(path: string, body: unknown, who?: Who) {
  const headers: Record<string, string> = { origin: "http://localhost", "content-type": "application/json" };
  if (who) headers.cookie = await cookie(who);
  return site().request(path, { method: "POST", headers, body: JSON.stringify(body) });
}
const approve = (m: GuildMember, body: Record<string, unknown> = {}, who: Who = "officer") =>
  post(`/api/requests/${m.id}/approve`, { requestedAt: m.requestedAt.getTime(), type: "TRIAL", teamId: null, ...body }, who);
const decline = (m: GuildMember, body: Record<string, unknown> = {}, who: Who = "officer") =>
  post(`/api/requests/${m.id}/decline`, { requestedAt: m.requestedAt.getTime(), askAgain: "week", ...body }, who);
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const list = async (who: Who = "officer", guildId = seeded.guildIds.main) => json(await get(`/api/guilds/${guildId}/requests`, who));
const row = (m: GuildMember) => prisma.guildMember.findUniqueOrThrow({ where: { id: m.id } });
const asLeader = async () => ({ kind: "person" as const, person: await personOf("leader") });

/** A pending request in the second guild (another server), for forged ids. */
async function secondGuildRequest() {
  const p = await prisma.person.create({ data: { discordId: "930000000000000001", displayName: "Other" } });
  return prisma.guildMember.create({ data: { guildId: seeded.guildIds.second, personId: p.id, status: "PENDING", commitment: "EVERY_RAID" } });
}

describe("the route table", () => {
  it("has all three, behind join.decide", () => {
    expect(ROUTE_ACTIONS["GET /api/guilds/:guildId/requests"]).toBe("join.decide");
    expect(ROUTE_ACTIONS["POST /api/requests/:memberId/approve"]).toBe("join.decide");
    expect(ROUTE_ACTIONS["POST /api/requests/:memberId/decline"]).toBe("join.decide");
  });
});

describe("refusals before core", () => {
  it("401 signed out, all three", async () => {
    expect((await get(`/api/guilds/${seeded.guildIds.main}/requests`)).status).toBe(401);
    expect((await post(`/api/requests/${pending[0].id}/approve`, {})).status).toBe(401);
    expect((await post(`/api/requests/${pending[0].id}/decline`, {})).status).toBe(401);
  });

  it("403 for a raider (site.enter refuses them) and for the owner, who isn't an officer", async () => {
    for (const who of ["raider", "owner"] as Who[]) {
      expect((await approve(pending[0], {}, who)).status, who).toBe(403);
      expect((await decline(pending[0], {}, who)).status, who).toBe(403);
    }
    expect((await row(pending[0])).status).toBe("PENDING");
  });

  it("an unknown request, another guild's and a non-UUID get identical 403 bodies", async () => {
    const foreign = await secondGuildRequest();
    const bodies = [];
    for (const id of ["00000000-0000-4000-8000-00000000abcd", foreign.id, "nope", "'; drop"]) {
      const res = await post(`/api/requests/${encodeURIComponent(id)}/approve`, { requestedAt: 0, type: "TRIAL", teamId: null }, "officer");
      expect(res.status, id).toBe(403);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
    expect((await prisma.guildMember.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe("PENDING");
  });

  it("the second guild's leader can't decide the main guild's request", async () => {
    expect((await approve(pending[0], {}, "secondLeader")).status).toBe(403);
    expect((await row(pending[0])).status).toBe("PENDING");
  });

  it("a team of another guild is the same 403, and nothing changes", async () => {
    const other = await prisma.team.create({ data: { guildId: seeded.guildIds.second, name: "Elsewhere", nameKey: "elsewhere" } });
    const res = await approve(pending[0], { teamId: other.id });
    expect(res.status).toBe(403);
    expect((await row(pending[0])).status).toBe("PENDING");
    expect(await prisma.teamMember.count({ where: { teamId: other.id } })).toBe(0);
  });

  it("a non-UUID teamId is refused, never a 500", async () => {
    expect([400, 403]).toContain((await approve(pending[0], { teamId: "nope" })).status);
  });

  it("a POST from another origin is refused", async () => {
    const res = await site().request(`/api/requests/${pending[0].id}/approve`, {
      method: "POST",
      headers: { origin: "https://evil.example", cookie: await cookie("officer"), "content-type": "application/json" },
      body: JSON.stringify({ requestedAt: pending[0].requestedAt.getTime(), type: "TRIAL", teamId: null }),
    });
    expect(res.status).toBe(403);
    expect((await row(pending[0])).status).toBe("PENDING");
  });
});

describe("the list", () => {
  it("has the 6 pending, oldest first, with the new fields", async () => {
    const body = await list();
    expect(body.waiting).toHaveLength(6);
    expect(body.waiting.map((w: any) => w.memberId)).toEqual(pending.map((p) => p.id));
    for (const [i, w] of body.waiting.entries()) {
      expect(w.requestedAtMs).toBe(pending[i].requestedAt.getTime());
      expect(w).toHaveProperty("note");
      expect(w).toHaveProperty("post");
      expect(w.isTest).toBe(false); // the test world's pool are ordinary people
      expect(w.mayDecide).toBe(true);
      expect(w.characters.length).toBeGreaterThan(0);
    }
  });

  it("officerChannelSet both ways", async () => {
    await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { alertsChannelId: null } });
    expect((await list()).officerChannelSet).toBe(false);
    await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { alertsChannelId: "444444444444444444" } });
    expect((await list()).officerChannelSet).toBe(true);
  });

  it("post is the stored post in the guild's own server, and null for bad ids", async () => {
    await prisma.guild.update({ where: { id: seeded.guildIds.main }, data: { alertsChannelId: "444444444444444444" } });
    await prisma.guildMember.update({ where: { id: pending[0].id }, data: { requestChannelId: "444444444444444444", requestMessageId: "555555555555555555" } });
    await prisma.guildMember.update({ where: { id: pending[1].id }, data: { requestChannelId: "javascript:alert(1)", requestMessageId: "555555555555555556" } });
    await prisma.guildMember.update({ where: { id: pending[2].id }, data: { requestChannelId: "444444444444444444", requestMessageId: "../../evil" } });
    const w = (await list()).waiting;
    expect(w[0].post).toEqual({ serverId: SERVER.main, channelId: "444444444444444444", messageId: "555555555555555555" });
    expect(w[1].post).toBeNull();
    expect(w[2].post).toBeNull();
    expect(w[3].post).toBeNull(); // never posted
  });

  it("returns a note exactly as written (the page renders it as text)", async () => {
    const note = 'Hi <a href="https://evil.example">x</a> <script>alert(1)</script>\n[link](https://evil.example) @everyone';
    await prisma.guildMember.update({ where: { id: pending[0].id }, data: { joinNote: note } });
    expect((await list()).waiting[0].note).toBe(note);
  });

  it("mayDecide: an officer's own request is false, a guild leader's own is true", async () => {
    const officer = await personOf("officer");
    const leader = await personOf("leader");
    for (const p of [officer, leader]) {
      await prisma.guildMember.upsert({
        where: { guildId_personId: { guildId: seeded.guildIds.main, personId: p.id } },
        create: { guildId: seeded.guildIds.main, personId: p.id, status: "PENDING", commitment: "EVERY_RAID" },
        update: { status: "PENDING", requestedAt: new Date() },
      } as never);
    }
    const mine = (who: Who, id: string) => list(who).then((b) => b.waiting.find((w: any) => w.memberId === id));
    const officerRow = await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: officer.id } });
    const leaderRow = await prisma.guildMember.findFirstOrThrow({ where: { guildId: seeded.guildIds.main, personId: leader.id } });
    expect((await mine("officer", officerRow.id)).mayDecide).toBe(false);
    expect((await mine("leader", leaderRow.id)).mayDecide).toBe(true);
    expect((await mine("leader", officerRow.id)).mayDecide).toBe(true);
  });
});

describe("approve", () => {
  it.each(["RAIDER", "TRIAL", "FREE_LANCER"] as const)("as %s with no team", async (type) => {
    const res = await approve(pending[0], { type });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ status: "APPROVED", type, team: null, ghost: false });
    expect((await row(pending[0])).status).toBe("APPROVED");
    expect(await prisma.teamMember.count({ where: { personId: pending[0].personId } })).toBe(0);
  });

  it("onto a team as a Trial: every live character, oldest as main, and a review date", async () => {
    const res = await approve(pending[0], { type: "TRIAL", teamId: mainRaid });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.team).toEqual({ id: mainRaid, name: "Main Raid" });
    expect(body.reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const chars = await prisma.character.findMany({ where: { personId: pending[0].personId, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const rc = await prisma.rosterCharacter.findMany({ where: { personId: pending[0].personId, teamId: mainRaid, endedAt: null } });
    expect(rc.map((r) => r.characterId).sort()).toEqual(chars.map((c) => c.id).sort());
    expect(rc.find((r) => r.isMain)!.characterId).toBe(chars[0].id);
  });

  it("a Raider has no review date in the answer", async () => {
    const body = await json(await approve(pending[0], { type: "RAIDER", teamId: mainRaid }));
    expect(body.reviewBy ?? null).toBeNull();
  });

  it("writes one join.approve audit row", async () => {
    await approve(pending[0]);
    expect(await prisma.auditLog.count({ where: { action: "join.approve", targetIds: { has: pending[0].id } } })).toBe(1);
  });
});

describe("decline", () => {
  it.each([["week", 7], ["now", 0]] as const)("askAgain %s", async (askAgain, days) => {
    const before = Date.now();
    const res = await decline(pending[0], { askAgain });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "DECLINED", ghost: false });
    const r = await row(pending[0]);
    expect(r.status).toBe("DECLINED");
    if (days === 0) expect(r.mayAskAgainAt).toBeNull();
    else expect(r.mayAskAgainAt!.getTime()).toBeGreaterThanOrEqual(before + 7 * 86_400_000 - 60_000);
  });

  it("a reason reaches AuditText only, never AuditLog", async () => {
    const reason = "Our raid nights don't suit you, sorry";
    expect((await decline(pending[0], { reason })).status).toBe(200);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "join.decline", targetIds: { has: pending[0].id } } });
    expect(JSON.stringify(entry)).not.toContain("raid nights");
    const texts = await prisma.auditText.findMany({ where: { auditLogId: entry.id } });
    expect(texts.map((t) => t.text)).toEqual([reason]);
  });

  it("no reason writes no AuditText", async () => {
    await decline(pending[0], { reason: "" });
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "join.decline", targetIds: { has: pending[0].id } } });
    expect(await prisma.auditText.count({ where: { auditLogId: entry.id } })).toBe(0);
  });
});

describe("every refusal by code", () => {
  const expectRefusal = async (res: Response, status: number, body: Record<string, unknown>) => {
    expect(res.status).toBe(status);
    expect(await json(res)).toMatchObject(body);
  };

  it("already_decided by an officer, with their name", async () => {
    await approveRequest(world.directory(), await asLeader(), { memberId: pending[0].id, requestedAt: pending[0].requestedAt.getTime(), type: "TRIAL" });
    await expectRefusal(await approve(pending[0]), 409, { error: "already_decided", by: PEOPLE.leader.name });
    await expectRefusal(await decline(pending[0]), 409, { error: "already_decided", by: PEOPLE.leader.name });
  });

  it("already_decided with no by when the decider was forgotten", async () => {
    await approveRequest(world.directory(), await asLeader(), { memberId: pending[0].id, requestedAt: pending[0].requestedAt.getTime(), type: "TRIAL" });
    await prisma.person.update({ where: { discordId: PEOPLE.leader.discordId }, data: { forgottenAt: new Date() } });
    const body = await json(await approve(pending[0]));
    expect(body.error).toBe("already_decided");
    expect(body.by ?? null).toBeNull();
    expect(JSON.stringify(body)).not.toContain(PEOPLE.leader.name);
  });

  it("auto_approved", async () => {
    await prisma.guildMember.update({ where: { id: pending[0].id }, data: { status: "APPROVED", decidedById: null, decidedAt: new Date() } });
    await expectRefusal(await approve(pending[0]), 409, { error: "auto_approved" });
  });

  it("withdrew", async () => {
    await prisma.guildMember.update({ where: { id: pending[0].id }, data: { status: "WITHDRAWN", decidedAt: new Date() } });
    await expectRefusal(await decline(pending[0]), 409, { error: "withdrew" });
  });

  it("no_longer_waiting for LEFT", async () => {
    await prisma.guildMember.update({ where: { id: pending[0].id }, data: { status: "LEFT", decidedAt: new Date() } });
    await expectRefusal(await approve(pending[0]), 409, { error: "no_longer_waiting" });
  });

  it("replaced, for an older requestedAt", async () => {
    await expectRefusal(await approve(pending[0], { requestedAt: pending[0].requestedAt.getTime() - 1 }), 409, { error: "replaced" });
    await expectRefusal(await decline(pending[0], { requestedAt: "soon" }), 409, { error: "replaced" });
  });

  it("not_in_server on approve, but decline still works", async () => {
    const person = await prisma.person.findUniqueOrThrow({ where: { id: pending[0].personId } });
    (world.current as any).leave(SERVER.main, person.discordId);
    await expectRefusal(await approve(pending[0]), 409, { error: "not_in_server" });
    expect((await decline(pending[0])).status).toBe(200);
  });

  it("own_request for an officer; a guild leader may decide their own", async () => {
    const officer = await personOf("officer");
    const own = await prisma.guildMember.upsert({
      where: { guildId_personId: { guildId: seeded.guildIds.main, personId: officer.id } },
      create: { guildId: seeded.guildIds.main, personId: officer.id, status: "PENDING", commitment: "EVERY_RAID" },
      update: { status: "PENDING", requestedAt: new Date() },
    } as never);
    await prisma.character.create({ data: { personId: officer.id, firstName: "Offi", lastName: "Cer", nameKey: "offi cer", class: "MAGE", specs: { create: { slot: "MAIN", spec: "Frost", role: "DAMAGE" } } } });
    await expectRefusal(await approve(own, {}, "officer"), 403, { error: "own_request" });
    expect((await approve(own, {}, "leader")).status).toBe(200);
  });

  it("team_removed", async () => {
    await prisma.team.update({ where: { id: mainRaid }, data: { removedAt: new Date() } });
    await expectRefusal(await approve(pending[0], { teamId: mainRaid }), 409, { error: "team_removed" });
    expect((await row(pending[0])).status).toBe("PENDING");
  });

  it("already_on_team, and nothing is approved", async () => {
    const leader = await personOf("leader");
    await prisma.teamMember.create({ data: { teamId: mainRaid, personId: pending[0].personId, addedById: leader.id, type: "RAIDER" } });
    await expectRefusal(await approve(pending[0], { teamId: mainRaid, type: "RAIDER" }), 409, { error: "already_on_team" });
    expect((await row(pending[0])).status).toBe("PENDING");
  });

  it("no_characters onto a team; Team to be decided still works", async () => {
    await prisma.character.updateMany({ where: { personId: pending[0].personId }, data: { removedAt: new Date() } });
    await expectRefusal(await approve(pending[0], { teamId: mainRaid }), 409, { error: "no_characters" });
    expect((await approve(pending[0], { teamId: null })).status).toBe(200);
  });

  it.each(["x".repeat(201), "no\u200bthanks", "bad\u202eorder"])("bad_reason for %j", async (reason) => {
    await expectRefusal(await decline(pending[0], { reason }), 400, { error: "bad_reason" });
    expect((await row(pending[0])).status).toBe("PENDING");
  });

  it("200 characters is fine, counted in code points", async () => {
    expect((await decline(pending[0], { reason: "🙂".repeat(200) })).status).toBe(200);
  });

  it.each([[{ type: "OFFICER" }], [{ type: null }]])("bad_request for approve %j", async (b) => {
    await expectRefusal(await approve(pending[0], b), 400, { error: "bad_request" });
  });

  it.each(["never", "", null])("bad_request for askAgain %j", async (askAgain) => {
    await expectRefusal(await decline(pending[0], { askAgain }), 400, { error: "bad_request" });
  });

  it("a body that isn't JSON is a 400, never a 500", async () => {
    const res = await site().request(`/api/requests/${pending[0].id}/approve`, {
      method: "POST",
      headers: { origin: "http://localhost", cookie: await cookie("officer"), "content-type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(400);
  });

  it("two site officers at once: one wins, the other is told who", async () => {
    const [a, b] = await Promise.all([approve(pending[0], {}, "officer"), decline(pending[0], {}, "leader")]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? await json(a) : await json(b);
    expect(loser.error).toBe("already_decided");
    expect([PEOPLE.officer.name, PEOPLE.leader.name]).toContain(loser.by);
    const rows = await prisma.auditLog.count({ where: { action: { in: ["join.approve", "join.decline"] }, targetIds: { has: pending[0].id } } });
    expect(rows).toBe(1);
  });
});

// Option B: a Freelancer's teams through the site's door.
describe("approve as Freelancer with teams", () => {
  const expectRefusal = async (res: Response, status: number, body: Record<string, unknown>) => {
    expect(res.status).toBe(status);
    expect(await json(res)).toMatchObject(body);
  };
  it('"all" is any team, and the answer says so', async () => {
    const res = await approve(pending[0], { type: "FREE_LANCER", teamId: null, teams: "all" });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ type: "FREE_LANCER", team: null, limit: null });
  });

  it("some teams are a limit, named in the answer A to Z", async () => {
    const res = await approve(pending[0], { type: "FREE_LANCER", teamId: null, teams: [mainRaid] });
    expect(res.status).toBe(200);
    expect((await json(res)).limit).toEqual(["Main Raid"]);
    const f = await prisma.guildFreelancer.findFirstOrThrow({ where: { personId: pending[0].personId, endedAt: null } });
    expect(f.limited).toBe(true);
  });

  it("teams with a Trial is bad_request; a gone team is team_removed; nothing is approved", async () => {
    await expectRefusal(await approve(pending[0], { type: "TRIAL", teams: "all" }), 400, { error: "bad_request" });
    await expectRefusal(await approve(pending[0], { type: "FREE_LANCER", teamId: null, teams: ["00000000-0000-4000-8000-000000000999"] }), 409, { error: "team_removed" });
    await expectRefusal(await approve(pending[0], { type: "FREE_LANCER", teamId: null, teams: [] }), 409, { error: "team_removed" });
    expect((await row(pending[0])).status).toBe("PENDING");
  });

  it("the officer home counts limited Freelancers whose teams were all removed", async () => {
    await approve(pending[0], { type: "FREE_LANCER", teamId: null, teams: [mainRaid] });
    const { removeTeam } = await import("@ready-check/core/teams.js");
    await removeTeam(world.directory(), await asLeader(), mainRaid);
    const home = await json(await get("/api/home", "officer"));
    const card = home.guilds.find((g: { id: string }) => g.id === seeded.guildIds.main);
    expect(card.freelancersWithNoTeam).toBe(1);
  });
});
