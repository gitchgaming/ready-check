-- The Archive keeps its own record (archive.ts): when and by whom, kept while
-- an archived person asks to join again, so a request withdrawn, declined or
-- removed leaves them archived with their names kept.
ALTER TABLE "GuildMember" ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "archivedById" UUID;

ALTER TABLE "GuildMember" ADD CONSTRAINT "GuildMember_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "GuildMember" SET "archivedAt" = "leftAt", "archivedById" = "removedById" WHERE "status" = 'ARCHIVED';

-- Reinstate starts a new place and names the one the archive ended.
ALTER TABLE "TeamMember" ADD COLUMN "continuesId" UUID;

ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_continuesId_fkey" FOREIGN KEY ("continuesId") REFERENCES "TeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rule guild_member_archived: an archived row says when; only an archive says
-- who; and someone approved is never still marked archived.
ALTER TABLE "GuildMember" ADD CONSTRAINT "guild_member_archived" CHECK (
  ("status" <> 'ARCHIVED' OR "archivedAt" IS NOT NULL)
  AND ("archivedById" IS NULL OR "archivedAt" IS NOT NULL)
  AND ("archivedAt" IS NULL OR "status" <> 'APPROVED')
);

-- Rule team_member_continues: a place carries on from an earlier, ended place
-- of the same person on the same team.
CREATE FUNCTION team_member_continues() RETURNS trigger AS $$
BEGIN
  IF NEW."continuesId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "TeamMember" p
    WHERE p."id" = NEW."continuesId" AND p."teamId" = NEW."teamId" AND p."personId" = NEW."personId"
      AND p."endedAt" IS NOT NULL AND p."endedAt" <= NEW."addedAt"
  ) THEN
    RAISE EXCEPTION 'team_member_continues' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER team_member_continues BEFORE INSERT OR UPDATE OF "continuesId" ON "TeamMember"
  FOR EACH ROW EXECUTE FUNCTION team_member_continues();
