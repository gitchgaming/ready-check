import { MessageFlags, type BaseInteraction, type ChatInputCommandInteraction, type MessageComponentInteraction } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, checkAccess, type Actor } from "@ready-check/core/accessControl.js";
import { listJoinRequests } from "@ready-check/core/joins.js";
import { directoryOf, serverGuilds } from "../commands/join.js";
import { personFor } from "../lib/people.js";
import { REQ_LIST_PREFIX, REQ_LIST_TEXT, requestsMessage, requestsNotice, type ListAction, type ListRequest } from "../lib/requestsView.js";

// E6.4: /raidlead requests, a guild's join requests privately for officers
// and guild leaders (join.decide), the same queue, order and words as the
// site's Requests page. Every draw reruns core as the presser: the ids say
// only which guild and page to try, and the guild must be one of this
// server's. Approve and Decline are E4's (interactions/joinRequests.ts),
// marked :list so their forms redraw this list.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actorOf = async (interaction: BaseInteraction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });

type Drawn = ReturnType<typeof requestsMessage> | ReturnType<typeof requestsNotice>;
const strip = (m: Drawn) => ({ components: m.components, flags: m.flags, allowedMentions: m.allowedMentions });

/** This server's guilds the person may decide requests in, oldest first. */
async function decidable(interaction: BaseInteraction, actor: Actor) {
  const guilds = interaction.guildId ? await serverGuilds(interaction.guildId) : [];
  const directory = directoryOf(interaction);
  const allowed = [];
  for (const g of guilds) if (await checkAccess(directory, actor, "join.decide", { guildId: g.id })) allowed.push(g);
  return { guilds, allowed };
}

/** Server display name and @username from the member cache; never for a ghost. */
function memberOf(interaction: BaseInteraction, discordId: string, isTest: boolean): ListRequest["member"] {
  if (isTest) return null;
  const m = interaction.guild?.members.cache.get(discordId);
  return m ? { displayName: m.displayName, username: m.user.username } : null;
}

/**
 * The list of `guildId` at `page`, as the person who pressed sees it, or the
 * notice that answers instead. `result` is the line after a decision from
 * this list, shown on this draw only.
 */
export async function drawList(interaction: BaseInteraction, guildId: string, page: number, result?: string): Promise<Drawn> {
  const row = UUID.test(guildId) ? await prisma.guild.findUnique({ where: { id: guildId }, select: { id: true, name: true, serverId: true, alertsChannelId: true } }) : null;
  if (!row || row.serverId !== interaction.guildId) return requestsNotice(REQ_LIST_TEXT.guildGone);
  const actor = await actorOf(interaction);
  let waiting;
  try {
    waiting = await listJoinRequests(directoryOf(interaction), actor, row.id);
  } catch (err) {
    if (err instanceof AccessDenied) return requestsNotice(err.rule === "cache-not-ready" ? REQ_LIST_TEXT.starting : REQ_LIST_TEXT.officersOnly);
    throw err;
  }
  const requests: ListRequest[] = waiting.map((w) => ({ ...w, member: memberOf(interaction, w.discordId, w.isTest) }));
  const { allowed } = await decidable(interaction, actor);
  return requestsMessage({ id: row.id, name: row.name, officerChannelSet: row.alertsChannelId !== null }, requests, page, new Date(), {
    ...(result ? { result } : {}),
    guilds: allowed,
  });
}

/** /raidlead requests: the picked guild, or the only one, or the first this person may decide in. */
export async function executeRequests(interaction: ChatInputCommandInteraction): Promise<void> {
  const reply = async (m: Drawn) => interaction.reply({ ...strip(m), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
  const picked = interaction.options.getString("guild");
  if (picked) return void (await reply(await drawList(interaction, picked, 0)));
  const { guilds, allowed } = await decidable(interaction, await actorOf(interaction));
  if (guilds.length === 0) return void (await reply(requestsNotice(REQ_LIST_TEXT.noGuild)));
  // None they may decide in: drawing the first says why (officers only, or starting up).
  await reply(await drawList(interaction, (allowed[0] ?? guilds[0]!).id, 0));
}

/** Previous, Next, Refresh and the guild dropdown (rc-reqlist:<action>:<guildId>:<page>): redrawn in place, as the presser. */
export async function handleRequestsList(interaction: MessageComponentInteraction): Promise<void> {
  const [action, guildId = "", pageText = "0", ...extra] = interaction.customId.slice(REQ_LIST_PREFIX.length).split(":") as [ListAction, string?, string?];
  const shown = /^\d{1,3}$/.test(pageText) ? Number(pageText) : 0;
  const known = ["prev", "next", "refresh", "guild"].includes(action) && extra.length === 0;
  if (!known) return void (await interaction.update(strip(requestsNotice("Something went wrong handling that."))));
  if (action === "guild") {
    const value = interaction.isStringSelectMenu() ? (interaction.values[0] ?? "") : "";
    return void (await interaction.update(strip(await drawList(interaction, value, 0))));
  }
  const page = action === "prev" ? shown - 1 : action === "next" ? shown + 1 : shown;
  await interaction.update(strip(await drawList(interaction, guildId, page)));
}

export { REQ_LIST_PREFIX, strip as stripList };
