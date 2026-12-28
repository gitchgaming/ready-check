-- Guild Freelancers (feature 3), part 2: a Freelancer belongs to the guild,
-- and a character is the roster main on at most one team of a guild.
-- On a database with no Forever data (production today) the data move and
-- the clean-up change nothing.

-- 1-3. RosterCharacter.guildId, filled from its team, then required.
ALTER TABLE "RosterCharacter" ADD COLUMN "guildId" UUID;
UPDATE "RosterCharacter" rc SET "guildId" = t."guildId" FROM "Team" t WHERE t."id" = rc."teamId";
ALTER TABLE "RosterCharacter" ALTER COLUMN "guildId" SET NOT NULL;

-- 4. The target of the same-guild link.
CREATE UNIQUE INDEX "Team_id_guildId_key" ON "Team"("id", "guildId");

-- 5. The same-guild link.
ALTER TABLE "RosterCharacter" ADD CONSTRAINT "RosterCharacter_teamId_guildId_fkey" FOREIGN KEY ("teamId", "guildId") REFERENCES "Team"("id", "guildId") ON DELETE CASCADE ON UPDATE CASCADE;

-- The guild Freelancer place. addedById null means Ready Check.
CREATE TABLE "GuildFreelancer" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "addedById" UUID,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endedById" UUID,
    "endReason" "PlaceEndReason",

    CONSTRAINT "GuildFreelancer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GuildFreelancer_personId_idx" ON "GuildFreelancer"("personId");
CREATE UNIQUE INDEX "GuildFreelancer_active_key" ON "GuildFreelancer"("guildId", "personId") WHERE ("endedAt" IS NULL);
CREATE UNIQUE INDEX "GuildFreelancer_id_guildId_key" ON "GuildFreelancer"("id", "guildId");
ALTER TABLE "GuildFreelancer" ADD CONSTRAINT "GuildFreelancer_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GuildFreelancer" ADD CONSTRAINT "GuildFreelancer_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GuildFreelancer" ADD CONSTRAINT "GuildFreelancer_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GuildFreelancer" ADD CONSTRAINT "GuildFreelancer_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6a. The data move, as a function so a test can run it again and see no
-- change. Only approved members move: (a) an active Freelancer team place,
-- dated from their earliest one, or (b) approved as Freelancer and never on
-- any of the guild's teams, dated from their approval. Every active
-- Freelancer team place ends, with its roster characters. Audited with the
-- system as actor, ids and codes only.
CREATE FUNCTION freelancers_move_to_guild() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  r record;
  moved integer := 0;
BEGIN
  FOR r IN
    SELECT t."guildId", tm."personId", min(tm."addedAt") AS "since",
           array_agg(tm."id" ORDER BY tm."addedAt", tm."id") AS "places"
    FROM "TeamMember" tm
    JOIN "Team" t ON t."id" = tm."teamId"
    WHERE tm."type" = 'FREE_LANCER' AND tm."endedAt" IS NULL
    GROUP BY t."guildId", tm."personId"
    ORDER BY t."guildId", tm."personId"
  LOOP
    IF EXISTS (SELECT 1 FROM "GuildMember" gm WHERE gm."guildId" = r."guildId" AND gm."personId" = r."personId" AND gm."status" = 'APPROVED')
       AND NOT EXISTS (SELECT 1 FROM "GuildFreelancer" gf WHERE gf."guildId" = r."guildId" AND gf."personId" = r."personId" AND gf."endedAt" IS NULL) THEN
      INSERT INTO "GuildFreelancer" ("id", "guildId", "personId", "addedById", "addedAt")
      VALUES (gen_random_uuid(), r."guildId", r."personId", NULL, r."since");
      moved := moved + 1;
    END IF;
    UPDATE "RosterCharacter" SET "endedAt" = CURRENT_TIMESTAMP WHERE "teamMemberId" = ANY (r."places") AND "endedAt" IS NULL;
    UPDATE "TeamMember" SET "endedAt" = CURRENT_TIMESTAMP, "endReason" = 'NOW_GUILD_FREELANCER' WHERE "id" = ANY (r."places");
    INSERT INTO "AuditLog" ("id", "guildId", "actor", "actorPersonId", "action", "subjectIds", "targetIds", "change", "reasonCode", "hiddenFields")
    VALUES (gen_random_uuid(), r."guildId", 'SYSTEM', NULL, 'freelancers.migrate', ARRAY[r."personId"], r."places",
            jsonb_build_object('after', jsonb_build_object('endReason', 'NOW_GUILD_FREELANCER')), 'freelancer.moved', ARRAY[]::text[]);
  END LOOP;

  FOR r IN
    SELECT gm."guildId", gm."personId", coalesce(gm."decidedAt", gm."requestedAt") AS "since"
    FROM "GuildMember" gm
    WHERE gm."status" = 'APPROVED' AND gm."decidedType" = 'FREE_LANCER'
      AND NOT EXISTS (SELECT 1 FROM "TeamMember" tm JOIN "Team" t ON t."id" = tm."teamId" WHERE t."guildId" = gm."guildId" AND tm."personId" = gm."personId")
      AND NOT EXISTS (SELECT 1 FROM "GuildFreelancer" gf WHERE gf."guildId" = gm."guildId" AND gf."personId" = gm."personId")
    ORDER BY gm."guildId", gm."personId"
  LOOP
    INSERT INTO "GuildFreelancer" ("id", "guildId", "personId", "addedById", "addedAt")
    VALUES (gen_random_uuid(), r."guildId", r."personId", NULL, r."since");
    INSERT INTO "AuditLog" ("id", "guildId", "actor", "actorPersonId", "action", "subjectIds", "targetIds", "change", "reasonCode", "hiddenFields")
    VALUES (gen_random_uuid(), r."guildId", 'SYSTEM', NULL, 'freelancers.migrate', ARRAY[r."personId"], ARRAY[]::uuid[], NULL, 'freelancer.approved', ARRAY[]::text[]);
    moved := moved + 1;
  END LOOP;
  RETURN moved;
END;
$$;

-- 6b. The clean-up of duplicate mains (staging's test data only). One place
-- at a time, oldest first, rechecking at each step: where a character is
-- the active main on an older place of the same guild, this place's main
-- becomes the person's oldest live character that isn't a main anywhere
-- else in the guild (an alt row of it becomes the main; the old main stays
-- as an alt). With no free character the place and its roster characters
-- end with MAIN_ON_OTHER_TEAM. Audited with the system as actor.
CREATE FUNCTION freelancers_cleanup_duplicate_mains() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  p record;
  free_id uuid;
  alt_row uuid;
  new_row uuid;
  changed integer := 0;
BEGIN
  FOR p IN
    SELECT tm."id", tm."teamId", tm."personId", tm."addedAt", t."guildId", rc."id" AS "mainRow", rc."characterId" AS "mainId"
    FROM "TeamMember" tm
    JOIN "Team" t ON t."id" = tm."teamId"
    JOIN "RosterCharacter" rc ON rc."teamMemberId" = tm."id" AND rc."isMain" AND rc."endedAt" IS NULL
    WHERE tm."endedAt" IS NULL
    ORDER BY tm."addedAt", tm."id"
  LOOP
    -- Recheck: the main may have changed since the loop's query ran.
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM "RosterCharacter" WHERE "id" = p."mainRow" AND "isMain" AND "endedAt" IS NULL);
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM "RosterCharacter" o
      JOIN "TeamMember" otm ON otm."id" = o."teamMemberId"
      WHERE o."guildId" = p."guildId" AND o."characterId" = p."mainId" AND o."isMain" AND o."endedAt" IS NULL
        AND otm."endedAt" IS NULL AND o."teamMemberId" <> p."id"
        AND (otm."addedAt", otm."id") < (p."addedAt", p."id"));

    SELECT c."id" INTO free_id
    FROM "Character" c
    JOIN "Person" pe ON pe."id" = c."personId"
    WHERE c."personId" = p."personId" AND c."removedAt" IS NULL AND pe."forgottenAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "RosterCharacter" o
        WHERE o."guildId" = p."guildId" AND o."characterId" = c."id" AND o."isMain" AND o."endedAt" IS NULL)
    ORDER BY c."createdAt", c."id"
    LIMIT 1;

    IF free_id IS NULL THEN
      UPDATE "RosterCharacter" SET "endedAt" = CURRENT_TIMESTAMP WHERE "teamMemberId" = p."id" AND "endedAt" IS NULL;
      UPDATE "TeamMember" SET "endedAt" = CURRENT_TIMESTAMP, "endReason" = 'MAIN_ON_OTHER_TEAM' WHERE "id" = p."id";
      INSERT INTO "AuditLog" ("id", "guildId", "teamId", "actor", "actorPersonId", "action", "subjectIds", "targetIds", "change", "reasonCode", "hiddenFields")
      VALUES (gen_random_uuid(), p."guildId", p."teamId", 'SYSTEM', NULL, 'freelancers.migrate', ARRAY[p."personId"], ARRAY[p."id"],
              jsonb_build_object('after', jsonb_build_object('endReason', 'MAIN_ON_OTHER_TEAM')), 'place.ended', ARRAY[]::text[]);
    ELSE
      UPDATE "RosterCharacter" SET "isMain" = false WHERE "id" = p."mainRow";
      SELECT "id" INTO alt_row FROM "RosterCharacter" WHERE "teamMemberId" = p."id" AND "characterId" = free_id AND "endedAt" IS NULL;
      IF alt_row IS NULL THEN
        new_row := gen_random_uuid();
        INSERT INTO "RosterCharacter" ("id", "teamMemberId", "teamId", "personId", "guildId", "characterId", "isMain")
        VALUES (new_row, p."id", p."teamId", p."personId", p."guildId", free_id, true);
      ELSE
        UPDATE "RosterCharacter" SET "isMain" = true WHERE "id" = alt_row;
        new_row := alt_row;
      END IF;
      INSERT INTO "AuditLog" ("id", "guildId", "teamId", "actor", "actorPersonId", "action", "subjectIds", "targetIds", "change", "reasonCode", "hiddenFields")
      VALUES (gen_random_uuid(), p."guildId", p."teamId", 'SYSTEM', NULL, 'freelancers.migrate', ARRAY[p."personId"], ARRAY[p."id", p."mainRow", new_row],
              jsonb_build_object('before', jsonb_build_object('mainCharacterId', p."mainId"), 'after', jsonb_build_object('mainCharacterId', free_id)),
              'main.switched', ARRAY[]::text[]);
    END IF;
    changed := changed + 1;
  END LOOP;
  RETURN changed;
END;
$$;

SELECT freelancers_move_to_guild();
SELECT freelancers_cleanup_duplicate_mains();
-- Only the owner (who runs migrations) may run them; grant-app-role never
-- grants them.
REVOKE ALL ON FUNCTION freelancers_move_to_guild() FROM PUBLIC;
REVOKE ALL ON FUNCTION freelancers_cleanup_duplicate_mains() FROM PUBLIC;

-- 7. Rule team_member_not_freelancer: no active Freelancer team place.
ALTER TABLE "TeamMember" ADD CONSTRAINT "team_member_not_freelancer" CHECK ("endedAt" IS NOT NULL OR "type" <> 'FREE_LANCER');

-- 8. Rule roster_main_per_guild, last.
CREATE UNIQUE INDEX "roster_main_per_guild" ON "RosterCharacter"("guildId", "characterId") WHERE ("isMain" AND "endedAt" IS NULL);
