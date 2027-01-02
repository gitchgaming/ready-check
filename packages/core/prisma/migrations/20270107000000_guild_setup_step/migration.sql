-- The setup wizard's place (owner, 2026-12-30): the furthest step opened while
-- setup is unfinished, so it carries on there. Existing guilds stay null
-- (finished, or made before it was kept).
-- AlterTable
ALTER TABLE "Guild" ADD COLUMN "setupStep" TEXT;

-- Rule guild_setup_step: one of the wizard's steps before Done (Done is null).
ALTER TABLE "Guild" ADD CONSTRAINT "guild_setup_step" CHECK ("setupStep" IS NULL OR "setupStep" IN ('guild', 'roles', 'team', 'joins', 'posts', 'nights', 'raids'));
