-- AlterTable
ALTER TABLE "TeamRaid" ADD COLUMN     "title" TEXT;

-- AlterTable
ALTER TABLE "Raid" ADD COLUMN     "title" TEXT;


-- Rule raid_title: a title is trimmed, 1 to 40 characters, or null.
ALTER TABLE "TeamRaid" ADD CONSTRAINT "team_raid_title" CHECK ("title" IS NULL OR (char_length("title") BETWEEN 1 AND 40 AND "title" = btrim("title")));
ALTER TABLE "Raid" ADD CONSTRAINT "raid_title" CHECK ("title" IS NULL OR (char_length("title") BETWEEN 1 AND 40 AND "title" = btrim("title")));
