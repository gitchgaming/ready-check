-- CreateEnum
CREATE TYPE "NightKind" AS ENUM ('MANDATORY', 'OFF_NIGHT');

-- AlterTable
ALTER TABLE "TeamNight" ADD COLUMN     "lengthMinutes" INTEGER NOT NULL DEFAULT 180;

-- AlterTable
ALTER TABLE "RaidNight" ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "kind" "NightKind" NOT NULL DEFAULT 'MANDATORY',
ADD COLUMN     "lengthMinutes" INTEGER NOT NULL DEFAULT 180,
ADD COLUMN     "movedFrom" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SignUp" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "teamMemberId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "SignUp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SignUp_raidNightId_idx" ON "SignUp"("raidNightId");

-- CreateIndex
CREATE INDEX "SignUp_personId_idx" ON "SignUp"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "sign_up_live_key" ON "SignUp"("raidNightId", "teamMemberId") WHERE ("endedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_raidNightId_teamId_fkey" FOREIGN KEY ("raidNightId", "teamId") REFERENCES "RaidNight"("id", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_teamMemberId_teamId_personId_fkey" FOREIGN KEY ("teamMemberId", "teamId", "personId") REFERENCES "TeamMember"("id", "teamId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rule team_night_length / raid_night_length: 30 to 720 minutes, in 15-minute steps.
ALTER TABLE "TeamNight" ADD CONSTRAINT "team_night_length" CHECK ("lengthMinutes" BETWEEN 30 AND 720 AND "lengthMinutes" % 15 = 0);
ALTER TABLE "RaidNight" ADD CONSTRAINT "raid_night_length" CHECK ("lengthMinutes" BETWEEN 30 AND 720 AND "lengthMinutes" % 15 = 0);
-- Rule raid_night_kind: a weekly night's dated nights are always mandatory.
ALTER TABLE "RaidNight" ADD CONSTRAINT "raid_night_kind" CHECK ("teamNightId" IS NULL OR "kind" = 'MANDATORY');
