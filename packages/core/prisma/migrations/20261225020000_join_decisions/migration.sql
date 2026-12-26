-- E4: approving and declining requests to join.
ALTER TABLE "GuildMember" ADD COLUMN "requestChannelId" TEXT,
ADD COLUMN "requestMessageId" TEXT,
ADD COLUMN "decidedType" "TeamMemberType",
ADD COLUMN "decidedTeamId" UUID,
ADD COLUMN "outcomeUnseen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "mayAskAgainAt" TIMESTAMP(3);
