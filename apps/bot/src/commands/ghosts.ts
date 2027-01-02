import { escapeName } from "../lib/escape.js";
import {
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
} from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { prisma } from "@ready-check/core/db.js";
import {
  GHOST_BATCH_LIMIT,
  shownGhostPresets,
  GhostsNotAllowed,
  LeaderRoleNotHeld,
  NotAGhost,
  addGhosts,
  ghostToBe,
  ghostsAskToJoin,
  ghostsInServer,
  listGhosts,
  removeGhosts,
  serverTestGuild,
  setUpTestGuild,
  type GhostPreset,
} from "@ready-check/core/ghosts.js";
import { RoleNotMappable } from "@ready-check/core/guildRoles.js";
import { SeedNameTaken, SeedRunning, seedGuild, type SeedResult } from "@ready-check/core/seed.js";
import { clearScenario, loadScenario, ScenarioBlocked, SCENARIOS, SCENARIO_NAMES, isScenario, type ScenarioResult } from "@ready-check/core/scenarios.js";
import { raidTime } from "@ready-check/core/time.js";
import { memberDirectory } from "../lib/memberDirectory.js";
import { frontPage } from "./site.js";
import { realPersonFor } from "../lib/people.js";
import { startActing, stopActing } from "../lib/actingAs.js";
import { autocomplete as guildAutocomplete, serverGuilds } from "./join.js";

// /ghosts (C6): ghost test raiders on staging. Registered only when
// ghostsAllowed(); core checks again on every call, and checks the caller's
// standing (ghosts.manage, officers) as for any other change.

const PRESET_LABELS: Record<GhostPreset, string> = {
  full40: "Full 40, balanced",
  shortHealers: "40, short on healers",
  hybrids: "Hybrids with off-specs",
  alts: "Players with alts",
  trialsFreelancers: "Trials and Freelancers",
};

export const data = new SlashCommandBuilder()
  .setName("ghosts")
  .setDescription("Staging only: pretend raiders for testing")
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName("setup")
      .setDescription("Give this server's guild a test team, making a test guild if it has none")
      .addRoleOption((o) => o.setName("leader-role").setDescription("A role you hold, mapped as guild leader if you can't manage teams yet").setRequired(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("Add ghost raiders to a team")
      .addStringOption((o) =>
        o
          .setName("preset")
          .setDescription("Which kind of pool")
          .setRequired(true)
          .addChoices(...shownGhostPresets().map((p) => ({ name: PRESET_LABELS[p], value: p }))),
      )
      .addIntegerOption((o) =>
        o.setName("count").setDescription(`How many (the preset's size if left out)`).setMinValue(1).setMaxValue(GHOST_BATCH_LIMIT),
      )
      .addStringOption((o) => o.setName("seed").setDescription("Any word; the same seed gives the same names"))
      .addStringOption((o) => o.setName("team").setDescription("Which team (the only team if left out)").setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("be")
      .setDescription("Act as a ghost (a new visitor if ghost is left empty) until /ghosts be-me")
      .addStringOption((o) =>
        o.setName("ghost").setDescription("Empty: a new visitor. Lists ghosts once they've been in a guild here").setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) => sub.setName("be-me").setDescription("Stop acting as a ghost and be yourself again"))
  .addSubcommand((sub) =>
    sub
      .setName("ask")
      .setDescription("Have new ghosts ask to join a guild, so there are requests to review")
      .addIntegerOption((o) => o.setName("count").setDescription("How many (3 if left out)").setMinValue(1).setMaxValue(GHOST_BATCH_LIMIT))
      .addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("seed")
      .setDescription("Fill this guild with about 60 test people: Main Raid, Alt Raid and 6 requests waiting")
      .addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("scenario")
      .setDescription("Replace every ghost here with a fresh test setup")
      .addStringOption((o) =>
        o
          .setName("name")
          .setDescription("Which scenario, or Clear to take the last one away")
          .setRequired(true)
          .addChoices(...SCENARIO_NAMES.map((n) => ({ name: SCENARIOS[n].title, value: n })), { name: "Clear (take the last scenario away)", value: "clear" }),
      )
      .addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true)),
  )
  .addSubcommand((sub) => sub.setName("list").setDescription("List this server's ghost raiders"))
  .addSubcommand((sub) =>
    sub
      .setName("remove")
      .setDescription("Remove ghost raiders")
      .addStringOption((o) =>
        o.setName("team").setDescription("Only this team's (every team's if left out)").setAutocomplete(true),
      ),
  );

/** A private answer; once deferred (every subcommand but be-me), it fills in the "thinking…" reply. */
const reply = (interaction: ChatInputCommandInteraction, content: string) =>
  interaction.deferred || interaction.replied
    ? interaction.editReply({ content, allowedMentions: { parse: [] } })
    : interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** What /ghosts setup did, naming the guild and team ghosts now go to. */
export function setupReply(done: { guildName: string; teamName: string; madeGuild: boolean; madeTeam: boolean }): string {
  const guild = `**${escapeName(done.guildName)}**`;
  const team = `**${escapeName(done.teamName)}**`;
  if (done.madeGuild) return `Made the guild ${guild} with the team ${team}. \`/ghosts add\` puts ghosts there.`;
  if (done.madeTeam) return `Added the team ${team} to ${guild}. \`/ghosts add\` puts ghosts there.`;
  return `${guild} already has a team, ${team}. \`/ghosts add\` can use it.`;
}

/** What /ghosts seed did (E5): the counts, where the requests went, and the way back. */
export function seedReply(result: SeedResult, officerChannelId: string | null): string {
  const guild = `**${escapeName(result.guildName)}**`;
  const signUps = result.signedUp ? ` Freelancers signed up for the next nights: ${result.signedUp} sign-up${result.signedUp === 1 ? "" : "s"}.` : "";
  if (result.already) return `${guild} already has the test people.${signUps || " Nothing new to add."}`;
  const requests =
    result.pending === 0
      ? ""
      : officerChannelId
        ? ` ${result.pending} join request${result.pending === 1 ? " was" : "s were"} posted in <#${officerChannelId}>.`
        : ` ${result.pending} join request${result.pending === 1 ? " is" : "s are"} waiting; set an officer channel on the site to get them posted.`;
  return (
    `👻 Added ${result.added} test people to ${guild}: ${[
      // With several teams off, everyone's on the guild's one team.
      featureOn("multipleTeams") ? `${result.mainRaid} on Main Raid, ${result.altRaid} on Alt Raid` : `${result.mainRaid} on the team`,
      `${result.freelancers} Freelancers`,
    ].join(", ")}.` +
    `${signUps}${requests} \`/ghosts remove\` takes it all away.`
  );
}

/** What /ghosts scenario did: the scenario, its night and where to start. */
export function scenarioReply(result: ScenarioResult, site = frontPage()): string {
  const scenario = SCENARIOS[result.scenario];
  const kind = result.night.kind === "MANDATORY" ? "Mandatory night" : "Optional night";
  const lineup = `[Open the lineup](${site}lineup?night=${result.night.id})`;
  const night = `[Open the night](${site}night?id=${result.night.id})`;
  // A night under way is tested on its Night page first.
  const started = result.night.startsAt.getTime() <= Date.now();
  const links = site ? `\n${started ? `${night} · ${lineup}` : `${lineup} · ${night}`}` : "";
  const before = result.cleared.nights || result.cleared.ghosts ? `-# First removed the last setup: ${result.cleared.nights} scenario night${result.cleared.nights === 1 ? "" : "s"} and all ${result.cleared.ghosts} ghosts.\n` : "";
  return (
    `${before}👻 **${scenario.title}** is ready in **${escapeName(result.guildName)}**, on **${escapeName(result.teamName)}**, with ${result.ghosts} ghosts.\n` +
    `${scenario.summary}\n${kind}: ${raidTime(result.night.startsAt)}${links}\n` +
    "-# `/ghosts scenario` again gives a fresh one, and Clear takes it away. Your team, nights and settings aren't changed."
  );
}

function clearReply(cleared: { nights: number; ghosts: number }): string {
  if (!cleared.nights && !cleared.ghosts) return "Nothing to clear: no scenario nights or ghosts here.";
  return `Removed ${cleared.nights} scenario night${cleared.nights === 1 ? "" : "s"} and all ${cleared.ghosts} ghosts. Your team, nights and settings weren't changed.`;
}

/** Why /ghosts add has no team to use. */
export function noTeamReply(guild: { name: string; teams: unknown[] }, typed: string | null): string {
  if (guild.teams.length === 0) return `**${escapeName(guild.name)}** has no team yet. Run \`/ghosts setup\` to add one.`;
  if (typed) return `No team called **${escapeName(typed)}** in **${escapeName(guild.name)}**.`;
  return "Pick a team with `team:`.";
}

/** The team picker: this server's guild's teams whose names contain what's typed (a team's id is its value). */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true).name;
  if (focused === "guild") return guildAutocomplete(interaction);
  if (focused === "ghost") return ghostAutocomplete(interaction);
  const serverId = interaction.guildId;
  const guild = serverId ? await serverTestGuild(serverId) : null;
  const typed = interaction.options.getFocused().toLowerCase();
  const teams = (guild?.teams ?? []).filter((t) => t.name.toLowerCase().includes(typed)).slice(0, 25);
  await interaction.respond(teams.map((t) => ({ name: t.name.slice(0, 100), value: t.id })));
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: "asked to join",
  APPROVED: "member",
  DECLINED: "declined",
  LEFT: "left",
  ARCHIVED: "archived",
  WITHDRAWN: "withdrew",
  REMOVED: "removed",
};

/** One ghost as the picker and replies name them: "👻 Thalion Frostward (YIKES: asked to join)". */
export function ghostLabel(g: { name: string; memberships: { guildName: string; status: string }[] }): string {
  const where = g.memberships.map((m) => `${m.guildName}: ${STATUS_LABELS[m.status] ?? m.status.toLowerCase()}`).join(", ");
  return `👻 ${g.name}${where ? ` (${where})` : ""}`;
}

/** The ghost picker: this server's live ghosts whose names contain what's typed (the value is the ghost's person id). */
async function ghostAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const serverId = interaction.guildId;
  const typed = interaction.options.getFocused().toLowerCase();
  const ghosts = serverId ? await ghostsInServer(serverId) : [];
  await interaction.respond(
    ghosts
      .filter((g) => g.name.toLowerCase().includes(typed))
      .slice(0, 25)
      .map((g) => ({ name: ghostLabel(g).slice(0, 100), value: g.id })),
  );
}

/** What /ghosts be says: who they are now and how to stop. */
export function beReply(name: string, fresh: boolean): string {
  const who = fresh ? `a new ghost visitor, **${escapeName(name)}**, with no characters and no guild` : `**${escapeName(name)}**`;
  return (
    `👻 You're now ${who}. \`/join\`, Ask to join buttons and other commands treat you as them. ` +
    "`/ghosts` still knows it's you. Run `/ghosts be-me` to be yourself again (a deploy does it too)."
  );
}

export async function execute(interaction: ChatInputCommandInteraction, client: Client): Promise<void> {
  const serverId = interaction.guildId;
  if (!serverId) return void (await reply(interaction, "Use this in a server."));
  const directory = memberDirectory(client);
  const actor: Actor = { kind: "person", person: await realPersonFor(interaction.user) };
  const sub = interaction.options.getSubcommand();
  // Adding 40 ghosts, seeding or removing takes longer than Discord's 3 seconds
  // to answer, so every subcommand that touches the database answers "thinking…" first.
  if (sub !== "be-me") await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    if (sub === "be-me") {
      const was = stopActing(interaction.user.id);
      return void (await reply(interaction, was ? "You're yourself again." : "You weren't acting as a ghost."));
    }

    if (sub === "be") {
      const ghostId = interaction.options.getString("ghost") ?? undefined;
      const ghost = await ghostToBe(directory, actor, { serverId, ghostId });
      startActing(interaction.user.id, ghost.id);
      const named = ghostId ? (await ghostsInServer(serverId)).find((g) => g.id === ghost.id)?.name : undefined;
      return void (await reply(interaction, beReply(named ?? ghost.displayName, !ghostId)));
    }

    if (sub === "ask") {
      const guilds = await serverGuilds(serverId);
      const picked = interaction.options.getString("guild");
      const target = picked ? guilds.find((g) => g.id === picked) : guilds.length === 1 ? guilds[0] : undefined;
      if (guilds.length === 0) return void (await reply(interaction, "This server has no guild yet. Run `/ghosts setup` first."));
      if (!target) return void (await reply(interaction, picked ? "That guild no longer exists." : "This server has more than one guild. Pick one with `guild:`."));
      const count = interaction.options.getInteger("count") ?? 3;
      const asked = await ghostsAskToJoin(directory, actor, { guildId: target.id, serverId, count });
      const guildName = `**${escapeName(target.name)}**`;
      if (asked.length === 0) return void (await reply(interaction, `${guildName} already has as many requests waiting as it can hold.`));
      const short = asked.length < count ? ` (${guildName} is full, so ${count - asked.length} didn't ask)` : "";
      return void (await reply(interaction, `👻 ${asked.length} ghost${asked.length === 1 ? "" : "s"} asked to join ${guildName}${short}. Their requests are waiting for an officer.`));
    }

    if (sub === "seed") {
      const guilds = await serverGuilds(serverId);
      const picked = interaction.options.getString("guild");
      const target = picked ? guilds.find((g) => g.id === picked) : guilds.length === 1 ? guilds[0] : undefined;
      if (guilds.length === 0) return void (await reply(interaction, "This server has no guild yet. Run `/ghosts setup` first."));
      if (!target) return void (await reply(interaction, picked ? "That guild no longer exists." : "This server has more than one guild. Pick one with `guild:`."));
      try {
        const result = await seedGuild(directory, actor, { guildId: target.id, serverId });
        const guild = await prisma.guild.findUnique({ where: { id: target.id }, select: { alertsChannelId: true } });
        return void (await interaction.editReply({ content: seedReply(result, guild?.alertsChannelId ?? null), allowedMentions: { parse: [] } }));
      } catch (err) {
        const known = errorReply(err);
        if (known) return void (await interaction.editReply({ content: known, allowedMentions: { parse: [] } }));
        throw err;
      }
    }

    if (sub === "scenario") {
      const guilds = await serverGuilds(serverId);
      const picked = interaction.options.getString("guild");
      const target = picked ? guilds.find((g) => g.id === picked) : guilds.length === 1 ? guilds[0] : undefined;
      if (guilds.length === 0) return void (await reply(interaction, "This server has no guild yet. Set one up on the site, or run `/ghosts setup`."));
      if (!target) return void (await reply(interaction, picked ? "That guild no longer exists." : "This server has more than one guild. Pick one with `guild:`."));
      const name = interaction.options.getString("name", true);
      if (name === "clear") {
        const cleared = await clearScenario(directory, actor, { guildId: target.id });
        return void (await reply(interaction, clearReply(cleared)));
      }
      if (!isScenario(name)) return void (await reply(interaction, "No such scenario. Pick one from the list."));
      return void (await reply(interaction, scenarioReply(await loadScenario(directory, actor, { guildId: target.id, serverId, scenario: name }))));
    }

    if (sub === "setup") {
      const role = interaction.options.getRole("leader-role", true);
      const done = await setUpTestGuild(directory, actor, { serverId, leaderRoleId: role.id });
      return void (await reply(interaction, setupReply(done)));
    }

    const guild = await serverTestGuild(serverId);
    if (!guild) return void (await reply(interaction, "This server has no guild yet. Run `/ghosts setup` first."));

    // A pick from the list is the team's id; a typed name works too.
    const teamName = interaction.options.getString("team");
    const team = teamName
      ? guild.teams.find((t) => t.id === teamName || t.name.toLowerCase() === teamName.toLowerCase())
      : guild.teams.length === 1
        ? guild.teams[0]
        : undefined;

    if (sub === "add") {
      if (!team) return void (await reply(interaction, noTeamReply(guild, teamName)));
      const preset = interaction.options.getString("preset", true) as GhostPreset;
      const people = await addGhosts(directory, actor, {
        guildId: guild.id,
        teamId: team.id,
        preset,
        count: interaction.options.getInteger("count") ?? undefined,
        seed: interaction.options.getString("seed") ?? undefined,
      });
      return void (await reply(interaction, `👻 Added ${people.length} ghost raiders to **${escapeName(team.name)}** (${PRESET_LABELS[preset]}).`));
    }

    if (sub === "list") {
      const ghosts = await listGhosts(guild.id);
      if (ghosts.length === 0) return void (await reply(interaction, "No ghost raiders here."));
      const lines = ghosts.map((g) => {
        const main = g.characters.find((ch) => ch.isMain)?.character;
        const alts = g.characters.length - 1;
        const name = main ? `${main.firstName} ${main.lastName}` : g.person.displayName;
        const kind = g.type === "RAIDER" ? "" : g.type === "TRIAL" ? " · Trial" : " · Freelancer";
        return `👻 ${name} · ${main?.class.toLowerCase() ?? "?"}${kind}${alts > 0 ? ` · ${alts} alt${alts > 1 ? "s" : ""}` : ""} (${g.team?.name ?? "the whole guild"})`;
      });
      let text = `**${ghosts.length} ghost raiders**\n`;
      for (const [i, line] of lines.entries()) {
        if (text.length + line.length > 1900) {
          text += `…and ${lines.length - i} more`;
          break;
        }
        text += `${line}\n`;
      }
      return void (await reply(interaction, text));
    }

    if (sub === "remove") {
      if (teamName && !team) return void (await reply(interaction, `No team called **${escapeName(teamName)}**.`));
      const removed = await removeGhosts(directory, actor, { guildId: guild.id, teamId: team && teamName ? team.id : undefined });
      return void (await reply(interaction, removed ? `Removed ${removed} ghost raiders.` : "No ghost raiders to remove."));
    }
  } catch (err) {
    const known = errorReply(err);
    if (known) return void (await reply(interaction, known));
    throw err;
  }
}

/** The sentence for a refusal the ghost commands expect, or undefined. */
function errorReply(err: unknown): string | undefined {
  if (err instanceof GhostsNotAllowed) return "Ghost raiders are only allowed on staging.";
  if (err instanceof AccessDenied) return "You can't do that here. Ghosts need an officer of this server's guild.";
  if (err instanceof LeaderRoleNotHeld) return "Pick a role you hold for `leader-role:`.";
  if (err instanceof RoleNotMappable) return "That role can't be mapped. Pick a normal role you hold.";
  if (err instanceof NotAGhost) return "That ghost isn't here any more. Pick one from the list.";
  // Its own sentence: "A seed is already running for … Try again when it finishes."
  if (err instanceof SeedRunning) return err.message;
  if (err instanceof SeedNameTaken) return err.message;
  if (err instanceof RangeError) return err.message;
  if (err instanceof ScenarioBlocked) return err.message;
  return undefined;
}
