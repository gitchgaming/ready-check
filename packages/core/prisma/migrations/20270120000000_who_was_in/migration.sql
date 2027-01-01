-- CreateEnum
CREATE TYPE "RunPlayerSource" AS ENUM ('OFFICER', 'LOGS');

-- AlterTable
ALTER TABLE "RaidRun" ADD COLUMN     "whoSetAt" TIMESTAMP(3),
ADD COLUMN     "whoSetById" UUID;

-- CreateTable
CREATE TABLE "RaidRunPlayer" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "characterId" UUID,
    "source" "RunPlayerSource" NOT NULL DEFAULT 'OFFICER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RaidRunPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RaidRunPlayer_guildId_characterId_idx" ON "RaidRunPlayer"("guildId", "characterId");

-- CreateIndex
CREATE UNIQUE INDEX "RaidRunPlayer_runId_personId_key" ON "RaidRunPlayer"("runId", "personId");

-- AddForeignKey
ALTER TABLE "RaidRunPlayer" ADD CONSTRAINT "RaidRunPlayer_runId_fkey" FOREIGN KEY ("runId") REFERENCES "RaidRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRunPlayer" ADD CONSTRAINT "RaidRunPlayer_guildId_personId_fkey" FOREIGN KEY ("guildId", "personId") REFERENCES "GuildMember"("guildId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaidRunPlayer" ADD CONSTRAINT "RaidRunPlayer_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE SET NULL ON UPDATE CASCADE;
