import { featureOn } from "./features.js";
import { prisma } from "./db.js";
import { ghostsAllowed, isGhostId } from "./ghostSwitch.js";
import { viewingAs } from "./viewAsScope.js";
import { freelancerWhere } from "./nightRoster.js";

// Who may do what in the Forever model (C2): one set of rules for the bot,
// the site and the agent. Anything not explicitly allowed here is refused.
// The spec is the "C2: access checks" doc.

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
  /** The Discord ids of this role's holders in this server (D5), from the cache. */
  holderIds(serverId: string, roleId: string): readonly string[];
  /** What the guard on role mapping needs to know about a role (undefined if it doesn't exist). */
  role(serverId: string, roleId: string): RoleFacts | undefined;
  /** The position of the bot's highest role here; it can only manage roles below it. */
  botTopPosition(serverId: string): number;
}

export interface RoleFacts {
  /** Managed by an integration or a bot. */
  managed: boolean;
  /** The @everyone role. */
  everyone: boolean;
  position: number;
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
// join.notify (E4): the bot reads a request to draw its officer post and DM the outcome.
// team.one: retired (it gave a guild with no team one named after it at boot); kept so its old audit rows still read.
export const SYSTEM_JOBS = ["raid.sync", "person.forget", "join.notify", "team.one"] as const;
export type SystemJob = (typeof SYSTEM_JOBS)[number];

type Rule =
  // Anyone signed in, even with the cache down; these are about their own data.
  | "self"
  // A standing in the guild, at least the one named.
  | { atLeast: Standing }
  | "visitor"
  | "teamMember"
  // An approved member by their own record, never by a role alone: signing up,
  // which a Freelancer (anyone approved with no team) does too.
  | "guildMember"
  | "auditGuild"
  | "leaderOrServerOwner"
  // Officer and above, or the owner of the guild's server: read-only views
  // of the guild's setup (its name, server and mapped roles), never members,
  // rosters or notes. Extends the owner's fail-safe to seeing what they can map.
  | "officerOrServerOwner"
  // The site's allowlist (D4): the owner, or an officer or guild leader of a
  // guild, in a server the site lists (AccessOptions.allowedServerIds).
  | "siteAllowlist"
  // Officers and above, or, while raiders are on the site (the switch), any
  // approved member of the guild: what raiders see read-only.
  | "officerOrSiteMember"
  | "serverOwner";

/** Every action and who may do it. An action missing from here is refused. */
export const ACTION_RULES = {
  "character.manageOwn": "self",
  "profile.manageOwn": "self",
  "membership.viewOwn": "self",
  "audit.viewOwn": "self",
  "join.request": "visitor",
  // E3: taking back your own pending request; names the guild and the person.
  "join.withdraw": "self",
  // E3: posting a Join button in a channel (the site's Discord posts); writes nothing.
  "join.post": { atLeast: "OFFICER" },
  "guild.view": { atLeast: "MEMBER" },
  // E6: officers, and the guild's members while raiders are on the site (E10's
  // read-only view; officer-only fields are left out by core, never hidden).
  "roster.view": "officerOrSiteMember",
  // Calling out of a Mandatory night is a Raider's or Trial's; signing up is
  // any approved member's, and callOuts.ts decides who may for which night.
  "callout.own": "teamMember",
  "signup.own": "guildMember",
  "audit.viewGuild": "auditGuild",
  "join.decide": { atLeast: "OFFICER" },
  "roster.manage": { atLeast: "OFFICER" },
  "member.remove": { atLeast: "OFFICER" },
  // The Archive: seeing who an officer removed, and reinstating them (archive.ts).
  "member.reinstate": { atLeast: "OFFICER" },
  "team.manage": { atLeast: "OFFICER" },
  // Removing a team ends every place on it at once (E2): removing, its preview and restoring.
  "team.remove": { atLeast: "OFFICER" },
  // Piece 4: a team's raid nights and raids. Viewing and changing are separate,
  // so raiders can be given view later (in the row's own guild) without edit.
  "raid.view": { atLeast: "OFFICER" },
  "raid.manage": { atLeast: "OFFICER" },
  // Removing a one-off raid can't be restored, so it's its own action (refused to the agent).
  "raid.removeOneOff": { atLeast: "OFFICER" },
  // Piece 6: a team's schedule and a night's roster (who's in by class and
  // role, who called out), for officers and, while raiders are on the site,
  // the guild's approved members: a Freelancer sees the nights they sign up for.
  "night.view": "officerOrSiteMember",
  // Piece 6: an officer calling someone out of a night, or back in.
  "attendance.manage": { atLeast: "OFFICER" },
  // The lineup builder: a night's draft lineup, saving it and publishing it
  // (lineups.ts). Raiders read only the published lineup, through night.view.
  "lineup.manage": { atLeast: "OFFICER" },
  "note.view": { atLeast: "OFFICER" },
  "note.write": { atLeast: "OFFICER" },
  // Staging only (ghosts.ts checks ghostsAllowed first): ghost test raiders.
  "ghosts.manage": { atLeast: "OFFICER" },
  "guild.settings": { atLeast: "GUILD_LEADER" },
  "guild.mapOfficerRole": { atLeast: "GUILD_LEADER" },
  "officer.confirm": { atLeast: "GUILD_LEADER" },
  "guild.mapLeaderRole": "leaderOrServerOwner",
  // D5: the guild's name and timezone, the owner's fail-safe extended so
  // they can fix a typo in the guild they made.
  "guild.editBasics": "leaderOrServerOwner",
  "guild.create": "serverOwner",
  "guild.viewSetup": "officerOrServerOwner",
  // The wizard's place (guild.setupStep): whoever may open setup moves it on.
  "guild.setupProgress": "officerOrServerOwner",
  "site.enter": "siteAllowlist",
  // Whether the guild's raiders may sign in to the site (owner, 2026-12-30).
  "guild.raiderSignIn": { atLeast: "OFFICER" },
  // View as (staging only; viewAs.ts checks ghostsAllowed first): a guild
  // leader sees the site as one of the guild's test people, and marks a test
  // person as holding the guild's Officer role.
  "site.viewAs": { atLeast: "GUILD_LEADER" },
  "ghosts.officer": { atLeast: "GUILD_LEADER" },
} as const satisfies Record<string, Rule>;

export type Action = keyof typeof ACTION_RULES;
export const ACTIONS = Object.keys(ACTION_RULES) as Action[];

/**
 * What an action is about. The guild is taken from the records named, never
 * only from the request: each record must belong to the guild named with it
 * (or the guild is taken from the record), and records from two guilds are
 * refused. guild.create names the server; the "self" actions may name the
 * person or character, which must be the actor's.
 */
export interface Target {
  guildId?: string;
  teamId?: string;
  /** A GuildMember row. */
  memberId?: string;
  teamMemberId?: string;
  rosterCharacterId?: string;
  /**
   * A character counts for a guild only while it's on one of the guild's
   * rosters, its owner's request to join the guild is pending, or its owner
   * is a Freelancer there (approved, on no team).
   */
  characterId?: string;
  personId?: string;
  serverId?: string;
}

/**
 * Actions the agent never takes, even for someone who may: changing who has
 * power stays with a person.
 */
export const AGENT_REFUSED: readonly Action[] = [
  "guild.create",
  // Piece 4: removing a one-off raid can't be undone.
  "raid.removeOneOff",
  "guild.mapLeaderRole",
  "guild.mapOfficerRole",
  "officer.confirm",
  // Social decisions with a person on the other end, and hard to undo (E2).
  "member.remove",
  "member.reinstate",
  "team.remove",
  // Who's on a team, and Undo of it, stays with a person (feature 4).
  "roster.manage",
  // Who plays in which raid is a call for the raid leader (the lineup builder).
  "lineup.manage",
  // Calling out of a night, or coming back in, is a person's own choice (piece 6),
  // and an officer doing it for them stays with a person.
  "callout.own",
  "signup.own",
  "attendance.manage",
  // Asking to join, or taking it back, is a person's own choice (E3).
  "join.request",
  "join.withdraw",
  // Who joins without an officer, and where requests are posted (E4).
  "guild.settings",
  // The site is for people; an agent never signs in to it.
  "site.enter",
  // Who may sign in to the site.
  "guild.raiderSignIn",
  // Seeing the site as someone else, and who counts as an officer.
  "site.viewAs",
  "ghosts.officer",
];

/**
 * What the caller's own configuration adds to a check, never a request:
 * the site reads ALLOWED_SERVER_IDS once at startup and passes it here.
 */
export interface AccessOptions {
  allowedServerIds?: readonly string[];
  /**
   * A dry run (D5's unmap preview, siteAccess.ts): treat this guild's
   * mapping of this role as already gone. Only core sets it. It can only
   * take access away, so it fails closed even if a request reached it; an
   * option that grants access must never sit beside it.
   */
  withoutMapping?: { guildId: string; roleId: string };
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
  /**
   * Their own record alone, whatever roles they hold: approved (MEMBER),
   * waiting (PENDING) or neither (VISITOR). A guild leader or officer by role
   * who never joined is a VISITOR here, so they can ask to join and be put on
   * a team like anyone (owner, 2026-12-30); their power still comes from the role.
   */
  membership: "VISITOR" | "PENDING" | "MEMBER";
}

export function actingPerson(actor: Actor): ActorPerson | undefined {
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
  options: Pick<AccessOptions, "withoutMapping"> = {},
): Promise<GuildStanding> {
  const person = actingPerson(actor);
  if (!person) return { standing: "OUTSIDER", serverOwner: false, cacheReady: false, membership: "VISITOR" };
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, include: { roles: true } });
  if (!guild) return { standing: "OUTSIDER", serverOwner: false, cacheReady: false, membership: "VISITOR" };
  const membership = await prisma.guildMember.findUnique({
    where: { guildId_personId: { guildId, personId: person.id } },
  });

  const cacheReady = directory.ready(guild.serverId);
  const fromRow = membership?.status === "APPROVED" ? "MEMBER" : membership?.status === "PENDING" ? "PENDING" : "VISITOR";
  if (!cacheReady) return { standing: fromRow, serverOwner: false, cacheReady, membership: fromRow };

  if (!directory.isMember(guild.serverId, person.discordId)) {
    return { standing: "OUTSIDER", serverOwner: false, cacheReady, membership: fromRow };
  }
  const serverOwner = directory.ownerId(guild.serverId) === person.discordId;
  const held = new Set(directory.roles(guild.serverId, person.discordId));
  const gone = options.withoutMapping?.guildId === guild.id ? options.withoutMapping.roleId : undefined;
  const levels = new Set(guild.roles.filter((r) => r.roleId !== gone && held.has(r.roleId)).map((r) => r.level));

  let standing: Standing = fromRow;
  if (levels.has("GUILD_LEADER")) standing = "GUILD_LEADER";
  else if (levels.has("OFFICER") && (!guild.leaderConfirmsOfficers || membership?.confirmedAsOfficerAt)) {
    standing = "OFFICER";
  } else if (testOfficer(person.discordId, membership?.testOfficer, guild.roles)) standing = "OFFICER";
  return { standing, serverOwner, cacheReady, membership: fromRow };
}

/**
 * The highest level of the guild's mapped roles each Discord user holds, in
 * the guild's own server (Guild Leader over Officer): the rank badges, and
 * Approve's Raider start (owner, 2026-12-30: leaders and officers are
 * treated as Raiders). Read from the member cache, like standing; a cold
 * cache answers null for everyone.
 */
export async function mappedLevels(directory: MemberDirectory, guildId: string): Promise<(discordId: string) => "GUILD_LEADER" | "OFFICER" | null> {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { serverId: true, roles: { select: { roleId: true, level: true } } } });
  if (!guild || !directory.ready(guild.serverId)) return () => null;
  const levelOf = new Map(guild.roles.map((r) => [r.roleId, r.level]));
  // View as's Officer mark on test people, read once.
  const marked = testOfficer("ghost:", true, guild.roles)
    ? new Set((await prisma.guildMember.findMany({ where: { guildId, testOfficer: true, person: { isTest: true } }, select: { person: { select: { discordId: true } } } })).map((m) => m.person.discordId))
    : new Set<string>();
  return (discordId) => {
    if (!discordId) return null;
    if (marked.has(discordId)) return "OFFICER";
    const held = directory.roles(guild.serverId, discordId).map((id) => levelOf.get(id));
    return held.includes("GUILD_LEADER") ? "GUILD_LEADER" : held.includes("OFFICER") ? "OFFICER" : null;
  };
}

/**
 * View as's Officer mark (Security's condition 4): only on a test person,
 * only while ghosts are allowed, and only where the guild maps an Officer
 * role, which the mark stands for. Never Guild Leader.
 */
function testOfficer(discordId: string, marked: boolean | undefined, roles: { level: string }[]): boolean {
  return marked === true && isGhostId(discordId) && roles.some((r) => r.level === "OFFICER") && ghostsAllowed();
}

/** Whether this Discord user holds a role the guild maps (Guild Leader or Officer). */
export async function holdsMappedRole(directory: MemberDirectory, guildId: string, discordId: string): Promise<boolean> {
  return (await mappedLevels(directory, guildId))(discordId) !== null;
}

/** Throws AccessDenied unless the actor may do `action` on `target`. */
export async function authorize(
  directory: MemberDirectory,
  actor: Actor,
  action: Action | string,
  target: Target = {},
  options: AccessOptions = {},
): Promise<void> {
  const refusal = await refuse(directory, actor, action, target, options);
  if (refusal) throw new AccessDenied(action, refusal);
}

/** authorize, as a yes or no. */
export async function checkAccess(
  directory: MemberDirectory,
  actor: Actor,
  action: Action | string,
  target: Target = {},
  options: AccessOptions = {},
): Promise<boolean> {
  return (await refuse(directory, actor, action, target, options)) === undefined;
}

/** Whether the system actor may run this job. */
export function systemMayRun(actor: Actor, job: string): boolean {
  return actor.kind === "system" && actor.job === job && (SYSTEM_JOBS as readonly string[]).includes(job);
}

/** Why `action` is refused, or undefined when it's allowed. */
async function refuse(
  directory: MemberDirectory,
  actor: Actor,
  action: string,
  target: Target,
  options: AccessOptions,
) {
  const rule: Rule | undefined = Object.hasOwn(ACTION_RULES, action)
    ? ACTION_RULES[action as Action]
    : undefined;
  if (!rule) return "unknown-action";
  const person = actingPerson(actor);
  // The system runs named jobs, never the actions requests ask for.
  if (!person) return "system-actor";

  if (actor.kind === "agent" && AGENT_REFUSED.includes(action as Action)) return "agent-refused";

  // Every record named must belong to the guild named with it, whatever the action.
  const scope = await resolveGuild(target);
  if (typeof scope === "object") return scope.refusal;
  const guildId = scope;

  // View as (Security): a test person seen through a leader's session reaches only the chosen guild.
  const viewing = viewingAs();
  if (viewing && viewing.ghostPersonId === person.id) {
    if (guildId !== undefined && guildId !== viewing.guildId) return "view-as-other-guild";
    if (target.serverId !== undefined) {
      const chosen = await prisma.guild.findUnique({ where: { id: viewing.guildId }, select: { serverId: true } });
      if (chosen?.serverId !== target.serverId) return "view-as-other-guild";
    }
  }

  if (rule === "self") {
    // A forgotten person has no own data left to manage, whatever their session says.
    const me = await prisma.person.findUnique({ where: { id: person.id }, select: { forgottenAt: true } });
    if (!me || me.forgottenAt) return "forgotten";
    // Fail closed: these name whose data they touch, every time.
    if ((action === "character.manageOwn" || action === "profile.manageOwn") && target.personId === undefined && target.characterId === undefined) {
      return "no-target";
    }
    if (action === "join.withdraw" && (target.personId === undefined || guildId === undefined)) return "no-target";
    if (target.personId !== undefined && target.personId !== person.id) return "not-self";
    if (target.characterId !== undefined) {
      const character = await prisma.character.findUnique({ where: { id: target.characterId } });
      if (character?.personId !== person.id) return "not-self";
    }
    if (action === "membership.viewOwn" && guildId !== undefined) {
      const row = await prisma.guildMember.findUnique({
        where: { guildId_personId: { guildId, personId: person.id } },
      });
      if (!row) return "no-membership";
    }
    return undefined;
  }

  if (rule === "siteAllowlist") return refuseSite(directory, actor, person, options);

  if (rule === "serverOwner") {
    if (!target.serverId) return "no-server";
    if (!directory.ready(target.serverId)) return "cache-not-ready";
    return directory.ownerId(target.serverId) === person.discordId ? undefined : "not-server-owner";
  }

  // Everything else is about one guild.
  if (guildId === undefined) return "no-guild";
  const { standing, serverOwner, cacheReady, membership } = await guildStanding(directory, actor, guildId, options);
  if (!cacheReady) return "cache-not-ready";

  if (rule === "visitor") {
    // Asking goes by their own record: a guild leader or officer by role who never joined may ask (owner, 2026-12-30).
    if (standing === "OUTSIDER" || membership !== "VISITOR") return "not-visitor";
    // As for "self": a forgotten person has nothing left to ask with (E3).
    const me = await prisma.person.findUnique({ where: { id: person.id }, select: { forgottenAt: true } });
    return !me || me.forgottenAt ? "forgotten" : undefined;
  }
  if (rule === "officerOrServerOwner") {
    return rank(standing) >= rank("OFFICER") || serverOwner ? undefined : "below-officer";
  }
  if (rule === "leaderOrServerOwner") return standing === "GUILD_LEADER" || serverOwner ? undefined : "not-leader";
  if (rule === "auditGuild") {
    if (rank(standing) >= rank("OFFICER")) return undefined;
    if (standing !== "MEMBER") return "not-member";
    const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });
    return guild.membersSeeAuditLog ? undefined : "audit-officers-only";
  }
  if (rule === "officerOrSiteMember") {
    if (rank(standing) >= rank("OFFICER")) return undefined;
    if (!(await raidersOnSiteIn(guildId))) return "officers-only";
    return rank(standing) >= rank("MEMBER") ? undefined : "not-member";
  }

  if (rule === "guildMember") {
    // Their own record, whatever roles they hold: an Officer by role who never joined, or is waiting, doesn't pass.
    if (standing === "OUTSIDER" || membership !== "MEMBER") return "not-member";
    const me = await prisma.person.findUnique({ where: { id: person.id }, select: { forgottenAt: true } });
    return !me || me.forgottenAt ? "forgotten" : undefined;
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

/**
 * Whether raiders may use the site in this guild: the deployment's switch
 * (forced off in production) and the guild's own setting, both on.
 */
export async function raidersOnSiteIn(guildId: string): Promise<boolean> {
  if (!featureOn("raidersOnSite")) return false;
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { raidersSignIn: true } });
  return guild?.raidersSignIn === true;
}

/**
 * Whether raiders of a guild in this Discord server may use the site: the
 * deployment's switch and at least one of the server's guilds letting them
 * sign in. The bot's links to the site follow it, so nobody is sent to a page
 * that turns them away.
 */
export async function raidersOnSiteInServer(serverId: string | null): Promise<boolean> {
  if (!serverId || !featureOn("raidersOnSite")) return false;
  return (await prisma.guild.count({ where: { serverId, raidersSignIn: true } })) > 0;
}

/**
 * The site's own check after a route's action passes (Security, raider
 * sign-in): below officer, a route about a guild answers only where that
 * guild lets raiders sign in, so a raider let in by guild A can't reach
 * guild B's records. The bot never calls it, so Discord is unaffected.
 * Undefined when allowed, else the rule that refused.
 */
export async function siteGuildRefusal(directory: MemberDirectory, actor: Actor, target: Target, options: AccessOptions = {}): Promise<string | undefined> {
  const scope = await resolveGuild(target);
  if (typeof scope === "object") return scope.refusal;
  if (scope === undefined) return undefined;
  const { standing, serverOwner } = await guildStanding(directory, actor, scope, options);
  // Officers, and the server owner's fail-safe (they're let in by owning a listed server), aren't raiders.
  if (rank(standing) >= rank("OFFICER") || serverOwner) return undefined;
  return (await raidersOnSiteIn(scope)) ? undefined : "raiders-off";
}

/**
 * site.enter: allowed by the first listed, warm server where the person is
 * the owner or an officer or guild leader of one of its guilds. Refused
 * cache-not-ready when nothing passed and a listed server is still cold.
 */
async function refuseSite(
  directory: MemberDirectory,
  actor: Actor,
  person: ActorPerson,
  options: AccessOptions,
): Promise<string | undefined> {
  const allowed = options.allowedServerIds ?? [];
  if (allowed.length === 0) return "no-allowlist";
  let cold = false;
  for (const serverId of new Set(allowed)) {
    if (!directory.ready(serverId)) {
      cold = true;
      continue;
    }
    if (!directory.isMember(serverId, person.discordId)) continue;
    if (directory.ownerId(serverId) === person.discordId) return undefined;
    // View as: a test person counts only in the one guild they're seen in.
    const viewing = viewingAs();
    const only = viewing && viewing.ghostPersonId === person.id ? { id: viewing.guildId } : {};
    const guilds = await prisma.guild.findMany({ where: { serverId, ...only }, select: { id: true } });
    for (const guild of guilds) {
      const { standing } = await guildStanding(directory, actor, guild.id, options);
      if (rank(standing) >= rank("OFFICER")) return undefined;
      // Raiders on the site: any approved member, where the guild lets them (and the switch is on).
      if (rank(standing) >= rank("MEMBER") && (await raidersOnSiteIn(guild.id))) return undefined;
    }
  }
  return cold ? "cache-not-ready" : "not-allowed";
}

/**
 * The one guild the target's records belong to (undefined when it names
 * none), or a refusal when a record is missing or from another guild.
 */
async function resolveGuild(target: Target): Promise<string | undefined | { refusal: string }> {
  const found: { guildId: string | undefined; refusal: string }[] = [];
  if (target.teamId !== undefined) {
    const team = await prisma.team.findUnique({ where: { id: target.teamId } });
    found.push({ guildId: team?.guildId, refusal: "team-not-in-guild" });
  }
  if (target.memberId !== undefined) {
    const member = await prisma.guildMember.findUnique({ where: { id: target.memberId } });
    found.push({ guildId: member?.guildId, refusal: "member-not-in-guild" });
  }
  if (target.teamMemberId !== undefined) {
    const row = await prisma.teamMember.findUnique({ where: { id: target.teamMemberId }, include: { team: true } });
    found.push({ guildId: row?.team.guildId, refusal: "team-member-not-in-guild" });
    if (row && target.teamId !== undefined && row.teamId !== target.teamId) return { refusal: "team-member-not-in-team" };
  }
  if (target.rosterCharacterId !== undefined) {
    const row = await prisma.rosterCharacter.findUnique({
      where: { id: target.rosterCharacterId },
      include: { teamMember: { include: { team: true } } },
    });
    found.push({ guildId: row?.teamMember.team.guildId, refusal: "roster-character-not-in-guild" });
    if (row && target.teamId !== undefined && row.teamId !== target.teamId) {
      return { refusal: "roster-character-not-in-team" };
    }
  }

  let guildId = target.guildId;
  for (const record of found) {
    if (record.guildId === undefined) return { refusal: record.refusal.replace(/-not-in-guild$/, "-missing") };
    if (guildId !== undefined && record.guildId !== guildId) return { refusal: record.refusal };
    guildId = record.guildId;
  }

  if (target.characterId !== undefined && guildId !== undefined) {
    const character = await prisma.character.findUnique({ where: { id: target.characterId } });
    if (!character) return { refusal: "character-missing" };
    const onRoster = await prisma.rosterCharacter.findFirst({
      where: { characterId: character.id, endedAt: null, teamMember: { team: { guildId } } },
    });
    const unplaced = await prisma.guildMember.findFirst({
      where: { guildId, personId: character.personId, OR: [{ status: "PENDING" }, freelancerWhere(guildId)] },
    });
    if (!onRoster && !unplaced) return { refusal: "character-not-in-guild" };
  }
  return guildId;
}
