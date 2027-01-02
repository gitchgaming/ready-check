-- People an officer already removed after they were approved (decidedType
-- set) go into the Archive, so they can be reinstated like anyone archived
-- from now on. Someone removed while their request was still waiting stays
-- LEFT: they were never a member, so they ask again.
UPDATE "GuildMember"
SET "status" = 'ARCHIVED', "version" = "version" + 1
WHERE "status" = 'LEFT' AND "removedById" IS NOT NULL AND "decidedType" IS NOT NULL;

-- Their names were freed when they were removed. An archived member's names
-- stay reserved, so claim again every live character's name that nobody has
-- taken since; a taken one is left for Reinstate to name.
INSERT INTO "CharacterNameClaim" ("id", "guildId", "characterId", "nameKey")
SELECT gen_random_uuid(), m."guildId", c."id", c."nameKey"
FROM "GuildMember" m
JOIN "Character" c ON c."personId" = m."personId" AND c."removedAt" IS NULL
JOIN "Person" p ON p."id" = m."personId" AND p."forgottenAt" IS NULL
WHERE m."status" = 'ARCHIVED'
ON CONFLICT DO NOTHING;
