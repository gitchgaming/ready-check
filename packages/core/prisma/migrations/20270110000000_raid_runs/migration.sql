-- Lockout planning, step 1: each night a raid ran (RaidRun), closing a raid,
-- and raid numbers kept across the lockout. Only adds; no raid, call-out,
-- sign-up or mark is changed beyond the new number.
-- AlterTable
ALTER TABLE "Raid" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" UUID,
ADD COLUMN     "number" INTEGER,
ADD COLUMN     "satOutNightId" UUID;

-- CreateTable
CREATE TABLE "RaidRun" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "weekStart" TIMESTAMP(3) NOT NULL,
    "bossesDown" INTEGER,
    "bossTotal" INTEGER,
    "recordedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaidRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RaidRun_raidNightId_idx" ON "RaidRun"("raidNightId");

-- CreateIndex
CREATE UNIQUE INDEX "RaidRun_raidId_raidNightId_key" ON "RaidRun"("raidId", "raidNightId");

-- CreateIndex
CREATE UNIQUE INDEX "Raid_id_teamId_key" ON "Raid"("id", "teamId");

-- CreateIndex
CREATE UNIQUE INDEX "Raid_id_weekStart_key" ON "Raid"("id", "weekStart");

-- AddForeignKey
ALTER TABLE "RaidRun" ADD CONSTRAINT "RaidRun_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRun" ADD CONSTRAINT "RaidRun_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRun" ADD CONSTRAINT "RaidRun_raidId_teamId_fkey" FOREIGN KEY ("raidId", "teamId") REFERENCES "Raid"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRun" ADD CONSTRAINT "RaidRun_raidId_weekStart_fkey" FOREIGN KEY ("raidId", "weekStart") REFERENCES "Raid"("id", "weekStart") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRun" ADD CONSTRAINT "RaidRun_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRun" ADD CONSTRAINT "RaidRun_raidNightId_weekStart_fkey" FOREIGN KEY ("raidNightId", "weekStart") REFERENCES "RaidNight"("id", "weekStart") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rule raid_number: 1 or more.
ALTER TABLE "Raid" ADD CONSTRAINT "raid_number" CHECK ("number" >= 1);
-- Rule raid_run_bosses: no more bosses down than the raid had, and none without a boss count.
ALTER TABLE "RaidRun" ADD CONSTRAINT "raid_run_bosses" CHECK ("bossTotal" >= 1 AND ("bossesDown" IS NULL OR ("bossTotal" IS NOT NULL AND "bossesDown" BETWEEN 0 AND "bossTotal")));

-- The raids there are now get their numbers, as raidNumbers.ts gives them:
-- weekly ones by their usual night in lockout order, then one-offs as added.
UPDATE "Raid" r SET "number" = x.n
FROM (
  SELECT r."id",
    row_number() OVER (
      PARTITION BY r."teamId", r."weekStart", r."instance"
      ORDER BY (r."teamRaidId" IS NULL), (n."weekday" - g."resetWeekday" + 7) % 7, n."hour", n."minute", t."createdAt", t."id", r."createdAt", r."id"
    ) AS n,
    count(*) OVER (PARTITION BY r."teamId", r."weekStart", r."instance") AS same
  FROM "Raid" r
  JOIN "Guild" g ON g."id" = r."guildId"
  LEFT JOIN "TeamRaid" t ON t."id" = r."teamRaidId"
  LEFT JOIN "TeamNight" n ON n."id" = t."teamNightId"
  WHERE r."removedAt" IS NULL AND r."title" IS NULL
) x
WHERE x."id" = r."id" AND x.same > 1;
