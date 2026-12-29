import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } from "discord.js";
import { REQ_PREFIX, escapeName } from "./joinPosts.js";
import { listNames } from "./words.js";

// Option B (approve-team-checkboxes-contract.md): Approve's private picker
// on Discord, one message that redraws as the officer taps. What's picked
// lives in every button's id, so a restart never loses it:
//   rc-req:b<tap>:<memberId>:<requestedAt ms>:<state>:<fingerprint>[:list:<page>]
// <tap> is r, t or f (a place), n (Team to be decided), 0-19 (a team), ok
// (Approve) or x (Cancel). <state> is the place letter, then the selected
// teams as a hex bit mask over the guild's live teams sorted by id (so a
// rename never moves a pick). The fingerprint is 6 hex characters of a
// SHA-256 over those ids: if the teams change, the picks are reset.
// Pure: teams and picks in, a message out; joinRequests.ts runs every check.

export type Place = "RAIDER" | "TRIAL" | "FREE_LANCER";
export type PickerTeam = { id: string; name: string };
/** The place, and the selected team ids (at most one for a Raider or Trial; none is "Team to be decided"). */
export type Pick = { place: Place; teams: string[] };

/** Discord's 40 components fit 20 teams with everything else; above that, teams are chosen on the site. */
export const PICKER_TEAMS_MAX = 20;
const PER_ROW = 5;
const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;
const NO_PINGS = { parse: [] as never[] };
const LETTER: Record<Place, string> = { RAIDER: "r", TRIAL: "t", FREE_LANCER: "f" };
const PLACE_OF: Record<string, Place> = { r: "RAIDER", t: "TRIAL", f: "FREE_LANCER" };
const ORDER: Place[] = ["RAIDER", "TRIAL", "FREE_LANCER"];

/** The site's words (text.requests), which a test checks for the same inputs. */
export const PICKER_TEXT = {
  title: (name: string) => `**Approve ${name}**`,
  wants: { EVERY_RAID: "Wants to join as Raider", WHEN_FREE: "Wants to join as Freelancer" } as const,
  place: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
  placeLabel: "Place",
  teamLabel: "Teams",
  tbd: "Team to be decided",
  tbdLine: "Welcome in the guild now. The officers pick a team soon.",
  anyTeamLine: "Can sign up for any team, including teams added later.",
  someTeamsLine: (teams: string[]) => `Can sign up for ${listNames(teams)} only.`,
  joinsLine: (team: string, place: string) => `Joins ${team} as a ${place}.`,
  noTeamsLine: "This guild has no teams yet. They can sign up for any team you add.",
  lastTeam: "At least one team stays selected.",
  tooManyTeams: "This guild has more teams than fit here. To choose teams, approve on the site.",
  teamsChanged: "The guild's teams changed, so the picks were reset.",
  approve: "Approve",
  cancel: "Cancel",
  cancelled: "Nothing was changed.",
  replacedButton: "That button has been replaced. Press Approve on the post again.",
} as const;

/** The guild's live teams in id order, which the mask and fingerprint use. */
const byId = (teams: PickerTeam[]) => [...teams].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
/** A to Z, as the site and rosters list them. */
const byName = (teams: PickerTeam[]) => [...teams].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "en") || (a.id < b.id ? -1 : 1));

export function fingerprint(teams: PickerTeam[]): string {
  return createHash("sha256").update(byId(teams).map((t) => t.id).join(",")).digest("hex").slice(0, 6);
}

// The rules match the site's requests/approveTeams.ts (a test runs both).

export function startPick(commitment: "EVERY_RAID" | "WHEN_FREE", teamIds: string[]): Pick {
  if (commitment === "WHEN_FREE") return { place: "FREE_LANCER", teams: [...teamIds] };
  return { place: "TRIAL", teams: teamIds.length === 1 ? [...teamIds] : [] };
}

export function setPlace(pick: Pick, place: Place, teamIds: string[]): Pick {
  if (place === pick.place) return pick;
  if (place === "FREE_LANCER") return { place, teams: [...teamIds] };
  if (pick.place === "FREE_LANCER") return { place, teams: pick.teams.length === 1 ? [...pick.teams] : [] };
  return { place, teams: pick.teams.slice(0, 1) };
}

export function pickTeam(pick: Pick, id: string | null, teamIds: string[]): Pick {
  if (pick.place !== "FREE_LANCER") return { ...pick, teams: id ? [id] : [] };
  if (id === null) return pick;
  if (pick.teams.includes(id)) return pick.teams.length === 1 ? pick : { ...pick, teams: pick.teams.filter((t) => t !== id) };
  return { ...pick, teams: teamIds.filter((t) => t === id || pick.teams.includes(t)) };
}

/** "all" exactly when every team shown is still selected, or none were shown. */
export function teamsToSend({ shown, checked }: { shown: string[]; checked: string[] }): "all" | string[] {
  if (shown.every((id) => checked.includes(id))) return "all";
  return shown.filter((id) => checked.includes(id));
}

/** The place letter and the hex mask over the teams in id order. */
export function encodeState(pick: Pick, teams: PickerTeam[]): string {
  let mask = 0;
  // Above the picker's size, teams aren't chosen here, so nothing is kept.
  if (teams.length > PICKER_TEAMS_MAX) return `${LETTER[pick.place]}0`;
  byId(teams).forEach((t, i) => {
    if (pick.teams.includes(t.id)) mask |= 1 << i;
  });
  return `${LETTER[pick.place]}${mask.toString(16)}`;
}

/** Undefined when it isn't one this picker draws. */
export function decodeState(state: string, teams: PickerTeam[]): Pick | undefined {
  const m = /^([rtf])([0-9a-f]{1,5})$/.exec(state);
  if (!m) return undefined;
  const place = PLACE_OF[m[1]!]!;
  const mask = parseInt(m[2]!, 16);
  const ordered = byId(teams);
  if (ordered.length > PICKER_TEAMS_MAX) return mask === 0 ? { place, teams: [] } : undefined;
  if (mask >= 2 ** ordered.length) return undefined;
  const ids = ordered.filter((_, i) => (mask >> i) & 1).map((t) => t.id);
  if (place !== "FREE_LANCER" && ids.length > 1) return undefined;
  if (place === "FREE_LANCER" && teams.length > 0 && teams.length <= PICKER_TEAMS_MAX && ids.length === 0) return undefined;
  return { place, teams: ids };
}

/** A tap: a place letter, n, a team's index in id order, ok or x. */
export type Tap = { kind: "place"; place: Place } | { kind: "tbd" } | { kind: "team"; index: number } | { kind: "ok" } | { kind: "cancel" };

export function parseTap(tap: string): Tap | undefined {
  if (PLACE_OF[tap]) return { kind: "place", place: PLACE_OF[tap]! };
  if (tap === "n") return { kind: "tbd" };
  if (tap === "ok") return { kind: "ok" };
  if (tap === "x") return { kind: "cancel" };
  if (/^(?:[0-9]|1[0-9])$/.test(tap)) return { kind: "team", index: Number(tap) };
  return undefined;
}

/** Applies a place or team tap. A team index that isn't there leaves the pick as it was. */
export function applyTap(pick: Pick, tap: Tap, teams: PickerTeam[]): Pick {
  const ids = byName(teams).map((t) => t.id);
  if (tap.kind === "place") return setPlace(pick, tap.place, ids);
  if (tap.kind === "tbd") return pickTeam(pick, null, ids);
  if (tap.kind === "team") {
    const team = byId(teams)[tap.index];
    if (!team) return pick;
    // A Raider or Trial's selected team, tapped again, goes back to Team to be decided (the owner's "none selected").
    if (pick.place !== "FREE_LANCER" && pick.teams[0] === team.id) return pickTeam(pick, null, ids);
    return pickTeam(pick, team.id, ids);
  }
  return pick;
}

/** What Approve sends core: a Raider or Trial's team, or a Freelancer's teams. */
export function decision(pick: Pick, teams: PickerTeam[]): { teamId?: string; teams?: "all" | string[] } {
  if (pick.place !== "FREE_LANCER") return pick.teams[0] ? { teamId: pick.teams[0] } : {};
  if (teams.length > PICKER_TEAMS_MAX) return { teams: "all" };
  return { teams: teamsToSend({ shown: byName(teams).map((t) => t.id), checked: pick.teams }) };
}

export interface PickerInput {
  memberId: string;
  requestedAt: number;
  name: string;
  commitment: "EVERY_RAID" | "WHEN_FREE";
  teams: PickerTeam[];
  pick: Pick;
  /** From /raidlead requests: the list's page to draw again after. */
  list?: { page: number } | undefined;
  /** A line above the boxes: a refusal, or the teams changing. */
  notice?: string | undefined;
}

/** The picker message: Place, Teams, the line, then Approve and Cancel. */
export function pickerMessage(input: PickerInput) {
  const { pick, teams } = input;
  const state = encodeState(pick, teams);
  const fp = fingerprint(teams);
  const id = (tap: string) => `${REQ_PREFIX}b${tap}:${input.memberId}:${input.requestedAt}:${state}:${fp}${input.list ? `:list:${input.list.page}` : ""}`;
  const free = pick.place === "FREE_LANCER";
  const named = byName(teams);
  const indexOf = new Map(byId(teams).map((t, i) => [t.id, i]));
  const fits = teams.length <= PICKER_TEAMS_MAX;
  const nameOf = (tid: string) => escapeName(teams.find((t) => t.id === tid)?.name ?? "");
  const chosen = named.filter((t) => pick.teams.includes(t.id)).map((t) => t.id);

  const box = (tap: string, label: string, on: boolean, disabled = false) =>
    new ButtonBuilder()
      .setCustomId(id(tap))
      .setLabel(`${on ? "✓ " : ""}${label}`.slice(0, 80))
      .setStyle(on ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled);
  const rows = (buttons: ButtonBuilder[]) => {
    const out: ActionRowBuilder<ButtonBuilder>[] = [];
    for (let i = 0; i < buttons.length; i += PER_ROW) out.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + PER_ROW)));
    return out;
  };

  let line: string;
  if (free) line = teams.length === 0 ? PICKER_TEXT.noTeamsLine : !fits || chosen.length === teams.length ? PICKER_TEXT.anyTeamLine : PICKER_TEXT.someTeamsLine(chosen.map(nameOf));
  else line = chosen[0] ? PICKER_TEXT.joinsLine(nameOf(chosen[0]), PICKER_TEXT.place[pick.place]) : PICKER_TEXT.tbdLine;
  const hints: string[] = [];
  if (free && fits && chosen.length === 1) hints.push(PICKER_TEXT.lastTeam);
  if (!fits) hints.push(PICKER_TEXT.tooManyTeams);

  const container = new ContainerBuilder().addTextDisplayComponents((t) =>
    t.setContent([PICKER_TEXT.title(escapeName(input.name)), PICKER_TEXT.wants[input.commitment], ...(input.notice ? [`**${input.notice}**`] : [])].join("\n")),
  );
  container.addTextDisplayComponents((t) => t.setContent(PICKER_TEXT.placeLabel));
  container.addActionRowComponents(rows(ORDER.map((p) => box(LETTER[p], PICKER_TEXT.place[p], pick.place === p))));
  const teamButtons: ButtonBuilder[] = [];
  if (fits) {
    if (!free) teamButtons.push(box("n", PICKER_TEXT.tbd, chosen.length === 0));
    for (const t of named) {
      const on = chosen.includes(t.id);
      teamButtons.push(box(String(indexOf.get(t.id)), t.name, on, free && on && chosen.length === 1));
    }
  }
  if (teamButtons.length > 0) {
    container.addTextDisplayComponents((t) => t.setContent(PICKER_TEXT.teamLabel));
    container.addActionRowComponents(rows(teamButtons));
  }
  container.addTextDisplayComponents((t) => t.setContent([line, ...hints.map((h) => `-# ${h}`)].join("\n")));
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(id("ok")).setLabel(PICKER_TEXT.approve).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(id("x")).setLabel(PICKER_TEXT.cancel).setStyle(ButtonStyle.Secondary),
    ),
  );
  return { components: [container], flags: V2_PRIVATE, allowedMentions: NO_PINGS };
}

/** rc-req:b<tap>:<memberId>:<ms>:<state>:<fp>[:list:<page>], parsed strictly. */
export function parsePickerId(customId: string):
  | { tap: Tap; memberId: string; requestedAt: number; state: string; fp: string; list?: { page: number } }
  | undefined {
  if (!customId.startsWith(`${REQ_PREFIX}b`)) return undefined;
  const parts = customId.slice(REQ_PREFIX.length + 1).split(":");
  const [tapText, memberId, ms, state, fp, ...rest] = parts;
  const tap = tapText ? parseTap(tapText) : undefined;
  if (!tap || !memberId || !/^[0-9a-f-]{36}$/.test(memberId) || !ms || !/^\d{1,15}$/.test(ms) || !state || !fp || !/^[0-9a-f]{6}$/.test(fp)) return undefined;
  const requestedAt = Number(ms);
  if (rest.length === 0) return { tap, memberId, requestedAt, state, fp };
  if (rest.length === 2 && rest[0] === "list" && /^\d{1,3}$/.test(rest[1]!)) return { tap, memberId, requestedAt, state, fp, list: { page: Number(rest[1]) } };
  return undefined;
}
