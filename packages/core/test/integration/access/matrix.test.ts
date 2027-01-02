import { beforeAll, describe, expect, it } from "vitest";
import { ACTIONS, AccessDenied, authorize, checkAccess } from "@ready-check/core/accessControl.js";
import { ALLOWED, asPerson, optionsFor, targetFor } from "./expectations.js";
import { PERSONAS, buildWorld, type Persona, type World } from "./world.js";

// C2 task 6: every action × every standing in guild A, with the cache ready,
// "officers confirmed by guild leader" off and members not reading the audit
// log. The edge cases are in edges.test.ts. Anything not listed as allowed
// here must be refused: deny by default.

let world: World;
beforeAll(async () => {
  world = await buildWorld();
});

it("names exactly the spec's actions", () => {
  expect([...ACTIONS].sort()).toEqual(Object.keys(ALLOWED).sort());
});

describe.each(ACTIONS.filter((a) => a !== "guild.create"))("%s", (action) => {
  it.each(PERSONAS)(`as %s`, async (persona) => {
    const allowed = ALLOWED[action].includes(persona);
    const target = targetFor(world, action, persona);
    expect(await checkAccess(world.directory, asPerson(world, persona), action, target, optionsFor(world))).toBe(allowed);
    // authorize agrees with checkAccess, and a refusal names its rule.
    const outcome = await authorize(world.directory, asPerson(world, persona), action, target, optionsFor(world)).then(
      () => "allowed",
      (e: unknown) => e,
    );
    if (allowed) expect(outcome).toBe("allowed");
    else {
      expect(outcome).toBeInstanceOf(AccessDenied);
      expect(typeof (outcome as AccessDenied).rule).toBe("string");
      expect((outcome as AccessDenied).rule.length).toBeGreaterThan(0);
    }
  });
});

describe("own-only actions", () => {
  it.each(["character.manageOwn", "profile.manageOwn", "audit.viewOwn"])("%s refuses someone else's id, even for the guild leader", async (action) => {
    for (const persona of ["pending", "member", "officer", "leader", "owner"] as Persona[]) {
      const target = { personId: world.people.teamMember.id };
      expect(await checkAccess(world.directory, asPerson(world, persona), action, target, optionsFor(world)), persona).toBe(false);
    }
  });
});

describe("callout.own", () => {
  it("is for that team only: a team member can't call out for another team of the guild", async () => {
    const target = { guildId: world.guildA.id, teamId: world.teamA2.id };
    expect(await checkAccess(world.directory, asPerson(world, "teamMember"), "callout.own", target)).toBe(false);
  });
});

describe("deny by default", () => {
  it("refuses an action that isn't in the table, for everyone", async () => {
    for (const persona of PERSONAS) {
      const actor = asPerson(world, persona);
      expect(await checkAccess(world.directory, actor, "guild.delete", { guildId: world.guildA.id }), persona).toBe(false);
      await expect(authorize(world.directory, actor, "guild.delete", { guildId: world.guildA.id })).rejects.toBeInstanceOf(
        AccessDenied,
      );
    }
  });

  it("refuses a guild action with no guild named", async () => {
    expect(await checkAccess(world.directory, asPerson(world, "leader"), "guild.settings", {})).toBe(false);
  });

  it("never names other people in a refusal's rule or message", async () => {
    const names = Object.values(world.people).flatMap((p) => [p.displayName, p.discordId, p.id]);
    for (const persona of PERSONAS) {
      for (const action of ACTIONS) {
        const target = targetFor(world, action, persona);
        const error = await authorize(world.directory, asPerson(world, persona), action, target, optionsFor(world)).catch((e: unknown) => e);
        if (!(error instanceof AccessDenied)) continue;
        const own = world.people[persona];
        for (const name of names.filter((n) => n !== own.displayName && n !== own.discordId && n !== own.id)) {
          expect(`${error.rule} ${error.message}`, `${persona} ${action}`).not.toContain(name);
        }
      }
    }
  });
});
