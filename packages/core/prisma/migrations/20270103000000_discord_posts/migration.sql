-- AlterTable
ALTER TABLE "Guild" ADD COLUMN     "joinChannelId" TEXT,
ADD COLUMN     "joinMessage" TEXT,
ADD COLUMN     "joinMessageId" TEXT;

-- CreateTable
CREATE TABLE "RetiredPost" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetiredPost_pkey" PRIMARY KEY ("id")
);

