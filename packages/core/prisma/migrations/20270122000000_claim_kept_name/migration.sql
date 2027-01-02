-- While a request from the Archive waits, a name claim it replaced keeps the
-- name it had in the Archive, so a request that ends puts it back.
ALTER TABLE "CharacterNameClaim" ADD COLUMN "keptNameKey" TEXT;
