import { escapeName } from "../lib/escape.js";
import { createHash } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, raidersOnSiteInServer, type Actor } from "@ready-check/core/accessControl.js";
import { answerNight, attendanceRefusal, myAttendance, setAttendance, setSignUp, type MyNight, type MyTeam, type SignUpResult } from "@ready-check/core/callOuts.js";
import { RAID_ORDER, raidNames } from "@ready-check/core/raidInstances.js";
import { raidOff } from "@ready-check/core/raidState.js";
import { raidTime, zoneGenericName } from "@ready-check/core/time.js";
import { personFor } from "../lib/people.js";
import { raidsShort } from "../lib/schedulePosts.js";
import { nightLabel } from "../lib/serverTeams.js";
import { askToJoinButton, directoryOf } from "./join.js";
import { drawMyAttendance, myNights, MY_TEXT } from "./myAttendance.js";

// Call-outs in Discord (the Discord bot page's schedule-replies,
// callout-later and cmd-callout boards). The schedule post's Call out,
// I'm in and Sign up answer privately with what happened and an Undo,
// which sets the state it names (never toggles), so a misclick is one
// press to fix; pressing what you already are says so and offers the
// other. Future raids and /attendance open one dropdown of the coming raid
// nights with the ones you're out of ticked: closing it saves, and Undo
// puts every night back. Ids, all parsed strictly:
//   rc-att:out:<nightId> · rc-att:in:<nightId> · rc-att:signup:<nightId> (the post)
//   rc-att:set:<nightId>:<in|out> · rc-att:su:<nightId>:<on|off> (Undo and the other button)
//   rc-att:future:<teamId|all> (Future raids, Change) · rc-att:pick:<teamId|all>:<fp> (the dropdown)
//   rc-att:fundo:<teamId|all>:<out mask>:<in mask>:<fp> (Undo of the dropdown)
// The masks are over the listed nights in order, and fp is 6 hex of their
// ids' SHA-256, so a list that changed since can't be undone by position.
// Every id is checked against this server before core runs, and core
// rechecks everything.

export const ATT_PREFIX = "rc-att:";

export const CALLOUT_TEXT = {
  out: (when: string) => `❌ You're out for **${when}**.`,
  outMore: "-# Officers see it straight away. Changed your mind? Undo, or I'm in on the post.",
  in: (when: string) => `✅ You're back in for **${when}**.`,
  alreadyOut: (when: string) => `You're already out for **${when}**.`,
  alreadyIn: (when: string) => `You're already in for **${when}**.`,
  signedUp: (when: string, raids: string, bench = false) => `${bench ? "🟦" : "✅"} You're signed up for **${when}**${raids ? `, ${raids}` : ""}.`,
  signedUpMore: "-# Officers pick the lineup from everyone who signs up.",
  // A Freelancer on a Mandatory night.
  benchMore: "-# You're on the bench. Officers bring people in from there.",
  signUpCancelled: (when: string) => `Your sign-up for **${when}** is cancelled.`,
  alreadySignedUp: (when: string) => `You're already signed up for **${when}**.`,
  notSignedUp: (when: string) => `You weren't signed up for **${when}**.`,
  undo: "Undo",
  imIn: "I'm in",
  callOut: "Call out",
  signUp: "Sign up",
  cancelSignUp: "Cancel sign-up",
  change: "Change",
  pickTitle: "**Which nights will you miss?**",
  pickHelp: (zone: string) => `-# Tick the nights you'll miss, untick to come back. Times are in ${zone}.`,
  placeholder: "Pick the nights you'll miss",
  nowOut: (whens: string) => `❌ You're out for **${whens}**.`,
  nowIn: (whens: string) => `✅ You're back in for **${whens}**.`,
  skipped: (whens: string) => `-# ${whens} started before you saved, so call-outs were closed.`,
  nothingChanged: "Nothing changed.",
  savedMore: "-# Officers see it straight away. Changed your mind? Undo, or My attendance on the post.",
  undone: "Undone: your nights are back as they were.",
  listChanged: "Your nights changed since, so that Undo can't work. Press Change to see them now.",
  started: "This night has started, so attendance can't change here. Tell an officer if your plans changed.",
  noNights: "There are no raid nights coming up.",
  // Whichever button they pressed (Call out, I'm in, Sign up, Future raids): it names none, and
  // carries its own Ask to join button (owner, 2026-12-30).
  notOnTeam: (team: string) => `Only ${escapeName(team)}'s Raiders and Trials can mark attendance. Want in?`,
  // Anyone approved in the guild can sign up, on a team or not.
  notInGuild: (guild: string) => `Only ${escapeName(guild)}'s members can sign up. Want in?`,
  notOnAnyTeam: "Only Raiders and Trials on a team can mark attendance. Want in?",
  notHere: "That isn't in this server.",
  starting: "Ready Check is still starting up here. Try again in a minute.",
  wentWrong: "Something went wrong handling that.",
  cancelled: "That night is cancelled, so there's nothing to change.",
  and: (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`),
} as const;

// /attendance (owner, 2026-12-30; it was /callout): the same list, for going out and back in.
export const data = new SlashCommandBuilder().setName("attendance").setDescription("See your raid nights and call out, come back in or sign up");

const NO_PINGS = { parse: [] as [] };
const privately = { flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS } as const;
const v2Private = { flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2, allowedMentions: NO_PINGS } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actorOf = async (interaction: Interaction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });
const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
const btn = (id: string, label: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

/** The night's team, only if it's in this server (or, from a DM such as a moved raid's Cancel sign-up, any: core checks it's theirs). */
async function nightHere(serverId: string | null, nightId: string | undefined): Promise<{ teamId: string; teamName: string } | undefined> {
  if (!nightId || !UUID.test(nightId)) return undefined;
  const night = await prisma.raidNight.findUnique({ where: { id: nightId }, select: { teamId: true, team: { select: { name: true, guild: { select: { serverId: true } } } } } });
  if (!night) return undefined;
  return serverId === null || night.team.guild.serverId === serverId ? { teamId: night.teamId, teamName: night.team.name } : undefined;
}

/** Where to ask to join: the guild's join channel as a mention (it never pings). */
type Said = { content: string; components?: ActionRowBuilder<ButtonBuilder>[] };

/** "Only Main Raid's Raiders and Trials can mark attendance. Want in?" with Ask to join for the team's guild (else this server's first). */
async function notOnTeamReply(serverId: string | null, team?: { teamId: string; teamName: string }, signUp = false): Promise<Said> {
  const found = team ? await prisma.team.findUnique({ where: { id: team.teamId }, select: { guild: { select: { id: true, name: true } } } }) : null;
  const guildId = team
    ? found?.guild.id
    : serverId
      ? (await prisma.guild.findFirst({ where: { serverId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } }))?.id
      : undefined;
  const content = team ? (signUp && found ? CALLOUT_TEXT.notInGuild(found.guild.name) : CALLOUT_TEXT.notOnTeam(team.teamName)) : CALLOUT_TEXT.notOnAnyTeam;
  return guildId ? { content, components: [row(askToJoinButton(guildId))] } : { content };
}

async function refusalText(err: unknown, serverId: string | null, team?: { teamId: string; teamName: string }, signUp = false): Promise<Said | undefined> {
  const code = attendanceRefusal(err);
  if (code === "started") return { content: CALLOUT_TEXT.started };
  if (code === "not_on_team") return notOnTeamReply(serverId, team, signUp);
  if (code) {
    const { ATTENDANCE_REFUSALS } = await import("@ready-check/core/callOuts.js");
    return { content: ATTENDANCE_REFUSALS[code] };
  }
  if (err instanceof AccessDenied) return err.rule === "cache-not-ready" ? { content: CALLOUT_TEXT.starting } : notOnTeamReply(serverId, team, signUp);
  return undefined;
}

// ---------------------------------------------------------------- one night: Call out, I'm in, Sign up

/** A call-out's answer: what happened, and the one button that sets it back (or the other way). */
function attendanceAnswer(r: { nightId: string; startsAt: Date; out: boolean; changed: boolean }) {
  const when = raidTime(r.startsAt);
  if (!r.changed)
    return r.out
      ? { content: CALLOUT_TEXT.alreadyOut(when), components: [row(btn(`${ATT_PREFIX}set:${r.nightId}:in`, CALLOUT_TEXT.imIn))] }
      : { content: CALLOUT_TEXT.alreadyIn(when), components: [row(btn(`${ATT_PREFIX}set:${r.nightId}:out`, CALLOUT_TEXT.callOut))] };
  const undo = row(btn(`${ATT_PREFIX}set:${r.nightId}:${r.out ? "in" : "out"}`, CALLOUT_TEXT.undo));
  return r.out ? { content: `${CALLOUT_TEXT.out(when)}\n${CALLOUT_TEXT.outMore}`, components: [undo] } : { content: CALLOUT_TEXT.in(when), components: [undo] };
}

async function raidsOf(nightId: string): Promise<string> {
  const raids = await prisma.raid.findMany({
    where: { raidNightId: nightId, removedAt: null },
    orderBy: RAID_ORDER,
    include: { night: true },
  });
  return raidNames(raids.filter((r) => !raidOff(r, r.night))).map((r) => escapeName(r.name)).join(" · ");
}

async function signUpAnswer(r: SignUpResult) {
  const when = raidTime(r.startsAt);
  if (!r.changed)
    return r.signedUp
      ? { content: CALLOUT_TEXT.alreadySignedUp(when), components: [row(btn(`${ATT_PREFIX}su:${r.nightId}:off`, CALLOUT_TEXT.cancelSignUp))] }
      : { content: CALLOUT_TEXT.notSignedUp(when), components: [row(btn(`${ATT_PREFIX}su:${r.nightId}:on`, CALLOUT_TEXT.signUp))] };
  const undo = row(btn(`${ATT_PREFIX}su:${r.nightId}:${r.signedUp ? "off" : "on"}`, CALLOUT_TEXT.undo));
  return r.signedUp
    ? { content: `${CALLOUT_TEXT.signedUp(when, await raidsOf(r.nightId), r.bench)}\n${r.bench ? CALLOUT_TEXT.benchMore : CALLOUT_TEXT.signedUpMore}`, components: [undo] }
    : { content: CALLOUT_TEXT.signUpCancelled(when), components: [undo] };
}

// ---------------------------------------------------------------- My attendance (and /attendance)

/** Someone with no place to call out of: why, with Ask to join and How it works. */
async function notOnTeamMine(serverId: string | null, scope: string): Promise<Said> {
  const team = scope === "all" ? null : await prisma.team.findUnique({ where: { id: scope }, select: { id: true, name: true, guildId: true } });
  const guildId = team?.guildId ?? (serverId ? (await prisma.guild.findFirst({ where: { serverId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } }))?.id : undefined);
  const buttons = [...(guildId ? [askToJoinButton(guildId)] : []), btn("rc-help:post", MY_TEXT.howItWorks)];
  return { content: team ? MY_TEXT.notOnTeam(team.name) : MY_TEXT.notOnAnyTeam, components: [row(...buttons)] };
}

/** The private My attendance message, or the words for why there's none. */
async function myReply(interaction: Interaction, scope: string, said?: string) {
  const teams = await teamsFor(interaction, scope);
  if (teams.length === 0) return notOnTeamMine(interaction.guildId, scope);
  return drawMyAttendance(teams, scope, said, fingerprint, await raidersOnSiteInServer(interaction.guildId));
}

/** An update of the My attendance message must stay V2, even when it's now only words. */
const asV2 = (reply: Said | ReturnType<typeof drawMyAttendance>) => ("content" in reply ? v2Box(reply.content, reply.components?.[0] ?? row(btn("rc-help:post", MY_TEXT.howItWorks))) : reply);

/** A night's button in My attendance: sets the state it names, then redraws with what changed on top. */
async function mySet(interaction: ButtonInteraction, scope: string, nightId: string, to: "out" | "in" | "on" | "off") {
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  let said: string;
  try {
    if (to === "on" || to === "off") {
      const r = await setSignUp(directory, actor, { raidNightId: nightId, on: to === "on" });
      said = !r.changed ? MY_TEXT.nothingChanged : r.signedUp ? (r.bench ? MY_TEXT.nowOnBench : MY_TEXT.nowSignedUp)(raidTime(r.startsAt)) : MY_TEXT.nowLeft(raidTime(r.startsAt));
    } else {
      const r = await setAttendance(directory, actor, { raidNightId: nightId, out: to === "out" });
      said = !r.changed ? MY_TEXT.nothingChanged : r.out ? MY_TEXT.nowOut(raidTime(r.startsAt)) : MY_TEXT.nowIn(raidTime(r.startsAt));
    }
  } catch (err) {
    const code = attendanceRefusal(err);
    if (code === "started") {
      const night = await prisma.raidNight.findUnique({ where: { id: nightId }, select: { startsAt: true } });
      said = MY_TEXT.started(night ? raidTime(night.startsAt) : "That night");
    } else if (code && code !== "not_on_team") {
      const { ATTENDANCE_REFUSALS } = await import("@ready-check/core/callOuts.js");
      said = ATTENDANCE_REFUSALS[code];
    } else throw err;
  }
  return myReply(interaction, scope, said);
}

/** My attendance's dropdown of later nights to sign up for: on for each ticked, off for each unticked they had signed up for. */
async function myJoined(interaction: StringSelectMenuInteraction, scope: string, fp: string) {
  const { laterSignUps } = myNights(await teamsFor(interaction, scope));
  if (fingerprint(laterSignUps.map((l) => l.night.id)) !== fp) return myReply(interaction, scope, CALLOUT_TEXT.listChanged.replace(" Press Change to see them now.", ""));
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  const picked = new Set(interaction.values);
  const ons: string[] = [];
  const benched: string[] = [];
  const offs: string[] = [];
  const skipped: string[] = [];
  for (const { night, signedUp } of laterSignUps) {
    const want = picked.has(night.id);
    if (want === signedUp) continue;
    try {
      const r = await setSignUp(directory, actor, { raidNightId: night.id, on: want });
      if (r.changed) (!r.signedUp ? offs : r.bench ? benched : ons).push(raidTime(r.startsAt));
    } catch (err) {
      if (attendanceRefusal(err) === "started") skipped.push(raidTime(night.startsAt));
      else if (!attendanceRefusal(err)) throw err;
    }
  }
  const lines: string[] = [];
  if (ons.length) lines.push(MY_TEXT.nowSignedUp(CALLOUT_TEXT.and(ons)));
  if (benched.length) lines.push(MY_TEXT.nowOnBench(CALLOUT_TEXT.and(benched)));
  if (offs.length) lines.push(MY_TEXT.nowLeft(CALLOUT_TEXT.and(offs)));
  if (skipped.length) lines.push(CALLOUT_TEXT.skipped(CALLOUT_TEXT.and(skipped)));
  return myReply(interaction, scope, lines.length ? lines.join("\n") : MY_TEXT.nothingChanged);
}

/** My attendance's dropdown of later raid nights: out for each ticked, back in for each unticked they were out of. */
async function myPicked(interaction: StringSelectMenuInteraction, scope: string, fp: string) {
  const teams = await teamsFor(interaction, scope);
  const { later } = myNights(teams);
  if (fingerprint(later.map((l) => l.night.id)) !== fp) return myReply(interaction, scope, CALLOUT_TEXT.listChanged.replace(" Press Change to see them now.", ""));
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  const picked = new Set(interaction.values);
  const outs: string[] = [];
  const ins: string[] = [];
  const skipped: string[] = [];
  for (const { night } of later) {
    const want = picked.has(night.id);
    if (want === night.out) continue;
    try {
      const r = await setAttendance(directory, actor, { raidNightId: night.id, out: want });
      if (r.changed) (want ? outs : ins).push(raidTime(r.startsAt));
    } catch (err) {
      if (attendanceRefusal(err) === "started") skipped.push(raidTime(night.startsAt));
      else if (!attendanceRefusal(err)) throw err;
    }
  }
  const lines: string[] = [];
  if (outs.length) lines.push(MY_TEXT.nowOut(CALLOUT_TEXT.and(outs)));
  if (ins.length) lines.push(MY_TEXT.nowIn(CALLOUT_TEXT.and(ins)));
  if (skipped.length) lines.push(CALLOUT_TEXT.skipped(CALLOUT_TEXT.and(skipped)));
  return myReply(interaction, scope, lines.length ? lines.join("\n") : MY_TEXT.nothingChanged);
}

// ---------------------------------------------------------------- Future raids

/** The nights the dropdown lists: raid nights that expect people, or that they're out of, soonest first, at most 25. */
export function listedNights(teams: MyTeam[]): { team: MyTeam; night: MyNight }[] {
  const all = teams.filter((t) => t.type !== "FREE_LANCER").flatMap((team) => team.nights.filter((n) => (!n.cancelled && n.raids.some((r) => !r.cancelled)) || n.out).map((night) => ({ team, night })));
  all.sort((a, b) => a.night.startsAt.getTime() - b.night.startsAt.getTime() || a.night.id.localeCompare(b.night.id));
  return all.slice(0, 25);
}

export const fingerprint = (ids: string[]) => createHash("sha256").update(ids.join(",")).digest("hex").slice(0, 6);
const mask = (flags: boolean[]) => flags.reduce((m, f, i) => (f ? m | (1 << i) : m), 0).toString(16);
const unmask = (hex: string, n: number) => {
  const m = /^[0-9a-f]{1,7}$/.test(hex) ? parseInt(hex, 16) : -1;
  return m < 0 ? undefined : Array.from({ length: n }, (_, i) => (m & (1 << i)) !== 0);
};

async function teamsFor(interaction: Interaction, scope: string): Promise<MyTeam[]> {
  const actor = await actorOf(interaction);
  return myAttendance(directoryOf(interaction), actor, { serverId: interaction.guildId ?? "", ...(scope === "all" ? {} : { teamId: scope }) });
}

/** The private dropdown, or the words for why there's none. */
async function pickerReply(interaction: Interaction, scope: string): Promise<Said | { components: ContainerBuilder[] }> {
  const teams = await teamsFor(interaction, scope);
  if (teams.length === 0) {
    const team = scope === "all" ? undefined : await prisma.team.findUnique({ where: { id: scope }, select: { id: true, name: true } });
    return notOnTeamReply(interaction.guildId, team ? { teamId: team.id, teamName: team.name } : undefined);
  }
  const listed = listedNights(teams);
  if (listed.length === 0) return { content: CALLOUT_TEXT.noNights };
  const several = teams.length > 1;
  const zone = zoneGenericName(listed[0]!.team.timezone);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${ATT_PREFIX}pick:${scope}:${fingerprint(listed.map((l) => l.night.id))}`)
    .setPlaceholder(CALLOUT_TEXT.placeholder)
    .setMinValues(0)
    .setMaxValues(listed.length)
    .addOptions(
      listed.map(({ team, night }) => ({
        label: `${several ? `${team.teamName} · ` : ""}${nightLabel(night.startsAt, team.timezone)}`.slice(0, 100),
        description: raidsShort(night.raids).slice(0, 100),
        value: night.id,
        default: night.out,
      })),
    );
  const box = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${CALLOUT_TEXT.pickTitle}\n${CALLOUT_TEXT.pickHelp(zone)}`))
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  return { components: [box] };
}

/** Saves the dropdown: out for every ticked night, back in for every unticked one they were out of. */
async function savePicked(interaction: StringSelectMenuInteraction, scope: string, fp: string) {
  const teams = await teamsFor(interaction, scope);
  const listed = listedNights(teams);
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  const picked = new Set(interaction.values);
  const wentOut: boolean[] = [];
  const cameIn: boolean[] = [];
  const outs: string[] = [];
  const ins: string[] = [];
  const skipped: string[] = [];
  const sameList = fingerprint(listed.map((l) => l.night.id)) === fp;
  for (const { night } of listed) {
    const want = picked.has(night.id);
    wentOut.push(false);
    cameIn.push(false);
    if (want === night.out) continue;
    try {
      const r = await setAttendance(directory, actor, { raidNightId: night.id, out: want });
      if (!r.changed) continue;
      (want ? wentOut : cameIn)[wentOut.length - 1] = true;
      (want ? outs : ins).push(raidTime(r.startsAt));
    } catch (err) {
      if (attendanceRefusal(err) === "started") skipped.push(raidTime(night.startsAt));
      else if (!attendanceRefusal(err)) throw err;
    }
  }
  const lines: string[] = [];
  if (outs.length) lines.push(CALLOUT_TEXT.nowOut(CALLOUT_TEXT.and(outs)));
  if (ins.length) lines.push(CALLOUT_TEXT.nowIn(CALLOUT_TEXT.and(ins)));
  if (!lines.length) lines.push(CALLOUT_TEXT.nothingChanged);
  if (skipped.length) lines.push(CALLOUT_TEXT.skipped(CALLOUT_TEXT.and(skipped)));
  if (outs.length || ins.length) lines.push(CALLOUT_TEXT.savedMore);
  const buttons = [btn(`${ATT_PREFIX}future:${scope}`, CALLOUT_TEXT.change)];
  if ((outs.length || ins.length) && sameList)
    buttons.unshift(btn(`${ATT_PREFIX}fundo:${scope}:${mask(wentOut)}:${mask(cameIn)}:${fingerprint(listed.map((l) => l.night.id))}`, CALLOUT_TEXT.undo));
  return v2Box(lines.join("\n"), row(...buttons));
}

/** A V2 answer (the dropdown's message is V2, so its updates are too). */
const v2Box = (content: string, buttons: ActionRowBuilder<ButtonBuilder>) => ({
  components: [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(content)).addActionRowComponents(buttons)],
  flags: MessageFlags.IsComponentsV2 as const,
});

/** Undo of the dropdown: back in for what it called out of, out again for what it brought back. */
async function undoPicked(interaction: ButtonInteraction, scope: string, outHex: string, inHex: string, fp: string) {
  const listed = listedNights(await teamsFor(interaction, scope));
  const wentOut = unmask(outHex, listed.length);
  const cameIn = unmask(inHex, listed.length);
  const change = row(btn(`${ATT_PREFIX}future:${scope}`, CALLOUT_TEXT.change));
  if (!wentOut || !cameIn || fingerprint(listed.map((l) => l.night.id)) !== fp) return v2Box(CALLOUT_TEXT.listChanged, change);
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  const skipped: string[] = [];
  for (const [i, { night }] of listed.entries()) {
    if (!wentOut[i] && !cameIn[i]) continue;
    try {
      await setAttendance(directory, actor, { raidNightId: night.id, out: !!cameIn[i] });
    } catch (err) {
      if (attendanceRefusal(err) === "started") skipped.push(raidTime(night.startsAt));
      else if (!attendanceRefusal(err)) throw err;
    }
  }
  return v2Box([CALLOUT_TEXT.undone, ...(skipped.length ? [CALLOUT_TEXT.skipped(CALLOUT_TEXT.and(skipped))] : [])].join("\n"), change);
}

const scopeOk = (scope: string | undefined): scope is string => scope === "all" || (!!scope && UUID.test(scope));

async function scopeHere(serverId: string | null, scope: string): Promise<boolean> {
  if (scope === "all") return !!serverId;
  const team = await prisma.team.findUnique({ where: { id: scope }, select: { guild: { select: { serverId: true } } } });
  return !!serverId && team?.guild.serverId === serverId;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const reply = await myReply(interaction, "all");
    await interaction.reply("content" in reply ? { ...reply, ...privately } : { ...reply, ...v2Private });
  } catch (err) {
    const said = await refusalText(err, interaction.guildId);
    if (!said) console.error("/attendance:", err);
    await interaction.reply({ ...(said ?? { content: CALLOUT_TEXT.wentWrong }), ...privately });
  }
}

/** Every rc-att: button and the dropdown. */
export async function handleComponent(interaction: ButtonInteraction | StringSelectMenuInteraction): Promise<void> {
  const parts = interaction.customId.split(":");
  const [, action, id] = parts;
  const fail = (said: string | Said) => interaction.reply({ ...(typeof said === "string" ? { content: said } : said), ...privately });
  let team: { teamId: string; teamName: string } | undefined;
  try {
    const directory = directoryOf(interaction);
    if (interaction.isStringSelectMenu()) {
      const [, , scope, fp] = parts;
      if (action === "mpick" || action === "mjoin") {
        if (parts.length !== 4 || !scopeOk(scope) || !/^[0-9a-f]{6}$/.test(fp ?? "") || !(await scopeHere(interaction.guildId, scope))) return void (await fail(CALLOUT_TEXT.notHere));
        return void (await interaction.update({ ...asV2(await (action === "mpick" ? myPicked : myJoined)(interaction, scope, fp!)), allowedMentions: NO_PINGS }));
      }
      if (action !== "pick" || parts.length !== 4 || !scopeOk(scope) || !/^[0-9a-f]{6}$/.test(fp ?? "") || !(await scopeHere(interaction.guildId, scope))) return void (await fail(CALLOUT_TEXT.notHere));
      return void (await interaction.update({ ...(await savePicked(interaction, scope, fp!)), allowedMentions: NO_PINGS }));
    }
    if ((action === "out" || action === "in" || action === "signup") && parts.length === 3) {
      team = await nightHere(interaction.guildId, id);
      if (!team) return void (await fail(CALLOUT_TEXT.notHere));
      const actor = await actorOf(interaction);
      if (action === "signup") return void (await interaction.reply({ ...(await signUpAnswer(await setSignUp(directory, actor, { raidNightId: id, on: true }))), ...privately }));
      // Call out and I'm in go by who presses: a call-out for the team's own, a sign-up for a Freelancer.
      const answer = await answerNight(directory, actor, { raidNightId: id, coming: action === "in" });
      return void (await interaction.reply({ ...(answer.kind === "signup" ? await signUpAnswer(answer.result) : attendanceAnswer(answer.result)), ...privately }));
    }
    if (action === "set" && parts.length === 4 && (parts[3] === "in" || parts[3] === "out")) {
      team = await nightHere(interaction.guildId, id);
      if (!team) return void (await fail(CALLOUT_TEXT.notHere));
      const result = await setAttendance(directory, await actorOf(interaction), { raidNightId: id, out: parts[3] === "out" });
      return void (await interaction.update({ ...attendanceAnswer({ ...result, changed: true }), allowedMentions: NO_PINGS }));
    }
    if (action === "su" && parts.length === 4 && (parts[3] === "on" || parts[3] === "off")) {
      team = await nightHere(interaction.guildId, id);
      if (!team) return void (await fail(CALLOUT_TEXT.notHere));
      const result = await setSignUp(directory, await actorOf(interaction), { raidNightId: id, on: parts[3] === "on" });
      return void (await interaction.update({ ...(await signUpAnswer({ ...result, changed: true })), allowedMentions: NO_PINGS }));
    }
    if (action === "my" && parts.length === 3 && scopeOk(id)) {
      if (!(await scopeHere(interaction.guildId, id))) return void (await fail(CALLOUT_TEXT.notHere));
      const reply = await myReply(interaction, id);
      return void (await interaction.reply("content" in reply ? { ...reply, ...privately } : { ...reply, ...v2Private }));
    }
    if (action === "mset" && parts.length === 5 && scopeOk(id) && ["out", "in", "on", "off"].includes(parts[4]!)) {
      const [, , , nightId, to] = parts;
      if (!(await scopeHere(interaction.guildId, id)) || !(await nightHere(interaction.guildId, nightId))) return void (await fail(CALLOUT_TEXT.notHere));
      const reply = await mySet(interaction, id, nightId!, to as "out" | "in" | "on" | "off");
      return void (await interaction.update({ ...asV2(reply), allowedMentions: NO_PINGS }));
    }
    if (action === "future" && parts.length === 3 && scopeOk(id)) {
      if (!(await scopeHere(interaction.guildId, id))) return void (await fail(CALLOUT_TEXT.notHere));
      // From the post and from Change alike, a new private message.
      const reply = await pickerReply(interaction, id);
      return void (await interaction.reply("content" in reply ? { ...reply, ...privately } : { ...reply, ...v2Private }));
    }
    if (action === "fundo" && parts.length === 6 && scopeOk(id) && /^[0-9a-f]{6}$/.test(parts[5]!)) {
      if (!(await scopeHere(interaction.guildId, id))) return void (await fail(CALLOUT_TEXT.notHere));
      return void (await interaction.update({ ...(await undoPicked(interaction, id, parts[3]!, parts[4]!, parts[5]!)), allowedMentions: NO_PINGS }));
    }
    await fail(CALLOUT_TEXT.wentWrong);
  } catch (err) {
    const said = await refusalText(err, interaction.guildId, team?.teamName ? team : undefined, ["signup", "su", "out", "in"].includes(action ?? ""));
    if (!said) console.error("Call-out button:", err);
    await fail(said ?? CALLOUT_TEXT.wentWrong);
  }
}
