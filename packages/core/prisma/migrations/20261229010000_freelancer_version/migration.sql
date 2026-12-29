-- Pick now or Decide later (approve-team-checkboxes-contract.md): a Freelancer
-- place's version, for stale presses, and when its team limit was last set.
ALTER TABLE "GuildFreelancer" ADD COLUMN "limitSetAt" TIMESTAMP(3),
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
