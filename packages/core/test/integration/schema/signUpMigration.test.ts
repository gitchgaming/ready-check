// Freelancers without a team: 20270113000000_freelancer_sign_ups on rows as
// they were before it. This file's own database copy is put back to the old
// shape, filled, and migrated again.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { makeForeverTeam, makeGuild, makeGuildMember, makePerson, makeTeamMember, resetForever } from "../../../../../test/forever.js";
import { ownerSql } from "../../../../../test/testDatabase.js";

const SQL = readFileSync(new URL("../../../prisma/migrations/20270113000000_freelancer_sign_ups/migration.sql", import.meta.url), "utf8");
const BEFORE = `
  ALTER TABLE "SignUp" DROP CONSTRAINT "sign_up_brought_in", DROP CONSTRAINT "SignUp_guildId_personId_fkey", DROP CONSTRAINT "SignUp_broughtInById_fkey";
  ALTER TABLE "NightMark" DROP CONSTRAINT IF EXISTS "night_mark_sign_up", DROP CONSTRAINT "NightMark_guildId_personId_fkey";
  DROP INDEX "sign_up_live_key"; DROP INDEX "NightMark_raidNightId_personId_key";
  ALTER TABLE "SignUp" DROP COLUMN "broughtInAt", DROP COLUMN "broughtInById", ADD COLUMN "teamMemberId" UUID NOT NULL;
  ALTER TABLE "NightMark" ALTER COLUMN "teamMemberId" SET NOT NULL;
  CREATE UNIQUE INDEX "sign_up_live_key" ON "SignUp"("raidNightId", "teamMemberId") WHERE ("endedAt" IS NULL);
  CREATE UNIQUE INDEX "NightMark_raidNightId_teamMemberId_key" ON "NightMark"("raidNightId", "teamMemberId");
  ALTER TABLE "SignUp" ADD CONSTRAINT "SignUp_teamMemberId_teamId_personId_fkey" FOREIGN KEY ("teamMemberId", "teamId", "personId") REFERENCES "TeamMember"("id", "teamId", "personId") ON DELETE CASCADE;`;

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe("sign-ups and marks move from places to people", () => {
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    await resetForever();
    await ownerSql(BEFORE);
    const guild = await makeGuild();
    const team = await makeForeverTeam(guild);
    const night = async (startsAt: Date) =>
      (await prisma.raidNight.create({ data: { guildId: guild.id, teamId: team.id, kind: "OFF_NIGHT", date: startsAt, startsAt, lengthMinutes: 180, weekStart: startsAt } })).id;
    const [past, coming] = [await night(ago(2)), await night(ago(-2))];
    const person = async (name: string, status: "APPROVED" | "LEFT" | null, over = {}) => {
      const p = await makePerson({ displayName: name, ...over });
      if (status) await makeGuildMember(guild, p, { status });
      return p;
    };
    const up = async (key: string, raidNightId: string, place: { id: string; personId: string }, createdAt = ago(1)) => {
      const { rows } = await ownerSql(`INSERT INTO "SignUp" ("id","guildId","teamId","raidNightId","teamMemberId","personId","createdAt") VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6) RETURNING "id"`, [guild.id, team.id, raidNightId, place.id, place.personId, createdAt]);
      ids[key] = rows[0].id;
    };
    const mark = async (key: string, raidNightId: string, place: { id: string; personId: string }, updatedAt: Date) => {
      const { rows } = await ownerSql(`INSERT INTO "NightMark" ("id","guildId","teamId","raidNightId","teamMemberId","personId","mark","updatedAt") VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,'EXCUSED',$6) RETURNING "id"`, [guild.id, team.id, raidNightId, place.id, place.personId, updatedAt]);
      ids[key] = rows[0].id;
    };
    // Taken off after the past night and added back: a live row on each place.
    const twice = await person("twice", "APPROVED");
    const first = await makeTeamMember(team, twice, twice, { addedAt: ago(20), endedAt: ago(1) });
    const second = await makeTeamMember(team, twice, twice, { addedAt: ago(1) });
    await up("older", coming, first, ago(3));
    await up("newer", coming, second, ago(1));
    await mark("covered", past, first, ago(2));
    await mark("later", past, second, ago(1));
    for (const [name, p] of [["left", await person("left", "LEFT")], ["forgotten", await person("forgotten", "APPROVED", { forgottenAt: ago(1) })], ["nobody", await person("nobody", null)]] as const) {
      const place = await makeTeamMember(team, p, p, { addedAt: ago(20) });
      await up(`${name}-past`, past, place);
      await up(`${name}-coming`, coming, place);
      await mark(`${name}-mark`, past, place, ago(1));
    }
    await ownerSql(SQL);
  });

  it("keeps one live sign-up per person, the newest", async () => {
    const rows = await prisma.signUp.findMany({ where: { id: { in: [ids.older!, ids.newer!] }, endedAt: null } });
    expect(rows.map((r) => r.id)).toEqual([ids.newer]);
  });

  it("ends coming sign-ups of anyone gone, keeps past ones, and drops rows with no membership", async () => {
    const rows = new Map((await prisma.signUp.findMany()).map((r) => [r.id, r.endedAt === null]));
    const state = (key: string) => rows.get(ids[key]!);
    expect([state("left-past"), state("left-coming"), state("forgotten-past"), state("forgotten-coming"), state("nobody-past"), state("nobody-coming")]).toEqual([true, false, true, false, undefined, undefined]);
  });

  it("keeps the mark on the place that covered the start, one per person", async () => {
    const rows = (await prisma.nightMark.findMany()).map((r) => r.id).sort();
    expect(rows).toEqual([ids.covered!, ids["left-mark"]!, ids["forgotten-mark"]!].sort());
  });
});
