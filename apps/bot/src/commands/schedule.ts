import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, authorize, type Actor } from "@ready-check/core/accessControl.js";
import { featureOn } from "@ready-check/core/features.js";
import { raidNames, raidsLine } from "@ready-check/core/raidInstances.js";
import { raidTime } from "@ready-check/core/time.js";
import { nightExpectsPeople, type PostNight } from "@ready-check/core/raidNights.js";
import { NightNotFound, nightRoster, viewSchedule, type NightRoster, type RosterPerson } from "@ready-check/core/nightRoster.js";
import { personFor } from "../lib/people.js";
import { CLASS_NAME } from "../lib/rosterView.js";
import { directoryOf } from "./join.js";
import { nightLabel, serverTeams, type ServerTeam } from "../lib/serverTeams.js";

// Piece 6: /schedule, privately: a team's coming nights with their raids,
// how many are in, and the viewer's own status; with a night, that night's
// roster (who's in by role and class, who called out, by roster main's
// name). For the team's own people and officers (night.view), never the
// whole server: someone not on a team here is told so.

export const SCHEDULE_TEXT = {
  heading: (team: string) => `### ${team} · schedule`,
  rosterHeading: (team: string, when: string) => `### ${team} · ${when}`,
  noNights: "No raid nights coming up yet.",
  noRaids: "No raids planned",
  cancelled: "Cancelled",
  you: (out: boolean) => (out ? "you: ❌ Out" : "you: ✅ In"),
  count: (inN: number, out: number) => `${inN} in${out ? `, ${out} out` : ""}`,
  seeRoster: "-# See a night's roster with /schedule night:. Call out with /attendance.",
  summary: (n: number, roles: string, spots: number | null = null) => `**${spots !== null && n > spots ? `${n} available for ${spots} spots` : `${n} in`}**${roles ? `: ${roles}` : ""}`,
  roles: { TANK: ["Tank", "Tanks"], HEALER: ["Healer", "Healers"], DAMAGE: ["Damage", "Damage"] } as const,
  calledOut: (n: number) => `**Called out (${n})**`,
  noCharacter: "No character on the team",
  trial: "Trial",
  nobodyIn: "Nobody is in yet.",
  notOnTeam: "You're not on a team here, so there's no schedule to show. Officers see every team's.",
  pickTeam: "This server has more than one team. Pick one with the team option.",
  noTeam: "This server has no team on Ready Check yet.",
  notHere: "That isn't in this server.",
  gone: "That raid night doesn't exist any more.",
  starting: "Ready Check is still starting up here. Try again in a minute.",
  wentWrong: "Something went wrong handling that.",
} as const;

const base = new SlashCommandBuilder()
  .setName("schedule")
  .setDescription("See your team's raid nights, or one night's roster, privately")
  .addStringOption((o) => o.setName("night").setDescription("A night whose roster to see").setAutocomplete(true));
export const data = featureOn("multipleTeams")
  ? base.addStringOption((o) => o.setName("team").setDescription("Which team").setAutocomplete(true))
  : base;

const clip = (s: string, max = 100) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const privately = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;
const actorOf = async (i: ChatInputCommandInteraction | AutocompleteInteraction): Promise<Actor> => ({ kind: "person", person: await personFor(i.user) });

/** This server's teams the viewer may see (night.view), oldest first. */
async function visibleTeams(i: ChatInputCommandInteraction | AutocompleteInteraction, actor: Actor): Promise<ServerTeam[]> {
  const teams = await serverTeams(i.guildId);
  const directory = directoryOf(i);
  const ok: ServerTeam[] = [];
  for (const t of featureOn("multipleTeams") ? teams : teams.slice(0, 1)) {
    try {
      await authorize(directory, actor, "night.view", { teamId: t.id });
      ok.push(t);
    } catch (err) {
      if (!(err instanceof AccessDenied)) throw err;
    }
  }
  return ok;
}

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value).toLowerCase();
  const person = await personFor(interaction.user);
  const actor: Actor = { kind: "person", person };
  const teams = await visibleTeams(interaction, actor);
  if (focused.name === "team") {
    return void (await interaction.respond(teams.filter((t) => t.name.toLowerCase().includes(typed)).slice(0, 25).map((t) => ({ name: clip(t.name), value: t.id }))));
  }
  const picked = featureOn("multipleTeams") ? (interaction.options.get("team")?.value as string | undefined) : undefined;
  const shown = picked ? teams.filter((t) => t.id === picked) : teams;
  const tz = person.timezone;
  // The last day's nights too, so tonight's roster stays reachable while it runs.
  const nights = await prisma.raidNight.findMany({
    where: { teamId: { in: shown.map((t) => t.id) }, removedAt: null, startsAt: { gt: new Date(Date.now() - 24 * 3_600_000) } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: 60,
    include: { raids: { where: { removedAt: null, cancelledAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] } },
  });
  const several = shown.length > 1;
  const choices = nights.map((n) => {
    const team = shown.find((t) => t.id === n.teamId)!;
    const raids = n.cancelledAt ? SCHEDULE_TEXT.cancelled : raidsLine(n.raids, ", ") || SCHEDULE_TEXT.noRaids;
    return { name: clip(`${several ? `${team.name} · ` : ""}${nightLabel(n.startsAt, tz ?? team.timezone)} · ${raids}`), value: n.id };
  });
  await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25));
}

/** The team's coming nights, each with its raids, its count and the viewer's own status. */
export function scheduleText(view: NonNullable<Awaited<ReturnType<typeof viewSchedule>>>): string {
  const { state, myOut, onTeam } = view;
  const lines: string[] = [SCHEDULE_TEXT.heading(state.teamName)];
  const nights: PostNight[] = [state.next, ...state.coming].filter((n): n is PostNight => n !== undefined);
  if (nights.length === 0) lines.push(SCHEDULE_TEXT.noNights);
  const people = state.raiders + state.trials;
  for (const n of nights) {
    const out = n.raidersOut + n.trialsOut;
    const raids = n.cancelled ? `**${SCHEDULE_TEXT.cancelled}**` : n.raids.length ? raidNames(n.raids).map(({ raid: r, label }) => (r.cancelled ? `~~${label}~~` : label)).join(" · ") : SCHEDULE_TEXT.noRaids;
    const parts = [raidTime(n.startsAt), raids];
    if (nightExpectsPeople(n)) {
      parts.push(SCHEDULE_TEXT.count(people - out, out));
      if (onTeam) parts.push(SCHEDULE_TEXT.you(myOut.has(n.id)));
    }
    lines.push(`- ${parts.join(" · ")}`);
  }
  lines.push(SCHEDULE_TEXT.seeRoster);
  return lines.join("\n");
}

const chip = (p: RosterPerson) => `\`${p.name ?? SCHEDULE_TEXT.noCharacter}\`${p.type === "TRIAL" ? ` (${SCHEDULE_TEXT.trial})` : ""}`;

/**
 * The spots a night's live raids hold, when that's clear: raids of one size
 * run side by side (two Barrow Deeps (10) are 20 spots). Raids of mixed
 * sizes may run one after another, and rounds aren't known until lineups,
 * so those give null and the line keeps "N in". No lineups are published yet.
 */
export function nightSpots(raids: readonly { size: number; cancelled: boolean }[]): number | null {
  const live = raids.filter((x) => !x.cancelled);
  if (!live.length || new Set(live.map((x) => x.size)).size !== 1) return null;
  return live.reduce((n, x) => n + x.size, 0);
}

/** One night's roster: in by role, then class, by name; then who called out. */
export function rosterText(r: NightRoster): string {
  const lines = [SCHEDULE_TEXT.rosterHeading(r.teamName, raidTime(r.startsAt))];
  const expects = !r.cancelled && r.raids.some((x) => !x.cancelled);
  if (r.cancelled) lines.push(`**${SCHEDULE_TEXT.cancelled}**`);
  else if (r.raids.length === 0) lines.push(SCHEDULE_TEXT.noRaids);
  else lines.push(raidNames(r.raids).map(({ raid: x, label }) => (x.cancelled ? `~~${label}~~ (${SCHEDULE_TEXT.cancelled.toLowerCase()})` : label)).join(" · "));
  if (expects) {
    const roles = (["TANK", "HEALER", "DAMAGE"] as const).map((role) => [role, r.in.filter((p) => p.role === role)] as const);
    lines.push(SCHEDULE_TEXT.summary(r.in.length, roles.filter(([, ps]) => ps.length).map(([role, ps]) => `${ps.length} ${SCHEDULE_TEXT.roles[role][ps.length === 1 ? 0 : 1]}`).join(", "), nightSpots(r.raids)));
    if (r.in.length === 0) lines.push(SCHEDULE_TEXT.nobodyIn);
    for (const [role, ps] of roles) {
      if (!ps.length) continue;
      lines.push(`**${SCHEDULE_TEXT.roles[role][1]} (${ps.length})**`);
      const classes = [...new Set(ps.map((p) => p.wowClass))].sort((a, b) => (a === null ? 1 : b === null ? -1 : CLASS_NAME[a].localeCompare(CLASS_NAME[b])));
      for (const c of classes) {
        const who = ps.filter((p) => p.wowClass === c).map(chip).join(", ");
        lines.push(c ? `${CLASS_NAME[c]}: ${who}` : who);
      }
    }
  }
  if (r.out.length) {
    lines.push(SCHEDULE_TEXT.calledOut(r.out.length));
    lines.push(r.out.map((p) => `${chip(p)}${p.wowClass ? ` · ${CLASS_NAME[p.wowClass]}` : ""}`).join(", "));
  }
  const text = lines.join("\n");
  return text.length > 1950 ? `${text.slice(0, 1940)}\n…` : text;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const actor = await actorOf(interaction);
    const directory = directoryOf(interaction);
    const night = interaction.options.getString("night");
    if (night) {
      const row = /^[0-9a-f-]{36}$/i.test(night)
        ? await prisma.raidNight.findUnique({ where: { id: night }, select: { team: { select: { guild: { select: { serverId: true } } } } } })
        : null;
      if (!row || row.team.guild.serverId !== interaction.guildId) return void (await interaction.reply({ content: SCHEDULE_TEXT.notHere, ...privately }));
      return void (await interaction.reply({ content: rosterText(await nightRoster(directory, actor, { raidNightId: night })), ...privately }));
    }
    const all = await serverTeams(interaction.guildId);
    if (all.length === 0) return void (await interaction.reply({ content: SCHEDULE_TEXT.noTeam, ...privately }));
    const teams = await visibleTeams(interaction, actor);
    const picked = featureOn("multipleTeams") ? interaction.options.getString("team") : null;
    let team: ServerTeam | undefined;
    if (picked) {
      team = teams.find((t) => t.id === picked);
      if (!team) return void (await interaction.reply({ content: all.some((t) => t.id === picked) ? SCHEDULE_TEXT.notOnTeam : SCHEDULE_TEXT.notHere, ...privately }));
    } else if (teams.length === 0) return void (await interaction.reply({ content: SCHEDULE_TEXT.notOnTeam, ...privately }));
    else if (teams.length === 1) team = teams[0];
    else {
      // Several: the viewer's own team if they're on exactly one, else ask.
      const person = actor.kind === "person" ? actor.person : undefined;
      const mine = person
        ? await prisma.teamMember.findMany({ where: { personId: person.id, endedAt: null, teamId: { in: teams.map((t) => t.id) } }, select: { teamId: true } })
        : [];
      if (mine.length !== 1) return void (await interaction.reply({ content: SCHEDULE_TEXT.pickTeam, ...privately }));
      team = teams.find((t) => t.id === mine[0]!.teamId);
    }
    const view = await viewSchedule(directory, actor, { teamId: team!.id });
    await interaction.reply({ content: view ? scheduleText(view) : SCHEDULE_TEXT.notHere, ...privately });
  } catch (err) {
    const text =
      err instanceof NightNotFound ? SCHEDULE_TEXT.gone : err instanceof AccessDenied ? (err.rule === "cache-not-ready" ? SCHEDULE_TEXT.starting : SCHEDULE_TEXT.notOnTeam) : undefined;
    if (!text) console.error("/schedule:", err);
    await interaction.reply({ content: text ?? SCHEDULE_TEXT.wentWrong, ...privately });
  }
}
