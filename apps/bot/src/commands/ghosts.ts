import {
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import {
  GHOST_BATCH_LIMIT,
  GHOST_PRESETS,
  GhostsNotAllowed,
  addGhosts,
  listGhosts,
  removeGhosts,
  setUpTestGuild,
  type GhostPreset,
} from "@ready-check/core/ghosts.js";
import { RoleNotMappable } from "@ready-check/core/guildRoles.js";
import { memberDirectory } from "../lib/memberDirectory.js";
import { personFor } from "../lib/people.js";

// /ghosts (C6): ghost test raiders on staging. Registered only when
// ghostsAllowed(); core checks again on every call, and checks the caller's
// standing (ghosts.manage, officers) as for any other change.

const PRESET_LABELS: Record<GhostPreset, string> = {
  full40: "Full 40, balanced",
  shortHealers: "40, short on healers",
  hybrids: "Hybrids with off-specs",
  alts: "Players with alts",
  trialsFreelancers: "Trials and Free Lancers",
};

export const data = new SlashCommandBuilder()
  .setName("ghosts")
  .setDescription("Staging only: pretend raiders for testing")
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName("setup")
      .setDescription("Give this server a test guild and team (server owner)")
      .addRoleOption((o) => o.setName("leader-role").setDescription("A role you hold, mapped as guild leader").setRequired(true)),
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
          .addChoices(...GHOST_PRESETS.map((p) => ({ name: PRESET_LABELS[p], value: p }))),
      )
      .addIntegerOption((o) =>
        o.setName("count").setDescription(`How many (the preset's size if left out)`).setMinValue(1).setMaxValue(GHOST_BATCH_LIMIT),
      )
      .addStringOption((o) => o.setName("seed").setDescription("Any word; the same seed gives the same names"))
      .addStringOption((o) => o.setName("team").setDescription("Which team (the only team if left out)").setAutocomplete(true)),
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

const reply = (interaction: ChatInputCommandInteraction, content: string) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

async function serverGuild(serverId: string) {
  return prisma.guild.findFirst({ where: { serverId }, orderBy: { createdAt: "asc" }, include: { teams: true } });
}

/** The team picker: this server's guild's teams whose names contain what's typed (a team's id is its value). */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const serverId = interaction.guildId;
  const guild = serverId ? await serverGuild(serverId) : null;
  const typed = interaction.options.getFocused().toLowerCase();
  const teams = (guild?.teams ?? []).filter((t) => t.name.toLowerCase().includes(typed)).slice(0, 25);
  await interaction.respond(teams.map((t) => ({ name: t.name.slice(0, 100), value: t.id })));
}

export async function execute(interaction: ChatInputCommandInteraction, client: Client): Promise<void> {
  const serverId = interaction.guildId;
  if (!serverId) return void (await reply(interaction, "Use this in a server."));
  const directory = memberDirectory(client);
  const actor: Actor = { kind: "person", person: await personFor(interaction.user) };
  const sub = interaction.options.getSubcommand();

  try {
    if (sub === "setup") {
      const role = interaction.options.getRole("leader-role", true);
      await setUpTestGuild(directory, actor, { serverId, leaderRoleId: role.id });
      return void (await reply(interaction, `Set up **Test Guild** with **Test Team**, and <@&${role.id}> as its guild leader role.`));
    }

    const guild = await serverGuild(serverId);
    if (!guild) return void (await reply(interaction, "This server has no guild yet. Run `/ghosts setup` first."));

    // A pick from the list is the team's id; a typed name works too.
    const teamName = interaction.options.getString("team");
    const team = teamName
      ? guild.teams.find((t) => t.id === teamName || t.name.toLowerCase() === teamName.toLowerCase())
      : guild.teams.length === 1
        ? guild.teams[0]
        : undefined;

    if (sub === "add") {
      if (!team) return void (await reply(interaction, teamName ? `No team called **${teamName}**.` : "Pick a team with `team:`."));
      const preset = interaction.options.getString("preset", true) as GhostPreset;
      const people = await addGhosts(directory, actor, {
        guildId: guild.id,
        teamId: team.id,
        preset,
        count: interaction.options.getInteger("count") ?? undefined,
        seed: interaction.options.getString("seed") ?? undefined,
      });
      return void (await reply(interaction, `👻 Added ${people.length} ghost raiders to **${team.name}** (${PRESET_LABELS[preset]}).`));
    }

    if (sub === "list") {
      const ghosts = await listGhosts(guild.id);
      if (ghosts.length === 0) return void (await reply(interaction, "No ghost raiders here."));
      const lines = ghosts.map((g) => {
        const main = g.characters.find((ch) => ch.isMain)?.character;
        const alts = g.characters.length - 1;
        const name = main ? `${main.firstName} ${main.lastName}` : g.person.displayName;
        const kind = g.type === "RAIDER" ? "" : g.type === "TRIAL" ? " · Trial" : " · Free Lancer";
        return `👻 ${name} · ${main?.class.toLowerCase() ?? "?"}${kind}${alts > 0 ? ` · ${alts} alt${alts > 1 ? "s" : ""}` : ""} (${g.team.name})`;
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
      if (teamName && !team) return void (await reply(interaction, `No team called **${teamName}**.`));
      const removed = await removeGhosts(directory, actor, { guildId: guild.id, teamId: team && teamName ? team.id : undefined });
      return void (await reply(interaction, removed ? `Removed ${removed} ghost raiders.` : "No ghost raiders to remove."));
    }
  } catch (err) {
    if (err instanceof GhostsNotAllowed) return void (await reply(interaction, "Ghost raiders are only allowed on staging."));
    if (err instanceof AccessDenied) return void (await reply(interaction, "You can't do that here. Ghosts need an officer of this server's guild."));
    if (err instanceof RoleNotMappable) return void (await reply(interaction, "That role can't be mapped. Pick a normal role you hold."));
    if (err instanceof RangeError) return void (await reply(interaction, err.message));
    throw err;
  }
}
