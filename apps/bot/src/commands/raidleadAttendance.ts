import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandsOnlyBuilder,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, authorize, type Actor } from "@ready-check/core/accessControl.js";
import { featureOn } from "@ready-check/core/features.js";
import { raidsLine } from "@ready-check/core/raidInstances.js";
import { raidTime } from "@ready-check/core/time.js";
import { attendanceRefusal, setAttendanceFor, ATTENDANCE_REFUSALS, type AttendanceResult } from "@ready-check/core/callOuts.js";
import { countedPlaces } from "@ready-check/core/nightRoster.js";
import { personFor } from "../lib/people.js";
import { CLASS_NAME } from "../lib/rosterView.js";
import { directoryOf } from "./join.js";
import { nightLabel, pickTeam, serverTeams } from "./raidleadNights.js";

// Piece 6: /raidlead attendance, an officer calling someone out of a night
// or back in (attendance.manage), even once it has started, to fix the
// record. Names are roster mains' (never a mention). The answer is private,
// with an Undo that sets the state it names: rc-att:of:<nightId>:<teamMemberId>:<in|out>.

export const OFFICER_ATT_TEXT = {
  out: (who: string, when: string) => `❌ ${who} is out for **${when}**.`,
  in: (who: string, when: string) => `✅ ${who} is back in for **${when}**.`,
  alreadyOut: (who: string, when: string) => `${who} is already out for **${when}**.`,
  alreadyIn: (who: string, when: string) => `${who} is already in for **${when}**.`,
  noCharacter: "Someone with no character on the team",
  notOfficer: "Only officers and guild leaders can change someone's attendance.",
  noTeam: "This server has no team on Ready Check yet.",
  pickTeam: "This server has more than one team. Pick one with the team option.",
  notHere: "That isn't in this server.",
  starting: "Ready Check is still starting up here. Try again in a minute.",
  wentWrong: "Something went wrong handling that.",
  undo: "Undo",
  refusal: { ...ATTENDANCE_REFUSALS, not_on_team: "They're not a Raider or Trial on that team any more." },
} as const;

export function addAttendanceCommand(builder: SlashCommandSubcommandsOnlyBuilder): SlashCommandSubcommandsOnlyBuilder {
  return builder.addSubcommand((s) => {
    s.setName("attendance")
      .setDescription("Call someone out of a raid night, or back in")
      .addStringOption((o) => o.setName("member").setDescription("Who (their roster main)").setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName("night").setDescription("Which night").setRequired(true).setAutocomplete(true))
      .addStringOption((o) =>
        o.setName("state").setDescription("Out or back in").setRequired(true).addChoices({ name: "Out", value: "out" }, { name: "Back in", value: "in" }),
      );
    return featureOn("multipleTeams") ? s.addStringOption((o) => o.setName("team").setDescription("Which team").setAutocomplete(true)) : s;
  });
}

const clip = (s: string) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);
const privately = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;

export async function autocomplete(interaction: AutocompleteInteraction): Promise<boolean> {
  if (interaction.options.getSubcommandGroup(false) || interaction.options.getSubcommand(false) !== "attendance") return false;
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value).toLowerCase();
  if (focused.name === "team") {
    const teams = await serverTeams(interaction.guildId);
    return void (await interaction.respond(teams.filter((t) => t.name.toLowerCase().includes(typed)).slice(0, 25).map((t) => ({ name: clip(t.name), value: t.id })))), true;
  }
  const team = await pickTeam(interaction);
  if (typeof team === "string") return void (await interaction.respond([])), true;
  const person = await personFor(interaction.user);
  try {
    // Names go only to officers.
    await authorize(directoryOf(interaction), { kind: "person", person }, "attendance.manage", { teamId: team.id });
  } catch {
    return void (await interaction.respond([])), true;
  }
  let choices: { name: string; value: string }[];
  if (focused.name === "member") {
    const places = await countedPlaces(team.id, team.guildId);
    choices = places
      .map((p) => ({ name: clip([p.name ?? OFFICER_ATT_TEXT.noCharacter, p.wowClass ? CLASS_NAME[p.wowClass] : null, p.type === "TRIAL" ? "Trial" : null].filter(Boolean).join(" · ")), value: p.teamMemberId }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } else {
    // Last week's nights too: an officer may fix the record after a night.
    const nights = await prisma.raidNight.findMany({
      where: { teamId: team.id, removedAt: null, startsAt: { gt: new Date(Date.now() - 7 * 24 * 3_600_000) } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 40,
      include: { raids: { where: { removedAt: null, cancelledAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] } },
    });
    choices = nights.map((n) => ({ name: clip(`${nightLabel(n.startsAt, person.timezone ?? team.timezone)}${n.cancelledAt ? " · Cancelled" : n.raids.length ? ` · ${raidsLine(n.raids, ", ")}` : " · No raids"}`), value: n.id }));
  }
  await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25));
  return true;
}

async function nameOf(teamMemberId: string): Promise<string> {
  const main = await prisma.rosterCharacter.findFirst({ where: { teamMemberId, isMain: true, endedAt: null }, include: { character: true } });
  return main ? `${main.character.firstName} ${main.character.lastName}` : OFFICER_ATT_TEXT.noCharacter;
}

export const officerUndoId = (r: AttendanceResult, teamMemberId: string) => `rc-att:of:${r.nightId}:${teamMemberId}:${r.out ? "in" : "out"}`;

export async function officerConfirmation(r: AttendanceResult, teamMemberId: string): Promise<{ content: string; components: ActionRowBuilder<ButtonBuilder>[] }> {
  const who = await nameOf(teamMemberId);
  const when = raidTime(r.startsAt);
  const content = !r.changed ? (r.out ? OFFICER_ATT_TEXT.alreadyOut : OFFICER_ATT_TEXT.alreadyIn)(who, when) : (r.out ? OFFICER_ATT_TEXT.out : OFFICER_ATT_TEXT.in)(who, when);
  const components = [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(officerUndoId(r, teamMemberId)).setLabel(OFFICER_ATT_TEXT.undo).setStyle(ButtonStyle.Secondary))];
  return { content, components: r.changed ? components : [] };
}

/** The night and the place must both be this server's, and the same team's (core rechecks). */
export async function bothHere(serverId: string | null, nightId: string, teamMemberId: string): Promise<boolean> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!serverId || !uuid.test(nightId) || !uuid.test(teamMemberId)) return false;
  const [night, place] = await Promise.all([
    prisma.raidNight.findUnique({ where: { id: nightId }, select: { teamId: true, team: { select: { guild: { select: { serverId: true } } } } } }),
    prisma.teamMember.findUnique({ where: { id: teamMemberId }, select: { teamId: true } }),
  ]);
  return Boolean(night && place && night.team.guild.serverId === serverId && night.teamId === place.teamId);
}

export function officerRefusalText(err: unknown): string | undefined {
  const code = attendanceRefusal(err);
  if (code) return OFFICER_ATT_TEXT.refusal[code];
  if (err instanceof AccessDenied) return err.rule === "cache-not-ready" ? OFFICER_ATT_TEXT.starting : OFFICER_ATT_TEXT.notOfficer;
  return undefined;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (interaction.options.getSubcommandGroup(false) || interaction.options.getSubcommand(false) !== "attendance") return false;
  try {
    const team = await pickTeam(interaction);
    if (team === "none") return void (await interaction.reply({ content: OFFICER_ATT_TEXT.noTeam, ...privately })), true;
    if (team === "pick") return void (await interaction.reply({ content: OFFICER_ATT_TEXT.pickTeam, ...privately })), true;
    const night = interaction.options.getString("night", true);
    const member = interaction.options.getString("member", true);
    if (!(await bothHere(interaction.guildId, night, member))) return void (await interaction.reply({ content: OFFICER_ATT_TEXT.notHere, ...privately })), true;
    const actor: Actor = { kind: "person", person: await personFor(interaction.user) };
    const result = await setAttendanceFor(directoryOf(interaction), actor, { raidNightId: night, teamMemberId: member, out: interaction.options.getString("state", true) === "out" });
    await interaction.reply({ ...(await officerConfirmation(result, member)), ...privately });
  } catch (err) {
    const text = officerRefusalText(err);
    if (!text) console.error("/raidlead attendance:", err);
    await interaction.reply({ content: text ?? OFFICER_ATT_TEXT.wentWrong, ...privately });
  }
  return true;
}
