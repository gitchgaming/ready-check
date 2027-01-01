-- The Lineup Builder's wanted specs: what an open spot wants (draft and published).
-- CreateTable
CREATE TABLE "LineupWant" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "raidId" UUID NOT NULL,
    "group" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "specs" TEXT[],
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineupWant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LineupWant_raidId_idx" ON "LineupWant"("raidId");

-- CreateIndex
CREATE UNIQUE INDEX "LineupWant_raidNightId_raidId_published_group_slot_key" ON "LineupWant"("raidNightId", "raidId", "published", "group", "slot");

-- AddForeignKey
ALTER TABLE "LineupWant" ADD CONSTRAINT "LineupWant_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupWant" ADD CONSTRAINT "LineupWant_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupWant" ADD CONSTRAINT "LineupWant_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineupWant" ADD CONSTRAINT "LineupWant_raidId_teamId_fkey" FOREIGN KEY ("raidId", "teamId") REFERENCES "Raid"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules lineup_want_group, lineup_want_slot and lineup_want_specs: groups 1
-- to 8, slots 1 to 5, and 1 to 40 wanted specs.
ALTER TABLE "LineupWant" ADD CONSTRAINT "lineup_want_group" CHECK ("group" BETWEEN 1 AND 8);
ALTER TABLE "LineupWant" ADD CONSTRAINT "lineup_want_slot" CHECK ("slot" BETWEEN 1 AND 5);
ALTER TABLE "LineupWant" ADD CONSTRAINT "lineup_want_specs" CHECK (cardinality("specs") BETWEEN 1 AND 40);
