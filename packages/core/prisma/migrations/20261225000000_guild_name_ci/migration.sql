-- D5 of the Forever raiding rework: guild names are unique per server
-- ignoring capitals.

-- Rule guild_name_ci: no two guilds in a server share a name in other
-- capitals, even when two creates race. Core folds accented capitals itself
-- (NFC, then toLowerCase) before it inserts, since lower() follows the
-- database's locale; this index is the backstop for the race.
CREATE UNIQUE INDEX "guild_name_ci" ON "Guild" ("serverId", lower("name"));
