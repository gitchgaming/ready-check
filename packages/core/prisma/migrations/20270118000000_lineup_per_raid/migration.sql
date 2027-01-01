-- Publishing per raid, and Final (the owner's "locked in").
ALTER TABLE "NightLineup" ADD COLUMN "raidPublished" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN "finalRaidIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN "raidFinal" JSONB NOT NULL DEFAULT '{}';

-- A night published before this change published every raid at once: each
-- of its raids gets the night's publish, and counts as final, so its Discord
-- post still goes up on the 24-hour timer.
UPDATE "NightLineup" SET
  "raidPublished" = (SELECT COALESCE(jsonb_object_agg(r::text, jsonb_build_object('at', to_char("publishedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'byId', "publishedById")), '{}') FROM unnest("publishedOrder") AS r),
  "finalRaidIds" = "publishedOrder",
  "raidFinal" = (SELECT COALESCE(jsonb_object_agg(r::text, jsonb_build_object('at', to_char("publishedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'byId', "publishedById")), '{}') FROM unnest("publishedOrder") AS r)
WHERE "publishedAt" IS NOT NULL;
