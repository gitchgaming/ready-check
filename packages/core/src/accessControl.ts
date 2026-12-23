import { prisma } from "./db.js";

// Who may do what in the Forever model (C2): one set of rules for the bot,
// the site and the agent. Anything not explicitly allowed here is refused.
// The spec is the "C2: access checks" doc; today's commands keep access.ts's
// isOfficer (owner or Manage Events) until C4 replaces them.

/** A person's standing in one guild. Later entries rank higher. */
export const STANDINGS = ["OUTSIDER", "VISITOR", "PENDING", "MEMBER", "OFFICER", "GUILD_LEADER"] as const;
export type Standing = (typeof STANDINGS)[number];

/**
 * What the bot's member cache knows about one Discord server. Core reads
 * Discord only through this, so it never imports the bot, and tests pass a
 * plain object.
 */
export interface MemberDirectory {
  /** Whether the cache for this server is warm. When it isn't, access fails closed. */
  ready(serverId: string): boolean;
  isMember(serverId: string, discordId: string): boolean;
  /** The role ids this member holds in this server (empty if not a member). */
  roles(serverId: string, discordId: string): readonly string[];
  ownerId(serverId: string): string | undefined;
}

/** The person fields access needs. */
export interface ActorPerson {
  id: string;
  discordId: string;
}

/**
 * Who is acting. The agent (part 2) acts for one named officer with that
 * officer's standing, never more. The system runs only the jobs named in
 * SYSTEM_JOBS; nothing a request carries can become the system.
 */
export type Actor =
  | { kind: "person"; person: ActorPerson }
  | { kind: "agent"; officer: ActorPerson }
  | { kind: "system"; job: string };

/** The background jobs the system actor runs. */
export const SYSTEM_JOBS = ["raid.sync", "person.forget"] as const;
export type SystemJob = (typeof SYSTEM_JOBS)[number];

type Rule =
  // Anyone signed in, even with the cache down; these are about their own data.
  | "self"
  // A standing in the guild, at least the one named.
  | { atLeast: Standing }
  | "visitor"
  | "teamMember"
  | "auditGuild"
  | "leaderOrServerOwner"
  | "serverOwner";

/** Every action and who may do it. An action missing from here is refused. */
export const ACTION_RULES = {
  "character.manageOwn": "self",
  "membership.viewOwn": "self",
  "audit.viewOwn": "self",
  "join.request": "visitor",
  "guild.view": { atLeast: "MEMBER" },
  "roster.view": { atLeast: "MEMBER" },
  "signup.own": "teamMember",
  "audit.viewGuild": "auditGuild",
  "join.decide": { atLeast: "OFFICER" },
  "roster.manage": { atLeast: "OFFICER" },
  "member.remove": { atLeast: "OFFICER" },
  "team.manage": { atLeast: "OFFICER" },
  "note.view": { atLeast: "OFFICER" },
  "note.write": { atLeast: "OFFICER" },
  "guild.settings": { atLeast: "GUILD_LEADER" },
  "guild.mapOfficerRole": { atLeast: "GUILD_LEADER" },
  "officer.confirm": { atLeast: "GUILD_LEADER" },
  "guild.mapLeaderRole": "leaderOrServerOwner",
  "guild.create": "serverOwner",
} as const satisfies Record<string, Rule>;

export type Action = keyof typeof ACTION_RULES;
export const ACTIONS = Object.keys(ACTION_RULES) as Action[];

/**
 * What an action is about. A team must belong to the guild named with it
 * (or the guild is taken from the team); guild.create names the server;
 * the "self" actions may name the person, who must be the actor.
 */
export interface Target {
  guildId?: string;
  teamId?: string;
  personId?: string;
  serverId?: string;
}

/** A refusal. `rule` says which check refused, for logs; it never names other people. */
export class AccessDenied extends Error {
  constructor(
    readonly action: string,
    readonly rule: string,
  ) {
    super(`Not allowed: ${action} (${rule})`);
    this.name = "AccessDenied";
  }
}

export interface GuildStanding {
  standing: Standing;
  /** The server owner may create guilds and map the guild leader role, nothing more. */
  serverOwner: boolean;
  cacheReady: boolean;
}

function actingPerson(actor: Actor): ActorPerson | undefined {
  if (actor.kind === "person") return actor.person;
  if (actor.kind === "agent") return actor.officer;
  return undefined;
}

const rank = (s: Standing) => STANDINGS.indexOf(s);

/**
 * A person's standing in one guild, from their membership row, the guild's
 * mapped roles and the member cache. Mapped roles count only in the guild's
 * own server, and not at all while that server's cache isn't ready.
 */
export async function guildStanding(
  directory: MemberDirectory,
  actor: Actor,
  guildId: string,
): Promise<GuildStanding> {
  const person = actingPerson(actor);
  if (!person) return { standing: "OUTSIDER", serverOwner: false, cacheReady: false };
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, include: { roles: true } });
  if (!guild) return { standing: "OUTSIDER", serverOwner: false, cacheReady: false };
  const membership = await prisma.guildMember.findUnique({
    where: { guildId_personId: { guildId, personId: person.id } },
  });

  const cacheReady = directory.ready(guild.serverId);
  const fromRow: Standing =
    membership?.status === "APPROVED" ? "MEMBER" : membership?.status === "PENDING" ? "PENDING" : "VISITOR";
  if (!cacheReady) return { standing: fromRow, serverOwner: false, cacheReady };

  if (!directory.isMember(guild.serverId, person.discordId)) {
    return { standing: "OUTSIDER", serverOwner: false, cacheReady };
  }
  const serverOwner = directory.ownerId(guild.serverId) === person.discordId;
  const held = new Set(directory.roles(guild.serverId, person.discordId));
  const levels = new Set(guild.roles.filter((r) => held.has(r.roleId)).map((r) => r.level));

  let standing: Standing = fromRow;
  if (levels.has("GUILD_LEADER")) standing = "GUILD_LEADER";
  else if (levels.has("OFFICER") && (!guild.leaderConfirmsOfficers || membership?.confirmedAsOfficerAt)) {
    standing = "OFFICER";
  }
  return { standing, serverOwner, cacheReady };
}

/** Throws AccessDenied unless the actor may do `action` on `target`. */
export async function authorize(
  directory: MemberDirectory,
  actor: Actor,
  action: Action | string,
  target: Target = {},
): Promise<void> {
  const refusal = await refuse(directory, actor, action, target);
  if (refusal) throw new AccessDenied(action, refusal);
}

/** authorize, as a yes or no. */
export async function checkAccess(
  directory: MemberDirectory,
  actor: Actor,
  action: Action | string,
  target: Target = {},
): Promise<boolean> {
  return (await refuse(directory, actor, action, target)) === undefined;
}

/** Whether the system actor may run this job. */
export function systemMayRun(actor: Actor, job: string): boolean {
  return actor.kind === "system" && actor.job === job && (SYSTEM_JOBS as readonly string[]).includes(job);
}

/** Why `action` is refused, or undefined when it's allowed. */
async function refuse(directory: MemberDirectory, actor: Actor, action: string, target: Target) {
  const rule: Rule | undefined = Object.hasOwn(ACTION_RULES, action)
    ? ACTION_RULES[action as Action]
    : undefined;
  if (!rule) return "unknown-action";
  const person = actingPerson(actor);
  // The system runs named jobs, never the actions requests ask for.
  if (!person) return "system-actor";

  // A team must belong to the guild named with it, whatever the action.
  let guildId = target.guildId;
  if (target.teamId !== undefined) {
    const team = await prisma.team.findUnique({ where: { id: target.teamId } });
    if (!team) return "no-team";
    if (guildId !== undefined && team.guildId !== guildId) return "team-not-in-guild";
    guildId = team.guildId;
  }

  if (rule === "self") {
    if (target.personId !== undefined && target.personId !== person.id) return "not-self";
    if (action === "membership.viewOwn" && guildId !== undefined) {
      const row = await prisma.guildMember.findUnique({
        where: { guildId_personId: { guildId, personId: person.id } },
      });
      if (!row) return "no-membership";
    }
    return undefined;
  }

  if (rule === "serverOwner") {
    if (!target.serverId) return "no-server";
    if (!directory.ready(target.serverId)) return "cache-not-ready";
    return directory.ownerId(target.serverId) === person.discordId ? undefined : "not-server-owner";
  }

  // Everything else is about one guild.
  if (guildId === undefined) return "no-guild";
  const { standing, serverOwner, cacheReady } = await guildStanding(directory, actor, guildId);
  if (!cacheReady) return "cache-not-ready";

  if (rule === "visitor") return standing === "VISITOR" ? undefined : "not-visitor";
  if (rule === "leaderOrServerOwner") return standing === "GUILD_LEADER" || serverOwner ? undefined : "not-leader";
  if (rule === "auditGuild") {
    if (rank(standing) >= rank("OFFICER")) return undefined;
    if (standing !== "MEMBER") return "not-member";
    const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });
    return guild.membersSeeAuditLog ? undefined : "audit-officers-only";
  }
  if (rule === "teamMember") {
    if (target.teamId === undefined) return "no-team";
    if (rank(standing) < rank("MEMBER")) return "not-member";
    const onTeam = await prisma.teamMember.findFirst({
      where: { teamId: target.teamId, personId: person.id, endedAt: null },
    });
    return onTeam ? undefined : "not-on-team";
  }
  return rank(standing) >= rank(rule.atLeast) ? undefined : `below-${rule.atLeast.toLowerCase()}`;
}
