-- AlterTable
ALTER TABLE "RaidNight" ADD COLUMN     "lineupOrder" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "lineupPublishedAt" TIMESTAMP(3),
ADD COLUMN     "lineupPublishedById" UUID,
ADD COLUMN     "lineupPublishedVersion" INTEGER,
ADD COLUMN     "lineupSavedAt" TIMESTAMP(3),
ADD COLUMN     "lineupVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Raid" ADD COLUMN     "lineupChannelId" TEXT,
ADD COLUMN     "lineupMessageId" TEXT,
ADD COLUMN     "lineupPostKey" TEXT;

-- CreateTable
CREATE TABLE "LineupSpot" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "raidId" UUID NOT NULL,
    "teamMemberId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "instance" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "group" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "spec" TEXT NOT NULL,
    "offSpec" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineupSpot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LineupSpot_teamMemberId_idx" ON "LineupSpot"("teamMemberId");

-- CreateIndex
CREATE INDEX "LineupSpot_personId_idx" ON "LineupSpot"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "lineup_spot_slot" ON "LineupSpot"("raidId", "published", "group", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "lineup_spot_instance" ON "LineupSpot"("raidNightId", "published", "instance", "teamMemberId");

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_raidId_fkey" FOREIGN KEY ("raidId") REFERENCES "Raid"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_teamMemberId_teamId_personId_fkey" FOREIGN KEY ("teamMemberId", "teamId", "personId") REFERENCES "TeamMember"("id", "teamId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rule lineup_spot_place: a spot is one of a raid's groups (1 to 8, as a 40 has) and slots (1 to 5).
ALTER TABLE "LineupSpot" ADD CONSTRAINT "lineup_spot_place" CHECK ("group" BETWEEN 1 AND 8 AND "slot" BETWEEN 1 AND 5);
