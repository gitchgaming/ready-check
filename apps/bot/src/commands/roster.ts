import { InteractionContextType, MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type BaseInteraction, type ChatInputCommandInteraction, type MessageComponentInteraction } from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, checkAccess, type Actor, type MemberDirectory } from "@ready-check/core/accessControl.js";
import { freelancersWithNoTeam } from "@ready-check/core/freelancers.js";
import { getRoster, listTeams, TeamRemoved } from "@ready-check/core/teams.js";
import { personFor } from "../lib/people.js";
import { ROSTER_PREFIX, ROSTER_TEXT, rosterMessage, rosterNotice, type RosterAction, type RosterTeam } from "../lib/rosterView.js";
import { directoryOf, serverGuilds } from "./join.js";

// /roster (E6.2): a team's roster, privately, for officers (roster.view)
// until E10, the same people, order and words as the site's roster page.
// Every press and pick reruns core as the presser; nothing is trusted from
// the ids but which team and page to try.

const base = new SlashCommandBuilder()
  .setName("roster")
  .setDescription("See a team's roster (officers)")
  .setContexts(InteractionContextType.Guild);
// While several teams are switched off, a guild has one team: no team to pick
// (registered as the process starts, with the switches it reads).
export const data = featureOn("multipleTeams") ? base.addStringOption((o) => o.setName("team").setDescription("Which team").setAutocomplete(true)) : base;

type Visible = { id: string; label: string; guildName: string; counts: RosterTeam["counts"] };
type Refusal = "officersOnly" | "starting";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actorOf = async (interaction: BaseInteraction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });

function refusalOf(err: unknown): Refusal | undefined {
  if (!(err instanceof AccessDenied)) return undefined;
  return err.rule === "cache-not-ready" ? "starting" : "officersOnly";
}

/**
 * The live teams of this server's guilds that this person may see, guilds
 * oldest first and each guild's teams in the order they were made (the
 * site's order). The refusal says why there are none, when access is why.
 */
async function visibleTeams(directory: MemberDirectory, actor: Actor, serverId: string | null): Promise<{ teams: Visible[]; refusal?: Refusal; anyGuild: boolean }> {
  const guilds = serverId ? await serverGuilds(serverId) : [];
  const teams: Visible[] = [];
  let refusal: Refusal | undefined;
  let allowed = false;
  for (const guild of guilds) {
    try {
      const list = await listTeams(directory, actor, guild.id);
      allowed = true;
      for (const t of list) teams.push({ id: t.id, label: t.name, guildName: guild.name, counts: t.counts });
    } catch (err) {
      const why = refusalOf(err);
      if (!why) throw err;
      if (why === "starting" || !refusal) refusal = why;
    }
  }
  const several = guilds.length > 1;
  for (const t of teams) {
    // The team's own people; the guild's Freelancers belong to every team (feature 3).
    const people = t.counts.raiders + t.counts.trials;
    t.label = `${t.label} (${people})${several ? ` · ${t.guildName}` : ""}`;
  }
  return { teams, refusal: allowed ? undefined : (refusal ?? "officersOnly"), anyGuild: guilds.length > 0 };
}

/** The team picker: only teams this person may see in this server; nothing on a cold cache or for anyone else. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const typed = interaction.options.getFocused().toLowerCase();
  const { teams } = await visibleTeams(directoryOf(interaction), await actorOf(interaction), interaction.guildId);
  await interaction.respond(
    teams
      .filter((t) => t.label.toLowerCase().includes(typed))
      .slice(0, 25)
      .map((t) => ({ name: t.label.slice(0, 100), value: t.id })),
  );
}

type Drawn = ReturnType<typeof rosterMessage> | ReturnType<typeof rosterNotice>;

/** The roster of `teamId` (or the first team this person may see) at `page`, or the notice that answers instead. */
async function draw(interaction: BaseInteraction, teamId: string | null, page: number): Promise<Drawn> {
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  // A named team that isn't a live team of this server's guilds is gone, whoever asks
  // (an officer of its own guild elsewhere included); the guild comes from the team row.
  if (teamId !== null) {
    const row = UUID.test(teamId) ? await prisma.team.findUnique({ where: { id: teamId }, select: { removedAt: true, guild: { select: { serverId: true } } } }) : null;
    if (!row || row.removedAt || row.guild.serverId !== interaction.guildId) return rosterNotice(ROSTER_TEXT.teamGone);
  }
  const visible = await visibleTeams(directory, actor, interaction.guildId);
  if (visible.refusal) return rosterNotice(ROSTER_TEXT[visible.refusal]);
  if (!visible.anyGuild) return rosterNotice(ROSTER_TEXT.noGuild);
  if (visible.teams.length === 0) return rosterNotice(ROSTER_TEXT.noTeams);

  // A team from another server, removed, or not a team at all: the same answer.
  const id = teamId ?? visible.teams[0]!.id;
  const picked = UUID.test(id) ? visible.teams.find((t) => t.id === id) : undefined;
  // Only teams this person may see in this server can be picked; getRoster checks access again.
  if (!picked) return rosterNotice(ROSTER_TEXT.teamGone);
  try {
    const entries = await getRoster(directory, actor, picked.id);
    const row = await prisma.team.findUniqueOrThrow({ where: { id: picked.id } });
    const team: RosterTeam = { id: picked.id, name: row.name, guildName: picked.guildName, counts: picked.counts };
    // Freelancers with no team yet, for those who may pick their teams (on the site, until slice 6).
    const noTeam = (await checkAccess(directory, actor, "freelancer.manage", { guildId: row.guildId }))
      ? (await freelancersWithNoTeam(directory, actor, row.guildId)).map((f) => f.character ?? f.displayName)
      : [];
    const manage = await checkAccess(directory, actor, "roster.manage", { teamId: picked.id });
    return rosterMessage(team, entries, page, new Date(), visible.teams.map((t) => ({ id: t.id, label: t.label })), noTeam, { manage });
  } catch (err) {
    if (err instanceof TeamRemoved) return rosterNotice(ROSTER_TEXT.teamGone);
    const why = refusalOf(err);
    if (why) return rosterNotice(ROSTER_TEXT[why]);
    throw err;
  }
}

const strip = (m: Drawn) => ({ components: m.components, flags: m.flags, allowedMentions: m.allowedMentions });

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const drawn = await draw(interaction, interaction.options.getString("team"), 0);
  await interaction.reply({ ...strip(drawn), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
}

/** Previous, Next, Refresh and the team dropdown (rc-roster:<action>:<teamId>:<page>): redrawn in place, as the presser. */
export async function handleComponent(interaction: MessageComponentInteraction): Promise<void> {
  const [action, teamId = "", pageText = "0"] = interaction.customId.slice(ROSTER_PREFIX.length).split(":") as [RosterAction, string?, string?];
  const shown = Number.parseInt(pageText, 10) || 0;
  let target: { team: string; page: number };
  if (action === "team" && interaction.isStringSelectMenu()) target = { team: interaction.values[0] ?? "", page: 0 };
  else if (action === "prev") target = { team: teamId, page: shown - 1 };
  else if (action === "next") target = { team: teamId, page: shown + 1 };
  else target = { team: teamId, page: shown };
  await interaction.update(strip(await draw(interaction, target.team, target.page)));
}

export { ROSTER_PREFIX };
