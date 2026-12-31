import { ContainerBuilder, MessageFlags, TextDisplayBuilder, type Client, type Interaction } from "discord.js";
import { commands, type Command } from "../commands/index.js";
import * as join from "../commands/join.js";
import * as callout from "../commands/callout.js";
import * as character from "../commands/character.js";
import * as help from "../commands/help.js";
import * as results from "../commands/results.js";
import { handleRequest } from "./joinRequests.js";
import { REQ_PREFIX, outcomeNotices } from "../lib/joinPosts.js";
import { waitingNotices } from "../lib/personNotices.js";
import { actingFooter } from "../lib/people.js";
import { actingAs } from "../lib/actingAs.js";
import { prisma } from "@ready-check/core/db.js";

const defaultCommandsByName = new Map(commands.map((c) => [c.data.name, c]));

/**
 * The reply to a button or select on a message the old views posted (the
 * schedule post, a private view still open). Those views were removed in
 * phase 0 of the Forever raiding rework, and their posts stay in channels.
 */
export const RETIRED_VIEW_REPLY =
  "This view was retired while Ready Check is being rebuilt. Its buttons no longer do anything.";

/** Sends each interaction to its slash command, by command name; a component of a retired view (/roster's, the old post's Status) gets the retired reply. */
export async function routeInteraction(
  interaction: Interaction,
  client: Client,
  commandsByName: ReadonlyMap<string, Command> = defaultCommandsByName,
): Promise<void> {
  try {
    // E4: a join outcome no DM delivered goes on the person's next new reply.
    if (interaction.isChatInputCommand() || interaction.isMessageComponent()) await carryOutcomes(interaction);
    // Staging: someone acting as a ghost sees who they are under every private reply (not /ghosts's own).
    const isGhostsCommand = (interaction.isChatInputCommand() || interaction.isAutocomplete()) && interaction.commandName === "ghosts";
    if (!isGhostsCommand && interaction.isRepliable()) {
      const footer = await actingFooter(interaction.user);
      if (footer) addFooter(interaction, footer);
    }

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

    // The officers' Approve and Decline, and their forms (E4). Those from the
    // old /raidlead requests list (marked :list:) are retired with it.
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && interaction.customId.startsWith(REQ_PREFIX) && !interaction.customId.includes(":list:")) {
      await handleRequest(interaction);
      return;
    }

    // The schedule post's Call out, I'm in, Sign up and Future raids, their
    // answers' Undos, and /attendance's dropdown. The old post's Status button
    // (rc-att:status:) and /raidlead's officer Undo (rc-att:of:) are retired.
    if (
      (interaction.isButton() || interaction.isStringSelectMenu()) &&
      interaction.customId.startsWith(callout.ATT_PREFIX) &&
      !interaction.customId.startsWith(`${callout.ATT_PREFIX}of:`) &&
      !interaction.customId.startsWith(`${callout.ATT_PREFIX}status:`)
    ) {
      await callout.handleComponent(interaction);
      return;
    }

    // /character's card, dropdowns and Rename form.
    if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith(character.CHAR_PREFIX)) {
      await character.handleComponent(interaction);
      return;
    }

    // /results' dropdowns and pages.
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith(results.RESULTS_PREFIX)) {
      await results.handleComponent(interaction);
      return;
    }

    // The schedule post's How it works.
    if (interaction.isButton() && interaction.customId === "rc-help:post") {
      await help.handleComponent(interaction);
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
    } else if (interaction.isRepliable() && interaction.deferred && !interaction.replied) {
      // A deferred answer would otherwise stay on "thinking…" for good.
      await interaction.editReply({ content: "Something went wrong handling that." }).catch(() => null);
    }
  }
}

type OutcomePayload = { content?: string; components?: unknown[]; flags?: number | bigint; [key: string]: unknown };

/**
 * Wraps the interaction's `reply` so its first new reply carries the
 * person's waiting join outcomes, as its own first containers (never an
 * update, a form or autocomplete, which can't carry them). The outcomes are
 * marked seen only once that reply was sent; a failed reply keeps them.
 */
async function carryOutcomes(interaction: Interaction): Promise<void> {
  if (!interaction.isRepliable()) return;
  // Staging: while acting as a ghost, the ghost's outcomes, so one account sees what a newcomer is told.
  const ghostId = actingAs(interaction.user.id);
  const ghost = ghostId ? await prisma.person.findUnique({ where: { id: ghostId }, select: { discordId: true } }) : null;
  const who = ghost?.discordId ?? interaction.user.id;
  // Join outcomes, then feature 4's changes to their place whose DM failed.
  const parts = (await Promise.all([outcomeNotices(who).catch(() => undefined), waitingNotices(who).catch(() => undefined)])).filter((n) => n !== undefined);
  if (parts.length === 0) return;
  const notices = {
    boxes: parts.flatMap((p) => p.boxes),
    delivered: async () => {
      for (const p of parts) await p.delivered();
    },
  };
  const original = interaction.reply.bind(interaction) as (payload: unknown) => Promise<unknown>;
  let carried = false;
  (interaction as { reply: unknown }).reply = async (payload: unknown) => {
    if (carried || typeof payload !== "object" || payload === null) return original(payload);
    const p = payload as OutcomePayload;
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

type Payload = { content?: string; components?: unknown[]; flags?: unknown } | string;

function has(flags: unknown, flag: MessageFlags): boolean {
  if (typeof flags === "number" || typeof flags === "bigint") return (BigInt(flags) & BigInt(flag)) !== 0n;
  if (Array.isArray(flags)) return flags.some((f) => has(f, flag));
  if (flags && typeof flags === "object" && "has" in flags && typeof flags.has === "function") return Boolean(flags.has(flag));
  return false;
}

/** The payload with the footer at its end: a text block on a Components V2 message, a line under the content otherwise. */
export function withFooter(payload: Payload, footer: string, v2?: boolean): Payload {
  const p = typeof payload === "string" ? { content: payload } : payload;
  if (v2 ?? has(p.flags, MessageFlags.IsComponentsV2)) {
    return { ...p, components: [...(p.components ?? []), new TextDisplayBuilder().setContent(footer)] };
  }
  return { ...p, content: p.content ? `${p.content}\n${footer}` : footer };
}

/**
 * Wraps the interaction's private replies so each ends with the footer:
 * replies and follow-ups sent ephemerally, and updates of a message that is
 * itself private (never a channel post such as the Join post).
 */
function addFooter(interaction: Interaction, footer: string): void {
  const i = interaction as unknown as Record<string, unknown> & { message?: { flags?: unknown } | null };
  const wrap = (name: string, when: (p: Payload) => boolean, v2?: () => boolean | undefined) => {
    const original = i[name];
    if (typeof original !== "function") return;
    i[name] = (payload: Payload, ...rest: unknown[]) =>
      original.call(interaction, when(payload) ? withFooter(payload, footer, v2?.()) : payload, ...rest);
  };
  const ephemeral = (p: Payload) => typeof p !== "string" && has(p.flags, MessageFlags.Ephemeral);
  const privateMessage = () => has(i.message?.flags, MessageFlags.Ephemeral);
  wrap("reply", ephemeral);
  wrap("followUp", ephemeral);
  // An update keeps the message's own V2 flag even when the payload leaves it out.
  wrap("update", privateMessage, () => (has(i.message?.flags, MessageFlags.IsComponentsV2) ? true : undefined));
}
