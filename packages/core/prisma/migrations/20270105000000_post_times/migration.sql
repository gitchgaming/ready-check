-- Settings' Discord posts card: when the bot posted each current message.
ALTER TABLE "Guild" ADD COLUMN "joinPostedAt" TIMESTAMP(3);
ALTER TABLE "Team" ADD COLUMN "postedAt" TIMESTAMP(3);
