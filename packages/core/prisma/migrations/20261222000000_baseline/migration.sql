-- The Postgres baseline (phase 0b-1 of the Forever raiding rework): today's
-- schema as one migration. The SQLite migrations before it were dropped, and no
-- data carries over from SQLite.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "RaidTeam" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "messageId" TEXT,
    "displayCount" INTEGER NOT NULL DEFAULT 3,
    "raidSize" INTEGER NOT NULL DEFAULT 25,
    "finalRaidDate" TEXT,

    CONSTRAINT "RaidTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaidSlot" (
    "id" TEXT NOT NULL,
    "raidTeamId" TEXT NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "hour" INTEGER NOT NULL,
    "minute" INTEGER NOT NULL,

    CONSTRAINT "RaidSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaidInstance" (
    "id" TEXT NOT NULL,
    "raidTeamId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "oneOff" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "RaidInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attendance" (
    "id" TEXT NOT NULL,
    "raidInstanceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaiderName" (
    "raidTeamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaiderName_pkey" PRIMARY KEY ("raidTeamId","userId")
);

-- CreateTable
CREATE TABLE "UserSetting" (
    "userId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserSetting_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "RaidTeam_guildId_roleId_key" ON "RaidTeam"("guildId", "roleId");

-- CreateIndex
CREATE UNIQUE INDEX "RaidSlot_raidTeamId_dayOfWeek_hour_minute_key" ON "RaidSlot"("raidTeamId", "dayOfWeek", "hour", "minute");

-- CreateIndex
CREATE UNIQUE INDEX "RaidInstance_raidTeamId_startsAt_key" ON "RaidInstance"("raidTeamId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_raidInstanceId_userId_key" ON "Attendance"("raidInstanceId", "userId");

-- AddForeignKey
ALTER TABLE "RaidSlot" ADD CONSTRAINT "RaidSlot_raidTeamId_fkey" FOREIGN KEY ("raidTeamId") REFERENCES "RaidTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidInstance" ADD CONSTRAINT "RaidInstance_raidTeamId_fkey" FOREIGN KEY ("raidTeamId") REFERENCES "RaidTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_raidInstanceId_fkey" FOREIGN KEY ("raidInstanceId") REFERENCES "RaidInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaiderName" ADD CONSTRAINT "RaiderName_raidTeamId_fkey" FOREIGN KEY ("raidTeamId") REFERENCES "RaidTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

