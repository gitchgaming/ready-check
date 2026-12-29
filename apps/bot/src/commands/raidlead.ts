import { prisma } from "@ready-check/core/db.js";
import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type Client } from "discord.js";
import { authorize, AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { personFor } from "../lib/people.js";
import { cleanParagraph } from "@ready-check/core/guilds.js";
import { JOIN_POST_MESSAGE_MAX, directoryOf, joinPost, serverGuilds, autocomplete as guildAutocomplete } from "./join.js";
import { executeRequests } from "../interactions/requestsList.js";
import * as nights from "./raidleadNights.js";
import * as officerAttendance from "./raidleadAttendance.js";

// /raidlead (E3): the officers' commands, together so a server can hide them
// from raiders in its Integrations settings. For now one: join-post, which
// posts a Join button in this channel, with what it's for and an optional
// message from the officer (new action join.post, officers; it writes
// nothing, so it isn't audited), and requests (E6.4, interactions/requestsList.ts):
// the guild's join requests privately, to approve and decline. Phase 2 adds more here.

export const TEXT = {
  noGuild: "This server has no guild on Ready Check yet.",
  pickGuild: "This server has more than one guild. Pick one with the guild option.",
  guildGone: "This guild no longer exists.",
  notOfficer: "Only officers and guild leaders of this guild can post its Join button.",
  starting: "Ready Check is starting up. Try again in a minute.",
  cantPost: "I can't post in this channel. Check my permissions here, or use another channel.",
  posted: "Posted. Anyone in this server can ask to join from it.",
  noOfficerChannel: "No officer channel yet: requests won't be posted anywhere. A guild leader can pick one on the site's setup page.",
  badMessage: `Your message can be at most ${JOIN_POST_MESSAGE_MAX} characters, with no hidden characters. Nothing was posted.`,
} as const;

export const data = officerAttendance.addAttendanceCommand(nights.addNightCommands(new SlashCommandBuilder()
  .setName("raidlead")
  .setDescription("Officers' commands")
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName("join-post")
      .setDescription("Post an Ask to join button in this channel")
      .addStringOption((o) =>
        o
          .setName("message")
          .setDescription("Optional: a message from the officers, shown on the post")
          .setMaxLength(JOIN_POST_MESSAGE_MAX),
      )
      .addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName("requests")
      .setDescription("See and decide this guild's join requests")
      .addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true)),
  )));

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  if (await officerAttendance.autocomplete(interaction)) return;
  if (await nights.autocomplete(interaction)) return;
  await guildAutocomplete(interaction);
}

const reply = (interaction: ChatInputCommandInteraction, content: string) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

export async function execute(interaction: ChatInputCommandInteraction, _client?: Client): Promise<void> {
  if (interaction.options.getSubcommand(false) === "requests") return executeRequests(interaction);
  if (await officerAttendance.execute(interaction)) return;
  if (await nights.execute(interaction)) return;
  const serverId = interaction.guildId;
  const guilds = serverId ? await serverGuilds(serverId) : [];
  if (guilds.length === 0) return void (await reply(interaction, TEXT.noGuild));
  const picked = interaction.options.getString("guild");
  const guild = picked ? guilds.find((g) => g.id === picked) : guilds.length === 1 ? guilds[0] : undefined;
  if (!guild) return void (await reply(interaction, picked ? TEXT.guildGone : TEXT.pickGuild));

  const actor: Actor = { kind: "person", person: await personFor(interaction.user) };
  try {
    await authorize(directoryOf(interaction), actor, "join.post", { guildId: guild.id });
  } catch (err) {
    if (err instanceof AccessDenied) return void (await reply(interaction, err.rule === "cache-not-ready" ? TEXT.starting : TEXT.notOfficer));
    throw err;
  }
  // The officer's own words: markdown allowed, nothing pings, no hidden characters.
  const raw = interaction.options.getString("message");
  const message = raw ? cleanParagraph(raw, JOIN_POST_MESSAGE_MAX) : undefined;
  if (message === null) return void (await reply(interaction, TEXT.badMessage));
  const channel = interaction.channel;
  if (!channel || !("send" in channel) || typeof channel.send !== "function") return void (await reply(interaction, TEXT.cantPost));
  const sent = await channel.send(joinPost(guild, message)).catch((err: unknown) => {
    console.error("Join post: couldn't post:", err);
    return null;
  });
  if (!sent) return void (await reply(interaction, TEXT.cantPost));
  // E4: say so when requests have nowhere to go.
  const { alertsChannelId } = await prisma.guild.findUniqueOrThrow({ where: { id: guild.id }, select: { alertsChannelId: true } });
  await reply(interaction, alertsChannelId ? TEXT.posted : `${TEXT.posted}\n${TEXT.noOfficerChannel}`);
}
