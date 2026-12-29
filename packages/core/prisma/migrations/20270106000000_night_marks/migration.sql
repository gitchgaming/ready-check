-- After the night (piece 8): officers' no-show and excused marks.
-- CreateEnum
CREATE TYPE "NightMarkKind" AS ENUM ('NO_SHOW', 'EXCUSED');

-- CreateTable
CREATE TABLE "NightMark" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "teamMemberId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "mark" "NightMarkKind" NOT NULL,
    "markedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NightMark_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NightMark_teamMemberId_idx" ON "NightMark"("teamMemberId");

-- CreateIndex
CREATE INDEX "NightMark_personId_idx" ON "NightMark"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "NightMark_raidNightId_teamMemberId_key" ON "NightMark"("raidNightId", "teamMemberId");

-- AddForeignKey
ALTER TABLE "NightMark" ADD CONSTRAINT "NightMark_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NightMark" ADD CONSTRAINT "NightMark_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NightMark" ADD CONSTRAINT "NightMark_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NightMark" ADD CONSTRAINT "NightMark_teamMemberId_teamId_personId_fkey" FOREIGN KEY ("teamMemberId", "teamId", "personId") REFERENCES "TeamMember"("id", "teamId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;
