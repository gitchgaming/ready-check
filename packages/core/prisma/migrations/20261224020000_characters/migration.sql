-- E1 of phase 1: characters in core. No realms (2026-12-24), a name key
-- core computes, soft removal, and the claims that make names unique per
-- guild.

-- Only ghost test raiders (C6) have characters before this migration: no
-- code path made a real one, and production has no Postgres data yet. They
-- go (their specs, roster rows, notes and claims cascade), since SQL can't
-- compute a name key; staging rebuilds them with /ghosts. A real character
-- makes the NOT NULL below fail, loudly, which is the point.
DELETE FROM "Character" c USING "Person" p WHERE c."personId" = p.id AND p."isTest";

ALTER TABLE "Character" DROP COLUMN "realm",
  ADD COLUMN "nameKey" TEXT NOT NULL,
  ADD COLUMN "removedAt" TIMESTAMP(3);

CREATE TABLE "CharacterNameClaim" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "characterId" UUID NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CharacterNameClaim_pkey" PRIMARY KEY ("id")
);

-- Rule character_name_guild: one character per name key in a guild.
CREATE UNIQUE INDEX "CharacterNameClaim_guildId_nameKey_key" ON "CharacterNameClaim"("guildId", "nameKey");
CREATE UNIQUE INDEX "CharacterNameClaim_guildId_characterId_key" ON "CharacterNameClaim"("guildId", "characterId");
CREATE INDEX "CharacterNameClaim_characterId_idx" ON "CharacterNameClaim"("characterId");

ALTER TABLE "CharacterNameClaim" ADD CONSTRAINT "CharacterNameClaim_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CharacterNameClaim" ADD CONSTRAINT "CharacterNameClaim_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;
