-- The lineup builder: one sheet per raid night, and its spots (draft and published).
-- CreateTable
CREATE TABLE "NightLineup" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "raidOrder" UUID[],
    "publishedOrder" UUID[],
    "savedAt" TIMESTAMP(3),
    "savedById" UUID,
    "publishedAt" TIMESTAMP(3),
    "publishedById" UUID,
    "publishedVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "NightLineup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LineupSpot" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "raidId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "group" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "spec" "SpecSlot" NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineupSpot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NightLineup_raidNightId_key" ON "NightLineup"("raidNightId");

-- CreateIndex
CREATE INDEX "NightLineup_teamId_idx" ON "NightLineup"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "NightLineup_raidNightId_teamId_key" ON "NightLineup"("raidNightId", "teamId");

-- CreateIndex
CREATE INDEX "LineupSpot_raidId_idx" ON "LineupSpot"("raidId");

-- CreateIndex
CREATE INDEX "LineupSpot_personId_idx" ON "LineupSpot"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "LineupSpot_raidNightId_raidId_published_group_slot_key" ON "LineupSpot"("raidNightId", "raidId", "published", "group", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "LineupSpot_raidNightId_raidId_published_personId_key" ON "LineupSpot"("raidNightId", "raidId", "published", "personId");

-- AddForeignKey
ALTER TABLE "NightLineup" ADD CONSTRAINT "NightLineup_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NightLineup" ADD CONSTRAINT "NightLineup_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NightLineup" ADD CONSTRAINT "NightLineup_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_raidId_teamId_fkey" FOREIGN KEY ("raidId", "teamId") REFERENCES "Raid"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupSpot" ADD CONSTRAINT "LineupSpot_guildId_personId_fkey" FOREIGN KEY ("guildId", "personId") REFERENCES "GuildMember"("guildId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules lineup_spot_group and lineup_spot_slot: groups 1 to 8 (a 40's eight
-- groups of five), slots 1 to 5.
ALTER TABLE "LineupSpot" ADD CONSTRAINT "lineup_spot_group" CHECK ("group" BETWEEN 1 AND 8);
ALTER TABLE "LineupSpot" ADD CONSTRAINT "lineup_spot_slot" CHECK ("slot" BETWEEN 1 AND 5);
