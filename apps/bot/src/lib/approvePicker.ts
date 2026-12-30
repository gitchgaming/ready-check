import { createHash } from "node:crypto";
import { featureOn } from "@ready-check/core/features.js";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } from "discord.js";
import { REQ_PREFIX, escapeName } from "./joinPosts.js";
import { listNames } from "./words.js";

// Option B (approve-team-checkboxes-contract.md), with Pick now or Decide
// later: Approve's private picker on Discord, one message that redraws as
// the officer taps. What's picked lives in every button's id, so a restart
// never loses it:
//   rc-req:c<tap>:<memberId>:<requestedAt ms>:<state>:<fingerprint>
// <tap> is r, t or f (a place), p (Pick now), l (Decide later), 0-19 (a
// team), ok (Approve) or x (Cancel). <state> is the place letter, the mode
// (n for Pick now, l for Decide later; upper case once the officer chose it),
// then the selected teams as a hex bit mask over the guild's live teams
// sorted by id (so a rename never moves a pick). The fingerprint is 6 hex
// characters of a SHA-256 over those ids: if the teams change, the picks are
// reset. The `b` ids before Pick now or Decide later are read only as old:
// a press redraws from the start, deciding nothing.
// Pure: teams and picks in, a message out; joinRequests.ts runs every check.

export type Place = "RAIDER" | "TRIAL" | "FREE_LANCER";
export type Mode = "now" | "later";
export type PickerTeam = { id: string; name: string };
/** The site's Pick (requests/approveTeams.ts): place, Pick now or Decide later, the teams under Pick now, and whether the officer chose the mode. */
export type Pick = { place: Place; mode: Mode; teams: string[]; chose?: boolean };

/** Discord's 40 components fit 20 teams with everything else (39, counted by a test); above that, teams are chosen on the site. */
export const PICKER_TEAMS_MAX = 20;
const PER_ROW = 5;
const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;
const NO_PINGS = { parse: [] as never[] };
const LETTER: Record<Place, string> = { RAIDER: "r", TRIAL: "t", FREE_LANCER: "f" };
const PLACE_OF: Record<string, Place> = { r: "RAIDER", t: "TRIAL", f: "FREE_LANCER" };
const ORDER: Place[] = ["RAIDER", "TRIAL", "FREE_LANCER"];
/** The new ids' letter after rc-req: (b was the picker before Pick now or Decide later). */
export const PICKER_ID = "c";
const OLD_PICKER_ID = "b";

/** The site's words (text.requests), which a test checks for the same inputs. */
const TRIAL_REVIEW_MS = 28 * 24 * 60 * 60 * 1000;

export const PICKER_TEXT = {
  title: (name: string) => `**Approve ${name}**`,
  wants: { EVERY_RAID: "Wants to join as a Raider", WHEN_FREE: "Wants to join as a Freelancer" } as const,
  place: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
  placeLabel: "-# **PLACE**",
  teamLabel: "Teams",
  pickNow: "Pick now",
  /** Over the team boxes under Pick now, so they read as part of it (the site's words). */
  whichTeam: "Which team",
  whichTeams: "Which teams",
  decideLater: "Decide later",
  tbdLine: "Welcome in the guild now. The officers pick a team soon.",
  freelancerLaterLine: "Welcome in the guild now. They can't sign up for a team until an officer picks their teams.",
  pickATeam: "Pick a team, or choose Decide later.",
  anyTeamLine: "Can sign up for any team, including teams added later.",
  someTeamsLine: (teams: string[]) => `Can sign up for ${listNames(teams)} only.`,
  joinsLine: (team: string, place: string, reviewBy?: string) => `Joins ${team} as a ${place}${reviewBy ? `, up for review on ${reviewBy}` : ""}.`,
  noTeamsLine: "This guild has no teams yet. They can sign up for any team you add.",
  lastTeam: "At least one team stays selected.",
  tooManyTeams: "This guild has more teams than fit here. To choose teams, approve on the site.",
  teamsChanged: "The guild's teams changed, so the picks were reset.",
  oldPicker: "Approve now asks Pick now or Decide later. Pick again.",
  approve: (first: string) => `Approve ${first}`,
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

function startTeams(place: Place, teamIds: string[]): string[] {
  if (place === "FREE_LANCER") return [...teamIds];
  return teamIds.length === 1 ? [...teamIds] : [];
}

export function startFor(place: Place, teamIds: string[]): Pick {
  if (teamIds.length === 0) return { place, mode: place === "FREE_LANCER" ? "now" : "later", teams: [], chose: false };
  if (place === "FREE_LANCER" || teamIds.length === 1) return { place, mode: "now", teams: startTeams(place, teamIds), chose: false };
  return { place, mode: "later", teams: [], chose: false };
}

export function startPick(commitment: "EVERY_RAID" | "WHEN_FREE", teamIds: string[], freelancers = true, leads = false): Pick {
  // While Freelancers are switched off, every request starts as a Trial, and
  // someone holding a Guild Leader or Officer role as a Raider (owner,
  // 2026-12-30: leaders and officers are treated as Raiders).
  return startFor(commitment === "WHEN_FREE" && freelancers ? "FREE_LANCER" : leads ? "RAIDER" : "TRIAL", teamIds);
}

export function setPlace(pick: Pick, place: Place, teamIds: string[]): Pick {
  if (place === pick.place) return pick;
  const chose = pick.chose ?? true;
  if (teamIds.length === 0 || !chose) return startFor(place, teamIds);
  if (pick.mode === "later") return { place, mode: "later", teams: [], chose };
  if (place === "FREE_LANCER") return { place, mode: "now", teams: [...teamIds], chose };
  if (pick.place === "FREE_LANCER") return { place, mode: "now", teams: pick.teams.length === 1 ? [...pick.teams] : [], chose };
  return { place, mode: "now", teams: pick.teams.slice(0, 1), chose };
}

export function setMode(pick: Pick, mode: Mode, teamIds: string[]): Pick {
  if (teamIds.length === 0) return pick;
  if (mode === pick.mode) return { ...pick, chose: true };
  return mode === "later" ? { ...pick, mode, teams: [], chose: true } : { ...pick, mode, teams: startTeams(pick.place, teamIds), chose: true };
}

export function pickTeam(pick: Pick, id: string, teamIds: string[]): Pick {
  if (pick.mode === "later" || !teamIds.includes(id)) return pick;
  if (pick.place !== "FREE_LANCER") return { ...pick, teams: [id] };
  if (pick.teams.includes(id)) return pick.teams.length === 1 ? pick : { ...pick, teams: pick.teams.filter((t) => t !== id) };
  return { ...pick, teams: teamIds.filter((t) => t === id || pick.teams.includes(t)) };
}

export function canApprove(pick: Pick, teamIds?: string[]): boolean {
  if (pick.mode === "later") return true;
  if (teamIds && teamIds.length === 0) return true;
  return pick.teams.some((t) => !teamIds || teamIds.includes(t));
}

/** "all" exactly when every team shown is still selected, or none were shown. */
export function teamsToSend({ shown, checked }: { shown: string[]; checked: string[] }): "all" | string[] {
  if (shown.every((id) => checked.includes(id))) return "all";
  return shown.filter((id) => checked.includes(id));
}

/** Above the picker's size, a Raider or Trial's team is chosen on the site, so here it waits (Decide later). */
function fitted(pick: Pick, teams: PickerTeam[]): Pick {
  if (teams.length <= PICKER_TEAMS_MAX) return pick;
  if (pick.place === "FREE_LANCER") return pick.mode === "now" ? { ...pick, teams: teams.map((t) => t.id) } : { ...pick, teams: [] };
  return { ...pick, mode: "later", teams: [] };
}

/** The place letter, the mode letter (upper case once chosen), and the hex mask over the teams in id order. */
export function encodeState(pick: Pick, teams: PickerTeam[]): string {
  let mask = 0;
  const mode = pick.mode === "now" ? "n" : "l";
  const modeLetter = (pick.chose ?? true) ? mode.toUpperCase() : mode;
  // Above the picker's size, teams aren't chosen here, so nothing is kept; under Decide later neither.
  if (teams.length <= PICKER_TEAMS_MAX && pick.mode === "now") {
    byId(teams).forEach((t, i) => {
      if (pick.teams.includes(t.id)) mask |= 1 << i;
    });
  }
  return `${LETTER[pick.place]}${modeLetter}${mask.toString(16)}`;
}

/** Undefined when it isn't one this picker draws. */
export function decodeState(state: string, teams: PickerTeam[]): Pick | undefined {
  const m = /^([rtf])([nlNL])([0-9a-f]{1,5})$/.exec(state);
  if (!m) return undefined;
  const place = PLACE_OF[m[1]!]!;
  const mode: Mode = m[2]!.toLowerCase() === "n" ? "now" : "later";
  const chose = m[2] === m[2]!.toUpperCase();
  const mask = parseInt(m[3]!, 16);
  const ordered = byId(teams);
  if (mode === "later" || ordered.length > PICKER_TEAMS_MAX) return mask === 0 ? fitted({ place, mode, teams: [], chose }, teams) : undefined;
  if (mask >= 2 ** ordered.length) return undefined;
  const ids = ordered.filter((_, i) => (mask >> i) & 1).map((t) => t.id);
  if (place !== "FREE_LANCER" && ids.length > 1) return undefined;
  if (place === "FREE_LANCER" && teams.length > 0 && ids.length === 0) return undefined;
  return { place, mode, teams: ids, chose };
}

/** A tap: a place letter, Pick now (p), Decide later (l), a team's index in id order, ok or x. */
export type Tap = { kind: "place"; place: Place } | { kind: "mode"; mode: Mode } | { kind: "team"; index: number } | { kind: "ok" } | { kind: "cancel" };

export function parseTap(tap: string): Tap | undefined {
  if (PLACE_OF[tap]) return { kind: "place", place: PLACE_OF[tap]! };
  if (tap === "p") return { kind: "mode", mode: "now" };
  if (tap === "l") return { kind: "mode", mode: "later" };
  if (tap === "ok") return { kind: "ok" };
  if (tap === "x") return { kind: "cancel" };
  if (/^(?:[0-9]|1[0-9])$/.test(tap)) return { kind: "team", index: Number(tap) };
  return undefined;
}

/** Applies a place, mode or team tap. A team index that isn't there leaves the pick as it was. */
export function applyTap(pick: Pick, tap: Tap, teams: PickerTeam[]): Pick {
  const ids = byName(teams).map((t) => t.id);
  if (tap.kind === "place") return fitted(setPlace(pick, tap.place, ids), teams);
  if (tap.kind === "mode") return fitted(setMode(pick, tap.mode, ids), teams);
  if (tap.kind === "team") {
    const team = byId(teams)[tap.index];
    return team ? pickTeam(pick, team.id, ids) : pick;
  }
  return pick;
}

/**
 * What Approve sends core, the site's approvePayload: a Raider or Trial's
 * team, or none under Decide later; a Freelancer's teams, "later" under
 * Decide later (never a team), "all" with no teams or above the picker's size.
 */
export function decision(pick: Pick, teams: PickerTeam[]): { teamId?: string; teams?: "all" | "later" | string[] } {
  if (pick.place !== "FREE_LANCER") {
    const team = pick.mode === "now" ? pick.teams.find((t) => teams.some((x) => x.id === t)) : undefined;
    return team ? { teamId: team } : {};
  }
  if (teams.length === 0) return { teams: "all" };
  if (pick.mode === "later") return { teams: "later" };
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
  /** A line above the boxes: a refusal, or the teams changing. */
  notice?: string | undefined;
}

/** The picker message: Place, Teams (Pick now or Decide later, then the boxes), the line, then Approve and Cancel. */
export function pickerMessage(input: PickerInput) {
  const { teams } = input;
  const pick = fitted(input.pick, teams);
  const state = encodeState(pick, teams);
  const fp = fingerprint(teams);
  const id = (tap: string) => `${REQ_PREFIX}${PICKER_ID}${tap}:${input.memberId}:${input.requestedAt}:${state}:${fp}`;
  const free = pick.place === "FREE_LANCER";
  const named = byName(teams);
  const indexOf = new Map(byId(teams).map((t, i) => [t.id, i]));
  const fits = teams.length <= PICKER_TEAMS_MAX;
  const nameOf = (tid: string) => escapeName(teams.find((t) => t.id === tid)?.name ?? "");
  const chosen = pick.mode === "now" ? named.filter((t) => pick.teams.includes(t.id)).map((t) => t.id) : [];
  const ready = canApprove(pick, teams.map((t) => t.id));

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
  if (free) {
    line =
      teams.length === 0
        ? PICKER_TEXT.noTeamsLine
        : pick.mode === "later"
          ? PICKER_TEXT.freelancerLaterLine
          : !fits || chosen.length === teams.length
            ? PICKER_TEXT.anyTeamLine
            : PICKER_TEXT.someTeamsLine(chosen.map(nameOf));
  } else {
    // A Trial's review is 28 days from approval (rule team_member_review), shown as a timestamp.
    const review = pick.place === "TRIAL" ? `<t:${Math.floor((Date.now() + TRIAL_REVIEW_MS) / 1000)}:D>` : undefined;
    line = pick.mode === "later" ? PICKER_TEXT.tbdLine : chosen[0] ? PICKER_TEXT.joinsLine(nameOf(chosen[0]), PICKER_TEXT.place[pick.place], review) : PICKER_TEXT.pickATeam;
  }
  const hints: string[] = [];
  if (free && fits && pick.mode === "now" && chosen.length === 1) hints.push(PICKER_TEXT.lastTeam);
  if (!fits) hints.push(PICKER_TEXT.tooManyTeams);

  const container = new ContainerBuilder().addTextDisplayComponents((t) =>
    t.setContent([PICKER_TEXT.title(escapeName(input.name)), ...(featureOn("freelancers") ? [PICKER_TEXT.wants[input.commitment]] : []), ...(input.notice ? [`**${input.notice}**`] : [])].join("\n")),
  );
  container.addTextDisplayComponents((t) => t.setContent(PICKER_TEXT.placeLabel));
  // While Freelancers are switched off, Place is Raider or Trial only.
  container.addActionRowComponents(rows(ORDER.filter((p) => p !== "FREE_LANCER" || featureOn("freelancers")).map((p) => box(LETTER[p], PICKER_TEXT.place[p], pick.place === p))));
  // Pick now or Decide later: only with teams, and above the picker's size only for a Freelancer (a Raider or Trial's team is then the site's).
  // While several teams are switched off, a guild's one team needs no choosing: a Raider or Trial goes straight onto it.
  const oneTeam = !featureOn("multipleTeams") && teams.length === 1 && !free;
  if (teams.length > 0 && (fits || free) && !oneTeam) {
    container.addTextDisplayComponents((t) => t.setContent(PICKER_TEXT.teamLabel));
    container.addActionRowComponents(rows([box("p", PICKER_TEXT.pickNow, pick.mode === "now"), box("l", PICKER_TEXT.decideLater, pick.mode === "later")]));
    if (fits && pick.mode === "now") {
      container.addTextDisplayComponents((t) => t.setContent(`-# ${free ? PICKER_TEXT.whichTeams : PICKER_TEXT.whichTeam}`));
      container.addActionRowComponents(
        rows(
          named.map((t) => {
            const on = chosen.includes(t.id);
            return box(String(indexOf.get(t.id)), t.name, on, free && on && chosen.length === 1);
          }),
        ),
      );
    }
  }
  container.addTextDisplayComponents((t) => t.setContent([line, ...hints.map((h) => `-# ${h}`)].join("\n")));
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(id("ok")).setLabel(PICKER_TEXT.approve(input.name.split(" ")[0] ?? "").slice(0, 80)).setStyle(ButtonStyle.Success).setDisabled(!ready),
      new ButtonBuilder().setCustomId(id("x")).setLabel(PICKER_TEXT.cancel).setStyle(ButtonStyle.Secondary),
    ),
  );
  return { components: [container], flags: V2_PRIVATE, allowedMentions: NO_PINGS };
}

export type ParsedPicker = { tap: Tap; memberId: string; requestedAt: number; state: string; fp: string; old?: true };

/**
 * rc-req:c<tap>:<memberId>:<ms>:<state>:<fp>, parsed strictly.
 * An old rc-req:b id parses with `old`, whatever its tap and state, so the
 * press redraws from the start and decides nothing.
 */
export function parsePickerId(customId: string): ParsedPicker | undefined {
  const old = customId.startsWith(`${REQ_PREFIX}${OLD_PICKER_ID}`);
  if (!old && !customId.startsWith(`${REQ_PREFIX}${PICKER_ID}`)) return undefined;
  const parts = customId.slice(REQ_PREFIX.length + 1).split(":");
  const [tapText, memberId, ms, state, fp, ...rest] = parts;
  const tap: Tap | undefined = old ? (tapText && /^(?:[rtfnx]|ok|[0-9]|1[0-9])$/.test(tapText) ? { kind: "ok" } : undefined) : tapText ? parseTap(tapText) : undefined;
  if (!tap || !memberId || !/^[0-9a-f-]{36}$/.test(memberId) || !ms || !/^\d{1,15}$/.test(ms) || !state || !fp || !/^[0-9a-f]{6}$/.test(fp)) return undefined;
  const requestedAt = Number(ms);
  const base = { tap, memberId, requestedAt, state, fp, ...(old ? { old: true as const } : {}) };
  if (rest.length === 0) return base;
  return undefined;
}
