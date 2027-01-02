-- Who held published spots (not subs) when the night began, saved by the first
-- publish after the start (countedNoShows.ts): a later edit never changes whose
-- no-show counts. Null until then.
ALTER TABLE "NightLineup" ADD COLUMN "startSpots" JSONB;
