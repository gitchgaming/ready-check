-- C6 of the Forever raiding rework: ghost test raiders, allowed only on
-- staging (core's ghosts.ts).

-- AlterTable
ALTER TABLE "Person" ADD COLUMN     "isTest" BOOLEAN NOT NULL DEFAULT false;

-- Rule person_test_id: a ghost's Discord id is "ghost:<uuid>", which no real
-- Discord id can be, and nobody else's starts that way.
ALTER TABLE "Person" ADD CONSTRAINT "person_test_id"
  CHECK ("isTest" = ("discordId" LIKE 'ghost:%'));
