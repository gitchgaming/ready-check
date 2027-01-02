-- Locking a raid in now publishes it (the owner, 2027-01-01), with a short Undo.
ALTER TABLE "NightLineup" ADD COLUMN "lockUndo" JSONB NOT NULL DEFAULT '{}';

-- A gold lock means published: raids locked in but never published (staging only; production has
-- no lineups yet) are unlocked, their drafts untouched, so they're locked in again to publish (UX).
UPDATE "NightLineup"
SET "finalRaidIds" = ARRAY(SELECT r FROM unnest("finalRaidIds") AS r WHERE r = ANY ("publishedOrder")),
    "raidFinal" = COALESCE((SELECT jsonb_object_agg(k, v) FROM jsonb_each("raidFinal") AS e(k, v) WHERE k::uuid = ANY ("publishedOrder")), '{}'::jsonb)
WHERE NOT ("finalRaidIds" <@ "publishedOrder");
