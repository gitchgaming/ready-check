-- AlterEnum
ALTER TYPE "PlaceEndReason" ADD VALUE 'ADD_UNDONE';

-- AlterTable
ALTER TABLE "GuildMember" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "PersonNotice" (
    "id" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "guildId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "auditLogId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "dmFailedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "PersonNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PersonNotice_personId_sentAt_idx" ON "PersonNotice"("personId", "sentAt");

-- CreateIndex
CREATE INDEX "PersonNotice_auditLogId_idx" ON "PersonNotice"("auditLogId");

-- AddForeignKey
ALTER TABLE "PersonNotice" ADD CONSTRAINT "PersonNotice_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonNotice" ADD CONSTRAINT "PersonNotice_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
