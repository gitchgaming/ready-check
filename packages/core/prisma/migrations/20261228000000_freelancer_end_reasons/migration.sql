-- Guild Freelancers (feature 3), part 1. Postgres can't use a new enum value
-- in the transaction that adds it, so nothing else goes here.
ALTER TYPE "PlaceEndReason" ADD VALUE 'NOW_GUILD_FREELANCER';
ALTER TYPE "PlaceEndReason" ADD VALUE 'MAIN_ON_OTHER_TEAM';
ALTER TYPE "PlaceEndReason" ADD VALUE 'FREELANCER_ENDED';
ALTER TYPE "PlaceEndReason" ADD VALUE 'NOW_ON_TEAM';
ALTER TYPE "PlaceEndReason" ADD VALUE 'FORGOTTEN';
