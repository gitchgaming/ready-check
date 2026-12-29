import { DateTime } from "luxon";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { featureOn } from "@ready-check/core/features.js";
import { raidsLine } from "@ready-check/core/raidInstances.js";
import { raidTime, zoneAbbrev } from "@ready-check/core/time.js";
import { schedulePostState } from "@ready-check/core/raidNights.js";
import { ATTENDANCE_REFUSALS, attendanceRefusal, myAttendance, setAttendance, setAttendanceFor, setSignUp, type AttendanceResult, type SignUpResult, type MyNight, type MyTeam } from "@ready-check/core/callOuts.js";
import { personFor } from "../lib/people.js";
import { directoryOf } from "./join.js";
import { bothHere, officerConfirmation, officerRefusalText } from "./raidleadAttendance.js";

// Piece 6: call-outs in Discord. The schedule post's Status button calls the
// presser out of Next Up, or back in; /attendance lists their coming nights
// on every team here and, with a night, does the same for that one. Every
// change answers privately with an Undo, which sets the state it names
// (never toggles), so a misclick is one press to fix. Ids:
// rc-att:status:<teamId> (the post) and rc-att:set:<nightId>:<in|out>
// (Undo). Every id is checked against this server before core runs, and
// core rechecks everything.

export const ATT_PREFIX = "rc-att:";

export const ATT_TEXT = {
  out: (when: string) => `❌ You're out for **${when}**.`,
  in: (when: string) => `✅ You're back in for **${when}**.`,
  alreadyOut: (when: string) => `You're already out for **${when}**.`,
  alreadyIn: (when: string) => `You're already in for **${when}**.`,
  covers: "-# One call-out covers every raid that night.",
  others: "-# For other nights, use /attendance.",
  undo: "Undo",
  heading: (team: string, type: "RAIDER" | "TRIAL") => `### ${team} · your attendance (${type === "RAIDER" ? "Raider" : "Trial"})`,
  summary: (inFor: number, of: number) => `You're in for ${inFor} of the next ${of} raid night${of === 1 ? "" : "s"}.`,
  noNights: "No raid nights coming up yet.",
  isIn: "✅ In",
  isOut: "❌ Out",
  cancelled: "Cancelled",
  noRaids: "No raids planned",
  how: "-# Call out with /attendance night:, or with Status on the schedule post. You're in unless you call out.",
  notOnTeam: "You're not a Raider or Trial on a team here, so there's nothing to call out of.",
  nothingNext: "There's no raid night coming up yet.",
  notHere: "That isn't in this server.",
  starting: "Ready Check is still starting up here. Try again in a minute.",
  wentWrong: "Something went wrong handling that.",
  pickOut: "call out",
  pickIn: "come back in",
  signedUp: (when: string) => `✅ You're signed up for the off-night raid on **${when}**.`,
  signUpCancelled: (when: string) => `Your sign-up for the off-night raid on **${when}** is cancelled.`,
  alreadySignedUp: (when: string) => `You're already signed up for **${when}**.`,
  notSignedUp: (when: string) => `You weren't signed up for **${when}**.`,
  optIn: "-# Off-night raids are opt-in and never count for attendance.",
  refusal: ATTENDANCE_REFUSALS,
} as const;

const signUpUndoRow = (r: SignUpResult) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${ATT_PREFIX}su:${r.nightId}:${r.signedUp ? "off" : "on"}`).setLabel(ATT_TEXT.undo).setStyle(ButtonStyle.Secondary),
  );

/** The confirmation of a sign-up change, with the night as a timestamp. */
export function signUpConfirmation(r: SignUpResult): string {
  const when = raidTime(r.startsAt);
  if (!r.changed) return r.signedUp ? ATT_TEXT.alreadySignedUp(when) : ATT_TEXT.notSignedUp(when);
  return `${r.signedUp ? ATT_TEXT.signedUp(when) : ATT_TEXT.signUpCancelled(when)}\n${ATT_TEXT.optIn}`;
}

const base = new SlashCommandBuilder()
  .setName("attendance")
  .setDescription("See your coming raid nights, or call out of one (or come back in), privately")
  .addStringOption((o) => o.setName("night").setDescription("A night to call out of, or come back in for").setAutocomplete(true));
// The team option shows only while several teams is on (read once at boot).
export const data = featureOn("multipleTeams")
  ? base.addStringOption((o) => o.setName("team").setDescription("Only this team (if you're on several)").setAutocomplete(true))
  : base;

const local = (at: Date, tz: string) => DateTime.fromJSDate(at).setZone(tz).setLocale("en-US");
const nightLabel = (at: Date, tz: string) => `${local(at, tz).toFormat("ccc, LLL d · h:mm a")} ${zoneAbbrev(at, tz)}`;
const clip = (s: string) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);
const expects = (n: MyNight) => !n.cancelled && n.raids.some((r) => !r.cancelled);

const undoRow = (r: AttendanceResult) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${ATT_PREFIX}set:${r.nightId}:${r.out ? "in" : "out"}`).setLabel(ATT_TEXT.undo).setStyle(ButtonStyle.Secondary),
  );

/** The confirmation of a change: the state in words, the night as a timestamp. */
export function confirmation(r: AttendanceResult): string {
  const when = raidTime(r.startsAt);
  if (!r.changed) return r.out ? ATT_TEXT.alreadyOut(when) : ATT_TEXT.alreadyIn(when);
  return r.out ? `${ATT_TEXT.out(when)}\n${ATT_TEXT.covers}` : ATT_TEXT.in(when);
}

/** A team's coming nights for the person, each with their state. */
export function attendanceText(teams: MyTeam[]): string {
  if (teams.length === 0) return ATT_TEXT.notOnTeam;
  const blocks = teams.map((t) => {
    const counted = t.nights.filter(expects);
    const lines = [ATT_TEXT.heading(t.teamName, t.type)];
    if (t.nights.length === 0) return [...lines, ATT_TEXT.noNights].join("\n");
    lines.push(ATT_TEXT.summary(counted.filter((n) => !n.out).length, counted.length));
    for (const n of t.nights.slice(0, 12)) {
      const raids = raidsLine(n.raids, " · ");
      const state = n.cancelled ? ATT_TEXT.cancelled : !expects(n) ? ATT_TEXT.noRaids : n.out ? ATT_TEXT.isOut : ATT_TEXT.isIn;
      lines.push(`- ${raidTime(n.startsAt)}${raids && !n.cancelled ? ` · ${raids}` : ""} · ${state}`);
    }
    return lines.join("\n");
  });
  const text = [...blocks, ATT_TEXT.how].join("\n");
  return text.length > 1900 ? `${text.slice(0, 1890)}\n…` : text;
}

const actorOf = async (interaction: Interaction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });

/** The night's team, only if it's in this server. */
async function nightHere(serverId: string | null, nightId: string): Promise<boolean> {
  if (!serverId || !/^[0-9a-f-]{36}$/i.test(nightId)) return false;
  const night = await prisma.raidNight.findUnique({ where: { id: nightId }, select: { team: { select: { guild: { select: { serverId: true } } } } } });
  return night?.team.guild.serverId === serverId;
}

const teamFilter = (interaction: ChatInputCommandInteraction | AutocompleteInteraction) =>
  featureOn("multipleTeams") ? ((interaction.options.get("team")?.value as string | undefined) || undefined) : undefined;

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value).toLowerCase();
  if (!interaction.guildId) return void (await interaction.respond([]));
  const person = await personFor(interaction.user);
  const teams = await myAttendance(directoryOf(interaction), { kind: "person", person }, { serverId: interaction.guildId, teamId: focused.name === "night" ? teamFilter(interaction) : undefined });
  if (focused.name === "team") {
    const choices = featureOn("multipleTeams") ? teams.map((t) => ({ name: clip(t.teamName), value: t.teamId })) : [];
    return void (await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25)));
  }
  const several = featureOn("multipleTeams") && teams.length > 1;
  const choices = teams.flatMap((t) =>
    t.nights
      // A night with nothing to miss can still be come back in for, if they were out.
      .filter((n) => expects(n) || n.out)
      .map((n) => {
        const raids = raidsLine(n.raids.filter((r) => !r.cancelled), ", ");
        const name = `${several ? `${t.teamName} · ` : ""}${nightLabel(n.startsAt, person.timezone ?? t.timezone)}${raids ? ` · ${raids}` : ""} — ${n.out ? ATT_TEXT.pickIn : ATT_TEXT.pickOut}`;
        return { name: clip(name), value: n.id, at: n.startsAt.getTime() };
      }),
  );
  choices.sort((a, b) => a.at - b.at);
  await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25).map(({ name, value }) => ({ name, value })));
}

const privately = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;

function refusalText(err: unknown): string | undefined {
  const code = attendanceRefusal(err);
  if (code) return ATT_TEXT.refusal[code];
  if (err instanceof AccessDenied) return err.rule === "cache-not-ready" ? ATT_TEXT.starting : ATT_TEXT.notOnTeam;
  return undefined;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const actor = await actorOf(interaction);
    const directory = directoryOf(interaction);
    const night = interaction.options.getString("night");
    let top = "";
    let components: ActionRowBuilder<ButtonBuilder>[] = [];
    let teamId = teamFilter(interaction);
    if (night) {
      if (!(await nightHere(interaction.guildId, night))) return void (await interaction.reply({ content: ATT_TEXT.notHere, ...privately }));
      const result = await setAttendance(directory, actor, { raidNightId: night, out: "toggle" });
      top = `${confirmation(result)}\n\n`;
      components = result.changed ? [undoRow(result)] : [];
      teamId = result.teamId;
    }
    const teams = await myAttendance(directory, actor, { serverId: interaction.guildId ?? "", teamId });
    await interaction.reply({ content: top + attendanceText(teams), components, ...privately });
  } catch (err) {
    const text = refusalText(err);
    if (!text) console.error("/attendance:", err);
    await interaction.reply({ content: text ?? ATT_TEXT.wentWrong, ...privately });
  }
}

/** The post's Status button and every Undo. */
export async function handleComponent(interaction: ButtonInteraction): Promise<void> {
  const [, action, id, state, extra, more] = interaction.customId.split(":");
  if (more !== undefined) return void (await interaction.reply({ content: ATT_TEXT.wentWrong, ...privately }));
  try {
    const actor = await actorOf(interaction);
    const directory = directoryOf(interaction);
    if (action === "status" && id && state === undefined) {
      const post = await schedulePostState(id);
      if (!post || post.serverId !== interaction.guildId) return void (await interaction.reply({ content: ATT_TEXT.notHere, ...privately }));
      if (!post.next) return void (await interaction.reply({ content: ATT_TEXT.nothingNext, ...privately }));
      if (post.next.kind === "OFF_NIGHT") {
        const result = await setSignUp(directory, actor, { raidNightId: post.next.id, on: "toggle" });
        return void (await interaction.reply({ content: signUpConfirmation(result), components: result.changed ? [signUpUndoRow(result)] : [], ...privately }));
      }
      const result = await setAttendance(directory, actor, { raidNightId: post.next.id, out: "toggle" });
      return void (await interaction.reply({ content: `${confirmation(result)}\n${ATT_TEXT.others}`, components: result.changed ? [undoRow(result)] : [], ...privately }));
    }
    if (action === "set" && id && (state === "in" || state === "out") && extra === undefined) {
      if (!(await nightHere(interaction.guildId, id))) return void (await interaction.reply({ content: ATT_TEXT.notHere, ...privately }));
      const result = await setAttendance(directory, actor, { raidNightId: id, out: state === "out" });
      return void (await interaction.update({ content: `${confirmation(result)}\n${ATT_TEXT.others}`, components: [undoRow(result)], allowedMentions: { parse: [] } }));
    }
    if (action === "su" && id && (state === "on" || state === "off") && extra === undefined) {
      if (!(await nightHere(interaction.guildId, id))) return void (await interaction.reply({ content: ATT_TEXT.notHere, ...privately }));
      const result = await setSignUp(directory, actor, { raidNightId: id, on: state === "on" });
      return void (await interaction.update({ content: signUpConfirmation(result), components: [signUpUndoRow(result)], allowedMentions: { parse: [] } }));
    }
    if (action === "of" && id && state && (extra === "in" || extra === "out")) {
      // An officer's Undo: state is the place, extra the state to set.
      if (!(await bothHere(interaction.guildId, id, state))) return void (await interaction.reply({ content: ATT_TEXT.notHere, ...privately }));
      try {
        const result = await setAttendanceFor(directory, actor, { raidNightId: id, teamMemberId: state, out: extra === "out" });
        const shown = await officerConfirmation(result, state);
        return void (await interaction.update({ content: shown.content, components: shown.components.length ? shown.components : [], allowedMentions: { parse: [] } }));
      } catch (err) {
        const text = officerRefusalText(err);
        if (!text) throw err;
        return void (await interaction.reply({ content: text, ...privately }));
      }
    }
    await interaction.reply({ content: ATT_TEXT.wentWrong, ...privately });
  } catch (err) {
    const text = refusalText(err);
    if (!text) console.error("Attendance button:", err);
    await interaction.reply({ content: text ?? ATT_TEXT.wentWrong, ...privately });
  }
}
