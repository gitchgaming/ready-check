import { expect } from "vitest";
import { prisma } from "@ready-check/core/db.js";

/**
 * E1's claims rule, checked against the database as it stands: every live
 * character of everyone PENDING, APPROVED or ARCHIVED in a guild has exactly one claim
 * there, under its current name key, and no other claim exists. E1's tests
 * use it, and so will the ghost seed, E3 and E4.
 */
export async function expectClaimsMatchMemberships(): Promise<void> {
  const memberships = await prisma.guildMember.findMany({
    where: { status: { in: ["PENDING", "APPROVED", "ARCHIVED"] } },
    select: { guildId: true, personId: true },
  });
  const characters = await prisma.character.findMany({
    where: { removedAt: null },
    select: { id: true, personId: true, nameKey: true },
  });
  const expected = memberships
    .flatMap((m) => characters.filter((c) => c.personId === m.personId).map((c) => `${m.guildId} ${c.id} ${c.nameKey}`))
    .sort();
  const actual = (await prisma.characterNameClaim.findMany({ select: { guildId: true, characterId: true, nameKey: true } }))
    .map((c) => `${c.guildId} ${c.characterId} ${c.nameKey}`)
    .sort();
  expect(actual, "claims match PENDING, APPROVED and ARCHIVED memberships' live characters").toEqual(expected);
}
