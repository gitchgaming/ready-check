-- CreateTable
CREATE TABLE "CallOut" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "teamMemberId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "CallOut_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallOut_raidNightId_idx" ON "CallOut"("raidNightId");

-- CreateIndex
CREATE INDEX "CallOut_personId_idx" ON "CallOut"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "call_out_live_key" ON "CallOut"("raidNightId", "teamMemberId") WHERE ("endedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "CallOut" ADD CONSTRAINT "CallOut_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallOut" ADD CONSTRAINT "CallOut_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallOut" ADD CONSTRAINT "CallOut_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallOut" ADD CONSTRAINT "CallOut_teamMemberId_teamId_personId_fkey" FOREIGN KEY ("teamMemberId", "teamId", "personId") REFERENCES "TeamMember"("id", "teamId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;

