import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { AccessDenied, authorize, checkAccess, siteGuildRefusal, type Actor, type Target } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import { makeGuild, makeGuildRole, makePerson } from "../../../../../test/forever.js";
import { asPerson } from "./expectations.js";
import { OTHER_SERVER, ROLE, SERVER, buildWorld, setGuild, type Persona, type World } from "./world.js";

// D4: who gets into the site at all (site.enter, against the site's own
// allowlist of servers) and who may read a guild's setup (guild.viewSetup).
// Both fail closed: no list, an unlisted server, or a cold cache keep
// everyone out, each with its own rule.

let world: World;
beforeEach(async () => {
  world = await buildWorld();
});

// The allowlist is the caller's own option, never part of the target.
async function ruleFor(actor: Actor, action: string, { allowedServerIds, ...target }: Target & { allowedServerIds?: readonly string[] }) {
  const outcome = await authorize(world.directory, actor, action, target, { allowedServerIds }).then(
    () => "allowed",
    (e: unknown) => (e instanceof AccessDenied ? e.rule : e),
  );
  return outcome;
}
const enter = (persona: Persona, allowedServerIds?: readonly string[]) =>
  ruleFor(asPerson(world, persona), "site.enter", allowedServerIds === undefined ? {} : { allowedServerIds });

describe("site.enter", () => {
  it.each([
    ["missing", undefined],
    ["empty", []],
  ])("refuses everyone with no-allowlist when the list is %s", async (_what, list) => {
    for (const persona of ["leader", "officer", "owner"] as Persona[]) {
      expect(await enter(persona, list as string[] | undefined), persona).toBe("no-allowlist");
    }
  });

  it("refuses an officer whose guild's server isn't listed", async () => {
    expect(await enter("officer", [OTHER_SERVER])).toBe("not-allowed");
    // A listed server the bot isn't in is never ready, so it says starting.
    expect(await enter("leader", ["server-9"])).toBe("cache-not-ready");
  });

  it("refuses a member with not-allowed", async () => {
    expect(await enter("member", [SERVER])).toBe("not-allowed");
    expect(await enter("outsider", [SERVER])).toBe("not-allowed");
  });

  it("lets in an officer of a guild on another listed server", async () => {
    const officerOfC = await makePerson({ discordId: "800000000000000003", displayName: "C officer" });
    world.directory.join(OTHER_SERVER, officerOfC.discordId, [ROLE.aOfficer]);
    const actor: Actor = { kind: "person", person: officerOfC };
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: [OTHER_SERVER] })).toBe("allowed");
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: [SERVER, OTHER_SERVER] })).toBe("allowed");
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: [SERVER] })).toBe("not-allowed");
  });

  it("lets in the owner of a listed server that has no guild yet", async () => {
    const owner = await makePerson({ discordId: "800000000000000004", displayName: "New owner" });
    world.directory.join("server-3", owner.discordId).setOwner("server-3", owner.discordId);
    const actor: Actor = { kind: "person", person: owner };
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: ["server-3"] })).toBe("allowed");
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: [SERVER] })).toBe("not-allowed");
  });

  it("refuses with cache-not-ready while a listed server is cold and nothing else passes", async () => {
    world.directory.setReady(SERVER, false);
    expect(await enter("officer", [SERVER])).toBe("cache-not-ready");
    expect(await enter("owner", [SERVER])).toBe("cache-not-ready");
    expect(await enter("member", [SERVER])).toBe("cache-not-ready");
  });

  it("lets someone in through a warm server while another listed server is cold", async () => {
    const officerOfC = await makePerson({ discordId: "800000000000000005", displayName: "C officer" });
    world.directory.join(OTHER_SERVER, officerOfC.discordId, [ROLE.aOfficer]);
    world.directory.setReady(SERVER, false);
    const actor: Actor = { kind: "person", person: officerOfC };
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: [SERVER, OTHER_SERVER] })).toBe("allowed");
  });

  it("says not-allowed, not cache-not-ready, when every listed server is warm", async () => {
    world.directory.setReady(OTHER_SERVER, false);
    expect(await enter("member", [SERVER])).toBe("not-allowed");
  });

  it("follows guild A's officer confirmation setting", async () => {
    await setGuild(world.guildA, { leaderConfirmsOfficers: true });
    expect(await enter("officer", [SERVER])).toBe("not-allowed");
    expect(await enter("leader", [SERVER])).toBe("allowed");
  });

  it("drops the moment the role is gone, and when they leave the server", async () => {
    expect(await enter("officer", [SERVER])).toBe("allowed");
    world.directory.removeRole(SERVER, world.people.officer.discordId, ROLE.aOfficer);
    expect(await enter("officer", [SERVER])).toBe("not-allowed");
    expect(await enter("leader", [SERVER])).toBe("allowed");
    world.directory.leave(SERVER, world.people.leader.discordId);
    expect(await enter("leader", [SERVER])).toBe("not-allowed");
  });

  it("counts a mapped role only in its guild's own server", async () => {
    // Guild B (server 1) maps ROLE.bOfficer; holding a role with that id on
    // server 2, where no guild maps it, makes nobody an officer.
    const holder = await makePerson({ discordId: "800000000000000006", displayName: "Holder" });
    world.directory.join(OTHER_SERVER, holder.discordId, [ROLE.bOfficer]);
    const actor: Actor = { kind: "person", person: holder };
    expect(await ruleFor(actor, "site.enter", { allowedServerIds: [OTHER_SERVER, SERVER] })).toBe("not-allowed");
  });

  it("refuses the system", async () => {
    expect(await ruleFor({ kind: "system", job: "raid.sync" }, "site.enter", { allowedServerIds: [SERVER] })).toBe(
      "system-actor",
    );
  });

  it("ignores a guild named in the target", async () => {
    // The allowlist decides; naming guild A doesn't let a member in.
    expect(
      await ruleFor(asPerson(world, "member"), "site.enter", { allowedServerIds: [SERVER], guildId: world.guildA.id }),
    ).not.toBe("allowed");
  });
});

describe("guild.viewSetup", () => {
  const view = (persona: Persona, guildId?: string) =>
    ruleFor(asPerson(world, persona), "guild.viewSetup", guildId === undefined ? {} : { guildId });

  it("lets the owner of the guild's server read it, though they hold no role", async () => {
    expect(await view("owner", world.guildA.id)).toBe("allowed");
    expect(await view("owner", world.guildB.id)).toBe("allowed");
  });

  it("refuses the owner of another server", async () => {
    expect(await view("owner", world.guildC.id)).toBe("below-officer");
  });

  it("refuses a member, and another guild's officer, with below-officer", async () => {
    expect(await view("member", world.guildA.id)).toBe("below-officer");
    expect(await view("bOfficer", world.guildA.id)).toBe("below-officer");
    expect(await view("officer", world.guildB.id)).toBe("below-officer");
  });

  it("needs a guild", async () => {
    expect(await view("leader")).toBe("no-guild");
  });

  it("refuses a guild that doesn't exist", async () => {
    expect(await view("leader", "00000000-0000-4000-8fff-000000000001")).not.toBe("allowed");
  });

  it("refuses everyone with cache-not-ready while the server is cold, the owner too", async () => {
    world.directory.setReady(SERVER, false);
    for (const persona of ["owner", "leader", "officer"] as Persona[]) {
      expect(await view(persona, world.guildA.id), persona).toBe("cache-not-ready");
    }
  });

  it("is only a read: the owner still can't change settings or map officer roles", async () => {
    const target = { guildId: world.guildA.id };
    expect(await checkAccess(world.directory, asPerson(world, "owner"), "guild.settings", target)).toBe(false);
    expect(await checkAccess(world.directory, asPerson(world, "owner"), "guild.mapOfficerRole", target)).toBe(false);
  });

  it("for a new guild on the owner's server, before any role is mapped", async () => {
    const fresh = await makeGuild({ serverId: SERVER, name: "Fresh" });
    expect(await view("owner", fresh.id)).toBe("allowed");
    expect(await view("leader", fresh.id)).toBe("below-officer");
    await makeGuildRole(fresh, world.people.owner, { roleId: ROLE.aLeader, level: "GUILD_LEADER" });
    expect(await view("leader", fresh.id)).toBe("allowed");
  });
});

// Raiders on the site: the deployment's switch (forced off in production)
// AND the guild's own setting (owner, 2026-12-30). Officers are never affected.
describe("raiders on the site", () => {
  afterEach(() => setFeatures());
  const roster = (persona: Persona) => ruleFor(asPerson(world, persona), "roster.view", { teamId: world.teamA1.id });
  const nights = (persona: Persona, teamId = world.teamA1.id) => ruleFor(asPerson(world, persona), "night.view", { teamId });
  const open = (guildId: string, on: boolean) => prisma.guild.update({ where: { id: guildId }, data: { raidersSignIn: on } });

  it("switch off: a member is refused, even where the guild lets raiders in", async () => {
    setFeatures({ raidersOnSite: false });
    await open(world.guildA.id, true);
    expect(await enter("member", [SERVER])).toBe("not-allowed");
    expect(await roster("teamMember")).toBe("officers-only");
    expect(await nights("teamMember")).toBe("officers-only");
  });

  it("switch on, guild off (the default): a member is refused; officers aren't affected", async () => {
    setFeatures({ raidersOnSite: true });
    expect(await enter("member", [SERVER])).toBe("not-allowed");
    expect(await roster("teamMember")).toBe("officers-only");
    expect(await nights("teamMember")).toBe("officers-only");
    expect(await enter("officer", [SERVER])).toBe("allowed");
    expect(await nights("officer")).toBe("allowed");
  });

  it("switch and guild on: an approved member gets in and reads the roster; visitors, pending and outsiders don't", async () => {
    setFeatures({ raidersOnSite: true });
    await open(world.guildA.id, true);
    for (const persona of ["member", "teamMember"] as Persona[]) {
      expect(await enter(persona, [SERVER]), persona).toBe("allowed");
      expect(await roster(persona), persona).toBe("allowed");
    }
    expect(await nights("teamMember")).toBe("allowed");
    for (const persona of ["visitor", "pending", "outsider", "declined", "left"] as Persona[]) {
      expect(await enter(persona, [SERVER]), persona).not.toBe("allowed");
      expect(await roster(persona), persona).not.toBe("allowed");
    }
    // Officers' own actions stay theirs.
    for (const action of ["roster.manage", "note.view", "join.decide", "attendance.manage", "audit.viewGuild", "guild.raiderSignIn"]) {
      const outcome = await ruleFor(asPerson(world, "teamMember"), action, { teamId: world.teamA1.id, guildId: world.guildA.id });
      expect(outcome, action).not.toBe("allowed");
    }
  });

  it("guild A on, guild B off: A's raider is let in, but the site refuses them anything of guild B's", async () => {
    setFeatures({ raidersOnSite: true });
    await open(world.guildA.id, true);
    const raider = asPerson(world, "teamMember");
    expect(await enter("teamMember", [SERVER])).toBe("allowed");
    expect(await siteGuildRefusal(world.directory, raider, { guildId: world.guildA.id, teamId: world.teamA1.id })).toBeUndefined();
    expect(await siteGuildRefusal(world.directory, raider, { guildId: world.guildB.id })).toBe("raiders-off");
    expect(await siteGuildRefusal(world.directory, raider, { teamId: world.teamB1.id })).toBe("raiders-off");
    expect(await nights("teamMember", world.teamB1.id)).not.toBe("allowed");
    // Officers of B are unaffected; no guild named means nothing to check.
    expect(await siteGuildRefusal(world.directory, asPerson(world, "bOfficer"), { guildId: world.guildB.id })).toBeUndefined();
    expect(await siteGuildRefusal(world.directory, raider, {})).toBeUndefined();
    // Turned off again, A's raider is out at once.
    await open(world.guildA.id, false);
    expect(await enter("teamMember", [SERVER])).toBe("not-allowed");
    expect(await siteGuildRefusal(world.directory, raider, { guildId: world.guildA.id })).toBe("raiders-off");
  });
});
