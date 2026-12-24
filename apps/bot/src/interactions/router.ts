import { ContainerBuilder, MessageFlags, type Client, type Interaction } from "discord.js";
import { commands, type Command } from "../commands/index.js";
import * as join from "../commands/join.js";
import { handleRequest } from "./joinRequests.js";
import { REQ_PREFIX, outcomeNotices } from "../lib/joinPosts.js";

const defaultCommandsByName = new Map(commands.map((c) => [c.data.name, c]));

/**
 * The reply to a button or select on a message the old views posted (the
 * schedule post, a private view still open). Those views were removed in
 * phase 0 of the Forever raiding rework, and their posts stay in channels.
 */
export const RETIRED_VIEW_REPLY =
  "This view was retired while Ready Check is being rebuilt. Its buttons no longer do anything.";

/** Sends each interaction to its slash command, by command name; any component gets the retired reply, but /join's. */
export async function routeInteraction(
  interaction: Interaction,
  client: Client,
  commandsByName: ReadonlyMap<string, Command> = defaultCommandsByName,
): Promise<void> {
  try {
    // E4: a join outcome no DM delivered goes on the person's next new reply.
    if (interaction.isChatInputCommand() || interaction.isMessageComponent()) await carryOutcomes(interaction);

    if (interaction.isChatInputCommand()) {
      const command = commandsByName.get(interaction.commandName);
      if (!command) return;
      await command.execute(interaction, client);
      return;
    }

    if (interaction.isAutocomplete()) {
      const command = commandsByName.get(interaction.commandName);
      if (!command?.autocomplete) return;
      await command.autocomplete(interaction);
      return;
    }

    // /join's buttons, selects and forms (E3), and the Join post's button.
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && interaction.customId.startsWith(join.PREFIX)) {
      await join.handleComponent(interaction);
      return;
    }

    // The officers' Approve and Decline, and their forms (E4).
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && interaction.customId.startsWith(REQ_PREFIX)) {
      await handleRequest(interaction);
      return;
    }

    if (interaction.isModalSubmit()) {
      await interaction.reply({ content: RETIRED_VIEW_REPLY, flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.isMessageComponent()) {
      await interaction.reply({ content: RETIRED_VIEW_REPLY, flags: MessageFlags.Ephemeral });
      return;
    }
  } catch (err) {
    console.error("Error handling interaction:", err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: "Something went wrong handling that.", flags: MessageFlags.Ephemeral }).catch(() => null);
    }
  }
}

type Payload = { content?: string; components?: unknown[]; flags?: number | bigint; [key: string]: unknown };

/**
 * Wraps the interaction's `reply` so its first new reply carries the
 * person's waiting join outcomes, as its own first containers (never an
 * update, a form or autocomplete, which can't carry them). The outcomes are
 * marked seen only once that reply was sent; a failed reply keeps them.
 */
async function carryOutcomes(interaction: Interaction): Promise<void> {
  if (!interaction.isRepliable()) return;
  const notices = await outcomeNotices(interaction.user.id).catch(() => undefined);
  if (!notices) return;
  const original = interaction.reply.bind(interaction) as (payload: unknown) => Promise<unknown>;
  let carried = false;
  (interaction as { reply: unknown }).reply = async (payload: unknown) => {
    if (carried || typeof payload !== "object" || payload === null) return original(payload);
    const p = payload as Payload;
    const flags = Number(p.flags ?? 0);
    // Only a private reply carries them: an outcome is nobody else's business.
    if ((flags & MessageFlags.Ephemeral) === 0) return original(payload);
    const v2 = (flags & MessageFlags.IsComponentsV2) !== 0;
    carried = true;
    const { content, ...rest } = p;
    const body = v2
      ? (p.components ?? [])
      : [...(content ? [new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(content))] : []), ...(p.components ?? [])];
    const result = await original({
      ...rest,
      components: [...notices.boxes, ...body],
      flags: flags | MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
    await notices.delivered().catch(() => undefined);
    return result;
  };
}
