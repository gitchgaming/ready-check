-- Lockout planning, step 4: a weekly raid can move to another usual night, from
-- the next lockout on. Each dated raid keeps the usual night its own lockout
-- was planned with, so earlier ones never read as moved.
-- TeamRaid.nightFrom is the lockout its night is from, so the sync never makes
-- one on it earlier.
-- AlterTable
ALTER TABLE "TeamRaid" ADD COLUMN     "nightFrom" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Raid" ADD COLUMN     "teamNightId" UUID;

-- The raids there are now were planned on their weekly raid's night.
UPDATE "Raid" r SET "teamNightId" = t."teamNightId" FROM "TeamRaid" t WHERE t."id" = r."teamRaidId";

-- AddForeignKey
ALTER TABLE "Raid" ADD CONSTRAINT "Raid_teamNightId_teamId_fkey" FOREIGN KEY ("teamNightId", "teamId") REFERENCES "TeamNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rule raid_usual_night: a weekly raid has a usual night, and one added by hand has none.
ALTER TABLE "Raid" ADD CONSTRAINT "raid_usual_night" CHECK (("teamRaidId" IS NULL) = ("teamNightId" IS NULL));
