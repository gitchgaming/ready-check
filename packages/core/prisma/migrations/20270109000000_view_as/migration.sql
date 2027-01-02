-- View as (staging only): a session's test person and guild, a test
-- person's Officer mark, and the real person behind an audit row.
ALTER TABLE "Session" ADD COLUMN "viewAsPersonId" UUID, ADD COLUMN "viewAsGuildId" UUID;
ALTER TABLE "GuildMember" ADD COLUMN "testOfficer" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AuditLog" ADD COLUMN "actedForPersonId" UUID;

-- Rule guild_member_test_officer: only test people carry the Officer mark.
CREATE FUNCTION guild_member_test_officer() RETURNS trigger AS $$
BEGIN
  IF NEW."testOfficer" AND NOT (SELECT "isTest" FROM "Person" WHERE id = NEW."personId") THEN
    RAISE EXCEPTION 'guild_member_test_officer: only a test person can be marked as an officer';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER guild_member_test_officer BEFORE INSERT OR UPDATE OF "testOfficer" ON "GuildMember"
  FOR EACH ROW EXECUTE FUNCTION guild_member_test_officer();
