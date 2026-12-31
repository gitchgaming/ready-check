-- Lockout planning, step 2: a night can be Mandatory or Optional whatever made
-- it, a cancelled night takes no time, and a raid says when its result moved it.
-- AlterTable
ALTER TABLE "Raid" ADD COLUMN     "autoMoved" BOOLEAN NOT NULL DEFAULT false;

-- Rule raid_night_kind is gone: officers can make one date of a weekly night Optional.
ALTER TABLE "RaidNight" DROP CONSTRAINT "raid_night_kind";

-- raid_night_live_key ignores cancelled nights, so another can be added in one's place.
DROP INDEX "raid_night_live_key";
CREATE UNIQUE INDEX "raid_night_live_key" ON "RaidNight"("teamId", "startsAt") WHERE ("removedAt" IS NULL AND "cancelledAt" IS NULL);
