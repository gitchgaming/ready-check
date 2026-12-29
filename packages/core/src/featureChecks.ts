import { prisma } from "./db.js";
import { FEATURE_VARIABLES, features, featureOn } from "./features.js";
import { createOneTeamInTx } from "./guilds.js";

/**
 * Boot's lines about the switches: which are on, and a warning for each one
 * that's off while the database already holds what it switches off
 * (staging, built before the switches). The bot still starts: what exists
 * is left alone, and only new ones are refused.
 */
export async function featureLines(): Promise<{ info: string; warnings: string[] }> {
  const f = features();
  const info = `Switches: Freelancers ${f.freelancers ? "on" : "off"}, several guilds ${f.multipleGuilds ? "on" : "off"}, several teams ${f.multipleTeams ? "on" : "off"}, alts ${f.alts ? "on" : "off"}.`;
  const warnings: string[] = [];
  if (!f.freelancers) {
    const n = await prisma.guildFreelancer.count({ where: { endedAt: null } });
    if (n) warnings.push(`${FEATURE_VARIABLES.freelancers} is off, but ${n} active Freelancer place(s) exist. They're left as they are and hidden; no new ones can be made.`);
  }
  if (!f.multipleGuilds) {
    const servers = await prisma.guild.groupBy({ by: ["serverId"], _count: { _all: true } });
    const n = servers.filter((s) => s._count._all > 1).length;
    if (n) warnings.push(`${FEATURE_VARIABLES.multipleGuilds} is off, but ${n} server(s) already have more than one guild. They're left as they are; no new guild can be made there.`);
  }
  if (!f.multipleTeams) {
    const guilds = await prisma.team.groupBy({ by: ["guildId"], where: { removedAt: null }, _count: { _all: true } });
    const n = guilds.filter((g) => g._count._all > 1).length;
    if (n) warnings.push(`${FEATURE_VARIABLES.multipleTeams} is off, but ${n} guild(s) already have more than one live team. They're left as they are; no new team can be made there.`);
  }
  if (!f.alts) {
    const people = await prisma.character.groupBy({ by: ["personId"], where: { removedAt: null }, _count: { _all: true } });
    const n = people.filter((p) => p._count._all > 1).length;
    if (n) warnings.push(`${FEATURE_VARIABLES.alts} is off, but ${n} person(s) already have more than one live character. They're left as they are; no one can add another.`);
  }
  return { info, warnings };
}

/**
 * While several teams are switched off, every guild has its one team: boot
 * gives one to a guild that has none (staging's, made before the switch),
 * named after the guild, as setup would have. Returns how many it made.
 */
export async function ensureOneTeams(): Promise<number> {
  if (featureOn("multipleTeams")) return 0;
  const bare = await prisma.guild.findMany({ where: { teams: { none: { removedAt: null } } } });
  let made = 0;
  for (const guild of bare) {
    // The team and its audit row in one transaction (createOneTeamInTx writes the row).
    const done = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${guild.id}::uuid FOR NO KEY UPDATE`;
      if ((await tx.team.count({ where: { guildId: guild.id, removedAt: null } })) > 0) return false;
      await createOneTeamInTx(tx, { kind: "system", job: "team.one" }, guild);
      return true;
    }).catch((err) => {
      console.error("Couldn't give a guild its one team:", err);
      return false;
    });
    if (done) made++;
  }
  return made;
}
