import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, StringSelectMenuBuilder } from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import type { WaitingRequest } from "@ready-check/core/joins.js";
import { CLASS_NAME, PAGE_TEXT_MAX } from "./rosterView.js";
import { listNames } from "./words.js";
import { REQ_PREFIX, escapeName, escapeNote } from "./joinPosts.js";

// E6.4: /raidlead requests' reply, drawn from listJoinRequests' answer
// (pure: requests in, a page out). The words are the site's requests page's
// (client/src/requests and text.ts), which a test checks for the same inputs.

export const REQ_LIST_PREFIX = "rc-reqlist:";
/** At most this many requests a page, so the fullest page stays at 37 of Discord's 40 components. */
export const REQUESTS_PER_PAGE = 7;
const NOTE_LINES = 5;
const LABEL_MAX = 80;
const NO_PINGS = { parse: [] as never[] };

export const REQ_LIST_TEXT = {
  officersOnly: "Only officers and guild leaders can decide join requests.",
  starting: "Ready Check is starting up. Try again in a minute.",
  noGuild: "This server has no guild on Ready Check yet.",
  guildGone: "This guild no longer exists.",
  /** The site's text.requests.count. */
  count: (n: number) => (n === 0 ? "Nobody is waiting to join." : `${n} waiting to join`),
  noOfficerChannel: "No officer channel is set, so requests aren't posted in Discord. A guild leader can set one on the site's Setup page.",
  testRaider: "Test raider",
  who: (displayName: string, username: string | null) => (username ? `${displayName} · @${username}` : displayName),
  wants: { EVERY_RAID: "Wants to join as Raider", WHEN_FREE: "Wants to join as Freelancer" } as const,
  mainMark: " (main)",
  openPost: "Open the post in Discord",
  restOnSite: "The rest is on the site's Requests page.",
  wentWrong: "Something went wrong handling that.",
  approve: (first: string) => `Approve ${first}`,
  decline: (first: string) => `Decline ${first}`,
  ownRequest: "Another officer has to decide your request.",
  place: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
  /** The site's text.requests.approved, with a Discord timestamp for the review date; limit is a Freelancer's chosen teams, null for any. */
  approved: (name: string, place: string, team: string | null, review: string | null, ghost: boolean, limit: string[] | null = null) =>
    `${name} approved as ${place}${
      place === "Freelancer" ? (limit && limit.length === 0 ? ". Teams to be decided." : ` for ${limit ? `${listNames(limit)} only` : "any team"}.`) : team ? ` on ${team}${review ? `, review ${review}` : ""}.` : ". Team to be decided."
    }${ghost ? "" : " We'll let them know."}`,
  declined: (name: string, now: boolean, ghost: boolean) =>
    `${name} declined.${now ? " They can ask again straight away." : ""}${ghost ? "" : " We'll let them know."}`,
  pickGuild: "Pick a guild",
  previous: "Previous",
  next: "Next",
  refresh: "Refresh",
} as const;

export type ListAction = "prev" | "next" | "refresh" | "guild";
export const listId = (action: ListAction, guildId: string, page: number) => `${REQ_LIST_PREFIX}${action}:${guildId}:${page}`;
/** Approve and Decline from the list: E4's ids, marked so the form redraws this list's page. */
export const listReqId = (action: "approve" | "decline", r: { memberId: string; requestedAtMs: number }, page: number) =>
  `${REQ_PREFIX}${action}:${r.memberId}:${r.requestedAtMs}:list:${page}`;

/** One request as the list draws it: core's, with names from the member cache. */
export type ListRequest = WaitingRequest & { member: { displayName: string; username: string } | null };
export type ListGuild = { id: string; name: string; officerChannelSet: boolean };

const ts = (ms: number, style: string) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const fullName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`;
const specs = (c: { main: string | null; off: string | null }) => [c.main, c.off ? `off-spec ${c.off}` : null].filter(Boolean).join(" · ");
const className = (c: string) => CLASS_NAME[c as keyof typeof CLASS_NAME] ?? c;
const label = (s: string) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s);

/** The note, escaped so nothing formats, at most 5 lines as a quote; with no post to hold the rest, it points to the site. */
function noteBlock(note: string, hasPost: boolean): string {
  const lines = note.split("\n");
  const shown = lines.slice(0, NOTE_LINES).map((l) => `> ${escapeNote(l)}`);
  if (lines.length > NOTE_LINES) {
    shown.push("> …");
    if (!hasPost) shown.push(`-# ${REQ_LIST_TEXT.restOnSite}`);
  }
  return shown.join("\n");
}

/** One request's text: the heading, who, when, what they want, characters, note and post link. Every name escaped. */
export function requestText(r: ListRequest): string {
  const [main] = r.characters;
  const heading = main ? `**${escapeName(fullName(main))}** · ${className(main.class)}` : `**${escapeName(r.displayName)}**`;
  const who = r.isTest ? REQ_LIST_TEXT.testRaider : REQ_LIST_TEXT.who(escapeName(r.member?.displayName ?? r.displayName), r.member ? escapeName(r.member.username) : null);
  const lines = [heading, `-# ${who}`, `Asked ${ts(r.requestedAtMs, "R")} · ${ts(r.requestedAtMs, "f")}`, ...(featureOn("freelancers") ? [REQ_LIST_TEXT.wants[r.commitment]] : [])];
  if (r.characters.length > 1) {
    r.characters.forEach((c, i) => lines.push(`${escapeName(fullName(c))}${i === 0 ? REQ_LIST_TEXT.mainMark : ""} · ${[className(c.class), specs(c)].filter(Boolean).join(" · ")}`));
  } else if (main && specs(main)) {
    // One character: the heading names it and its class, so only its specs.
    lines.push(specs(main));
  }
  if (r.note) lines.push(noteBlock(r.note, r.post !== null));
  if (r.post) lines.push(`[${REQ_LIST_TEXT.openPost}](https://discord.com/channels/${r.post.serverId}/${r.post.channelId}/${r.post.messageId})`);
  if (!r.mayDecide) lines.push(REQ_LIST_TEXT.ownRequest);
  return lines.join("\n");
}

/** Room for the header (result line, count, no-channel line) and the footer. */
const FRAME_ROOM = 700;

/** The requests split into pages: at most 7 each and within the page's text, never splitting a request. */
export function requestPages(requests: ListRequest[]): ListRequest[][] {
  const pages: ListRequest[][] = [];
  let page: ListRequest[] = [];
  let length = 0;
  for (const r of requests) {
    const size = requestText(r).length + 1;
    if (page.length && (page.length >= REQUESTS_PER_PAGE || length + size > PAGE_TEXT_MAX - FRAME_ROOM)) {
      pages.push(page);
      page = [];
      length = 0;
    }
    page.push(r);
    length += size;
  }
  pages.push(page);
  return pages;
}

/**
 * A page of the list as a private Components V2 message. The result line
 * (after a decision from this list) shows on this draw only. With several
 * guilds the person may decide in, a dropdown at the top switches guild.
 */
export function requestsMessage(guild: ListGuild, requests: ListRequest[], requestedPage: number, now: Date, options: { result?: string; guilds?: { id: string; name: string }[] } = {}) {
  const pages = requestPages(requests);
  const page = Math.min(Math.max(0, Math.trunc(requestedPage) || 0), pages.length - 1);
  const header = [options.result, `**${REQ_LIST_TEXT.count(requests.length)}** · ${escapeName(guild.name)}`, guild.officerChannelSet ? null : `-# ${REQ_LIST_TEXT.noOfficerChannel}`]
    .filter(Boolean)
    .join("\n");
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(header));
  for (const r of pages[page]!) {
    box.addTextDisplayComponents((t) => t.setContent(requestText(r)));
    if (!r.mayDecide) continue;
    const first = r.characters[0]?.firstName ?? r.displayName;
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(listReqId("approve", r, page)).setLabel(label(REQ_LIST_TEXT.approve(first))).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(listReqId("decline", r, page)).setLabel(label(REQ_LIST_TEXT.decline(first))).setStyle(ButtonStyle.Secondary),
      ),
    );
  }
  const stamp = Math.floor(now.getTime() / 1000);
  const footer = [`Drawn <t:${stamp}:R>`, pages.length > 1 ? `Page ${page + 1} of ${pages.length}` : null].filter(Boolean).join(" · ");
  box.addTextDisplayComponents((t) => t.setContent(`-# ${footer}`)).addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(listId("prev", guild.id, page)).setLabel(REQ_LIST_TEXT.previous).setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId(listId("next", guild.id, page)).setLabel(REQ_LIST_TEXT.next).setStyle(ButtonStyle.Secondary).setDisabled(page >= pages.length - 1),
      new ButtonBuilder().setCustomId(listId("refresh", guild.id, page)).setLabel(REQ_LIST_TEXT.refresh).setStyle(ButtonStyle.Secondary),
    ),
  );
  const guilds = options.guilds ?? [];
  const picker =
    guilds.length > 1
      ? [
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(listId("guild", guild.id, 0))
              .setPlaceholder(REQ_LIST_TEXT.pickGuild)
              .addOptions(guilds.slice(0, 25).map((g) => ({ label: g.name.slice(0, 100), value: g.id, default: g.id === guild.id }))),
          ),
        ]
      : [];
  return { components: [...picker, box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS, page, pageCount: pages.length };
}

/** A plain answer in place of the list (refused, gone), with no buttons. */
export function requestsNotice(text: string) {
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text));
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
}
