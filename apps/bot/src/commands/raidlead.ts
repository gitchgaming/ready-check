import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type Client } from "discord.js";
import { authorize, AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { memberDirectory } from "../lib/memberDirectory.js";
import { personFor } from "../lib/people.js";
import { joinPost, serverGuilds, autocomplete as guildAutocomplete } from "./join.js";

// /raidlead (E3): the officers' commands, together so a server can hide them
// from raiders in its Integrations settings. For now one: join-post, which
// posts a Join button in this channel (new action join.post, officers; it
// writes nothing, so it isn't audited). Phase 2 adds more here.

export const TEXT = {
  noGuild: "This server has no guild on Ready Check yet.",
  pickGuild: "This server has more than one guild. Pick one with the guild option.",
  guildGone: "This guild no longer exists.",
  notOfficer: "Only officers and guild leaders of this guild can post its Join button.",
  starting: "Ready Check is starting up. Try again in a minute.",
  cantPost: "I can't post in this channel. Check my permissions here, or use another channel.",
  posted: "Posted. Anyone in this server can ask to join from it.",
} as const;

export const data = new SlashCommandBuilder()
  .setName("raidlead")
  .setDescription("Officers' commands")
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName("join-post")
      .setDescription("Post an Ask to join button in this channel")
      .addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true)),
  );

export const autocomplete = (interaction: AutocompleteInteraction) => guildAutocomplete(interaction);

const reply = (interaction: ChatInputCommandInteraction, content: string) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

export async function execute(interaction: ChatInputCommandInteraction, client: Client): Promise<void> {
  const serverId = interaction.guildId;
  const guilds = serverId ? await serverGuilds(serverId) : [];
  if (guilds.length === 0) return void (await reply(interaction, TEXT.noGuild));
  const picked = interaction.options.getString("guild");
  const guild = picked ? guilds.find((g) => g.id === picked) : guilds.length === 1 ? guilds[0] : undefined;
  if (!guild) return void (await reply(interaction, picked ? TEXT.guildGone : TEXT.pickGuild));

  const actor: Actor = { kind: "person", person: await personFor(interaction.user) };
  try {
    await authorize(memberDirectory(client), actor, "join.post", { guildId: guild.id });
  } catch (err) {
    if (err instanceof AccessDenied) return void (await reply(interaction, err.rule === "cache-not-ready" ? TEXT.starting : TEXT.notOfficer));
    throw err;
  }
  const channel = interaction.channel;
  if (!channel || !("send" in channel) || typeof channel.send !== "function") return void (await reply(interaction, TEXT.cantPost));
  const sent = await channel.send(joinPost(guild)).catch((err: unknown) => {
    console.error("Join post: couldn't post:", err);
    return null;
  });
  await reply(interaction, sent ? TEXT.posted : TEXT.cantPost);
}
