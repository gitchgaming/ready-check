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
import { DateTime } from "luxon";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, authorize, type Actor } from "@ready-check/core/accessControl.js";
import { lockoutResults, type LockoutResult } from "@ready-check/core/lockoutRaids.js";
import { raidRefusal, type RaidRefusal } from "@ready-check/core/raidNights.js";
import { lockoutOver, setRaidResult } from "@ready-check/core/raidResults.js";
import { escapeName } from "../lib/escape.js";
import { personFor } from "../lib/people.js";
import { serverTeams, type ServerTeam } from "../lib/serverTeams.js";
import { directoryOf } from "./join.js";
import { frontPage } from "./site.js";

// /results (the lockout canvas's Discord board): officers fill in how many
// bosses are down for this lockout's raids, privately, one dropdown each,
// saved as it's picked. Everything else about a raid is on the site. Ids,
// all parsed strictly:
//   rc-res:set:<raidId>:<nightId>:<page>:<n> (a raid's dropdown)
//   rc-res:page:<teamId>:<page> (Back, Next) · rc-res:team (with several teams)
// n goes up with each redraw: Discord keeps showing a refused pick in a
// dropdown whose id hasn't changed.

export const RESULTS_PREFIX = "rc-res:";
/** Raids on one page: three components each, leaving room in Discord's 40 for notices and the footer. */
export const RESULTS_PAGE = 8;

export const RESULTS_TEXT = {
  title: (dates: string) => `**Results · this lockout (${dates})**`,
  none: "No raids have started this lockout.",
  earlier: "Earlier lockouts are on the site, under Past.",
  raid: (name: string, day: string) => `-# ${name} · ${day}`,
  bosses: (down: number, of: number) => `${down}/${of} boss${of === 1 ? "" : "es"}`,
  cleared: "Cleared",
  noKills: "No kills",
  notFilledIn: "Not filled in",
  movesTo: (day: string) => `moves to ${day}`,
  noNight: "no night yet",
  back: "Back",
  next: "Next",
  more: "More on the site",
  officersOnly: "Only officers can fill in results.",
  starting: "Ready Check is still starting up here. Try again in a minute.",
  notHere: "That isn't there any more.",
  /** A pick on a message left open over the reset, which then shows the new lockout. */
  savedEarlier: (dates: string) => `Saved for the ${dates} lockout, which is over.`,
  /** In the site's words (resultsCommand.test.ts checks). */
  refusal: (code: RaidRefusal): string => {
    switch (code) {
      case "night_cancelled":
        return "That night is cancelled. Restore it first.";
      case "raid_cancelled":
        return "That raid is cancelled. Restore it first.";
      case "fewer_than_before":
        return "That's fewer bosses than on an earlier night.";
      case "more_than_after":
        return "That's more bosses than on a later night. Correct that one first.";
      case "team_removed":
        return "That team was removed.";
      default:
        return RESULTS_TEXT.notHere;
    }
  },
} as const;

const NO_PINGS = { parse: [] as [] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (content: string) => new TextDisplayBuilder().setContent(content);
const actorOf = async (interaction: Interaction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });

export const data = new SlashCommandBuilder().setName("results").setDescription("Officers: fill in how this lockout's raids went");

const local = (at: Date, zone: string) => DateTime.fromJSDate(at).setZone(zone).setLocale("en-US");

/** "Dec 29 – Jan 4", as the site writes it. */
function lockoutDates(weekStart: Date, zone: string): string {
  const first = local(weekStart, zone);
  const last = first.plus({ days: 6 });
  return `${first.toFormat("LLL d")} – ${last.toFormat(first.month === last.month ? "d" : "LLL d")}`;
}

/** What a pick means: "13/13 bosses · Cleared". The saved one also says where the raid goes. */
function pickLabel({ raid }: LockoutResult, down: number, zone: string): string {
  const parts = [RESULTS_TEXT.bosses(down, raid.bosses!)];
  if (down === raid.bosses) parts.push(RESULTS_TEXT.cleared);
  else {
    if (down === 0) parts.push(RESULTS_TEXT.noKills);
    if (down === raid.down && raid.controls === "OPEN") {
      if (raid.now === null) parts.push(RESULTS_TEXT.noNight);
      else if (!raid.here) parts.push(RESULTS_TEXT.movesTo(local(raid.now.startsAt, zone).toFormat("ccc")));
    }
  }
  return parts.join(" · ");
}

function raidMenu(result: LockoutResult, zone: string, page: number, n: number) {
  const { raid, nightId } = result;
  // Bosses never go down from an earlier night to this one, so fewer isn't offered.
  const least = raid.before ?? 0;
  const picks = Array.from({ length: raid.bosses! - least + 1 }, (_, i) => raid.bosses! - i);
  const menu = new StringSelectMenuBuilder().setCustomId(`${RESULTS_PREFIX}set:${raid.id}:${nightId}:${page}:${n}`).setPlaceholder(RESULTS_TEXT.notFilledIn);
  menu.addOptions(picks.map((down) => ({ label: pickLabel(result, down, zone), value: String(down), default: raid.down === down })));
  if (raid.down !== null) menu.addOptions({ label: RESULTS_TEXT.notFilledIn, value: "blank" });
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

const box = (...lines: string[]) => new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(text(lines.join("\n")));
const only = (said: string) => ({ components: [box(said)], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS });

/** The teams here whose results they may fill in, or the words for why there are none. */
async function myTeams(interaction: Interaction, actor: Actor): Promise<ServerTeam[] | string> {
  const directory = directoryOf(interaction);
  const mine: ServerTeam[] = [];
  let starting = false;
  for (const team of await serverTeams(interaction.guildId)) {
    try {
      await authorize(directory, actor, "raid.manage", { teamId: team.id });
      mine.push(team);
    } catch (err) {
      if (!(err instanceof AccessDenied)) throw err;
      starting ||= err.rule === "cache-not-ready";
    }
  }
  return mine.length ? mine : starting ? RESULTS_TEXT.starting : RESULTS_TEXT.officersOnly;
}

/** The private message: a team's results on a page, with a refusal on top. */
async function draw(interaction: Interaction, actor: Actor, at: { teamId?: string; page?: number; n?: number; said?: string } = {}) {
  const teams = await myTeams(interaction, actor);
  if (typeof teams === "string") return only(teams);
  const team = at.teamId ? teams.find((t) => t.id === at.teamId) : teams[0];
  if (!team) return only(RESULTS_TEXT.notHere);
  const { weekStart, timezone, results } = await lockoutResults(directoryOf(interaction), actor, team.id);
  const pages = Math.max(1, Math.ceil(results.length / RESULTS_PAGE));
  const page = Math.min(at.page ?? 0, pages - 1);
  const site = frontPage();
  const message = box(...(at.said ? [at.said, ""] : []), RESULTS_TEXT.title(lockoutDates(weekStart, timezone)), ...(results.length ? [] : [RESULTS_TEXT.none, ...(site ? [RESULTS_TEXT.earlier] : [])]));
  if (teams.length > 1)
    message.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId(`${RESULTS_PREFIX}team`).addOptions(teams.slice(0, 25).map((t) => ({ label: t.name, value: t.id, default: t.id === team.id }))),
      ),
    );
  for (const result of results.slice(page * RESULTS_PAGE, (page + 1) * RESULTS_PAGE))
    message.addTextDisplayComponents(text(RESULTS_TEXT.raid(escapeName(result.raid.name), local(result.startsAt, timezone).toFormat("ccc")))).addActionRowComponents(raidMenu(result, timezone, page, at.n ?? 0));
  const foot = new ActionRowBuilder<ButtonBuilder>();
  const turn = (to: number, label: string) => new ButtonBuilder().setCustomId(`${RESULTS_PREFIX}page:${team.id}:${to}`).setLabel(label).setStyle(ButtonStyle.Secondary);
  if (page > 0) foot.addComponents(turn(page - 1, RESULTS_TEXT.back));
  if (page < pages - 1) foot.addComponents(turn(page + 1, RESULTS_TEXT.next));
  if (site) foot.addComponents(new ButtonBuilder().setURL(`${site}schedule?guild=${team.guildId}&team=${team.id}`).setLabel(RESULTS_TEXT.more).setStyle(ButtonStyle.Link));
  if (foot.components.length) message.addActionRowComponents(foot);
  return { components: [message], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const reply = await draw(interaction, await actorOf(interaction));
  await interaction.reply({ ...reply, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
}

/** A raid's team, lockout and guild, only if it's in this server. */
async function raidHere(serverId: string | null, raidId: string) {
  const raid = await prisma.raid.findUnique({ where: { id: raidId }, select: { teamId: true, weekStart: true, night: { select: { team: { select: { guild: true } } } } } });
  return raid && serverId && raid.night.team.guild.serverId === serverId ? { teamId: raid.teamId, weekStart: raid.weekStart, guild: raid.night.team.guild } : undefined;
}

export async function handleComponent(interaction: ButtonInteraction | StringSelectMenuInteraction): Promise<void> {
  const [, action, id = "", second = "", third = "", fourth = "", ...rest] = interaction.customId.split(":");
  const actor = await actorOf(interaction);
  const update = async (at: Parameters<typeof draw>[2]) => void (await interaction.update(await draw(interaction, actor, at)));
  const value = interaction.isStringSelectMenu() ? (interaction.values[0] ?? "") : "";
  if (interaction.isStringSelectMenu() && action === "team" && UUID.test(value)) return update({ teamId: value });
  if (interaction.isButton() && action === "page" && UUID.test(id) && /^\d{1,2}$/.test(second) && !third) return update({ teamId: id, page: Number(second) });
  const picked = value === "blank" ? null : /^\d{1,2}$/.test(value) ? Number(value) : undefined;
  const raid = interaction.isStringSelectMenu() && action === "set" && UUID.test(id) && UUID.test(second) && /^\d{1,2}$/.test(third) && /^\d$/.test(fourth) && !rest.length && picked !== undefined ? await raidHere(interaction.guildId, id) : undefined;
  if (!raid) return void (await interaction.update(only(RESULTS_TEXT.notHere)));
  let said: string | undefined;
  try {
    await setRaidResult(directoryOf(interaction), actor, { raidId: id, raidNightId: second, bossesDown: picked });
    if (lockoutOver(raid.guild, raid)) said = RESULTS_TEXT.savedEarlier(lockoutDates(raid.weekStart, raid.guild.timezone));
  } catch (err) {
    // Someone who's no longer an officer is told so by the redraw.
    const code = raidRefusal(err);
    if (!code && !(err instanceof AccessDenied)) throw err;
    said = code && RESULTS_TEXT.refusal(code);
  }
  return update({ teamId: raid.teamId, page: Number(third), n: (Number(fourth) + 1) % 10, said });
}
