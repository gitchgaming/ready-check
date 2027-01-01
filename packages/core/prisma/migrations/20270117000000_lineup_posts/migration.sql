-- The Discord lineup posts: one row per raid the bot posts a lineup for.
-- CreateTable
CREATE TABLE "LineupPost" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "raidNightId" UUID NOT NULL,
    "raidId" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "version" INTEGER NOT NULL,
    "spots" JSONB NOT NULL DEFAULT '[]',
    "changes" JSONB NOT NULL DEFAULT '[]',
    "drawn" TEXT,
    "postedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineupPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LineupPost_teamId_idx" ON "LineupPost"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "LineupPost_raidNightId_raidId_key" ON "LineupPost"("raidNightId", "raidId");

-- AddForeignKey
ALTER TABLE "LineupPost" ADD CONSTRAINT "LineupPost_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
