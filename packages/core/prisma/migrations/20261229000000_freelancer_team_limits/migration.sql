-- CreateEnum
CREATE TYPE "FreelancerTeamEndReason" AS ENUM ('LIMIT_CHANGED', 'TEAM_REMOVED', 'FREELANCER_ENDED');

-- AlterTable
ALTER TABLE "GuildFreelancer" ADD COLUMN     "limited" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "GuildFreelancerTeam" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "guildFreelancerId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "addedById" UUID,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endedById" UUID,
    "endReason" "FreelancerTeamEndReason",

    CONSTRAINT "GuildFreelancerTeam_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GuildFreelancerTeam_teamId_idx" ON "GuildFreelancerTeam"("teamId");

-- CreateIndex
CREATE INDEX "GuildFreelancerTeam_guildFreelancerId_idx" ON "GuildFreelancerTeam"("guildFreelancerId");

-- CreateIndex
CREATE UNIQUE INDEX "GuildFreelancerTeam_active_key" ON "GuildFreelancerTeam"("guildFreelancerId", "teamId") WHERE ("endedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "GuildFreelancerTeam" ADD CONSTRAINT "GuildFreelancerTeam_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildFreelancerTeam" ADD CONSTRAINT "GuildFreelancerTeam_guildFreelancerId_guildId_fkey" FOREIGN KEY ("guildFreelancerId", "guildId") REFERENCES "GuildFreelancer"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildFreelancerTeam" ADD CONSTRAINT "GuildFreelancerTeam_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildFreelancerTeam" ADD CONSTRAINT "GuildFreelancerTeam_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildFreelancerTeam" ADD CONSTRAINT "GuildFreelancerTeam_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;


