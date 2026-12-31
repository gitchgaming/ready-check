-- Freelancers without a team: a Freelancer is anyone approved with no Raider
-- or Trial place, so a sign-up belongs to the person's membership instead of
-- a place, an officer can bring a signed-up Freelancer in from the bench,
-- and a no-show can be marked on a sign-up.

-- Someone taken off a team and added back could hold a live sign-up on each
-- place: the newest stays.
UPDATE "SignUp" s SET "endedAt" = CURRENT_TIMESTAMP
WHERE s."endedAt" IS NULL AND EXISTS (
  SELECT 1 FROM "SignUp" n
  WHERE n."raidNightId" = s."raidNightId" AND n."personId" = s."personId" AND n."endedAt" IS NULL
    AND (n."createdAt", n."id") > (s."createdAt", s."id")
);

-- Nobody who has left or was forgotten is signed up for a night still to come.
UPDATE "SignUp" s SET "endedAt" = CURRENT_TIMESTAMP
FROM "RaidNight" n
WHERE n."id" = s."raidNightId" AND s."endedAt" IS NULL AND n."startsAt" > CURRENT_TIMESTAMP
  AND NOT EXISTS (
    SELECT 1 FROM "GuildMember" m JOIN "Person" p ON p."id" = m."personId"
    WHERE m."guildId" = s."guildId" AND m."personId" = s."personId" AND m."status" = 'APPROVED' AND p."forgottenAt" IS NULL
  );

-- Rows with no membership at all have nobody to belong to.
DELETE FROM "SignUp" s WHERE NOT EXISTS (SELECT 1 FROM "GuildMember" m WHERE m."guildId" = s."guildId" AND m."personId" = s."personId");
DELETE FROM "NightMark" k WHERE NOT EXISTS (SELECT 1 FROM "GuildMember" m WHERE m."guildId" = k."guildId" AND m."personId" = k."personId");

-- One mark per person and night: the one on the place that covered the
-- start, which the attendance card reads, else the latest.
DELETE FROM "NightMark" k USING (
  SELECT x."id", row_number() OVER (
    PARTITION BY x."raidNightId", x."personId"
    ORDER BY (t."addedAt" <= n."startsAt" AND (t."endedAt" IS NULL OR t."endedAt" > n."startsAt")) DESC, x."updatedAt" DESC, x."id"
  ) AS place
  FROM "NightMark" x JOIN "RaidNight" n ON n."id" = x."raidNightId" JOIN "TeamMember" t ON t."id" = x."teamMemberId"
) r
WHERE r."id" = k."id" AND r.place > 1;

-- DropForeignKey
ALTER TABLE "SignUp" DROP CONSTRAINT "SignUp_teamMemberId_teamId_personId_fkey";

-- DropIndex
DROP INDEX "NightMark_raidNightId_teamMemberId_key";

-- DropIndex
DROP INDEX "sign_up_live_key";

-- AlterTable
ALTER TABLE "NightMark" ALTER COLUMN "teamMemberId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SignUp" DROP COLUMN "teamMemberId",
ADD COLUMN     "broughtInAt" TIMESTAMP(3),
ADD COLUMN     "broughtInById" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "NightMark_raidNightId_personId_key" ON "NightMark"("raidNightId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "sign_up_live_key" ON "SignUp"("raidNightId", "personId") WHERE ("endedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "NightMark" ADD CONSTRAINT "NightMark_guildId_personId_fkey" FOREIGN KEY ("guildId", "personId") REFERENCES "GuildMember"("guildId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_guildId_personId_fkey" FOREIGN KEY ("guildId", "personId") REFERENCES "GuildMember"("guildId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_broughtInById_fkey" FOREIGN KEY ("broughtInById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rule night_mark_sign_up: a mark with no place is a no-show on a sign-up, never Excused.
ALTER TABLE "NightMark" ADD CONSTRAINT "night_mark_sign_up" CHECK ("teamMemberId" IS NOT NULL OR "mark" = 'NO_SHOW');

-- Rule sign_up_brought_in: who brought them in only with when, and neither once the sign-up ends.
ALTER TABLE "SignUp" ADD CONSTRAINT "sign_up_brought_in" CHECK (("broughtInById" IS NULL OR "broughtInAt" IS NOT NULL) AND ("endedAt" IS NULL OR "broughtInAt" IS NULL));
