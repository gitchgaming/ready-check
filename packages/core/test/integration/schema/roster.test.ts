import { beforeEach, describe, expect, it } from "vitest";
import {
  FOREIGN_KEY,
  UNIQUE,
  addToRoster,
  expectRefused,
  makeCharacter,
  makeGuild,
  makePerson,
  makeTeam,
  makeTeamMember,
  prisma,
  resetC1,
} from "./rules.js";

beforeEach(resetC1);

async function world() {
  const guild = await makeGuild();
  const team = await makeTeam(guild.id);
  const otherTeam = await makeTeam(guild.id);
  const person = await makePerson();
  return { guild, team, otherTeam, person };
}

describe("TeamMember", () => {
  it("is at most one active row per person per team", async () => {
    const { team, person } = await world();
    await makeTeamMember(team.id, person.id);
    await expectRefused(makeTeamMember(team.id, person.id), UNIQUE);
  });

  it("frees the place when it ends, so the player can rejoin", async () => {
    const { team, person } = await world();
    const first = await makeTeamMember(team.id, person.id);
    await prisma.teamMember.update({ where: { id: first.id }, data: { endedAt: new Date() } });
    await makeTeamMember(team.id, person.id);
    // History keeps both rows; only one is active.
    expect(await prisma.teamMember.count({ where: { teamId: team.id, personId: person.id } })).toBe(2);
    expect(await prisma.teamMember.count({ where: { teamId: team.id, personId: person.id, endedAt: null } })).toBe(1);
  });

  it("allows several ended rows for one person on one team", async () => {
    const { team, person } = await world();
    await makeTeamMember(team.id, person.id, { endedAt: new Date("2026-11-01T00:00:00Z") });
    await makeTeamMember(team.id, person.id, { endedAt: new Date("2026-12-01T00:00:00Z") });
    await makeTeamMember(team.id, person.id);
    expect(await prisma.teamMember.count()).toBe(3);
  });

  it("refuses reopening an ended row while another is active", async () => {
    const { team, person } = await world();
    const ended = await makeTeamMember(team.id, person.id, { endedAt: new Date() });
    await makeTeamMember(team.id, person.id);
    await expectRefused(prisma.teamMember.update({ where: { id: ended.id }, data: { endedAt: null } }), UNIQUE);
  });

  it("lets one person be on several teams", async () => {
    const { team, otherTeam, person } = await world();
    await makeTeamMember(team.id, person.id);
    await makeTeamMember(otherTeam.id, person.id);
    expect(await prisma.teamMember.count({ where: { personId: person.id, endedAt: null } })).toBe(2);
  });
});

describe("RosterCharacter", () => {
  it("takes only the team member's own characters", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const own = await makeCharacter(person.id);
    const someoneElses = await makeCharacter((await makePerson()).id);
    await addToRoster(member, own.id, { isMain: true });
    await expectRefused(addToRoster(member, someoneElses.id), FOREIGN_KEY);
  });

  it("can't claim to be another person's row to sneak a character in", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const other = await makePerson();
    const othersCharacter = await makeCharacter(other.id);
    // personId must match the team member's own, not the character's.
    await expectRefused(addToRoster({ ...member, personId: other.id }, othersCharacter.id), FOREIGN_KEY);
  });

  it("must name the team member's own team", async () => {
    const { team, otherTeam, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const character = await makeCharacter(person.id);
    await expectRefused(addToRoster({ ...member, teamId: otherTeam.id }, character.id), FOREIGN_KEY);
  });

  it("puts a character on a team's roster once", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const character = await makeCharacter(person.id);
    await addToRoster(member, character.id, { isMain: true });
    await expectRefused(addToRoster(member, character.id), UNIQUE);
  });

  it("lets a character back on the roster once its row ends", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const character = await makeCharacter(person.id);
    const first = await addToRoster(member, character.id, { isMain: true });
    await prisma.rosterCharacter.update({ where: { id: first.id }, data: { endedAt: new Date() } });
    await addToRoster(member, character.id, { isMain: true });
    expect(await prisma.rosterCharacter.count({ where: { characterId: character.id, endedAt: null } })).toBe(1);
  });

  it("puts one character on two teams' rosters, the main on one (roster_main_per_guild)", async () => {
    const { team, otherTeam, person } = await world();
    const character = await makeCharacter(person.id);
    await addToRoster(await makeTeamMember(team.id, person.id), character.id, { isMain: true });
    await addToRoster(await makeTeamMember(otherTeam.id, person.id), character.id);
    expect(await prisma.rosterCharacter.count({ where: { characterId: character.id } })).toBe(2);
  });

  it("allows alts beside one roster main", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    await addToRoster(member, (await makeCharacter(person.id)).id, { isMain: true });
    await addToRoster(member, (await makeCharacter(person.id)).id);
    await addToRoster(member, (await makeCharacter(person.id)).id);
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: member.id } })).toBe(3);
  });

  it("refuses a second active roster main for one team member", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    await addToRoster(member, (await makeCharacter(person.id)).id, { isMain: true });
    await expectRefused(addToRoster(member, (await makeCharacter(person.id)).id, { isMain: true }), UNIQUE);
  });

  it("refuses promoting an alt while the main is still the main", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    await addToRoster(member, (await makeCharacter(person.id)).id, { isMain: true });
    const alt = await addToRoster(member, (await makeCharacter(person.id)).id);
    await expectRefused(prisma.rosterCharacter.update({ where: { id: alt.id }, data: { isMain: true } }), UNIQUE);
  });

  it("swaps the main: demote the old one, then promote the alt, in one transaction", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const main = await addToRoster(member, (await makeCharacter(person.id)).id, { isMain: true });
    const alt = await addToRoster(member, (await makeCharacter(person.id)).id);
    await prisma.$transaction([
      prisma.rosterCharacter.update({ where: { id: main.id }, data: { isMain: false } }),
      prisma.rosterCharacter.update({ where: { id: alt.id }, data: { isMain: true } }),
    ]);
    const mains = await prisma.rosterCharacter.findMany({ where: { teamMemberId: member.id, isMain: true } });
    expect(mains.map((row) => row.id)).toEqual([alt.id]);
  });

  it("frees the main's place when the main's row ends, so an alt can take it", async () => {
    const { team, person } = await world();
    const member = await makeTeamMember(team.id, person.id);
    const main = await addToRoster(member, (await makeCharacter(person.id)).id, { isMain: true });
    const alt = await addToRoster(member, (await makeCharacter(person.id)).id);
    await prisma.rosterCharacter.update({ where: { id: main.id }, data: { endedAt: new Date() } });
    await prisma.rosterCharacter.update({ where: { id: alt.id }, data: { isMain: true } });
    // The ended row keeps its main flag as history, beside the new active main.
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: member.id, isMain: true } })).toBe(2);
    expect(await prisma.rosterCharacter.count({ where: { teamMemberId: member.id, isMain: true, endedAt: null } })).toBe(1);
  });

  it("gives a rejoining player a main again, beside the ended membership's main", async () => {
    const { team, person } = await world();
    const character = await makeCharacter(person.id);
    const first = await makeTeamMember(team.id, person.id);
    const firstMain = await addToRoster(first, character.id, { isMain: true });
    const now = new Date();
    await prisma.rosterCharacter.update({ where: { id: firstMain.id }, data: { endedAt: now } });
    await prisma.teamMember.update({ where: { id: first.id }, data: { endedAt: now } });

    const again = await makeTeamMember(team.id, person.id);
    await addToRoster(again, character.id, { isMain: true });
    expect(await prisma.rosterCharacter.count({ where: { characterId: character.id, endedAt: null } })).toBe(1);
  });
});
