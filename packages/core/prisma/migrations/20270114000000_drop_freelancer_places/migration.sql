-- A Freelancer is anyone approved in the guild with no place on a team, read
-- from the places, so their own places and team limits go. One-way: an older
-- release can't run on this database. People and their memberships stay.

-- Nobody is told about a Freelancer place that no longer exists.
DELETE FROM "PersonNotice" WHERE "kind" = 'freelancer.end' AND "sentAt" IS NULL;

DROP TABLE "GuildFreelancerTeam";
DROP TABLE "GuildFreelancer";
DROP TYPE "FreelancerTeamEndReason";

-- The owner-only helpers of 20261228010000_guild_freelancers, long since run.
DROP FUNCTION freelancers_move_to_guild();
DROP FUNCTION freelancers_cleanup_duplicate_mains();
