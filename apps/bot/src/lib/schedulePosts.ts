import { escapeName } from "./escape.js";
import { DateTime } from "luxon";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  type Client,
} from "discord.js";
import { onChange } from "@ready-check/core/changes.js";
import { appEmoji } from "@ready-check/core/emojis.js";
import { countedPlaces, freelancerPeople, type NightFreelancer, type RosterPerson } from "@ready-check/core/nightRoster.js";
import type { SpecRole } from "@ready-check/core/generated/prisma/client.js";
import { FULL_RAID, instanceName, raidNames } from "@ready-check/core/raidInstances.js";
import { discordTime, raidTime } from "@ready-check/core/time.js";
import { frontPage } from "../commands/site.js";
import { forgetSchedulePost, postedTeams, removedTeamPost } from "@ready-check/core/raidNights.js";
import { nightExpectsPeople, schedulePostState, type PostNight, type PostRaid, type SchedulePostState } from "@ready-check/core/schedulePost.js";

// Each team's schedule post (its channel is chosen on the site): Next up
// with the attendance bar, its raids and who called out, Coming up's raid nights,
// the next Optional nights, and My attendance. It names people only by
// their roster main (never a Discord name or mention), so a ghost shows
// like anyone and a forgotten person not at all. Redraws are batched per
// team: a burst of changes waits REDRAW_MS and makes one edit, and an edit
// that wouldn't change the post is skipped. Every change in the team's
// guild and a timer (so Next up moves on once a night ends) redraw it.

export const REDRAW_MS = 2000;
/** How often every post is redrawn anyway, so Next Up moves on as nights pass. Unchanged posts aren't edited. */
export const TICK_MS = 10 * 60 * 1000;

/** Every function here that takes a team's name escapes it (escapeName), so a name never formats or makes a link. */
export const POST_TEXT = {
  nextUpLabel: (team: string) => `-# **${escapeName(team).toUpperCase()} · NEXT UP**`,
  nothing: (team: string) => `-# **${escapeName(team).toUpperCase()} · NEXT UP**\nNo raid nights coming up yet. Officers add them on the website.`,
  noRaids: "No raids planned",
  cancelled: "Cancelled",
  movedFrom: (weekday: string) => `Moved from ${weekday}`,
  /** Who's in out of the night's spots, or how many signed up. */
  count: (inn: number, spots: number) => `👥 **${inn}/${spots}**`,
  lastBeforeReset: "last before reset",
  optional: "**Optional**",
  /** A raid moved here from an earlier night this lockout. */
  moved: (label: string) => `↪ ${label}`,
  raidMovedFrom: (weekday: string) => `moved from ${weekday}`,
  /** One with bosses down (owner, 2026-12-31). */
  raidContdFrom: (weekday: string) => `cont'd from ${weekday}`,
  bosses: (down: number, of: number) => `${down}/${of} boss${of === 1 ? "" : "es"}`,
  thisLockout: (names: string[]) => `**This lockout:** ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}` : names[0]!} cleared.`,
  thisLockoutCount: (n: number) => `**This lockout:** ${n} other raids cleared.`,
  calledOutCount: (n: number) => `${n} called out`,
  nobody: "Nobody on the team yet.",
  roles: (roles: string[]) => roles.join("   "),
  role: { TANK: "Tanks", HEALER: "Healers", DAMAGE: "Damage" },
  calledOutLabel: (n: number) => `-# **CALLED OUT · ${n}**`,
  /** Freelancers who signed up and haven't been brought in. */
  bench: (n: number, names: string[]) => `**+${n} on the bench**${names.length ? `: ${names.join(", ")}` : ""}`,
  andMore: (n: number) => `and ${n} more`,
  started: (optional: boolean) => `-# This night has started. ${optional ? "Sign-ups" : "Call-outs"} are closed.`,
  comingUp: "-# **COMING UP**",
  ends: (at: string) => `Ends ${at}`,
  offNights: "-# **OPTIONAL**",
  further: "**Your nights, with your status**\nCall out, come back in or sign up, just for you.",
  footer: (team: string, optional = false) => `-# Everyone on ${escapeName(team)} is in ${optional ? "on Mandatory nights " : ""}unless they call out. Times show in your own timezone.`,
  callOut: "Call out",
  imIn: "I'm in",
  signUp: "Sign up",
  future: "Future raids",
  myAttendance: "My attendance",
  openNight: "Open the night",
  howItWorks: "How it works",
  openSite: "Open the site",
  removed: (team: string) => `## ${escapeName(team)}: raid schedule\nThis team was removed, so this schedule no longer updates.`,
} as const;

/** Next up names the raids cleared this lockout up to here, then only counts them. */
const CLEARED_NAMED = 3;

/** The Called out list stops here and says how many more. */
export const CALLED_OUT_SHOWN = 25;
/** Each role of an Optional night's sign-ups stops here and says how many more. */
export const SIGNED_UP_SHOWN = 20;

/** The bench's names stop here and say how many more. */
export const BENCH_SHOWN = 5;

const CLASS_ICON = (c: string | null) => (c ? appEmoji(c.toLowerCase()) : "");
// Every role has its mark, damage too (owner, 2026-12-30: "add the sword on damage dealers for continuity").
const ROLE_MARK = { TANK: "mark_tank", HEALER: "mark_healer", DAMAGE: "mark_dps" } as const;

const untitled = <R extends { title: string | null }>(raids: R[], titles: boolean): R[] => (titles ? raids : raids.map((r) => ({ ...r, title: null })));
const labelOf = (r: PostRaid) => {
  const label = escapeName(raidNames([r])[0]!.label);
  return r.cancelled ? `~~${label}~~` : label;
};

/** A raid that came from another night, or has bosses down: it says so on a line of its own. */
const underWay = (r: PostRaid) => !r.cancelled && (r.movedFrom !== null || r.down !== null);

/** "↪ Hyjal Summit 2 (20) · cont'd from Wed · 12/13 bosses". */
function raidLine(r: PostRaid, tz: string): string {
  const more = [r.movedFrom && (r.down ? POST_TEXT.raidContdFrom : POST_TEXT.raidMovedFrom)(weekday(r.movedFrom, tz)), r.down !== null && r.bosses !== null && POST_TEXT.bosses(r.down, r.bosses)].filter(Boolean).join(" · ");
  const label = r.movedFrom ? POST_TEXT.moved(labelOf(r)) : labelOf(r);
  return more ? `${label} · ${more}` : label;
}

/** Next up's raids: on one line, or a line each once one is under way, with a run of the same raid as "Barrow Deeps 1 – 4 (10)". */
function raidsFull(raids: PostRaid[], tz: string): { inline?: string; lines: string[] } {
  if (raids.length === 0) return { inline: POST_TEXT.noRaids, lines: [] };
  if (!raids.some(underWay)) return { inline: raids.map(labelOf).join(" · "), lines: [] };
  const lines: string[] = [];
  for (let i = 0; i < raids.length; i++) {
    const r = raids[i]!;
    let end = i;
    const plain = (x: PostRaid | undefined, n: number) => x !== undefined && !x.cancelled && !underWay(x) && !x.title && x.instance === r.instance && x.number === n;
    if (r.number !== null) while (plain(r, r.number) && plain(raids[end + 1], r.number + end - i + 1)) end++;
    lines.push(end > i ? `${instanceName(r.instance)} ${r.number} – ${raids[end]!.number} (${r.size})` : raidLine(r, tz));
    i = end;
  }
  return { lines };
}

/** A night's raids, short: "Onyxia's Lair (40) · Hyjal Summit (20) ×2" (titles stay as they are, unescaped: escape it for message text). */
export function raidsShort(raids: Pick<PostRaid, "instance" | "size" | "title" | "cancelled">[], titles = true): string {
  const live = raids.filter((r) => !r.cancelled);
  if (live.length === 0) return POST_TEXT.noRaids;
  const groups: { name: string; n: number }[] = [];
  for (const r of live) {
    const name = `${(titles ? r.title : null) ?? instanceName(r.instance)} (${r.size})`;
    const last = groups.find((g) => g.name === name);
    if (last) last.n++;
    else groups.push({ name, n: 1 });
  }
  return groups.map((g) => (g.n > 1 ? `${g.name} ×${g.n}` : g.name)).join(" · ");
}

const weekday = (at: Date, tz: string) => DateTime.fromJSDate(at).setZone(tz).setLocale("en-US").toFormat("ccc");

/**
 * The ten-square bar, out of the night's spots: green for in, full only once
 * every spot is filled, then yellow for called out, and the rest empty. Any
 * in or out shows at least one square while there's room.
 */
export function bar(inn: number, out: number, spots: number, icons = true): string {
  if (inn + out === 0 || spots === 0) return "";
  const squares = (n: number) => (n === 0 ? 0 : Math.max(1, Math.floor((n / spots) * 10)));
  const green = Math.min(10, squares(inn));
  const yellow = Math.min(10 - green, squares(out));
  const square = (name: string, plain: string, n: number) => (icons ? appEmoji(name, plain) : plain).repeat(n);
  return square("seg_green", "🟩", green) + square("seg_yellow", "🟨", yellow) + square("seg_empty", "⬛", 10 - green - yellow);
}

/** A row's own key: a place, or a Freelancer's membership. */
const keyOf = (p: RosterPerson | NightFreelancer) => ("memberId" in p ? p.memberId : p.teamMemberId);

/** Each person by first name, or full name when someone else on the night shares it. */
function shortNames(people: (RosterPerson | NightFreelancer)[]): Map<string, string> {
  const firsts = new Map<string, number>();
  for (const p of people) if (p.name) firsts.set(p.name.split(" ")[0]!, (firsts.get(p.name.split(" ")[0]!) ?? 0) + 1);
  return new Map(people.map((p) => [keyOf(p), !p.name ? "?" : (firsts.get(p.name.split(" ")[0]!) ?? 0) > 1 ? p.name : p.name.split(" ")[0]!]));
}

/**
 * Who called out, one line per class (the approved board, owner 2026-12-30):
 * the class icon once, then that class's names A to Z, each with its role
 * mark. Classes A to Z; past `fit.calledOut` names, "and N more".
 */
export function calledOutText(people: RosterPerson[], outIds: string[], fit: Pick<Fit, "marks" | "classes" | "calledOut"> = FULL): string {
  const names = shortNames(people);
  const out = people
    .filter((p) => outIds.includes(p.teamMemberId))
    .sort((a, b) => (a.wowClass ?? "~").localeCompare(b.wowClass ?? "~") || (names.get(a.teamMemberId) ?? "").localeCompare(names.get(b.teamMemberId) ?? "") || a.teamMemberId.localeCompare(b.teamMemberId));
  const shown = out.slice(0, fit.calledOut);
  const lines: string[] = [];
  for (const cls of [...new Set(shown.map((p) => p.wowClass ?? ""))]) {
    const icon = fit.classes ? CLASS_ICON(cls || null) : "";
    const list = shown
      .filter((p) => (p.wowClass ?? "") === cls)
      .map((p) => {
        const marked = fit.marks ? appEmoji(ROLE_MARK[p.role]) : "";
        return `${escapeName(names.get(p.teamMemberId) ?? "?")}${marked ? ` ${marked}` : ""}`;
      });
    lines.push(`${icon ? `${icon} ` : ""}${list.join(", ")}`);
  }
  const more = out.length - shown.length;
  return [POST_TEXT.calledOutLabel(out.length), lines.join("\n") + (more > 0 ? `\n${POST_TEXT.andMore(more)}` : "")].join("\n");
}

/** "+3 on the bench: Brakka, Bjorna, Ivra", A to Z, the first few named. */
function benchText(people: RosterPerson[], guests: NightFreelancer[], bench: NightFreelancer[], shown: number): string {
  const names = shortNames([...people, ...guests]);
  const sorted = bench.map((p) => names.get(p.memberId) ?? "?").sort((a, b) => a.localeCompare(b));
  const list = sorted.slice(0, shown).map(escapeName);
  return POST_TEXT.bench(bench.length, list.length && sorted.length > shown ? [...list, POST_TEXT.andMore(sorted.length - shown)] : list);
}

/** Someone signed up, by the name the post shows (shortNames). */
export interface SignedUp {
  key: string;
  name: string;
  role: SpecRole;
  wowClass: RosterPerson["wowClass"];
}

const ROLES = ["TANK", "HEALER", "DAMAGE"] as const;
const ROLE_ICON = { TANK: "tank", HEALER: "healer", DAMAGE: "dps" } as const;
/** "🛡 Tanks 2". */
const roleCount = (role: SpecRole, n: number) => `${appEmoji(ROLE_ICON[role])} ${POST_TEXT.role[role]} ${n}`.trim();

/** Beside an Optional night's total (owner, 2027-01-01): "Tanks 2", "Healers 3", leaving out a role with nobody. */
export const signedUpCounts = (people: Pick<SignedUp, "role">[]): string[] =>
  ROLES.flatMap((role) => {
    const n = people.filter((p) => p.role === role).length;
    return n ? [roleCount(role, n)] : [];
  });

/**
 * Who signed up for an Optional night (owner, 2026-12-31 and 2027-01-01): a line a role that has
 * anyone, starting with only its icon, then names A to Z, each after its class icon. With no
 * icons, the role's word and commas instead.
 */
export function signedUpText(people: SignedUp[], fit: Pick<Fit, "signedUp" | "classes"> = FULL): string[] {
  return ROLES.flatMap((role) => {
    const all = people.filter((p) => p.role === role).sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    if (all.length === 0) return [];
    const shown = all.slice(0, fit.signedUp).map((p) => ({ name: escapeName(p.name), icon: fit.classes ? CLASS_ICON(p.wowClass) : "" }));
    const names = shown.map((p) => (p.icon ? `${p.icon} ${p.name}` : p.name));
    if (all.length > names.length) names.push(POST_TEXT.andMore(all.length - names.length));
    return `${appEmoji(ROLE_ICON[role], `${POST_TEXT.role[role]}:`)} ${names.join(shown.every((p) => p.icon) ? "  " : ", ")}`;
  });
}

/** The post's button ids (commands/callout.ts answers them). */
export const POST_IDS = {
  out: (nightId: string) => `rc-att:out:${nightId}`,
  in: (nightId: string) => `rc-att:in:${nightId}`,
  signUp: (nightId: string) => `rc-att:signup:${nightId}`,
  future: (teamId: string) => `rc-att:future:${teamId}`,
  my: (teamId: string) => `rc-att:my:${teamId}`,
  help: "rc-help:post",
} as const;

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const button = (id: string, label: string, emoji: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji);
const link = (url: string, label: string) => new ButtonBuilder().setURL(url).setLabel(label).setStyle(ButtonStyle.Link);
const icons = {
  out: () => appEmoji("mark_out", "✖️"),
  in: () => appEmoji("mark_in", "✔️"),
  // Custom icons: Discord's own ➕ and ❔ are dark grey, lost on a grey button (owner, 2026-12-30).
  signUp: () => appEmoji("mark_signup", "➕"),
  future: () => "📅",
  help: () => appEmoji("mark_help", "❔"),
};

/** How many a night has spots for: the whole roster on a Mandatory one, its raids' sizes added up on an Optional one. */
const spots = (n: PostNight) => (n.kind === "MANDATORY" ? FULL_RAID : n.raids.reduce((sum, r) => sum + (r.cancelled ? 0 : r.size), 0));

/** One night of Coming up or Optional: the start in bold, then who's in and its raids in small grey, and a line for each raid under way. */
function nightLines(n: PostNight, tz: string, fit: Pick<Fit, "comingTitles" | "comingLines">, team = 0): string {
  if (n.cancelled) return `~~**${raidTime(n.startsAt)}**~~\n-# ${POST_TEXT.cancelled}`;
  // The count first (owner, 2026-12-30): "👥 38/40".
  const second: string[] = [];
  if (nightExpectsPeople(n) && (n.kind === "OFF_NIGHT" || team > 0)) second.push(POST_TEXT.count(n.kind === "OFF_NIGHT" ? n.signedUp : team - n.outIds.length + n.broughtIn.length, spots(n)));
  if (n.movedFrom) second.push(POST_TEXT.movedFrom(weekday(n.movedFrom, tz)));
  const raids = untitled(n.raids, fit.comingTitles);
  const own = fit.comingLines ? raids.filter(underWay) : [];
  const rest = raids.filter((r) => !own.includes(r));
  // No end time: the start is on the line above and the end on Open the night, so this fits two lines on a phone (UX).
  if (own.length === 0 || rest.some((r) => !r.cancelled)) second.push(escapeName(raidsShort(rest)));
  return [`**${raidTime(n.startsAt)}**`, second.join(" · "), ...own.map((r) => raidLine(r, tz))].filter(Boolean).join("\n-# ");
}

export interface PostPayload {
  flags: MessageFlags.IsComponentsV2;
  components: ContainerBuilder[];
  allowedMentions: { parse: [] };
}

/** Discord's limit on the text in one message's components. */
export const POST_TEXT_MAX = 4000;

/**
 * What the post can leave out to fit POST_TEXT_MAX, least missed first (the
 * bar's own squares become Discord's 🟩🟨⬛, then titles go, then icons, then
 * names, with the coming nights' raid lines between): a
 * busy night (12 titled raids) and a long Called out list with every icon
 * can run to twice that (owner, 2026-12-30). Each step keeps everything
 * the one before dropped dropped.
 */
type Fit = { comingTitles: boolean; comingLines: boolean; barIcons: boolean; nextTitles: boolean; marks: boolean; classes: boolean; calledOut: number; signedUp: number; bench: number; raidNights: number; offNights: number };
const FULL: Fit = { comingTitles: true, comingLines: true, barIcons: true, nextTitles: true, marks: true, classes: true, calledOut: CALLED_OUT_SHOWN, signedUp: SIGNED_UP_SHOWN, bench: BENCH_SHOWN, raidNights: Infinity, offNights: Infinity };
const FITS: Fit[] = [
  FULL,
  { ...FULL, barIcons: false },
  { ...FULL, barIcons: false, comingTitles: false },
  { ...FULL, comingTitles: false, barIcons: false, nextTitles: false },
  { ...FULL, comingTitles: false, barIcons: false, nextTitles: false, marks: false },
  { ...FULL, comingTitles: false, barIcons: false, nextTitles: false, marks: false, classes: false },
  { ...FULL, comingTitles: false, comingLines: false, barIcons: false, nextTitles: false, marks: false, classes: false },
  { ...FULL, comingTitles: false, comingLines: false, barIcons: false, nextTitles: false, marks: false, classes: false, calledOut: 10, signedUp: 5, bench: 0 },
  { ...FULL, comingTitles: false, comingLines: false, barIcons: false, nextTitles: false, marks: false, classes: false, calledOut: 10, signedUp: 5, bench: 0, raidNights: 2, offNights: 1 },
];

/** The text a payload holds, as Discord counts it toward POST_TEXT_MAX. */
export function postTextLength(p: PostPayload): number {
  let total = 0;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const o = node as { type?: number; content?: unknown };
    if (o.type === 10 && typeof o.content === "string") total += o.content.length;
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
  };
  walk(p.components.map((c) => c.toJSON()));
  return total;
}

/**
 * The schedule post (the Discord bot page's schedule-post board): Next up
 * with its bar and who called out, Coming up's raid nights, the next
 * Optional nights, My attendance, and the footer. `people` are who counts on
 * Next up, and `guests` the Freelancers signed up for it: those brought in
 * count as in, and the rest are on the bench. Every time a Discord timestamp; names are characters' names, never Discord's; nothing pings.
 */
export function drawSchedulePost(s: SchedulePostState, people: RosterPerson[], now = new Date(), site = frontPage(), guests: NightFreelancer[] = []): PostPayload {
  const draw = (fit: Fit) => drawFitted(s, people, now, site, fit, guests);
  for (const fit of FITS.slice(0, -1)) {
    try {
      const drawn = draw(fit);
      if (postTextLength(drawn) <= POST_TEXT_MAX) return drawn;
    } catch {
      // discord.js refuses one text over the limit by itself: too long, so the next fit. Anything else throws again below.
    }
  }
  return draw(FITS.at(-1)!);
}

function drawFitted(s: SchedulePostState, people: RosterPerson[], now: Date, site: string | null | undefined, fit: Fit, guests: NightFreelancer[]): PostPayload {
  const box = new ContainerBuilder().setAccentColor(0x5865f2);
  const n = s.next;
  if (!n) box.addTextDisplayComponents(text(POST_TEXT.nothing(s.teamName)));
  else {
    const started = n.startsAt <= now;
    const head = [POST_TEXT.nextUpLabel(s.teamName), `## ${raidTime(n.startsAt)} – ${discordTime(n.endsAt, "t")}`];
    const raids = raidsFull(untitled(n.raids, fit.nextTitles), s.timezone);
    const sub = [started ? "" : discordTime(n.startsAt, "R"), n.kind === "OFF_NIGHT" ? POST_TEXT.optional : "", s.lastBeforeReset ? POST_TEXT.lastBeforeReset : "", n.cancelled ? `**${POST_TEXT.cancelled}**` : raids.inline];
    if (n.movedFrom) sub.push(POST_TEXT.movedFrom(weekday(n.movedFrom, s.timezone)));
    head.push(sub.filter(Boolean).join(" · "));
    if (!n.cancelled) head.push(...raids.lines);
    const expects = nightExpectsPeople(n);
    let signedUp: string[] = [];
    const broughtIn = guests.filter((p) => n.broughtIn.includes(p.personId));
    const bench = guests.filter((p) => n.bench.includes(p.personId));
    if (n.kind === "OFF_NIGHT") {
      // Freelancers are listed with the team: everyone here signed up.
      const names = shortNames([...people, ...guests]);
      const up = [...people.filter((p) => n.upIds.includes(p.teamMemberId)), ...guests.filter((p) => n.upFreelancers.includes(p.personId))].map((p) => ({ key: keyOf(p), name: names.get(keyOf(p)) ?? "?", role: p.role, wowClass: p.wowClass }));
      if (expects) head.push(POST_TEXT.roles([POST_TEXT.count(n.signedUp, spots(n)), ...signedUpCounts(up)]));
      if (expects) signedUp = signedUpText(up, fit);
    } else if (expects) {
      const total = people.length + broughtIn.length;
      const out = n.outIds.length;
      if (total === 0) head.push(POST_TEXT.nobody);
      else {
        head.push(`${bar(total - out, out, spots(n), fit.barIcons)}\n${POST_TEXT.count(total - out, spots(n))} · ${POST_TEXT.calledOutCount(out)}`);
        const inn = [...people.filter((p) => !n.outIds.includes(p.teamMemberId)), ...broughtIn];
        const count = (r: SpecRole) => inn.filter((p) => p.role === r).length;
        head.push(POST_TEXT.roles(ROLES.map((role) => roleCount(role, count(role)))));
      }
      if (bench.length) head.push(benchText(people, guests, bench, fit.bench));
    }
    // The names sit between two dividers, apart from the night above and the rest below.
    const rest = signedUp.length ? [] : head;
    if (s.cleared.length) rest.push(s.cleared.length <= CLEARED_NAMED ? POST_TEXT.thisLockout(untitled(s.cleared, fit.nextTitles).map((r) => escapeName(raidNames([r])[0]!.name))) : POST_TEXT.thisLockoutCount(s.cleared.length));
    if (started) rest.push(POST_TEXT.started(n.kind === "OFF_NIGHT"));
    box.addTextDisplayComponents(text(head.join("\n")));
    if (signedUp.length) box.addSeparatorComponents(line()).addTextDisplayComponents(text(signedUp.join("\n")));
    if (signedUp.length && rest.length) box.addSeparatorComponents(line()).addTextDisplayComponents(text(rest.join("\n")));
    if (n.kind === "MANDATORY" && expects && n.outIds.length > 0) box.addSeparatorComponents(line()).addTextDisplayComponents(text(calledOutText(people, n.outIds, fit)));
    const row = new ActionRowBuilder<ButtonBuilder>();
    if (!started && !n.cancelled && expects) {
      if (n.kind === "OFF_NIGHT") row.addComponents(button(POST_IDS.signUp(n.id), POST_TEXT.signUp, icons.signUp()));
      else row.addComponents(button(POST_IDS.out(n.id), POST_TEXT.callOut, icons.out()), button(POST_IDS.in(n.id), POST_TEXT.imIn, icons.in()));
    }
    if (site && s.raidersSignIn) row.addComponents(link(`${site}night?id=${n.id}`, POST_TEXT.openNight));
    if (row.components.length) box.addActionRowComponents(row);
  }
  // Coming up is to read: each person's own buttons are in My attendance (owner, 2026-12-30).
  if (s.raidNights.length) {
    box.addSeparatorComponents(line()).addTextDisplayComponents(text(POST_TEXT.comingUp));
    for (const night of s.raidNights.slice(0, fit.raidNights)) box.addTextDisplayComponents(text(nightLines(night, s.timezone, fit, s.raiders + s.trials)));
  }
  if (s.offNights.length) {
    box.addSeparatorComponents(line()).addTextDisplayComponents(text(POST_TEXT.offNights));
    // Optional nights keep + Sign up on the post (owner, 2026-12-30); Coming up's nights don't.
    for (const night of s.offNights.slice(0, fit.offNights)) {
      if (night.cancelled || !nightExpectsPeople(night)) box.addTextDisplayComponents(text(nightLines(night, s.timezone, fit)));
      else box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(nightLines(night, s.timezone, fit))).setButtonAccessory(button(POST_IDS.signUp(night.id), POST_TEXT.signUp, icons.signUp())));
    }
  }
  box
    .addSeparatorComponents(line())
    .addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(POST_TEXT.further)).setButtonAccessory(button(POST_IDS.my(s.teamId), POST_TEXT.myAttendance, icons.future(), ButtonStyle.Primary)))
    .addSeparatorComponents(line())
    .addTextDisplayComponents(text(POST_TEXT.footer(s.teamName, n?.kind === "OFF_NIGHT")));
  const foot = new ActionRowBuilder<ButtonBuilder>().addComponents(button(POST_IDS.help, POST_TEXT.howItWorks, icons.help()));
  // The site's links only while raiders can sign in there (the coordinator, 2026-12-30): until then they'd reach a closed page.
  if (site && s.raidersSignIn) foot.addComponents(link(site, POST_TEXT.openSite));
  box.addActionRowComponents(foot);
  return { flags: MessageFlags.IsComponentsV2, components: [box], allowedMentions: { parse: [] } };
}

/** What a payload draws, to skip edits that change nothing. */
export const payloadKey = (p: PostPayload) => JSON.stringify(p.components.map((c) => c.toJSON()));

/** A team's post, drawn from core's state and who counts on its next night (as of the start, once it has started). */
export async function postFor(teamId: string): Promise<{ state: SchedulePostState; payload: PostPayload } | { state: undefined }> {
  const state = await schedulePostState(teamId);
  if (!state) return { state };
  const now = new Date();
  const people = await countedPlaces(teamId, state.guildId, state.next && state.next.startsAt <= now ? state.next.startsAt : undefined);
  const guests = state.next ? await freelancerPeople(state.guildId, [...state.next.upFreelancers, ...state.next.broughtIn, ...state.next.bench]) : [];
  return { state, payload: drawSchedulePost(state, people, now, frontPage(), guests) };
}

// ---------------------------------------------------------------- redraws, batched per team

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();
const drawn = new Map<string, string>();
/** Teams whose post the next redraw fetches even when unchanged, so one deleted by hand is noticed and posted again (the tick, QA). */
const checkDue = new Set<string>();
/** Lookups of which teams a change touches, still running (tests wait for them). */
const looking = new Set<Promise<unknown>>();
const track = <T>(p: Promise<T>): Promise<T> => {
  looking.add(p);
  void p.finally(() => looking.delete(p)).catch(() => undefined);
  return p;
};

interface Editable {
  guildId?: string;
  messages: { fetch(id: string): Promise<{ edit(p: unknown): Promise<unknown>; delete?(): Promise<unknown> }> };
}

async function redraw(client: Client, teamId: string): Promise<void> {
  const drawnNow = await postFor(teamId);
  if (!drawnNow.state) return sayRemoved(client, teamId);
  const { state, payload } = drawnNow;
  if (!state.channelId || !state.messageId) return;
  const key = `${state.messageId}:${payloadKey(payload)}`;
  const check = checkDue.delete(teamId);
  if (drawn.get(teamId) === key && !check) return;
  const channel = (await client.channels.fetch(state.channelId).catch(() => null)) as unknown as Editable | null;
  // The channel must be in the team's own guild's server, as when it was posted.
  if (!channel || !("messages" in channel) || channel.guildId !== state.serverId) return;
  const message = await channel.messages.fetch(state.messageId).catch((err: unknown) => {
    // Deleted by hand (Unknown Message): stop trying until it's posted again.
    if (err && typeof err === "object" && "code" in err && err.code === 10008) void forgetSchedulePost(teamId, state.messageId!);
    return null;
  });
  if (!message || drawn.get(teamId) === key) return;
  try {
    await message.edit(payload);
  } catch (err) {
    // A post from before the redesign can't become a Components V2 message:
    // delete it and forget it, so the sweep posts the new one.
    console.error(`Schedule post edit failed, reposting: ${err instanceof Error ? err.name : typeof err}`);
    await message.delete?.().catch(() => undefined);
    await forgetSchedulePost(teamId, state.messageId);
    drawn.delete(teamId);
    return;
  }
  drawn.set(teamId, key);
}

/** A removed team's post says so, without its button, once; then it's forgotten. */
async function sayRemoved(client: Client, teamId: string): Promise<void> {
  const gone = await removedTeamPost(teamId);
  if (!gone) return;
  const channel = (await client.channels.fetch(gone.channelId).catch(() => null)) as unknown as Editable | null;
  if (channel && "messages" in channel && channel.guildId === gone.serverId) {
    const message = await channel.messages.fetch(gone.messageId).catch(() => null);
    await message?.edit({ content: POST_TEXT.removed(gone.teamName), components: [], allowedMentions: { parse: [] } });
  }
  await forgetSchedulePost(teamId, gone.messageId);
  drawn.delete(teamId);
}

/** Queues one redraw of a team's post: changes within REDRAW_MS make one edit, one team at a time. */
export function queueRedraw(client: Client, teamId: string, delay = REDRAW_MS): void {
  if (timers.has(teamId)) return;
  timers.set(
    teamId,
    setTimeout(() => {
      timers.delete(teamId);
      const prior = running.get(teamId) ?? Promise.resolve();
      const next = prior
        .then(() => redraw(client, teamId))
        .catch((err: unknown) => console.error(`Schedule post redraw failed: ${err instanceof Error ? err.name : typeof err}`));
      running.set(teamId, next);
      void next.finally(() => {
        if (running.get(teamId) === next) running.delete(teamId);
      });
    }, delay),
  );
}

/** Waits for every queued redraw (tests): runs pending timers now. */
export async function schedulePostsIdle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 10)); // announcements run on the next tick
  while (timers.size || running.size || looking.size) {
    await Promise.all([...looking]);
    await new Promise((r) => setTimeout(r, 10));
    await Promise.all([...running.values()]);
  }
}

/** Forgets what was drawn (tests). */
export function resetSchedulePosts(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  running.clear();
  drawn.clear();
  checkDue.clear();
}

/** Remembers what a fresh post holds, so the first redraw doesn't edit it for nothing. */
export function rememberPosted(teamId: string, messageId: string, key: string): void {
  drawn.set(teamId, `${messageId}:${key}`);
}

/** Follows every change in a guild with a posted team, and redraws every post now and then. Returns a stop. */
export function startSchedulePosts(client: Client, delay = REDRAW_MS): () => void {
  const stop = onChange((event) => {
    if (event.kind !== "record" || !event.guildId) return;
    return track(postedTeams(event.guildId).then((ids) => ids.forEach((id) => queueRedraw(client, id, delay))));
  });
  const tick = () =>
    track(postedTeams()).then(
      (ids) => ids.forEach((id) => (checkDue.add(id), queueRedraw(client, id, delay))),
      (err) => console.error("Schedule post tick failed:", err),
    );
  void tick();
  const interval = setInterval(tick, TICK_MS);
  return () => {
    stop();
    clearInterval(interval);
  };
}
