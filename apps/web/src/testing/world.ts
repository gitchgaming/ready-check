// TESTS AND PLAYWRIGHT ONLY (never built): the fake Discord the browser tests
// run against. Every id and name the tests use is exported from here.
import { FakeSiteDirectory } from "../../test/siteDirectory.js";
import type { SiteDirectory } from "../directory.js";
import { SEED_PLAN } from "@ready-check/core/seedPool.js";

export const SERVER = {
  main: "111111111111111111", // listed: the seeded guild
  second: "222222222222222222", // listed: a second guild, with its own leader
  unlisted: "333333333333333333", // not listed
} as const;
export const SERVER_NAME = { main: "Main Server", second: "Second Server", unlisted: "Unlisted Server" } as const;

export const PEOPLE = {
  owner: { discordId: "900000000000000001", name: "Owen Owner" },
  leader: { discordId: "900000000000000002", name: "Lara Leader" },
  officer: { discordId: "900000000000000003", name: "Olivia Officer" },
  raider: { discordId: "900000000000000004", name: "Rex Raider" },
  secondLeader: { discordId: "900000000000000005", name: "Sam Second" },
} as const;
export type Who = keyof typeof PEOPLE;

export const ROLE = {
  leader: "500000000000000501", // "Guild Master", mapped as Guild Leader
  officer: "500000000000000502", // "Officer", mapped as Officer
  council: "500000000000000503", // "Council", unmapped: map it live
  raider: "500000000000000504", // "Raider", held by MANY_HOLDERS (a big role asks first)
  bot: "500000000000000505", // "Ready Check", bot-managed: can't be mapped
  everyone: SERVER.main, // @everyone: can't be mapped
  secondLeader: "600000000000000601", // the second guild's Guild Leader role
} as const;
export const ROLE_NAME = {
  leader: "Guild Master",
  officer: "Officer",
  council: "Council",
  raider: "Raider",
  bot: "Ready Check",
  everyone: "@everyone",
  secondLeader: "Second Lead",
} as const;

const ROLE_COLOR = { leader: "#f59e0b", officer: "#38bdf8", council: "#a78bfa", raider: "#4ade80" } as const;

export const CHANNEL = {
  officers: "700000000000000701",
  joinRequests: "700000000000000702",
  general: "700000000000000703",
  raidSchedule: "700000000000000704",
  joinHere: "700000000000000705",
} as const;

/** How many hold Raider: at least the setup page's big-role threshold (10). */
export const MANY_HOLDERS = 12;

export const GUILD = {
  main: { serverId: SERVER.main, name: "Test Guild", timezone: "America/Chicago" },
  second: { serverId: SERVER.second, name: "Second Guild", timezone: "Europe/London" },
} as const;

export const ALLOWED_SERVER_IDS = [SERVER.main, SERVER.second] as const;

/** The extra raiders who make Raider a big role. */
export const extraRaiderIds = Array.from({ length: MANY_HOLDERS - 4 }, (_, i) => `9100000000000000${String(i).padStart(2, "0")}`);

/** E5: the seeded pool's Discord ids, one per plan key (seed:01 is 920000000000000001). */
export const seedDiscordId = (key: string) => `92${"0".repeat(14)}${key.slice(-2)}`;

/** A seeded Raider on Main Raid who is still in the server: who signs in as a raider once the guild lets raiders on the site. */
export const MEMBER = (() => {
  const p = SEED_PLAN.find((s) => s.status === "APPROVED" && !s.leftDiscord && s.places.some((pl) => pl.team === "Main Raid" && pl.type === "RAIDER" && !pl.ended))!;
  return { discordId: seedDiscordId(p.key), name: p.displayName, character: p.characters[p.places[0]!.main]! };
})();

/** A seeded Freelancer, on no team, still in the server. */
export const FREELANCER = (() => {
  const p = SEED_PLAN.find((s) => s.status === "APPROVED" && !s.leftDiscord && s.places.every((pl) => pl.ended))!;
  return { discordId: seedDiscordId(p.key), name: p.displayName };
})();

function freshWorld(): FakeSiteDirectory {
  const d = new FakeSiteDirectory()
    .nameServer(SERVER.main, SERVER_NAME.main)
    .nameServer(SERVER.second, SERVER_NAME.second)
    .nameServer(SERVER.unlisted, SERVER_NAME.unlisted)
    .defineRole(SERVER.main, ROLE.leader, { position: 10 })
    .defineRole(SERVER.main, ROLE.officer, { position: 9 })
    .defineRole(SERVER.main, ROLE.council, { position: 8 })
    .defineRole(SERVER.main, ROLE.raider, { position: 5 })
    .defineRole(SERVER.main, ROLE.bot, { position: 4, managed: true })
    .defineRole(SERVER.main, ROLE.everyone, { position: 0, everyone: true })
    .defineRole(SERVER.second, ROLE.secondLeader, { position: 3 })
    .setOwner(SERVER.main, PEOPLE.owner.discordId)
    .setOwner(SERVER.second, PEOPLE.owner.discordId)
    .setOwner(SERVER.unlisted, PEOPLE.owner.discordId)
    .join(SERVER.main, PEOPLE.owner.discordId)
    .join(SERVER.main, PEOPLE.leader.discordId, [ROLE.leader, ROLE.raider])
    .join(SERVER.main, PEOPLE.officer.discordId, [ROLE.officer, ROLE.raider])
    .join(SERVER.main, PEOPLE.raider.discordId, [ROLE.raider])
    .join(SERVER.main, PEOPLE.secondLeader.discordId, [ROLE.raider])
    .join(SERVER.second, PEOPLE.owner.discordId)
    .join(SERVER.second, PEOPLE.secondLeader.discordId, [ROLE.secondLeader])
    .join(SERVER.unlisted, PEOPLE.owner.discordId);
  for (const [key, name] of Object.entries(ROLE_NAME)) {
    const roleId = ROLE[key as keyof typeof ROLE];
    d.nameRole(key === "secondLeader" ? SERVER.second : SERVER.main, roleId, name);
  }
  for (const [key, color] of Object.entries(ROLE_COLOR)) d.colorRole(SERVER.main, ROLE[key as keyof typeof ROLE_COLOR], color);
  // The setup wizard's channels, as the canvas draws them: a private officer channel,
  // one the bot can't post in, and three everyone can see.
  d.defineChannel(SERVER.main, CHANNEL.officers, { name: "officers" })
    .defineChannel(SERVER.main, CHANNEL.joinRequests, { name: "join-requests", send: false })
    .defineChannel(SERVER.main, CHANNEL.general, { name: "general", everyone: true })
    .defineChannel(SERVER.main, CHANNEL.raidSchedule, { name: "raid-schedule", everyone: true })
    .defineChannel(SERVER.main, CHANNEL.joinHere, { name: "join-here", everyone: true });
  for (const person of Object.values(PEOPLE)) {
    for (const serverId of Object.values(SERVER)) d.nameMember(serverId, person.discordId, person.name);
  }
  extraRaiderIds.forEach((id, i) => d.join(SERVER.main, id, [ROLE.raider]).nameMember(SERVER.main, id, `Extra Raider ${i + 1}`));
  // E5: the seeded pool are ordinary members of the main server, holding no
  // mapped role, except one who has left Discord but is still in the guild's records.
  for (const p of SEED_PLAN) {
    if (!p.leftDiscord) d.join(SERVER.main, seedDiscordId(p.key));
    d.nameMember(SERVER.main, seedDiscordId(p.key), p.displayName);
  }
  return d;
}

/** The world the testing site reads, which `reset` puts back as it started. */
export class World {
  current = freshWorld();
  reset(): void {
    this.current = freshWorld();
  }
  /** A SiteDirectory that always reads the current world. */
  directory(): SiteDirectory {
    const world = this;
    return new Proxy({} as SiteDirectory, {
      get(_target, key) {
        const value = (world.current as unknown as Record<PropertyKey, unknown>)[key];
        return typeof value === "function" ? value.bind(world.current) : value;
      },
    });
  }
}
