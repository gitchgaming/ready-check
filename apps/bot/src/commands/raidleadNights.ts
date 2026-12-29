import { DateTime } from "luxon";
import {
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
  type SlashCommandSubcommandsOnlyBuilder,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, authorize, type Actor } from "@ready-check/core/accessControl.js";
import { featureOn } from "@ready-check/core/features.js";
import { parseTime, raidTime, discordTime, zoneAbbrev } from "@ready-check/core/time.js";
import { INSTANCE_CODES, instanceSize, raidLabel, raidNames, raidsLine } from "@ready-check/core/raidInstances.js";
import {
  addOneOffNight,
  addOneOffRaid,
  addWeeklyNight,
  addWeeklyRaid,
  cancelNight,
  cancelRaid,
  moveRaid,
  raidRefusal,
  removeOneOffNight,
  removeOneOffRaid,
  removeWeeklyNight,
  removeWeeklyRaid,
  recordSchedulePost,
  restoreNight,
  schedulePostState,
  restoreRaid,
  teamSchedule,
  type RaidRefusal,
  type TeamSchedule,
} from "@ready-check/core/raidNights.js";
import { personFor } from "../lib/people.js";
import { drawSchedulePost, rememberPosted } from "../lib/schedulePosts.js";
import { directoryOf } from "./join.js";

// Piece 4: /raidlead nights, /raidlead raid and /raidlead weeks, the
// officers' raid nights and raids in Discord (core's raidNights.ts). Every
// picker is autocomplete whose value is a record id; every id is checked
// against this server's guilds before core runs (core then checks access
// in the row's own guild). The team option shows only while several teams
// is on; otherwise it's the server's one team. The contract is
// /mnt/project-files/rework/raid-nights-contract.md.

export const NIGHTS_TEXT = {
  noTeam: "This server has no team on Ready Check yet.",
  pickTeam: "Pick a team with the team option.",
  notHere: "That isn't in this server.",
  notOfficer: "Only officers and guild leaders of this guild can change its raid nights.",
  starting: "Ready Check is starting up. Try again in a minute.",
  badTime: "That time didn't make sense. Try 7:30 PM or 19:30.",
  wentWrong: "Something went wrong handling that.",
  cantPost: "I can't post in this channel. Check my permissions here, or use another channel.",
  posted: (team: string) => `Posted ${team}'s raid schedule here. It updates itself when nights, raids or the roster change.`,
  noRaids: "No raids planned",
  cancelled: "Cancelled",
  moved: "moved here this week",
  noNights: "No nights in this week.",
  noWeekly: "No weekly nights yet. Add one with /raidlead nights add.",
  refusal: {
    bad_input: "That didn't make sense. Check the date, time, instance and size.",
    not_found: "That night or raid isn't there any more.",
    started: "That night has already started, so it can't change.",
    night_taken: "There's already a night at that time.",
    too_many_nights: "A team can have at most 7 weekly nights.",
    too_many_raids: "A night can hold at most 6 raids.",
    night_cancelled: "That night is cancelled. Restore it first.",
    other_week: "That night is in another lockout week. A raid can only move within its week.",
    same_night: "That raid is already on that night.",
    weekly_only_cancel: "That one comes from the weekly schedule, so cancel it for the week instead.",
    night_has_raids: "That night still holds raids. Move or remove them first.",
    team_removed: "That team was removed.",
    other_kind: "Raid nights and off-night raids don't mix: an off-night raid's night moves on the site instead.",
    overlap: "That would overlap another night of this team.",
  } satisfies Record<RaidRefusal, string>,
} as const;

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

type Sub = SlashCommandSubcommandBuilder;
const teamOption = (sub: Sub) =>
  featureOn("multipleTeams") ? sub.addStringOption((o) => o.setName("team").setDescription("Which team").setAutocomplete(true)) : sub;
const timeOption = (sub: Sub) => sub.addStringOption((o) => o.setName("time").setDescription("Start time, like 7:30 PM (guild time)").setRequired(true));

/** Adds the nights and raid groups and weeks to /raidlead. */
export function addNightCommands(builder: SlashCommandSubcommandsOnlyBuilder): SlashCommandSubcommandsOnlyBuilder {
  return builder
    .addSubcommandGroup((g) =>
      g
        .setName("nights")
        .setDescription("A team's raid nights")
        .addSubcommand((s) =>
          teamOption(
            timeOption(
              s
                .setName("add")
                .setDescription("Add a weekly raid night")
                .addStringOption((o) =>
                  o
                    .setName("day")
                    .setDescription("Day of the week")
                    .setRequired(true)
                    .addChoices(...DAYS.map((d, i) => ({ name: d, value: String(i + 1) }))),
                ),
            ),
          ),
        )
        .addSubcommand((s) =>
          teamOption(
            timeOption(
              s
                .setName("once")
                .setDescription("Add a one-off raid night")
                .addStringOption((o) => o.setName("date").setDescription("Which day").setRequired(true).setAutocomplete(true)),
            ),
          ),
        )
        .addSubcommand((s) =>
          s
            .setName("remove")
            .setDescription("Stop a weekly raid night, or remove a one-off night")
            .addStringOption((o) => o.setName("night").setDescription("Which night").setRequired(true).setAutocomplete(true)),
        )
        .addSubcommand((s) =>
          s
            .setName("cancel")
            .setDescription("Cancel one night, with its raids")
            .addStringOption((o) => o.setName("night").setDescription("Which night").setRequired(true).setAutocomplete(true)),
        )
        .addSubcommand((s) =>
          s
            .setName("restore")
            .setDescription("Bring back a cancelled night")
            .addStringOption((o) => o.setName("night").setDescription("Which night").setRequired(true).setAutocomplete(true)),
        ),
    )
    .addSubcommandGroup((g) =>
      g
        .setName("raid")
        .setDescription("The raids on a team's nights")
        .addSubcommand((s) =>
          s
            .setName("add")
            .setDescription("Add a raid to a weekly night or to one night")
            .addStringOption((o) =>
              o
                .setName("instance")
                .setDescription("Which raid")
                .setRequired(true)
                // Each raid has its one size, so picking the raid is the whole choice: "Onyxia's Lair (40)".
                .addChoices(...INSTANCE_CODES.map((c) => ({ name: raidLabel({ instance: c, size: instanceSize(c) }), value: c }))),
            )
            .addStringOption((o) => o.setName("night").setDescription("Every week on a weekly night, or one night").setRequired(true).setAutocomplete(true)),
        )
        .addSubcommand((s) =>
          s
            .setName("move")
            .setDescription("Move one week's raid to another night in the same lockout week")
            .addStringOption((o) => o.setName("raid").setDescription("Which raid").setRequired(true).setAutocomplete(true))
            .addStringOption((o) => o.setName("to").setDescription("Which night").setRequired(true).setAutocomplete(true)),
        )
        .addSubcommand((s) =>
          s
            .setName("cancel")
            .setDescription("Cancel one week's raid")
            .addStringOption((o) => o.setName("raid").setDescription("Which raid").setRequired(true).setAutocomplete(true)),
        )
        .addSubcommand((s) =>
          s
            .setName("restore")
            .setDescription("Bring back a cancelled raid")
            .addStringOption((o) => o.setName("raid").setDescription("Which raid").setRequired(true).setAutocomplete(true)),
        )
        .addSubcommand((s) =>
          s
            .setName("remove")
            .setDescription("Stop a weekly raid, or remove a one-off raid")
            .addStringOption((o) => o.setName("raid").setDescription("Which raid").setRequired(true).setAutocomplete(true)),
        ),
    )
    .addSubcommandGroup((g) =>
      g
        .setName("team")
        .setDescription("A team's schedule")
        .addSubcommand((s) => teamOption(s.setName("post").setDescription("Post the team's raid schedule in this channel (moves it if it's posted elsewhere)"))),
    )
    .addSubcommand((s) => teamOption(s.setName("weeks").setDescription("See a team's coming weeks of raid nights, privately")));
}

// ---------------------------------------------------------------- this server's teams

export interface ServerTeam {
  id: string;
  name: string;
  guildId: string;
  timezone: string;
}

/** This server's live teams, oldest guild and team first. */
export async function serverTeams(serverId: string | null): Promise<ServerTeam[]> {
  if (!serverId) return [];
  const teams = await prisma.team.findMany({
    where: { removedAt: null, guild: { serverId } },
    orderBy: [{ guild: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
    include: { guild: { select: { timezone: true } } },
  });
  return teams.map((t) => ({ id: t.id, name: t.name, guildId: t.guildId, timezone: t.guild.timezone }));
}

/** The team a command is about: the picked one, or the server's one team. Several and none picked: the oldest (only before the switch). */
export async function pickTeam(interaction: ChatInputCommandInteraction | AutocompleteInteraction): Promise<ServerTeam | "none" | "pick"> {
  const teams = await serverTeams(interaction.guildId);
  if (teams.length === 0) return "none";
  const picked = featureOn("multipleTeams") ? (interaction.options.get("team")?.value as string | undefined) : undefined;
  if (picked) return teams.find((t) => t.id === picked) ?? "pick";
  if (teams.length === 1 || !featureOn("multipleTeams")) return teams[0]!;
  return "pick";
}

// ---------------------------------------------------------------- labels (pickers are plain text: guild time)

const local = (at: Date, tz: string) => DateTime.fromJSDate(at).setZone(tz).setLocale("en-US");
export const nightLabel = (at: Date, tz: string) => `${local(at, tz).toFormat("ccc, LLL d · h:mm a")} ${zoneAbbrev(at, tz)}`;
const weeklyLabel = (w: { weekday: number; hour: number; minute: number }) =>
  `Every ${DAYS[w.weekday - 1]} ${DateTime.fromObject({ hour: w.hour, minute: w.minute }).setLocale("en-US").toFormat("h:mm a")}`;
const clip = (s: string) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);

/** The dated nights coming up on this server's teams (live, not started), soonest first. */
async function comingNights(teams: ServerTeam[], cancelled?: boolean) {
  return prisma.raidNight.findMany({
    where: { teamId: { in: teams.map((t) => t.id) }, removedAt: null, startsAt: { gt: new Date() }, ...(cancelled === undefined ? {} : cancelled ? { cancelledAt: { not: null } } : { cancelledAt: null }) },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: 60,
    include: { raids: { where: { removedAt: null }, orderBy: [{ size: "desc" }, { instance: "asc" }, { weekly: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }] } },
  });
}

export async function autocomplete(interaction: AutocompleteInteraction): Promise<boolean> {
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand(false);
  const focused = interaction.options.getFocused(true);
  if (!group && sub !== "weeks") return false;
  if (group === "team" && focused.name !== "team") return false;
  const typed = String(focused.value).toLowerCase();
  const teams = await serverTeams(interaction.guildId);
  const several = teams.length > 1;
  const tz = (teamId: string) => teams.find((t) => t.id === teamId)?.timezone ?? "UTC";
  const teamName = (teamId: string) => (several ? `${teams.find((t) => t.id === teamId)?.name ?? ""} · ` : "");
  let choices: { name: string; value: string }[] = [];

  if (focused.name === "team") {
    choices = teams.map((t) => ({ name: t.name, value: t.id }));
  } else if (focused.name === "date") {
    const team = await pickTeam(interaction);
    const zone = typeof team === "object" ? team.timezone : "UTC";
    const today = DateTime.now().setZone(zone).startOf("day").setLocale("en-US");
    choices = Array.from({ length: 60 }, (_, i) => today.plus({ days: i })).map((d) => ({ name: d.toFormat("cccc, LLLL d, yyyy"), value: d.toISODate()! }));
  } else if (group === "nights" && focused.name === "night") {
    if (sub === "remove") {
      const weekly = await prisma.teamNight.findMany({ where: { teamId: { in: teams.map((t) => t.id) }, removedAt: null }, orderBy: [{ weekday: "asc" }, { hour: "asc" }, { minute: "asc" }] });
      const oneOffs = (await comingNights(teams)).filter((n) => !n.teamNightId);
      choices = [
        ...weekly.map((w) => ({ name: `${teamName(w.teamId)}${weeklyLabel(w)}`, value: `w:${w.id}` })),
        ...oneOffs.map((n) => ({ name: `${teamName(n.teamId)}One-off · ${nightLabel(n.startsAt, tz(n.teamId))}`, value: `d:${n.id}` })),
      ];
    } else {
      const nights = await comingNights(teams, sub === "restore");
      choices = nights.map((n) => ({
        name: `${teamName(n.teamId)}${nightLabel(n.startsAt, tz(n.teamId))} · ${n.raids.length ? raidsLine(n.raids, ", ") : NIGHTS_TEXT.noRaids}`,
        value: n.id,
      }));
    }
  } else if (group === "raid" && focused.name === "night") {
    const weekly = await prisma.teamNight.findMany({ where: { teamId: { in: teams.map((t) => t.id) }, removedAt: null }, orderBy: [{ weekday: "asc" }, { hour: "asc" }, { minute: "asc" }] });
    const nights = await comingNights(teams, false);
    choices = [
      ...weekly.map((w) => ({ name: `${teamName(w.teamId)}${weeklyLabel(w)}`, value: `w:${w.id}` })),
      ...nights.map((n) => ({ name: `${teamName(n.teamId)}Only ${nightLabel(n.startsAt, tz(n.teamId))}`, value: `d:${n.id}` })),
    ];
  } else if (group === "raid" && focused.name === "raid") {
    if (sub === "remove") {
      const weekly = await prisma.teamRaid.findMany({ where: { teamId: { in: teams.map((t) => t.id) }, removedAt: null }, include: { night: true } });
      const oneOffs = (await comingNights(teams)).flatMap((n) => n.raids.filter((r) => !r.teamRaidId).map((r) => ({ r, n })));
      choices = [
        ...weekly.map((r) => ({ name: `${teamName(r.teamId)}${raidLabel(r)} · ${weeklyLabel(r.night)}`, value: `w:${r.id}` })),
        ...oneOffs.map(({ r, n }) => ({ name: `${teamName(n.teamId)}${raidLabel(r)} · only ${nightLabel(n.startsAt, tz(n.teamId))}`, value: `d:${r.id}` })),
      ];
    } else {
      const nights = await comingNights(teams);
      choices = nights.flatMap((n) =>
        n.raids
          .filter((r) => (sub === "restore" ? r.cancelledAt !== null : sub === "cancel" ? r.cancelledAt === null && !n.cancelledAt : !n.cancelledAt))
          .map((r) => ({ name: `${teamName(n.teamId)}${raidLabel(r)} · ${nightLabel(n.startsAt, tz(n.teamId))}`, value: r.id })),
      );
    }
  } else if (group === "raid" && focused.name === "to") {
    const raidId = interaction.options.get("raid")?.value;
    const raid = typeof raidId === "string" && /^[0-9a-f-]{36}$/i.test(raidId) ? await prisma.raid.findUnique({ where: { id: raidId } }) : null;
    const nights = (await comingNights(teams, false)).filter((n) => !raid || (n.teamId === raid.teamId && n.weekStart.getTime() === raid.weekStart.getTime() && n.id !== raid.raidNightId));
    choices = nights.map((n) => ({ name: `${teamName(n.teamId)}${nightLabel(n.startsAt, tz(n.teamId))} · ${n.raids.length ? raidsLine(n.raids, ", ") : NIGHTS_TEXT.noRaids}`, value: n.id }));
  }
  await interaction.respond(
    choices
      .filter((c) => c.name.toLowerCase().includes(typed))
      .slice(0, 25)
      .map((c) => ({ name: clip(c.name), value: c.value })),
  );
  return true;
}

// ---------------------------------------------------------------- running them

const reply = (interaction: ChatInputCommandInteraction, content: string) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** A picked id's team, only if it's one of this server's: never trusted from the id itself. */
async function teamHere(interaction: ChatInputCommandInteraction, kind: "teamNight" | "teamRaid" | "raidNight" | "raid", id: string | null): Promise<ServerTeam | undefined> {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const row =
    kind === "teamNight"
      ? await prisma.teamNight.findUnique({ where: { id }, select: { teamId: true } })
      : kind === "teamRaid"
        ? await prisma.teamRaid.findUnique({ where: { id }, select: { teamId: true } })
        : kind === "raidNight"
          ? await prisma.raidNight.findUnique({ where: { id }, select: { teamId: true } })
          : await prisma.raid.findUnique({ where: { id }, select: { teamId: true } });
  if (!row) return undefined;
  return (await serverTeams(interaction.guildId)).find((t) => t.id === row.teamId);
}

/** "w:<id>" or "d:<id>". */
const split = (raw: string | null): { kind: "w" | "d"; id: string } | undefined => {
  const m = raw ? /^([wd]):([0-9a-f-]{36})$/i.exec(raw) : null;
  return m ? { kind: m[1] as "w" | "d", id: m[2]! } : undefined;
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<boolean> {
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand(false);
  if (group !== "nights" && group !== "raid" && group !== "team" && sub !== "weeks") return false;
  const actor: Actor = { kind: "person", person: await personFor(interaction.user) };
  const directory = directoryOf(interaction);
  try {
    const answer = await run(interaction, actor, directory, group, sub);
    await reply(interaction, answer);
  } catch (err) {
    const code = raidRefusal(err);
    if (code) return void (await reply(interaction, NIGHTS_TEXT.refusal[code])), true;
    if (err instanceof AccessDenied) return void (await reply(interaction, err.rule === "cache-not-ready" ? NIGHTS_TEXT.starting : NIGHTS_TEXT.notOfficer)), true;
    console.error("/raidlead nights:", err);
    await reply(interaction, NIGHTS_TEXT.wentWrong);
  }
  return true;
}

async function run(
  interaction: ChatInputCommandInteraction,
  actor: Actor,
  directory: ReturnType<typeof directoryOf>,
  group: string | null,
  sub: string | null,
): Promise<string> {
  const o = interaction.options;
  const forTeam = async () => {
    const team = await pickTeam(interaction);
    if (team === "none") throw new Notice(NIGHTS_TEXT.noTeam);
    if (team === "pick") throw new Notice(NIGHTS_TEXT.pickTeam);
    return team;
  };
  const time = () => {
    const t = parseTime(o.getString("time", true));
    if (!t) throw new Notice(NIGHTS_TEXT.badTime);
    return t;
  };
  const here = async (kind: Parameters<typeof teamHere>[1], id: string | null) => {
    const team = await teamHere(interaction, kind, id);
    if (!team) throw new Notice(NIGHTS_TEXT.notHere);
    return team;
  };
  try {
    if (sub === "weeks") return weeksText(await teamSchedule(directory, actor, (await forTeam()).id));
    if (group === "team" && sub === "post") return await postSchedule(interaction, actor, directory, await forTeam());
    if (group === "nights" && sub === "add") {
      const team = await forTeam();
      const { hour, minute } = time();
      const weekday = Number(o.getString("day", true));
      const night = await addWeeklyNight(directory, actor, { teamId: team.id, weekday, hour, minute });
      return `Added ${weeklyLabel(night)} (${team.timezone}) for ${team.name}. The coming weeks' nights are made; add raids with /raidlead raid add.`;
    }
    if (group === "nights" && sub === "once") {
      const team = await forTeam();
      const { hour, minute } = time();
      const night = await addOneOffNight(directory, actor, { teamId: team.id, date: o.getString("date", true), hour, minute });
      return `Added a one-off night for ${team.name}: ${raidTime(night.startsAt)}. Add raids with /raidlead raid add.`;
    }
    if (group === "nights" && sub === "remove") {
      const picked = split(o.getString("night", true));
      if (picked?.kind === "w") {
        await here("teamNight", picked.id);
        const { nights } = await removeWeeklyNight(directory, actor, picked.id);
        return `Stopped that weekly night and its weekly raids. ${nights === 1 ? "1 coming night was" : `${nights} coming nights were`} removed; nights that started stay in history.`;
      }
      await here("raidNight", picked?.id ?? null);
      await removeOneOffNight(directory, actor, picked!.id);
      return "Removed that one-off night.";
    }
    if (group === "nights" && (sub === "cancel" || sub === "restore")) {
      const id = o.getString("night", true);
      await here("raidNight", id);
      const night = sub === "cancel" ? await cancelNight(directory, actor, id) : await restoreNight(directory, actor, id);
      return sub === "cancel" ? `Cancelled ${raidTime(night.startsAt)}, with its raids.` : `Restored ${raidTime(night.startsAt)}.`;
    }
    if (group === "raid" && sub === "add") {
      const picked = split(o.getString("night", true));
      const instance = o.getString("instance", true);
      if (picked?.kind === "w") {
        await here("teamNight", picked.id);
        const raid = await addWeeklyRaid(directory, actor, { teamNightId: picked.id, instance });
        const night = await prisma.teamNight.findUniqueOrThrow({ where: { id: picked.id } });
        return `Added ${raidLabel(raid)} to ${weeklyLabel(night).toLowerCase()}, from this week on.`;
      }
      await here("raidNight", picked?.id ?? null);
      const raid = await addOneOffRaid(directory, actor, { raidNightId: picked!.id, instance });
      const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: raid.raidNightId } });
      return `Added ${raidLabel(raid)} to ${raidTime(night.startsAt)} only.`;
    }
    if (group === "raid" && sub === "move") {
      const raidId = o.getString("raid", true);
      const to = o.getString("to", true);
      await here("raid", raidId);
      await here("raidNight", to);
      const raid = await moveRaid(directory, actor, { raidId, toNightId: to });
      const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: raid.raidNightId } });
      return `Moved ${raidLabel(raid)} to ${raidTime(night.startsAt)} for this lockout week only. Other weeks keep their usual night.`;
    }
    if (group === "raid" && (sub === "cancel" || sub === "restore")) {
      const id = o.getString("raid", true);
      await here("raid", id);
      const raid = sub === "cancel" ? await cancelRaid(directory, actor, id) : await restoreRaid(directory, actor, id);
      const night = await prisma.raidNight.findUniqueOrThrow({ where: { id: raid.raidNightId } });
      return sub === "cancel" ? `Cancelled ${raidLabel(raid)} on ${raidTime(night.startsAt)}. The night stands.` : `Restored ${raidLabel(raid)} on ${raidTime(night.startsAt)}.`;
    }
    if (group === "raid" && sub === "remove") {
      const picked = split(o.getString("raid", true));
      if (picked?.kind === "w") {
        await here("teamRaid", picked.id);
        const { raids } = await removeWeeklyRaid(directory, actor, picked.id);
        return `Stopped that weekly raid. ${raids === 1 ? "1 coming raid was" : `${raids} coming raids were`} removed.`;
      }
      await here("raid", picked?.id ?? null);
      await removeOneOffRaid(directory, actor, picked!.id);
      return "Removed that one-off raid.";
    }
    return NIGHTS_TEXT.wentWrong;
  } catch (err) {
    if (err instanceof Notice) return err.message;
    throw err;
  }
}

class Notice extends Error {}

/** Posts the team's schedule here, then records it (raid.manage); an older post elsewhere is deleted. */
async function postSchedule(interaction: ChatInputCommandInteraction, actor: Actor, directory: ReturnType<typeof directoryOf>, team: ServerTeam): Promise<string> {
  // Checked before anything is posted, so a raider can't make the bot post.
  await authorize(directory, actor, "raid.manage", { teamId: team.id });
  const channel = interaction.channel;
  if (!channel || !("send" in channel) || typeof channel.send !== "function") return NIGHTS_TEXT.cantPost;
  const state = await schedulePostState(team.id);
  if (!state) return NIGHTS_TEXT.refusal.team_removed;
  const payload = drawSchedulePost(state);
  const sent = await channel.send(payload).catch((err: unknown) => {
    console.error("Schedule post: couldn't post:", err instanceof Error ? err.name : typeof err);
    return null;
  });
  if (!sent) return NIGHTS_TEXT.cantPost;
  let old: { channelId: string | null; messageId: string | null };
  try {
    old = await recordSchedulePost(directory, actor, { teamId: team.id, channelId: channel.id, messageId: sent.id });
  } catch (err) {
    await sent.delete().catch(() => undefined);
    throw err;
  }
  rememberPosted(team.id, sent.id, payload.content);
  if (old.channelId && old.messageId && old.messageId !== sent.id) {
    const before = (await interaction.client.channels.fetch(old.channelId).catch(() => null)) as { messages?: { fetch(id: string): Promise<{ delete(): Promise<unknown> }> } } | null;
    const message = await before?.messages?.fetch(old.messageId).catch(() => undefined);
    await message?.delete().catch(() => undefined);
  }
  return NIGHTS_TEXT.posted(team.name);
}

// ---------------------------------------------------------------- the private list

/** The coming weeks as message text: every time a Discord timestamp, every state in words. */
export function weeksText(s: TeamSchedule): string {
  const lines = [`## ${s.teamName}: the coming weeks`];
  if (s.weeklyNights.length === 0) lines.push(NIGHTS_TEXT.noWeekly);
  else {
    const zone = zoneAbbrev(new Date(), s.timezone);
    lines.push(
      `**Every week** (${zone}): ` +
        s.weeklyNights.map((w) => `${weeklyLabel(w).replace("Every ", "")}${w.raids.length ? `: ${raidsLine(w.raids, ", ")}` : ""}`).join(" · "),
    );
  }
  for (const week of s.weeks) {
    lines.push(`### Lockout week from ${discordTime(week.weekStart, "D")}`);
    if (week.nights.length === 0) lines.push(`-# ${NIGHTS_TEXT.noNights}`);
    for (const n of week.nights) {
      const raids = raidNames(n.raids).map(({ raid: r, label }) => `${label}${r.cancelled && !n.cancelled ? `, ${NIGHTS_TEXT.cancelled.toLowerCase()}` : ""}${r.moved ? `, ${NIGHTS_TEXT.moved}` : ""}`);
      const what = n.cancelled ? `**${NIGHTS_TEXT.cancelled}**` : raids.length ? raids.join(" · ") : NIGHTS_TEXT.noRaids;
      lines.push(`- ${raidTime(n.startsAt)}${n.weekly ? "" : " (one-off)"} · ${what}`);
    }
  }
  const text = lines.join("\n");
  return text.length > 2000 ? `${text.slice(0, 1990)}\n…` : text;
}
