-- E2 of phase 1: teams and rosters in core. Soft-removed teams with a name
-- key core computes, Trial review dates, why and by whom a place ended, and
-- who removed someone from a guild.

CREATE TYPE "PlaceEndReason" AS ENUM ('REMOVED_FROM_TEAM', 'REMOVED_FROM_GUILD', 'TEAM_REMOVED', 'LEFT');

-- Teams: soft removal, and a stored name key in place of the exact-name
-- unique index, so a removed team's name can be used again.
ALTER TABLE "Team" ADD COLUMN "nameKey" TEXT, ADD COLUMN "removedAt" TIMESTAMP(3);
-- Existing teams (staging's test team) get the key core would compute:
-- NFC, lower case. Their names are plain ASCII, where lower() agrees.
UPDATE "Team" SET "nameKey" = lower(normalize("name", NFC));
ALTER TABLE "Team" ALTER COLUMN "nameKey" SET NOT NULL;
DROP INDEX "Team_guildId_name_key";
CREATE UNIQUE INDEX "team_name_key" ON "Team"("guildId", "nameKey") WHERE ("removedAt" IS NULL);
CREATE INDEX "Team_guildId_idx" ON "Team"("guildId");

-- Places: a Trial's review date, and how a place ended.
ALTER TABLE "TeamMember" ADD COLUMN "reviewBy" TIMESTAMP(3),
  ADD COLUMN "endedById" UUID,
  ADD COLUMN "endReason" "PlaceEndReason";
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Who removed someone from a guild (decidedById stays who approved them).
ALTER TABLE "GuildMember" ADD COLUMN "removedById" UUID;
ALTER TABLE "GuildMember" ADD CONSTRAINT "GuildMember_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rule team_member_review: reviewBy is set only on a Trial.
ALTER TABLE "TeamMember" ADD CONSTRAINT "team_member_review" CHECK ("reviewBy" IS NULL OR "type" = 'TRIAL');
