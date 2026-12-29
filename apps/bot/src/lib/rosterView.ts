import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, StringSelectMenuBuilder, escapeMarkdown } from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import type { RosterEntry } from "@ready-check/core/teams.js";
import { appEmoji } from "@ready-check/core/emojis.js";
import { escapeName } from "./joinPosts.js";
import { listNames } from "./words.js";

// E6.2: /roster's reply, drawn from getRoster's entries (pure: entries in,
// pages out). The words match the site's (client/src/roster/wording.ts and
// text.ts), which a test checks for the same inputs.

export const ROSTER_PREFIX = "rc-roster:";
/** Text per page, under Discord's 4,000 so headings and the footer fit. */
export const PAGE_TEXT_MAX = 3500;
const DAY = 86_400_000;
const NO_PINGS = { parse: [] as const };

export const ROSTER_TEXT = {
  manage: "Manage",
  officersOnly: "Rosters are for officers for now. Ask an officer.",
  starting: "Ready Check is starting up. Try again in a minute.",
  teamGone: "That team isn't here any more.",
  noTeams: "No teams here yet.",
  pickTeamPlaceholder: "Pick a team",
  noGuild: "This server has no guild on Ready Check yet.",
  previous: "Previous",
  next: "Next",
  refresh: "Refresh",
} as const;

type Counts = { raiders: number; trials: number; freelancers: number };
type Type = RosterEntry["type"];
type Char = RosterEntry["characters"][number];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "34 Raiders · 5 Trials · 8 guild Freelancers", or "No one on <team> yet." */
export function summaryLine(c: Counts, teamName: string): string {
  if (c.raiders + c.trials + c.freelancers === 0) return `No one on ${teamName} yet.`;
  return [c.raiders && plural(c.raiders, "Raider", "Raiders"), c.trials && plural(c.trials, "Trial", "Trials"), c.freelancers && plural(c.freelancers, "guild Freelancer", "guild Freelancers")]
    .filter(Boolean)
    .join(" · ");
}

/** "6 Tanks · 13 Healers · 23 Damage" from each person's roster main. */
export function rolesLine(roles: (Char["mainRole"] | null)[]): string {
  const n = (r: string) => roles.filter((x) => x === r).length;
  return [n("TANK") && plural(n("TANK"), "Tank", "Tanks"), n("HEALER") && plural(n("HEALER"), "Healer", "Healers"), n("DAMAGE") && `${n("DAMAGE")} Damage`]
    .filter(Boolean)
    .join(" · ");
}

export const FREELANCERS_LINE = "Guild Freelancers who can sign up for this team.";
const PLACE_NAME = { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const;

/** "Also Raider on Alt Raid (Healbot Stormborn)": a place on another of the guild's teams (feature 3). */
export function alsoOnLine(a: { type: keyof typeof PLACE_NAME; teamName: string; mainName: string | null }): string {
  return `Also ${PLACE_NAME[a.type]} on ${a.teamName}${a.mainName ? ` (${a.mainName})` : ""}`;
}

export { listNames };

/** "Freelancer · Main Raid only": a limited Freelancer's chosen teams, as the site's limitedLine. */
export function limitedLine(teams: string[]): string {
  return `Freelancer · ${listNames(teams)} only`;
}

/** "Trial, week N": whole weeks since the place started, plus one; a start in the future is week 1. */
export function trialWeek(addedAt: Date | string, now: Date): string {
  const days = Math.floor((now.getTime() - new Date(addedAt).getTime()) / DAY);
  return `Trial, week ${Math.max(0, Math.floor(days / 7)) + 1}`;
}

export const CLASS_NAME: Record<Char["class"], string> = {
  DRUID: "Druid",
  HUNTER: "Hunter",
  MAGE: "Mage",
  PALADIN: "Paladin",
  PRIEST: "Priest",
  ROGUE: "Rogue",
  SHAMAN: "Shaman",
  WARLOCK: "Warlock",
  WARRIOR: "Warrior",
};

type Named = { firstName: string; lastName: string };
/** "Shieldy Shieldheart · Warrior, alt of Mirabel" (the main's full name where two mains share a first name). */
export function altLine(alt: Named, main: Named, options: { className?: string; fullMain?: boolean } = {}): string {
  const mainName = options.fullMain ? `${main.firstName} ${main.lastName}` : main.firstName;
  return `${[`${alt.firstName} ${alt.lastName}`, options.className].filter(Boolean).join(" · ")}, alt of ${mainName}`;
}

const GROUPS: { type: Type; heading: string }[] = [
  { type: "RAIDER", heading: "Raiders" },
  { type: "TRIAL", heading: "Trials" },
  { type: "FREE_LANCER", heading: "Freelancers" },
];

const mainOf = (e: RosterEntry) => e.characters.find((c) => c.isMain) ?? e.characters[0];

/** One person's lines: their main, then each alt. Plain text, markdown escaped, never a mention. */
function personLines(e: RosterEntry, now: Date, shared: Set<string>): string {
  const main = mainOf(e);
  if (!main) return `**${escapeMarkdown(e.displayName)}** · No character yet`;
  const icon = appEmoji(main.class.toLowerCase());
  const parts = [`${icon ? `${icon} ` : ""}**${escapeMarkdown(`${main.firstName} ${main.lastName}`)}**`, CLASS_NAME[main.class]];
  if (main.main) parts.push(main.main);
  if (main.off) parts.push(`off-spec ${main.off}`);
  if (e.type === "TRIAL") parts.push(trialWeek(e.addedAt, now));
  if (e.reviewDue) parts.push("**⚠ Review due**");
  // While alts are switched off, a roster shows mains only (alts from before stay stored).
  const alts = (featureOn("alts") ? e.characters : [main]).filter((c) => c !== main).map((alt) => `↳ ${escapeMarkdown(altLine(alt, main, { className: CLASS_NAME[alt.class], fullMain: shared.has(main.firstName) }))}`);
  const also = (e.alsoOn ?? []).map((a) => `-# ${escapeMarkdown(alsoOnLine(a))}`);
  const limit = e.limitedTo && e.limitedTo.length > 0 ? [`-# ${limitedLine(e.limitedTo.map(escapeName))}`] : [];
  return [parts.join(" · "), ...alts, ...limit, ...also].join("\n");
}

export type RosterTeam = { id: string; name: string; guildName: string; counts: Counts };

/**
 * The roster's pages: the header on each, then the groups' people, never
 * splitting a person from their alts; a group running onto the next page
 * repeats its heading with "(continued)". Each page's text stays within PAGE_TEXT_MAX.
 */
/** The lines at the top of every page: the team, the summary and the roles. */
export function rosterHeader(team: RosterTeam, entries: RosterEntry[]): string {
  const header = [`**${escapeMarkdown(team.name)}** · ${escapeMarkdown(team.guildName)}`, summaryLine(team.counts, escapeMarkdown(team.name))];
  // Roles count the team's own places; the guild's Freelancers aren't on it.
  const placed = entries.filter((e) => !e.freelancer);
  if (placed.length) header.push(rolesLine(placed.map((e) => mainOf(e)?.mainRole ?? null)));
  return header.join("\n");
}

/** Room left on a page for the footer ("Drawn <t:…:R> · Page 10 of 10"). */
const FOOTER_ROOM = 64;

/** Pick now or Decide later: Freelancers with no team to sign up for, listed last; their teams are picked on the site until slice 6. */
export const NO_TEAM_TEXT = {
  heading: (n: number) => `Freelancers with no team yet (${n})`,
  line: "They can't sign up for a team until an officer picks their teams. Pick their teams on the site's Roster page.",
} as const;

export function rosterPages(team: RosterTeam, entries: RosterEntry[], now: Date, noTeam: string[] = []): string[] {
  const header = rosterHeader(team, entries);
  // Every page sends header + body + footer; all of it counts, emoji codes included.
  const bodyMax = PAGE_TEXT_MAX - header.length - FOOTER_ROOM;
  const firstNames = entries.map((e) => mainOf(e)?.firstName).filter((n): n is string => !!n);
  const shared = new Set(firstNames.filter((n, i) => firstNames.indexOf(n) !== i));

  const pages: string[] = [];
  let page = "";
  // A person's lines follow the line above; a group's heading gets a blank line before it.
  const add = (block: string, sep: string) => {
    const joined = page ? sep : "";
    if (page.length + joined.length + block.length > bodyMax && page) return false;
    page += joined + block;
    return true;
  };
  for (const { type, heading } of GROUPS) {
    // Within Trials, review-due people first (getRoster's A to Z otherwise).
    const group = entries.filter((e) => e.type === type).sort((a, b) => Number(b.reviewDue) - Number(a.reviewDue));
    if (group.length === 0) continue;
    // Feature 3: the guild's Freelancers say what they are under their heading.
    const title = type === "FREE_LANCER" ? `**${heading} (${group.length})**\n${FREELANCERS_LINE}` : `**${heading} (${group.length})**`;
    let headingOnPage = false;
    for (const e of group) {
      const lines = personLines(e, now, shared);
      if (headingOnPage ? add(lines, "\n") : add(`${title}\n${lines}`, "\n\n")) {
        headingOnPage = true;
        continue;
      }
      pages.push(page);
      page = `${headingOnPage ? `**${heading} (continued)**` : title}\n${lines}`;
      headingOnPage = true;
    }
  }
  if (noTeam.length > 0) {
    const title = `**${NO_TEAM_TEXT.heading(noTeam.length)}**\n${NO_TEAM_TEXT.line}`;
    let headingOnPage = false;
    for (const name of noTeam) {
      const line = `- ${escapeName(name)}`;
      if (headingOnPage ? add(line, "\n") : add(`${title}\n${line}`, "\n\n")) {
        headingOnPage = true;
        continue;
      }
      pages.push(page);
      page = `${headingOnPage ? `**${NO_TEAM_TEXT.heading(noTeam.length)} (continued)**` : title}\n${line}`;
      headingOnPage = true;
    }
  }
  pages.push(page);
  return pages.map((body) => (body ? `${header}\n\n${body}` : header));
}

/** Ids carry the page shown; each button's action differs, so no two ids in a reply are the same. */
export type RosterAction = "prev" | "next" | "refresh" | "team";
export const rosterId = (action: RosterAction, teamId: string, page: number) => `${ROSTER_PREFIX}${action}:${teamId}:${page}`;

/** A page of the roster as a private Components V2 message, with Previous, Next and Refresh. */
export function rosterMessage(
  team: RosterTeam,
  entries: RosterEntry[],
  requestedPage: number,
  now: Date,
  teams: { id: string; label: string }[] = [],
  noTeam: string[] = [],
  options: { manage?: boolean } = {},
) {
  // While Freelancers are switched off, /roster shows none of them.
  if (!featureOn("freelancers")) {
    team = { ...team, counts: { ...team.counts, freelancers: 0 } };
    entries = entries.filter((e) => !e.freelancer);
    noTeam = [];
  }
  const pages = rosterPages(team, entries, now, noTeam);
  const page = Math.min(Math.max(0, Math.trunc(requestedPage) || 0), pages.length - 1);
  const stamp = Math.floor(now.getTime() / 1000);
  const footer = [`Drawn <t:${stamp}:R>`, pages.length > 1 ? `Page ${page + 1} of ${pages.length}` : null].filter(Boolean).join(" · ");
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(pages[page]!))
    .addTextDisplayComponents((t) => t.setContent(`-# ${footer}`))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(rosterId("prev", team.id, page)).setLabel(ROSTER_TEXT.previous).setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
        new ButtonBuilder().setCustomId(rosterId("next", team.id, page)).setLabel(ROSTER_TEXT.next).setStyle(ButtonStyle.Secondary).setDisabled(page >= pages.length - 1),
        new ButtonBuilder().setCustomId(rosterId("refresh", team.id, page)).setLabel(ROSTER_TEXT.refresh).setStyle(ButtonStyle.Secondary),
        // Feature 4: Add, Take off and Undo, in a private message of its own, for those who may change the roster.
        ...(options.manage ? [new ButtonBuilder().setCustomId(`rc-mg:open:${team.id}:0`).setLabel(ROSTER_TEXT.manage).setStyle(ButtonStyle.Primary)] : []),
      ),
    );
  // With several teams the person may see, a dropdown at the top switches team (each pick checks access again).
  const picker =
    teams.length > 1
      ? [
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(rosterId("team", team.id, 0))
              .setPlaceholder(ROSTER_TEXT.pickTeamPlaceholder)
              .addOptions(teams.slice(0, 25).map((t) => ({ label: t.label.slice(0, 100), value: t.id, default: t.id === team.id }))),
          ),
        ]
      : [];
  return { components: [...picker, box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS, page, pageCount: pages.length };
}

/** A plain answer in place of the roster (gone, refused), with no buttons. */
export function rosterNotice(text: string) {
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text));
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
}
