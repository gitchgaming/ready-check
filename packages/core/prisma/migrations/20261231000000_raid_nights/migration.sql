-- CreateEnum
CREATE TYPE "RaidRemovedReason" AS ENUM ('REMOVED', 'WEEKLY_REMOVED');

-- CreateTable
CREATE TABLE "TeamNight" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "hour" INTEGER NOT NULL,
    "minute" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "TeamNight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamRaid" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "teamNightId" UUID NOT NULL,
    "instance" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "TeamRaid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaidNight" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "teamNightId" UUID,
    "date" DATE NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "weekStart" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "removedReason" "RaidRemovedReason",
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "RaidNight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Raid" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "teamRaidId" UUID,
    "instance" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "weekStart" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "removedReason" "RaidRemovedReason",
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Raid_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamNight_teamId_idx" ON "TeamNight"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "team_night_live_key" ON "TeamNight"("teamId", "weekday", "hour", "minute") WHERE ("removedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "TeamNight_id_teamId_key" ON "TeamNight"("id", "teamId");

-- CreateIndex
CREATE INDEX "TeamRaid_teamId_idx" ON "TeamRaid"("teamId");

-- CreateIndex
CREATE INDEX "TeamRaid_teamNightId_idx" ON "TeamRaid"("teamNightId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamRaid_id_teamId_key" ON "TeamRaid"("id", "teamId");

-- CreateIndex
CREATE INDEX "RaidNight_teamId_startsAt_idx" ON "RaidNight"("teamId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "RaidNight_teamNightId_date_key" ON "RaidNight"("teamNightId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "raid_night_live_key" ON "RaidNight"("teamId", "startsAt") WHERE ("removedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "RaidNight_id_teamId_key" ON "RaidNight"("id", "teamId");

-- CreateIndex
CREATE UNIQUE INDEX "RaidNight_id_weekStart_key" ON "RaidNight"("id", "weekStart");

-- CreateIndex
CREATE INDEX "Raid_raidNightId_idx" ON "Raid"("raidNightId");

-- CreateIndex
CREATE INDEX "Raid_teamId_weekStart_idx" ON "Raid"("teamId", "weekStart");

-- CreateIndex
CREATE UNIQUE INDEX "Raid_teamRaidId_weekStart_key" ON "Raid"("teamRaidId", "weekStart");

-- AddForeignKey
ALTER TABLE "TeamNight" ADD CONSTRAINT "TeamNight_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamNight" ADD CONSTRAINT "TeamNight_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamRaid" ADD CONSTRAINT "TeamRaid_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamRaid" ADD CONSTRAINT "TeamRaid_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamRaid" ADD CONSTRAINT "TeamRaid_teamNightId_teamId_fkey" FOREIGN KEY ("teamNightId", "teamId") REFERENCES "TeamNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidNight" ADD CONSTRAINT "RaidNight_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidNight" ADD CONSTRAINT "RaidNight_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidNight" ADD CONSTRAINT "RaidNight_teamNightId_teamId_fkey" FOREIGN KEY ("teamNightId", "teamId") REFERENCES "TeamNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Raid" ADD CONSTRAINT "Raid_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Raid" ADD CONSTRAINT "Raid_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Raid" ADD CONSTRAINT "Raid_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Raid" ADD CONSTRAINT "Raid_raidNightId_weekStart_fkey" FOREIGN KEY ("raidNightId", "weekStart") REFERENCES "RaidNight"("id", "weekStart") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Raid" ADD CONSTRAINT "Raid_teamRaidId_teamId_fkey" FOREIGN KEY ("teamRaidId", "teamId") REFERENCES "TeamRaid"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rule team_night_time: a weekly night's weekday is 1–7 (1 = Monday) and its time real.
ALTER TABLE "TeamNight" ADD CONSTRAINT "team_night_time"
  CHECK ("weekday" BETWEEN 1 AND 7 AND "hour" BETWEEN 0 AND 23 AND "minute" BETWEEN 0 AND 59);

-- Rule raid_size: a raid is 10, 20 or 40.
ALTER TABLE "TeamRaid" ADD CONSTRAINT "team_raid_size" CHECK ("size" IN (10, 20, 40));
ALTER TABLE "Raid" ADD CONSTRAINT "raid_size" CHECK ("size" IN (10, 20, 40));

-- Rule raid_removed_reason: a removed night or raid says why, and a live one doesn't.
ALTER TABLE "RaidNight" ADD CONSTRAINT "raid_night_removed_reason"
  CHECK (("removedAt" IS NULL) = ("removedReason" IS NULL));
ALTER TABLE "Raid" ADD CONSTRAINT "raid_removed_reason"
  CHECK (("removedAt" IS NULL) = ("removedReason" IS NULL));
