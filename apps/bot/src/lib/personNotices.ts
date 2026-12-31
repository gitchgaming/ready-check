import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, type Client } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { onChange } from "@ready-check/core/changes.js";
import { claimNotice, NOTICE_ACTIONS, noticeDmFailed, noticesToDm, noticesWaiting, type NoticeToSend } from "@ready-check/core/notices.js";
import { contactableIds } from "./ghostGuard.js";
import { escapeName, escapeNote } from "./joinPosts.js";

// Feature 4: telling a person about a change an officer made to their place
// (Add, Take off, Remove as Freelancer, Change type, Remove from the guild,
// and an Undo of any). Core writes a
// PersonNotice with the change; this sends it by DM right away, one at a
// time, or else puts it on their next private reply (the router's
// carryOutcomes). Words are drawn here, at send time, with every name and
// reason escaped. A ghost is never messaged.

const NO_PINGS = { parse: [] as never[] };

export const NOTICE_TEXT = {
  added: (team: string, guild: string, place: string) => `An officer added you to **${team}** in **${guild}** as a ${place}. You're in for every raid night unless you call out.`,
  takenOff: (team: string, guild: string) => `An officer took you off **${team}** in **${guild}**.`,
  noLongerFreelancer: (guild: string) => `You're no longer a Freelancer in **${guild}**.`,
  nowType: (place: string, team: string) => `You're now a ${place} on **${team}**.`,
  removed: (guild: string) => `You were removed from **${guild}**.`,
  reason: (reason: string) => `Reason: ${reason}`,
  undone: "That change was undone.",
  nightMoved: (raids: string, to: number, end: number) => `The Optional night you signed up for moved. ${raids ? `${raids} is` : "It's"} now <t:${to}:F> – <t:${end}:t>.\nYou're still signed up.`,
  cancelSignUp: "Cancel sign-up",
  place: { RAIDER: "Raider", TRIAL: "Trial" } as const,
};

/** The notice's words, or null for one there's nothing to say about (its team is gone from the records). */
export function noticeText(n: NoticeToSend): string | null {
  const reason = n.reason ? `\n${NOTICE_TEXT.reason(n.reason.split("\n").map(escapeNote).join("\n"))}` : "";
  switch (n.kind) {
    case "roster.add":
      return n.teamName && n.type ? NOTICE_TEXT.added(escapeName(n.teamName), escapeName(n.guildName), NOTICE_TEXT.place[n.type]) : null;
    case "roster.end":
      return n.teamName ? `${NOTICE_TEXT.takenOff(escapeName(n.teamName), escapeName(n.guildName))}${reason}` : null;
    case "freelancer.end":
      return `${NOTICE_TEXT.noLongerFreelancer(escapeName(n.guildName))}${reason}`;
    case "roster.type":
      return n.teamName && n.type ? NOTICE_TEXT.nowType(NOTICE_TEXT.place[n.type], escapeName(n.teamName)) : null;
    case "member.remove":
      return `${NOTICE_TEXT.removed(escapeName(n.guildName))}${reason}`;
    case "undone":
      return NOTICE_TEXT.undone;
    case "raid.night.move":
      return n.to ? NOTICE_TEXT.nightMoved(escapeName(n.raids ?? ""), Math.floor(n.to.getTime() / 1000), Math.floor((n.endsAt ?? n.to).getTime() / 1000)) : null;
  }
}

/** A notice's message; a moved off-night raid gets Cancel sign-up. */
const box = (text: string, n?: NoticeToSend) => {
  const b = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text));
  if (n?.kind === "raid.night.move" && n.nightId)
    b.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`rc-att:su:${n.nightId}:off`).setLabel(NOTICE_TEXT.cancelSignUp).setStyle(ButtonStyle.Secondary)),
    );
  return b;
};

/** Sends every notice whose DM hasn't been tried, each claimed first so it never goes twice; a failed DM waits for their next reply. */
export async function sendNotices(client: Client): Promise<void> {
  // Core hands them over 100 at a time; every one handled leaves the list
  // (claimed, sent or failed), so ask again until none are left. A batch
  // that comes back the same means nothing could be claimed: stop there.
  let last = "";
  for (;;) {
    const batch = await noticesToDm();
    const ids = batch.map((n) => n.id).join(",");
    if (batch.length === 0 || ids === last) return;
    last = ids;
    await sendBatch(client, batch);
  }
}

async function sendBatch(client: Client, batch: NoticeToSend[]): Promise<void> {
  for (const n of batch) {
    const text = noticeText(n);
    if (!(await claimNotice(n.id))) continue;
    if (!text || contactableIds([n.discordId]).length === 0) continue;
    try {
      const user = await client.users.fetch(n.discordId);
      await user.send({ components: [box(text, n)], flags: MessageFlags.IsComponentsV2, allowedMentions: NO_PINGS });
    } catch {
      await noticeDmFailed(n.id).catch(() => undefined);
      console.warn("A change to someone's place couldn't be sent by DM; it waits for their next reply.");
    }
  }
}

let chain: Promise<void> = Promise.resolve();
/** One run at a time, in order, so two changes close together never send one notice twice. */
export function queueNotices(client: Client): Promise<void> {
  chain = chain.then(() => sendNotices(client)).catch((err) => console.error("Sending notices failed:", err));
  return chain;
}

/** Waits for the notices already queued (tests). */
export const noticesIdle = (): Promise<void> => chain;

/** After every change that may have written a notice, sends what's waiting. */
export function startPersonNotices(client: Client): () => void {
  return onChange((event) => {
    if (event.kind !== "record" || !(NOTICE_ACTIONS as readonly string[]).includes(event.action)) return;
    void queueNotices(client);
  });
}

/** For the router: a person's notices whose DM failed, as boxes for their next private reply, and how to mark them sent once it went. */
export async function waitingNotices(discordId: string): Promise<{ boxes: ContainerBuilder[]; delivered: () => Promise<void> } | undefined> {
  const person = await prisma.person.findUnique({ where: { discordId }, select: { id: true } });
  if (!person) return undefined;
  const shown = (await noticesWaiting(person.id)).map((n) => ({ n, text: noticeText(n) })).filter((x): x is { n: NoticeToSend; text: string } => x.text !== null);
  if (shown.length === 0) return undefined;
  return {
    boxes: shown.map((x) => box(x.text, x.n)),
    delivered: async () => {
      for (const x of shown) await claimNotice(x.n.id);
    },
  };
}
