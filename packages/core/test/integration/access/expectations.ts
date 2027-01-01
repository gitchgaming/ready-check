import type { ACTIONS, Actor } from "@ready-check/core/accessControl.js";
import { PERSONAS, type Persona, type World } from "./world.js";

// What the spec's action table allows each persona in guild A, with the cache
// ready, "officers confirmed by guild leader" off and members not reading the
// audit log, and the target each action is checked against.

const everyone = PERSONAS;
const withRow: Persona[] = ["declined", "left", "pending", "member", "teamMember", "endedTeamMember", "officer", "raidLead", "pendingOfficer", "leader"];
const members: Persona[] = ["member", "teamMember", "endedTeamMember", "officer", "raidLead", "officerNoRow", "pendingOfficer", "leader"];
const officers: Persona[] = ["officer", "raidLead", "officerNoRow", "pendingOfficer", "leader"];
const leaders: Persona[] = ["leader"];

/** Who may do each action in guild A (the spec's table). */
export const ALLOWED: Record<(typeof ACTIONS)[number], readonly Persona[]> = {
  "character.manageOwn": everyone,
  // E1: a person's own timezone (and, later, the rest of their profile).
  "profile.manageOwn": everyone,
  "membership.viewOwn": withRow,
  "audit.viewOwn": everyone,
  // Goes by their own record: an officer by role who never joined may ask, to be put on a team (owner, 2026-12-30).
  "join.request": ["visitor", "declined", "left", "owner", "officerNoRow", "bOfficer", "bLeader"],
  // E3: their own request; whether one is pending is withdrawRequest's check (NotPending).
  "join.withdraw": everyone,
  // E3: posting the Join button.
  "join.post": officers,
  "guild.view": members,
  // E6: officers only until E10.
  "roster.view": officers,
  "callout.own": ["teamMember"],
  // Anyone approved by their own record; callOuts.ts decides which nights. An officer by role with no row, or waiting, doesn't pass.
  "signup.own": ["member", "teamMember", "endedTeamMember", "officer", "raidLead", "leader"],
  "audit.viewGuild": officers,
  "join.decide": officers,
  "roster.manage": officers,
  "member.remove": officers,
  "member.reinstate": officers,
  "team.manage": officers,
  "team.remove": officers,
  // Piece 4: raid nights and raids (officers until raiders get view).
  "raid.view": officers,
  "raid.manage": officers,
  "raid.removeOneOff": officers,
  // A raider sees nights only where their guild lets raiders sign in (off here; siteEnter.test.ts turns it on).
  "night.view": officers,
  "attendance.manage": officers,
  "lineup.manage": officers,
  "note.view": officers,
  "note.write": officers,
  "ghosts.manage": officers,
  // In the world's allowlist (its one server): the server owner, and officers
  // and guild leaders of any guild there, guild B's included.
  "site.enter": [...officers, "owner", "bOfficer", "bLeader"],
  "guild.viewSetup": [...officers, "owner"],
  "guild.setupProgress": [...officers, "owner"],
  "guild.settings": leaders,
  // Whether the guild's raiders may sign in (owner, 2026-12-30).
  "guild.raiderSignIn": officers,
  "site.viewAs": leaders,
  "ghosts.officer": leaders,
  "guild.mapOfficerRole": leaders,
  "officer.confirm": leaders,
  "guild.mapLeaderRole": ["leader", "owner"],
  // D5: fixing the name and timezone, the owner's fail-safe extended.
  "guild.editBasics": ["leader", "owner"],
  // guild.create is about a server, not a guild: see edges.test.ts.
  "guild.create": [],
};

/** The target each action is checked against, for one person, in guild A. */
export function targetFor(world: World, action: string, self: Persona) {
  const { guildA, teamA1, people } = world;
  switch (action) {
    case "character.manageOwn":
    case "profile.manageOwn":
    case "audit.viewOwn":
      return { personId: people[self].id };
    case "join.withdraw":
      return { guildId: guildA.id, personId: people[self].id };
    case "roster.view":
    case "roster.manage":
    case "callout.own":
    case "signup.own":
    case "team.manage":
    case "team.remove":
    case "raid.view":
    case "raid.manage":
    case "raid.removeOneOff":
    case "night.view":
    case "attendance.manage":
    case "lineup.manage":
    case "ghosts.manage":
      return { guildId: guildA.id, teamId: teamA1.id };
    case "join.decide":
    case "officer.confirm":
      return { guildId: guildA.id, personId: people.pending.id };
    case "member.remove":
    case "member.reinstate":
    case "note.view":
    case "note.write":
      return { guildId: guildA.id, personId: people.member.id };
    default:
      return { guildId: guildA.id };
  }
}

export const asPerson = (world: World, persona: Persona): Actor => ({ kind: "person", person: world.people[persona] });

/** The site's own options for every check: its allowlist names guild A's server. */
export function optionsFor(world: World) {
  return { allowedServerIds: [world.guildA.serverId] };
}
