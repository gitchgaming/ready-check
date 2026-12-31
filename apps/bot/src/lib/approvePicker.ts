import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } from "discord.js";
import { REQ_PREFIX, escapeName } from "./joinPosts.js";

// Approve's private picker on Discord, one message that redraws as the
// officer taps: Raider, Trial or Freelancer, and a Raider or Trial's team
// when the guild has several. What's picked lives in every button's id, so a
// restart never loses it:
//   rc-req:e<tap>:<memberId>:<requestedAt ms>:<state>:<fingerprint>
// <tap> is r, t or f (a place), 0-19 (a team), ok (Approve) or x (Cancel).
// <state> is the place letter, then the team's number in the guild's live
// teams sorted by id (so a rename never moves a pick), or - for none. The
// fingerprint is 6 hex characters of a SHA-256 over those ids: if the teams
// change, the pick is reset. The older pickers' ids (b and c) are read only
// as old: a press redraws from the start, deciding nothing.
// Pure: teams and a pick in, a message out; joinRequests.ts runs every check.

export type Place = "RAIDER" | "TRIAL" | "FREE_LANCER";
export type PickerTeam = { id: string; name: string };
/** The site's Pick (requests/approveTeams.ts): the place, and a Raider or Trial's team. */
export type Pick = { place: Place; team: string | null };

/** Discord's 40 components fit 20 teams with everything else (a test counts); above that, a team is picked on the site. */
export const PICKER_TEAMS_MAX = 20;
const PER_ROW = 5;
const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;
const NO_PINGS = { parse: [] as never[] };
const LETTER: Record<Place, string> = { RAIDER: "r", TRIAL: "t", FREE_LANCER: "f" };
const PLACE_OF: Record<string, Place> = { r: "RAIDER", t: "TRIAL", f: "FREE_LANCER" };
const ORDER: Place[] = ["RAIDER", "TRIAL", "FREE_LANCER"];
/** The ids' letter after rc-req:. */
export const PICKER_ID = "e";
const OLD_PICKER_IDS = ["b", "c"];

const TRIAL_REVIEW_MS = 28 * 24 * 60 * 60 * 1000;

/** The site's words (text.requests), which a test checks for the same inputs. */
export const PICKER_TEXT = {
  title: (name: string) => `**Approve ${name}**`,
  wants: { EVERY_RAID: "Wants to join as a Raider", WHEN_FREE: "Wants to join as a Freelancer" } as const,
  place: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
  placeLabel: "-# **PLACE**",
  teamLabel: "-# **TEAM**",
  pickATeam: "Pick a team.",
  freelancerLine: "In the guild, on no team. They can sign up for any raid.",
  joinsLine: (team: string, place: string, reviewBy?: string) => `Joins ${team} as a ${place}${reviewBy ? `, up for review on ${reviewBy}` : ""}.`,
  noTeamsLine: "This guild has no team yet. Add one on the website, or approve them as a Freelancer.",
  tooManyTeams: "This guild has more teams than fit here. To pick a team, approve on the website.",
  teamsChanged: "The guild's teams changed, so the pick was reset.",
  oldPicker: "Approve has changed. Pick again.",
  approve: (first: string) => `Approve ${first}`,
  cancel: "Cancel",
  cancelled: "Nothing was changed.",
  replacedButton: "That button has been replaced. Press Approve on the post again.",
} as const;

/** The guild's live teams in id order, which the state and fingerprint use. */
const byId = (teams: PickerTeam[]) => [...teams].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
/** A to Z, as the site and rosters list them. */
const byName = (teams: PickerTeam[]) => [...teams].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "en") || (a.id < b.id ? -1 : 1));

export function fingerprint(teams: PickerTeam[]): string {
  return createHash("sha256").update(byId(teams).map((t) => t.id).join(",")).digest("hex").slice(0, 6);
}

// The rules match the site's requests/approveTeams.ts (a test runs both).

const startTeam = (place: Place, teamIds: string[]): string | null => (place !== "FREE_LANCER" && teamIds.length === 1 ? teamIds[0]! : null);

export function startPick(commitment: "EVERY_RAID" | "WHEN_FREE", teamIds: string[], leads = false): Pick {
  const place: Place = commitment === "WHEN_FREE" ? "FREE_LANCER" : leads ? "RAIDER" : "TRIAL";
  return { place, team: startTeam(place, teamIds) };
}

export function setPlace(pick: Pick, place: Place, teamIds: string[]): Pick {
  if (place === pick.place) return pick;
  if (place === "FREE_LANCER" || pick.place === "FREE_LANCER") return { place, team: startTeam(place, teamIds) };
  return { place, team: pick.team };
}

export function pickTeam(pick: Pick, id: string, teamIds: string[]): Pick {
  return pick.place === "FREE_LANCER" || !teamIds.includes(id) ? pick : { ...pick, team: id };
}

export const canApprove = (pick: Pick, teamIds: string[]): boolean => pick.place === "FREE_LANCER" || (pick.team !== null && teamIds.includes(pick.team));

/** What Approve sends core: the place, and its team or null. */
export const decision = (pick: Pick): { type: Place; teamId: string | null } => ({ type: pick.place, teamId: pick.place === "FREE_LANCER" ? null : pick.team });

/** The place letter, then the team's number in id order or -. */
export function encodeState(pick: Pick, teams: PickerTeam[]): string {
  const at = pick.team === null || teams.length > PICKER_TEAMS_MAX ? -1 : byId(teams).findIndex((t) => t.id === pick.team);
  return `${LETTER[pick.place]}${at < 0 ? "-" : at}`;
}

/** Undefined when it isn't one this picker draws. */
export function decodeState(state: string, teams: PickerTeam[]): Pick | undefined {
  const m = /^([rtf])(-|[0-9]|1[0-9])$/.exec(state);
  if (!m) return undefined;
  const place = PLACE_OF[m[1]!]!;
  if (m[2] === "-") return { place, team: null };
  const team = teams.length > PICKER_TEAMS_MAX || place === "FREE_LANCER" ? undefined : byId(teams)[Number(m[2])];
  return team && { place, team: team.id };
}

/** A tap: a place letter, a team's number in id order, ok or x. */
export type Tap = { kind: "place"; place: Place } | { kind: "team"; index: number } | { kind: "ok" } | { kind: "cancel" };

export function parseTap(tap: string): Tap | undefined {
  if (Object.hasOwn(PLACE_OF, tap)) return { kind: "place", place: PLACE_OF[tap]! };
  if (tap === "ok") return { kind: "ok" };
  if (tap === "x") return { kind: "cancel" };
  if (/^(?:[0-9]|1[0-9])$/.test(tap)) return { kind: "team", index: Number(tap) };
  return undefined;
}

/** Applies a place or team tap. A team number that isn't there leaves the pick as it was. */
export function applyTap(pick: Pick, tap: Tap, teams: PickerTeam[]): Pick {
  const ids = teams.map((t) => t.id);
  if (tap.kind === "place") return setPlace(pick, tap.place, ids);
  if (tap.kind === "team") {
    const team = byId(teams)[tap.index];
    return team ? pickTeam(pick, team.id, ids) : pick;
  }
  return pick;
}

export interface PickerInput {
  memberId: string;
  requestedAt: number;
  name: string;
  commitment: "EVERY_RAID" | "WHEN_FREE";
  teams: PickerTeam[];
  pick: Pick;
  /** A line above the boxes: a refusal, or the teams changing. */
  notice?: string | undefined;
}

/** The picker message: Place, a Raider or Trial's Team when there are several, what happens, then Approve and Cancel. */
export function pickerMessage(input: PickerInput) {
  const { teams, pick } = input;
  const state = encodeState(pick, teams);
  const fp = fingerprint(teams);
  const id = (tap: string) => `${REQ_PREFIX}${PICKER_ID}${tap}:${input.memberId}:${input.requestedAt}:${state}:${fp}`;
  const free = pick.place === "FREE_LANCER";
  const indexOf = new Map(byId(teams).map((t, i) => [t.id, i]));
  const fits = teams.length <= PICKER_TEAMS_MAX;
  const team = teams.find((t) => t.id === pick.team);

  const box = (tap: string, label: string, on: boolean) =>
    new ButtonBuilder()
      .setCustomId(id(tap))
      .setLabel(`${on ? "✓ " : ""}${label}`.slice(0, 80))
      .setStyle(on ? ButtonStyle.Primary : ButtonStyle.Secondary);
  const rows = (buttons: ButtonBuilder[]) => {
    const out: ActionRowBuilder<ButtonBuilder>[] = [];
    for (let i = 0; i < buttons.length; i += PER_ROW) out.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + PER_ROW)));
    return out;
  };

  // A Trial's review is 28 days from approval (rule team_member_review), shown as a timestamp.
  const review = pick.place === "TRIAL" ? `<t:${Math.floor((Date.now() + TRIAL_REVIEW_MS) / 1000)}:D>` : undefined;
  const line = free
    ? PICKER_TEXT.freelancerLine
    : teams.length === 0
      ? PICKER_TEXT.noTeamsLine
      : !fits
        ? PICKER_TEXT.tooManyTeams
        : team
          ? PICKER_TEXT.joinsLine(escapeName(team.name), PICKER_TEXT.place[pick.place], review)
          : PICKER_TEXT.pickATeam;

  const container = new ContainerBuilder().addTextDisplayComponents((t) =>
    t.setContent([PICKER_TEXT.title(escapeName(input.name)), PICKER_TEXT.wants[input.commitment], ...(input.notice ? [`**${input.notice}**`] : [])].join("\n")),
  );
  container.addTextDisplayComponents((t) => t.setContent(PICKER_TEXT.placeLabel));
  container.addActionRowComponents(rows(ORDER.map((p) => box(LETTER[p], PICKER_TEXT.place[p], pick.place === p))));
  // The guild's only team needs no picking.
  if (!free && fits && teams.length > 1) {
    container.addTextDisplayComponents((t) => t.setContent(PICKER_TEXT.teamLabel));
    container.addActionRowComponents(rows(byName(teams).map((t) => box(String(indexOf.get(t.id)), t.name, t.id === pick.team))));
  }
  container.addTextDisplayComponents((t) => t.setContent(line));
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(id("ok"))
        .setLabel(PICKER_TEXT.approve(input.name.split(" ")[0] ?? "").slice(0, 80))
        .setStyle(ButtonStyle.Success)
        .setDisabled(!canApprove(pick, teams.map((t) => t.id))),
      new ButtonBuilder().setCustomId(id("x")).setLabel(PICKER_TEXT.cancel).setStyle(ButtonStyle.Secondary),
    ),
  );
  return { components: [container], flags: V2_PRIVATE, allowedMentions: NO_PINGS };
}

export type ParsedPicker = { tap: Tap; memberId: string; requestedAt: number; state: string; fp: string; old?: true };

/**
 * rc-req:e<tap>:<memberId>:<ms>:<state>:<fp>, parsed strictly. An older
 * picker's id (b or c) parses with `old`, whatever its tap and state, so the
 * press redraws from the start and decides nothing.
 */
export function parsePickerId(customId: string): ParsedPicker | undefined {
  const old = OLD_PICKER_IDS.some((letter) => customId.startsWith(`${REQ_PREFIX}${letter}`));
  if (!old && !customId.startsWith(`${REQ_PREFIX}${PICKER_ID}`)) return undefined;
  const [tapText, memberId, ms, state, fp, ...rest] = customId.slice(REQ_PREFIX.length + 1).split(":");
  const tap: Tap | undefined = old ? (tapText && /^(?:[rtfnplx]|ok|[0-9]|1[0-9])$/.test(tapText) ? { kind: "ok" } : undefined) : tapText ? parseTap(tapText) : undefined;
  if (!tap || !memberId || !/^[0-9a-f-]{36}$/.test(memberId) || !ms || !/^\d{1,15}$/.test(ms) || !state || !fp || !/^[0-9a-f]{6}$/.test(fp) || rest.length > 0) return undefined;
  return { tap, memberId, requestedAt: Number(ms), state, fp, ...(old ? { old: true as const } : {}) };
}
