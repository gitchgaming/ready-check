-- Each guild chooses whether its raiders may sign in to the site (off by default).
ALTER TABLE "Guild" ADD COLUMN "raidersSignIn" BOOLEAN NOT NULL DEFAULT false;
