-- AlterTable
ALTER TABLE "NightLineup" ADD COLUMN     "postNightAt" TIMESTAMP(3),
ADD COLUMN     "postRaidIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "postedRaidIds" UUID[] DEFAULT ARRAY[]::UUID[];

-- Posts already up before this change stay up.
UPDATE "NightLineup" l SET "postedRaidIds" = p.ids
FROM (SELECT "raidNightId", array_agg(DISTINCT "raidId") AS ids FROM "LineupPost" WHERE "messageId" IS NOT NULL GROUP BY "raidNightId") p
WHERE p."raidNightId" = l."raidNightId";
