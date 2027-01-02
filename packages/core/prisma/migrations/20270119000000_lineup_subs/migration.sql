-- Subs (owner, 2027-01-01): a raid's mini bench is spots in group 0, slot 1
-- to 10 (their place in the list). Rules lineup_spot_group and
-- lineup_spot_slot: group 0 to 8; slot 1 to 5 in a group, 1 to 10 as a sub.
ALTER TABLE "LineupSpot" DROP CONSTRAINT "lineup_spot_group";
ALTER TABLE "LineupSpot" DROP CONSTRAINT "lineup_spot_slot";
ALTER TABLE "LineupSpot" ADD CONSTRAINT "lineup_spot_group" CHECK ("group" BETWEEN 0 AND 8);
ALTER TABLE "LineupSpot" ADD CONSTRAINT "lineup_spot_slot" CHECK (("group" = 0 AND "slot" BETWEEN 1 AND 10) OR ("group" > 0 AND "slot" BETWEEN 1 AND 5));
