-- CreateEnum
CREATE TYPE "GuildRoleLevel" AS ENUM ('LEADER', 'OFFICER');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED', 'LEFT');

-- CreateEnum
CREATE TYPE "Commitment" AS ENUM ('EVERY_RAID', 'WHEN_FREE');

-- CreateEnum
CREATE TYPE "TeamMemberType" AS ENUM ('RAIDER', 'TRIAL', 'FREE_LANCER');

-- CreateEnum
CREATE TYPE "WowClass" AS ENUM ('DRUID', 'HUNTER', 'MAGE', 'PALADIN', 'PRIEST', 'ROGUE', 'SHAMAN', 'WARLOCK', 'WARRIOR');

-- CreateEnum
CREATE TYPE "SpecRole" AS ENUM ('TANK', 'HEALER', 'DAMAGE');

-- CreateEnum
CREATE TYPE "SpecSlot" AS ENUM ('MAIN', 'OFF');

-- CreateEnum
CREATE TYPE "AuditActor" AS ENUM ('PERSON', 'AGENT', 'SYSTEM');

-- CreateTable
CREATE TABLE "Person" (
    "id" UUID NOT NULL,
    "discordId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "timezone" TEXT,
    "forgottenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "personId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Guild" (
    "id" UUID NOT NULL,
    "discordGuildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "resetWeekday" INTEGER NOT NULL DEFAULT 2,
    "resetHour" INTEGER NOT NULL DEFAULT 15,
    "resetMinute" INTEGER NOT NULL DEFAULT 0,
    "resetTimezone" TEXT NOT NULL DEFAULT 'UTC',
    "alertsChannelId" TEXT,
    "autoApprove" BOOLEAN NOT NULL DEFAULT false,
    "approvedRoleId" TEXT,
    "membersSeeAuditLog" BOOLEAN NOT NULL DEFAULT false,
    "leaderConfirmsOfficers" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Guild_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuildRole" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "roleId" TEXT NOT NULL,
    "level" "GuildRoleLevel" NOT NULL,
    "mappedById" UUID NOT NULL,
    "mappedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuildRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuildMember" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'PENDING',
    "commitment" "Commitment" NOT NULL,
    "joinNote" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "GuildMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Team" (
    "id" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "channelId" TEXT,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamMember" (
    "id" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "type" "TeamMemberType" NOT NULL,
    "nameOnTeam" TEXT,
    "addedById" UUID NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "TeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RosterCharacter" (
    "id" UUID NOT NULL,
    "teamMemberId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "characterId" UUID NOT NULL,
    "isMain" BOOLEAN NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "RosterCharacter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Character" (
    "id" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "realm" TEXT NOT NULL,
    "class" "WowClass" NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Character_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterSpec" (
    "id" UUID NOT NULL,
    "characterId" UUID NOT NULL,
    "spec" TEXT NOT NULL,
    "role" "SpecRole" NOT NULL,
    "slot" "SpecSlot" NOT NULL,

    CONSTRAINT "CharacterSpec_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuildCharacterNote" (
    "guildId" UUID NOT NULL,
    "characterId" UUID NOT NULL,
    "officerNote" TEXT NOT NULL,
    "updatedById" UUID NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuildCharacterNote_pkey" PRIMARY KEY ("guildId","characterId")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "guildId" UUID,
    "teamId" UUID,
    "actor" "AuditActor" NOT NULL,
    "actorPersonId" UUID,
    "action" TEXT NOT NULL,
    "subjectIds" UUID[],
    "targetIds" UUID[],
    "change" JSONB,
    "reasonCode" TEXT,
    "hiddenFields" TEXT[],

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditText" (
    "id" UUID NOT NULL,
    "auditLogId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AuditText_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Person_discordId_key" ON "Person"("discordId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_personId_idx" ON "Session"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "Guild_discordGuildId_name_key" ON "Guild"("discordGuildId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "GuildRole_guildId_roleId_key" ON "GuildRole"("guildId", "roleId");

-- CreateIndex
CREATE UNIQUE INDEX "GuildMember_guildId_personId_key" ON "GuildMember"("guildId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "Team_guildId_name_key" ON "Team"("guildId", "name");

-- CreateIndex
CREATE INDEX "TeamMember_teamId_idx" ON "TeamMember"("teamId");

-- CreateIndex
CREATE INDEX "TeamMember_personId_idx" ON "TeamMember"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_id_teamId_personId_key" ON "TeamMember"("id", "teamId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_active_key" ON "TeamMember"("teamId", "personId") WHERE ("endedAt" IS NULL);

-- CreateIndex
CREATE INDEX "RosterCharacter_teamMemberId_idx" ON "RosterCharacter"("teamMemberId");

-- CreateIndex
CREATE INDEX "RosterCharacter_characterId_idx" ON "RosterCharacter"("characterId");

-- CreateIndex
CREATE UNIQUE INDEX "RosterCharacter_active_key" ON "RosterCharacter"("teamId", "characterId") WHERE ("endedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "RosterCharacter_main_key" ON "RosterCharacter"("teamMemberId") WHERE ("isMain" AND "endedAt" IS NULL);

-- CreateIndex
CREATE INDEX "Character_personId_idx" ON "Character"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "Character_id_personId_key" ON "Character"("id", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "CharacterSpec_characterId_slot_key" ON "CharacterSpec"("characterId", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "CharacterSpec_characterId_spec_key" ON "CharacterSpec"("characterId", "spec");

-- CreateIndex
CREATE INDEX "AuditLog_guildId_at_idx" ON "AuditLog"("guildId", "at");

-- CreateIndex
CREATE INDEX "AuditLog_subjectIds_idx" ON "AuditLog" USING GIN ("subjectIds");

-- CreateIndex
CREATE INDEX "AuditText_auditLogId_idx" ON "AuditText"("auditLogId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildRole" ADD CONSTRAINT "GuildRole_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildRole" ADD CONSTRAINT "GuildRole_mappedById_fkey" FOREIGN KEY ("mappedById") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildMember" ADD CONSTRAINT "GuildMember_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildMember" ADD CONSTRAINT "GuildMember_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildMember" ADD CONSTRAINT "GuildMember_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterCharacter" ADD CONSTRAINT "RosterCharacter_teamMemberId_teamId_personId_fkey" FOREIGN KEY ("teamMemberId", "teamId", "personId") REFERENCES "TeamMember"("id", "teamId", "personId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterCharacter" ADD CONSTRAINT "RosterCharacter_characterId_personId_fkey" FOREIGN KEY ("characterId", "personId") REFERENCES "Character"("id", "personId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Character" ADD CONSTRAINT "Character_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterSpec" ADD CONSTRAINT "CharacterSpec_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildCharacterNote" ADD CONSTRAINT "GuildCharacterNote_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildCharacterNote" ADD CONSTRAINT "GuildCharacterNote_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildCharacterNote" ADD CONSTRAINT "GuildCharacterNote_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditText" ADD CONSTRAINT "AuditText_auditLogId_fkey" FOREIGN KEY ("auditLogId") REFERENCES "AuditLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Hand-written rules ────────────────────────────────────────────────────
-- Prisma can't express these. Each is named in a "Rule" comment in
-- schema.prisma and has a test in packages/core/test/integration/schema/.

-- Rule session_lifetime: a session ends at most 90 days after sign-in.
ALTER TABLE "Session" ADD CONSTRAINT "session_lifetime"
  CHECK ("expiresAt" <= "createdAt" + interval '90 days');

-- Rule guild_weekly_reset: a real weekday (Luxon's 1–7) and time.
ALTER TABLE "Guild" ADD CONSTRAINT "guild_weekly_reset"
  CHECK ("resetWeekday" BETWEEN 1 AND 7 AND "resetHour" BETWEEN 0 AND 23 AND "resetMinute" BETWEEN 0 AND 59);

-- Rule team_member_name: Discord's nickname limit.
ALTER TABLE "TeamMember" ADD CONSTRAINT "team_member_name"
  CHECK (char_length("nameOnTeam") <= 32);

-- Rule character_name_unique: unique per realm among unreleased characters,
-- in lower case without folding accents. pg_c_utf8 lowers every letter,
-- accented ones included, whatever the database's own locale.
CREATE UNIQUE INDEX "character_name_unique" ON "Character"
  (lower("realm" COLLATE pg_c_utf8), lower("name" COLLATE pg_c_utf8))
  WHERE "releasedAt" IS NULL;

-- Rule audit_actor: SYSTEM entries name no person; PERSON and AGENT ones do.
ALTER TABLE "AuditLog" ADD CONSTRAINT "audit_actor"
  CHECK (("actor" = 'SYSTEM') = ("actorPersonId" IS NULL));
