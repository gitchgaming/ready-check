-- C4 of the Forever raiding rework: today's views are removed, so their six
-- tables go. Their rows are not carried over (phase 2 rebuilds raids).

-- DropForeignKey
ALTER TABLE "Attendance" DROP CONSTRAINT "Attendance_raidInstanceId_fkey";

-- DropForeignKey
ALTER TABLE "RaidInstance" DROP CONSTRAINT "RaidInstance_raidTeamId_fkey";

-- DropForeignKey
ALTER TABLE "RaidSlot" DROP CONSTRAINT "RaidSlot_raidTeamId_fkey";

-- DropForeignKey
ALTER TABLE "RaiderName" DROP CONSTRAINT "RaiderName_raidTeamId_fkey";

-- DropTable
DROP TABLE "Attendance";

-- DropTable
DROP TABLE "RaidInstance";

-- DropTable
DROP TABLE "RaidSlot";

-- DropTable
DROP TABLE "RaidTeam";

-- DropTable
DROP TABLE "RaiderName";

-- DropTable
DROP TABLE "UserSetting";

