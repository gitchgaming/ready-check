import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { guildStanding } from "@ready-check/core/accessControl.js";
import {
  GhostsNotAllowed,
  addGhosts,
  removeGhosts,
  withGhosts,
} from "@ready-check/core/ghosts.js";
import { NOT_ALLOWED, OFFICER_ROLE, SERVER, STAGING, buildGhostWorld, ghostRowCount, realRows, type GhostWorld } from "./setup.js";

// C6: outside staging every ghost path is refused before it does anything,
// whoever asks. The boot checks are in boot.test.ts.

let world: GhostWorld;
beforeEach(async () => {
  world = await buildGhostWorld();
});

async function refusalOf(run: Promise<unknown>) {
  return run.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe.each(Object.entries(NOT_ALLOWED))("in %s", (_name, env) => {
  it("refuses adding ghosts, even for an officer, and writes nothing", async () => {
    const before = { ghosts: await ghostRowCount(), real: await realRows() };
    const error = await refusalOf(
      addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40" }, env),
    );
    expect(error).toBeInstanceOf(GhostsNotAllowed);
    expect({ ghosts: await ghostRowCount(), real: await realRows() }).toEqual(before);
  });

  it("checks the environment before access, so nobody learns more from the refusal", async () => {
    const error = await refusalOf(
      addGhosts(world.directory, world.asMember, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40" }, env),
    );
    expect(error).toBeInstanceOf(GhostsNotAllowed);
  });

  it("refuses removing ghosts, and touches nothing", async () => {
    // Ghosts left over from staging (a copy going the wrong way).
    await addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 3 }, STAGING);
    const before = await prisma.teamMember.findMany({ orderBy: { id: "asc" } });
    const error = await refusalOf(removeGhosts(world.directory, world.asOfficer, { guildId: world.guild.id }, env));
    expect(error).toBeInstanceOf(GhostsNotAllowed);
    expect(await prisma.teamMember.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  });

  it("treats a ghost as an outsider: not in any server and holding no roles", async () => {
    await addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 1 }, STAGING);
    const ghost = await prisma.person.findFirstOrThrow({ where: { isTest: true } });
    const directory = withGhosts(world.directory, env);
    expect(directory.isMember(SERVER, ghost.discordId)).toBe(false);
    expect(directory.roles(SERVER, ghost.discordId)).toEqual([]);
    const { standing } = await guildStanding(directory, { kind: "person", person: ghost }, world.guild.id);
    expect(standing).toBe("OUTSIDER");
  });

  it("keeps a ghost an outsider even if something put it in the member cache", async () => {
    await addGhosts(world.directory, world.asOfficer, { guildId: world.guild.id, teamId: world.teamA.id, preset: "full40", count: 1 }, STAGING);
    const ghost = await prisma.person.findFirstOrThrow({ where: { isTest: true } });
    world.directory.join(SERVER, ghost.discordId, [OFFICER_ROLE]);
    const directory = withGhosts(world.directory, env);
    expect(directory.isMember(SERVER, ghost.discordId)).toBe(false);
    expect(directory.roles(SERVER, ghost.discordId)).toEqual([]);
    const { standing } = await guildStanding(directory, { kind: "person", person: ghost }, world.guild.id);
    expect(standing).toBe("OUTSIDER");
  });

  it("passes real people through the directory unchanged", () => {
    const directory = withGhosts(world.directory, env);
    expect(directory.isMember(SERVER, world.officer.discordId)).toBe(true);
    expect(directory.roles(SERVER, world.officer.discordId)).toEqual(["role-officer"]);
    expect(directory.isMember(SERVER, "999999999999999999")).toBe(false);
  });
});
