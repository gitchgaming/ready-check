import { expect } from "vitest";
import { prisma } from "@ready-check/core/db.js";

/**
 * E2's roster rule, checked against the database as it stands: every
 * active place is on a live team, for someone APPROVED in that team's guild;
 * every active roster row belongs to an active place, with a live character
 * of that person; and every active place has exactly one active main.
 */
export async function expectRostersValid(): Promise<void> {
  const places = await prisma.teamMember.findMany({
    where: { endedAt: null },
    include: { team: true, characters: { where: { endedAt: null }, include: { character: true } } },
  });
  const problems: string[] = [];
  for (const place of places) {
    if (place.team.removedAt) problems.push(`place ${place.id} is on removed team ${place.teamId}`);
    const m = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: place.team.guildId, personId: place.personId } } });
    if (m?.status !== "APPROVED") problems.push(`place ${place.id} is for someone ${m?.status ?? "with no row"}`);
    if (place.characters.filter((r) => r.isMain).length !== 1) problems.push(`place ${place.id} has ${place.characters.filter((r) => r.isMain).length} mains`);
    for (const r of place.characters) {
      if (r.character.removedAt) problems.push(`place ${place.id} has removed character ${r.characterId}`);
      if (r.character.personId !== place.personId) problems.push(`place ${place.id} has someone else's character ${r.characterId}`);
    }
  }
  const orphans = await prisma.rosterCharacter.count({ where: { endedAt: null, teamMember: { endedAt: { not: null } } } });
  if (orphans) problems.push(`${orphans} active roster rows on ended places`);
  expect(problems, "rosters valid").toEqual([]);
}
