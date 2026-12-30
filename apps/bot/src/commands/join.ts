import { escapeName } from "../lib/escape.js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SlashCommandBuilder,
  ComponentType,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputStyle,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type BaseInteraction,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor, type MemberDirectory } from "@ready-check/core/accessControl.js";
import { CharacterNameTaken, InvalidCharacterName, NAME_LETTERS, NAME_MAX, cleanCharacterName } from "@ready-check/core/characters.js";
import {
  AlreadyMember,
  AlreadyPending,
  GuildGone,
  InvalidJoin,
  NotPending,
  TooManyRequests,
  joinState,
  requestToJoin,
  withdrawRequest,
} from "@ready-check/core/joins.js";
import { SPECS } from "@ready-check/core/specs.js";
import type { GuildMember, WowClass } from "@ready-check/core/generated/prisma/client.js";
import { memberDirectory } from "../lib/memberDirectory.js";
import { personFor } from "../lib/people.js";
import { frontPage } from "./site.js";

// /join (E3): asking to join one of this server's guilds, in two private
// steps: class, specs and how often they raid on a reply, then their name and
// a note in a Discord form. Officers decide in E4. Every button, select and
// form carries the draft in its custom id (DraftState), so a restart never
// loses a half-finished request and nothing is kept per person, but the
// note for Try again (a small map, 15 minutes). Every value read back from an
// id is checked again by core. The contract is
// /mnt/project-files/rework/e3-join-contract.md.

export const PREFIX = "rc-join:";
const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;
const NO_PINGS = { parse: [] as never[] };

export const CLASS_LABELS: Record<WowClass, string> = {
  DRUID: "Druid",
  HUNTER: "Hunter",
  MAGE: "Mage",
  PALADIN: "Paladin",
  PRIEST: "Priest",
  ROGUE: "Rogue",
  SHAMAN: "Shaman",
  WARLOCK: "Warlock",
  WARRIOR: "Warrior",
};
export const CLASSES = Object.keys(CLASS_LABELS) as WowClass[];

export type CommitmentPick = "raider" | "freelancer";
export const COMMITMENTS: Record<CommitmentPick, { name: string; hint: string; value: "EVERY_RAID" | "WHEN_FREE" }> = {
  raider: { name: "Raider", hint: "Every raid. You're expected at every mandatory raid and call out when you can't.", value: "EVERY_RAID" },
  freelancer: { name: "Freelancer", hint: "Fill in when free. You sign up for the raids that suit you.", value: "WHEN_FREE" },
};

const TYPE_NAMES = { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const;

export const TEXT = {
  noGuild: (link: string | undefined) =>
    `This server has no guild on Ready Check yet. The server's owner can set one up on ${link ? `[the site](${link})` : "the site (/site)"}.`,
  pickGuild: "This server has more than one guild. Which one do you want to join?",
  pickGuildMany: "This server has more than one guild. Use /join's guild option to pick one.",
  guildGone: "This guild no longer exists.",
  starting: "Ready Check is starting up. Try again in a minute.",
  already: (guild: string, place: string | null, schedule: string | null) =>
    `You're already in ${guild}${place ? ` as a ${place}` : ""}.${schedule ? ` The schedule is in ${schedule}.` : ""}`,
  pending: (guild: string, sentAt: Date) =>
    `Your request to join ${guild} is waiting for an officer. You asked <t:${Math.floor(sentAt.getTime() / 1000)}:R>.`,
  withdrawAsk: (guild: string) => `Withdraw your request to join **${guild}**? The officers' post will say you withdrew it, and you can ask again any time.`,
  withdrawn: (guild: string) => `Request withdrawn. You can ask to join ${guild} again any time.`,
  notPending: "There's no request waiting to withdraw.",
  cancelled: "Cancelled. Nothing was sent.",
  tooManyAttempts: "You've tried a lot of names in the last hour. Try again later.",
  tooManyPerson: "You've asked to join 5 times in the last day. Try again tomorrow.",
  tooManyGuild: "This guild has too many requests waiting. Ask an officer.",
  taken: (name: string, guild: string) => `**${name}** is already taken in ${guild}. Names are one per guild. Pick another, or ask an officer if it's yours.`,
  ownTaken: (name: string, guild: string) =>
    `Your character ${name} has the same name as a character in ${guild}, so you can't ask to join yet. Ask one of its officers for help.`,
  wentWrong: "Something went wrong handling that.",
  nextHint: (needClass: boolean) => `-# Pick ${needClass ? "a class and a main spec" : "a main spec"} to go on.`,
  spotsNote: "-# Raiders get spots first. Freelancers fill the rest.",
  cooldown: (guild: string, until: Date) => `You can ask to join ${guild} again <t:${Math.floor(until.getTime() / 1000)}:R>.`,
  autoApproved: (guild: string, type: string) =>
    [`✅ **You're in ${guild} as a ${type}.**`, "You're in for every raid night unless you call out. Got a detail wrong? Fix it with /character."].join("\n"),
  sent: (guild: string, what: string) =>
    [`✅ **Request sent to ${guild}'s officers.**`, "You'll get a DM from Ready Check when it's decided. Until then you can withdraw it here or from the join post.", `-# ${what}`].join("\n"),
  stepLabel: (guild: string, leads = false) => `-# **${guild.toUpperCase()} · ${leads ? "JOIN" : "ASK TO JOIN"} · STEP 1 OF 2**`,
  // UX, 2026-12-30: a Guild Leader or Officer by role is in at once.
  leadsLine: "You're a leader or officer here, so you're in at once as a Raider.",
  yourCharacter: "**Your character**",
  stepHelp: "Pick your main character's class and specs. You'll type the name next.",
  osOptional: "**OS** (optional)",
  noOff: "No off-spec",
  postSmall: (guild: string) => `-# Ready Check keeps ${guild}'s roster. Asking sends your character and a note to the officers. You never need to sign in anywhere.`,
  askToJoin: "Ask to join",
  privacy: "Privacy",
  privacyLine: (url: string) => `-# [What Ready Check keeps about you](${url})`,
} as const;

// ---------------------------------------------------------------- the draft, in custom ids

/**
 * Step 1's picks. `mode` is "new" for someone making their first character
 * and "have" for someone whose characters come with the request.
 */
export interface DraftState {
  mode: "new" | "have";
  cls: WowClass | null;
  /** True while the class came from one of their roles and they haven't changed it. */
  fromRole: boolean;
  main: string | null;
  off: string | null;
  commitment: CommitmentPick;
  /** A Guild Leader or Officer by role when they started: words only (in at once), since core checks again as they ask. */
  leads?: boolean;
}

const LETTERS = new Set(NAME_LETTERS);
/** A name that may ride in an id: only name letters, at most 12 (anything else could break the id). */
export const carriesInId = (name: string | undefined): name is string =>
  !!name && [...name].length <= NAME_MAX && [...name].every((c) => LETTERS.has(c));

const specsOf = (cls: WowClass) => SPECS[cls].map((s) => s.spec);

/** The draft as one id segment: mode, class, main, off, commitment and role flag, as short codes. */
export function encodeState(s: DraftState): string {
  const cls = s.cls ? String(CLASSES.indexOf(s.cls)) : "-";
  const spec = (v: string | null) => (s.cls && v ? String(specsOf(s.cls).indexOf(v)) : "-");
  return [s.mode === "have" ? "h" : "n", cls, spec(s.main), spec(s.off), s.commitment === "raider" ? "r" : "f", s.fromRole ? "1" : "0", ...(s.leads ? ["l"] : [])].join(".");
}

/** Reads a draft back, or undefined when anything in it isn't valid (a forged or stale id). */
export function decodeState(raw: string | undefined): DraftState | undefined {
  const parts = (raw ?? "").split(".");
  if (parts.length !== 6 && !(parts.length === 7 && parts[6] === "l")) return undefined;
  const [mode, c, m, o, commit, role] = parts;
  if ((mode !== "n" && mode !== "h") || (commit !== "r" && commit !== "f") || (role !== "0" && role !== "1")) return undefined;
  const cls = c === "-" ? null : CLASSES[Number(c)];
  if (cls === undefined || (c !== "-" && !/^\d$/.test(c!))) return undefined;
  const spec = (v: string | undefined): string | null | undefined => {
    if (v === "-") return null;
    if (!cls || !/^\d$/.test(v ?? "")) return undefined;
    return specsOf(cls)[Number(v)];
  };
  const main = spec(m);
  const off = spec(o);
  if (main === undefined || off === undefined || (off !== null && off === main)) return undefined;
  return { mode: mode === "h" ? "have" : "new", cls, main, off, commitment: commit === "r" ? "raider" : "freelancer", fromRole: role === "1" && cls !== null, ...(parts.length === 7 ? { leads: true } : {}) };
}

const id = (action: string, guildId: string, state?: DraftState, ...rest: string[]) =>
  [PREFIX + action, guildId, ...(state ? [encodeState(state)] : []), ...rest].join(":");

/** The Join post's Ask to join button, for any private reply that offers it (it opens the same form). */
export const askToJoinButton = (guildId: string) => new ButtonBuilder().setCustomId(id("start", guildId)).setLabel(TEXT.askToJoin).setStyle(ButtonStyle.Primary);

// ---------------------------------------------------------------- the note for Try again

const NOTE_TTL = 15 * 60 * 1000;
const NOTE_KEYS = 1000;
const notes = new Map<string, { note: string; at: number }>();

function keepNote(userId: string, guildId: string, note: string | undefined): void {
  const key = `${userId}:${guildId}`;
  notes.delete(key);
  if (!note) return;
  notes.set(key, { note, at: Date.now() });
  while (notes.size > NOTE_KEYS) notes.delete(notes.keys().next().value as string);
}

function takeNote(userId: string, guildId: string): string | undefined {
  const key = `${userId}:${guildId}`;
  const kept = notes.get(key);
  notes.delete(key);
  return kept && Date.now() - kept.at < NOTE_TTL ? kept.note : undefined;
}

/** Forgets every kept note (tests). */
export function resetJoinNotes(): void {
  notes.clear();
}

// ---------------------------------------------------------------- views

/** The class named by one of the member's roles ("Shaman", "Shamans"), if exactly one does. */
export function classFromRoles(roleNames: string[]): WowClass | undefined {
  const found = new Set<WowClass>();
  for (const name of roleNames) {
    const word = name.trim().toLowerCase().replace(/s$/, "");
    for (const cls of CLASSES) if (CLASS_LABELS[cls].toLowerCase() === word) found.add(cls);
  }
  return found.size === 1 ? [...found][0] : undefined;
}

export const specLabel = (cls: WowClass, spec: string) => {
  const role = SPECS[cls].find((s) => s.spec === spec)?.role;
  return `${spec} · ${role === "HEALER" ? "Healer" : role === "TANK" ? "Tank" : "Damage"}`;
};

/** What they sent, in one grey line: "Maelis Dawnfeather · Druid · Feral (bear), OS Restoration". */
export const sentLine = (name: string | null, cls: WowClass | null, main: string | null, off: string | null) =>
  [name, cls ? CLASS_LABELS[cls] : null, main ? `${main}${off ? `, OS ${off}` : ""}` : null].filter(Boolean).join(" · ");

const privately = (box: ContainerBuilder) => ({ components: [box], flags: V2_PRIVATE, allowedMentions: NO_PINGS });
const message = (text: string) => privately(new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text)));

export interface OwnCharacter {
  firstName: string;
  lastName: string;
  class: WowClass;
  main?: string;
  off?: string;
}

/** Step 1, privately. `characters` is set when theirs come with the request. */
export function stepOne(guild: { id: string; name: string }, s: DraftState, characters: OwnCharacter[] = []) {
  const box = new ContainerBuilder();
  box.addTextDisplayComponents((t) => t.setContent(TEXT.stepLabel(escapeName(guild.name), s.leads)));
  if (s.leads) box.addTextDisplayComponents((t) => t.setContent(TEXT.leadsLine));

  // The coordinator and Security, 2026-12-30: where people first give their details, a small link to the policy.
  const site = frontPage();
  const privacy = site ? `\n${TEXT.privacyLine(`${site}privacy`)}` : "";
  if (s.mode === "have") {
    const lines = characters.map((c) => `${escapeName(`${c.firstName} ${c.lastName}`)} · ${CLASS_LABELS[c.class]}${c.main ? ` · ${c.main}` : ""}`);
    box.addTextDisplayComponents((t) => t.setContent(["**Your characters come with your request:**", ...lines].join("\n") + privacy));
  } else {
    box.addTextDisplayComponents((t) =>
      t.setContent(
        `${TEXT.yourCharacter}\n${TEXT.stepHelp}${s.fromRole && s.cls ? `\n-# Class picked from your ${CLASS_LABELS[s.cls]} role. Change it if this character is another class.` : ""}${privacy}`,
      ),
    );
    box.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(id("cls", guild.id, s))
          .setPlaceholder("Pick a class")
          .addOptions(CLASSES.map((c, i) => ({ label: CLASS_LABELS[c], value: String(i), default: c === s.cls }))),
      ),
    );
    if (s.cls) {
      const cls = s.cls;
      box.addActionRowComponents(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(id("main", guild.id, s))
            .setPlaceholder("Pick a main spec")
            .addOptions(specsOf(cls).map((spec, i) => ({ label: specLabel(cls, spec), value: String(i), default: spec === s.main }))),
        ),
      );
      box.addTextDisplayComponents((t) => t.setContent(TEXT.osOptional));
      box.addActionRowComponents(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder().setCustomId(id("off", guild.id, s)).addOptions(
            { label: "None", description: TEXT.noOff, value: "-", default: s.off === null },
            ...specsOf(cls)
              .map((spec, i) => ({ spec, i }))
              .filter(({ spec }) => spec !== s.main)
              .map(({ spec, i }) => ({ label: specLabel(cls, spec), value: String(i), default: spec === s.off })),
          ),
        ),
      );
    }
  }

  // While Freelancers are switched off, everyone asks as a Raider: no choice to show.
  if (featureOn("freelancers")) box.addTextDisplayComponents((t) => t.setContent("**How often can you raid?**"));
  for (const pick of featureOn("freelancers") ? (["raider", "freelancer"] as const) : []) {
    const c = COMMITMENTS[pick];
    if (pick === s.commitment) {
      // The picked one has no button: a disabled one looks unavailable, and an enabled one would do nothing.
      box.addTextDisplayComponents((t) => t.setContent(`✓ **${c.name}** (picked)\n-# ${c.hint}`));
    } else {
      box.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents((t) => t.setContent(`${c.name}\n-# ${c.hint}`))
          .setButtonAccessory((b) =>
            b.setCustomId(id("pick", guild.id, { ...s, commitment: pick })).setLabel("Pick").setStyle(ButtonStyle.Secondary),
          ),
      );
    }
  }
  if (featureOn("freelancers")) box.addTextDisplayComponents((t) => t.setContent(TEXT.spotsNote));
  box.addSeparatorComponents(new SeparatorBuilder());
  const ready = s.mode === "have" || (s.cls !== null && s.main !== null);
  box.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(id("next", guild.id, s))
        .setLabel(s.mode === "have" ? "Next: a note" : "Next: your name")
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!ready),
      new ButtonBuilder().setCustomId(id("cancel", guild.id)).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
    ),
  );
  if (!ready) box.addTextDisplayComponents((t) => t.setContent(TEXT.nextHint(s.cls === null)));
  return privately(box);
}

const summaryLine = (s: DraftState) =>
  s.mode === "have" || !s.cls || !s.main
    ? COMMITMENTS[s.commitment].name
    : `${CLASS_LABELS[s.cls]} · ${s.main}${s.off ? ` (off-spec ${s.off})` : ""} · ${COMMITMENTS[s.commitment].name}`;

/** Step 2, the form: first and last name (for a first character) and a note, filled back in after a refusal. */
export function nameForm(guild: { id: string; name: string }, s: DraftState, filled: { first?: string; last?: string; note?: string } = {}) {
  const name = (field: "first" | "last", label: string) =>
    new LabelBuilder()
      .setLabel(label)
      .setDescription(field === "first" ? "As in game: 2 to 12 letters." : "2 to 12 letters.")
      .setTextInputComponent((t) => {
        t.setCustomId(field).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(NAME_MAX).setRequired(true);
        const value = filled[field];
        return value ? t.setValue(value) : t;
      });
  const title = `${s.leads ? "Join" : "Ask to join"} ${guild.name}`;
  const form = new ModalBuilder().setCustomId(id("form", guild.id, s)).setTitle(title.length > 45 ? `${title.slice(0, 44)}…` : title);
  if (s.mode === "have") form.addTextDisplayComponents((t) => t.setContent(`${summaryLine(s)}\nOfficers see what you enter here.`));
  if (s.mode === "new") form.addLabelComponents(name("first", "First name"), name("last", "Last name"));
  form.addLabelComponents(
    new LabelBuilder().setLabel("Note to officers").setDescription("Optional. Only officers see it. At most 300 characters.").setTextInputComponent((t) => {
      t.setCustomId("note").setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(false);
      return filled.note ? t.setValue(filled.note) : t;
    }),
  );
  return form;
}

const FIELD_NAMES = { first: "First name", last: "Last name" } as const;
/** What a refused name part says: which box, and which rule (never the value). */
export function nameProblem(err: InvalidCharacterName): string {
  const field = FIELD_NAMES[err.field];
  if (err.rule === "space") return `${field}: one word only. Put the second part in Last name.`;
  if (err.rule === "letters") return `${field}: letters only (accents are fine).`;
  return `${field}: 2 to 12 letters.`;
}

/** A refusal in step 2, with Try again (which carries the names when they're safe to) and Back to step 1. */
export function tryAgain(guild: { id: string; name: string }, s: DraftState, problem: string, names: { first?: string; last?: string } = {}) {
  const carried = [carriesInId(names.first) ? names.first : "", carriesInId(names.last) ? names.last : ""];
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(problem))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(id("again", guild.id, s, ...carried)).setLabel("Try again").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(id("back", guild.id, s)).setLabel("Back to step 1").setStyle(ButtonStyle.Secondary),
      ),
    );
  return privately(box);
}

function pendingView(guild: { id: string; name: string }, sentAt: Date) {
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(TEXT.pending(escapeName(guild.name), sentAt)))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(id("withdraw", guild.id)).setLabel("Withdraw request").setStyle(ButtonStyle.Secondary),
      ),
    );
  return privately(box);
}

function withdrawConfirm(guild: { id: string; name: string }) {
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(TEXT.withdrawAsk(escapeName(guild.name))))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(id("wd-yes", guild.id)).setLabel("Withdraw").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(id("keep", guild.id)).setLabel("Keep it").setStyle(ButtonStyle.Secondary),
      ),
    );
  return privately(box);
}

/**
 * The Join post (the join-post board): "Join <guild>", the officers' own
 * message as they wrote it, the small print, Ask to join and Privacy. No
 * pings.
 */
export function joinPost(guild: { id: string; name: string }, officerMessage?: string, site = frontPage()) {
  const name = escapeName(guild.name);
  const box = new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents((t) => t.setContent(`## Join ${name}`));
  if (officerMessage) box.addTextDisplayComponents((t) => t.setContent(officerMessage));
  box.addTextDisplayComponents((t) => t.setContent(TEXT.postSmall(name)));
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(id("start", guild.id)).setLabel(TEXT.askToJoin).setStyle(ButtonStyle.Primary));
  if (site) row.addComponents(new ButtonBuilder().setURL(`${site}privacy`).setLabel(TEXT.privacy).setStyle(ButtonStyle.Link));
  box.addActionRowComponents(row);
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: NO_PINGS };
}

// ---------------------------------------------------------------- the command

const joinBase = new SlashCommandBuilder().setName("join").setDescription("Ask to join a guild on Ready Check").setDMPermission(false);
/** The guild picker shows only while several guilds in a server is on (a server with one guild never needs it). */
export const data = featureOn("multipleGuilds")
  ? joinBase.addStringOption((o) => o.setName("guild").setDescription("Which guild (only needed when this server has several)").setAutocomplete(true))
  : joinBase;

/** This server's guilds, oldest first. */
export const serverGuilds = (serverId: string) =>
  prisma.guild.findMany({ where: { serverId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true } });

/** The guild picker: this server's guilds whose names contain what's typed (the value is the guild's id). */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const serverId = interaction.guildId;
  const typed = interaction.options.getFocused().toLowerCase();
  const guilds = serverId ? await serverGuilds(serverId) : [];
  await interaction.respond(
    guilds.filter((g) => g.name.toLowerCase().includes(typed)).slice(0, 25).map((g) => ({ name: g.name.slice(0, 100), value: g.id })),
  );
}

const memberRoleNames = (interaction: BaseInteraction): string[] => {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  const ids = Array.isArray(roles) ? roles : [...roles.cache.keys()];
  return ids.map((rid) => interaction.guild?.roles.cache.get(rid)?.name).filter((n): n is string => !!n);
};

/** The member directory for an interaction; tests swap it for a fake. */
let directoryFor = (interaction: BaseInteraction): MemberDirectory => memberDirectory(interaction.client);
export function setJoinDirectory(fn: (interaction: BaseInteraction) => MemberDirectory): void {
  directoryFor = fn;
}
/** The directory /join and the officers' buttons check access with. */
export const directoryOf = (interaction: BaseInteraction): MemberDirectory => directoryFor(interaction);

const actorFor = async (interaction: BaseInteraction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });

async function ownCharacters(personId: string): Promise<OwnCharacter[]> {
  const rows = await prisma.character.findMany({
    where: { personId, removedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { specs: true },
  });
  return rows.map((c) => ({ firstName: c.firstName, lastName: c.lastName, class: c.class, main: c.specs.find((s) => s.slot === "MAIN")?.spec, off: c.specs.find((s) => s.slot === "OFF")?.spec }));
}

/** What a core refusal says, or undefined for an error that isn't a refusal. */
function refusalText(err: unknown): string | undefined {
  if (err instanceof GuildGone) return TEXT.guildGone;
  if (err instanceof InvalidJoin && err.reason === "wrong-server") return TEXT.guildGone;
  if (err instanceof AccessDenied) return err.rule === "cache-not-ready" ? TEXT.starting : TEXT.wentWrong;
  if (err instanceof TooManyRequests) {
    return err.scope === "attempts" ? TEXT.tooManyAttempts : err.scope === "person" ? TEXT.tooManyPerson : TEXT.tooManyGuild;
  }
  if (err instanceof NotPending) return TEXT.notPending;
  return undefined;
}

/** The first reply for a guild: step 1, the pending view, or why not. */
async function firstView(interaction: BaseInteraction, guildId: string) {
  const serverId = interaction.guildId;
  const actor = await actorFor(interaction);
  try {
    const state = await joinState(directoryFor(interaction), actor, { guildId, fromServerId: serverId });
    if (!state.cacheReady) return message(TEXT.starting);
    if (state.membership === "PENDING") return pendingView(state.guild, state.requestedAt ?? new Date());
    if (state.mayAskAgainAt) return message(TEXT.cooldown(escapeName(state.guild.name), state.mayAskAgainAt));
    // Their own record decides, not their roles: a guild leader who set the guild up asks like anyone (owner, 2026-12-30).
    if (state.membership !== "VISITOR" || state.standing === "OUTSIDER") return message(await alreadyText(state.guild, actor));
    const characters = actor.kind === "person" ? await ownCharacters(actor.person.id) : [];
    const cls = characters.length ? undefined : classFromRoles(memberRoleNames(interaction));
    const draft: DraftState = {
      mode: characters.length ? "have" : "new",
      cls: cls ?? null,
      fromRole: cls !== undefined,
      main: null,
      off: null,
      commitment: "raider",
      ...(state.standing === "OFFICER" || state.standing === "GUILD_LEADER" ? { leads: true } : {}),
    };
    return stepOne(state.guild, draft, characters);
  } catch (err) {
    const text = refusalText(err);
    if (text) return message(text);
    throw err;
  }
}

export async function execute(interaction: ChatInputCommandInteraction, _client?: Client): Promise<void> {
  const serverId = interaction.guildId;
  const guilds = serverId ? await serverGuilds(serverId) : [];
  if (guilds.length === 0) return void (await interaction.reply(message(TEXT.noGuild(frontPage()))));
  const picked = interaction.options.getString("guild");
  if (picked) {
    const guild = guilds.find((g) => g.id === picked);
    return void (await interaction.reply(guild ? await firstView(interaction, guild.id) : message(TEXT.guildGone)));
  }
  if (guilds.length === 1) return void (await interaction.reply(await firstView(interaction, guilds[0]!.id)));
  if (guilds.length > 5) return void (await interaction.reply(message(TEXT.pickGuildMany)));
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(TEXT.pickGuild))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        guilds.map((g) => new ButtonBuilder().setCustomId(id("go", g.id)).setLabel(g.name.slice(0, 80)).setStyle(ButtonStyle.Secondary)),
      ),
    );
  await interaction.reply(privately(box));
}

// ---------------------------------------------------------------- buttons, selects and the form

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The guild named by an id, if it's this server's. */
async function guildOf(interaction: BaseInteraction, guildId: string | undefined) {
  if (!guildId || !UUID.test(guildId) || !interaction.guildId) return null;
  return prisma.guild.findFirst({ where: { id: guildId, serverId: interaction.guildId }, select: { id: true, name: true } });
}

/** Every rc-join: button, select and form. */
export async function handleComponent(interaction: MessageComponentInteraction | ModalSubmitInteraction): Promise<void> {
  const [, action, guildId, rawState, ...rest] = interaction.customId.split(":");
  const guild = await guildOf(interaction, guildId);
  if (!guild) return void (await interaction.reply(message(TEXT.guildGone)));

  // A fresh reply: from the Join post, or the guild picker.
  if (action === "start" || action === "go") {
    const view = await firstView(interaction, guild.id);
    return void (action === "go" && interaction.isButton() ? await interaction.update(view) : await interaction.reply(view));
  }
  if (action === "cancel" && interaction.isButton()) {
    return void (await interaction.update({ components: [new TextDisplayBuilder().setContent(TEXT.cancelled)], flags: MessageFlags.IsComponentsV2 }));
  }
  if (action === "withdraw" && interaction.isButton()) return void (await interaction.update(withdrawConfirm(guild)));
  if (action === "keep" && interaction.isButton()) return void (await interaction.update(await firstView(interaction, guild.id)));
  if (action === "wd-yes" && interaction.isButton()) return withdraw(interaction, guild);

  const state = decodeState(rawState);
  if (!state) return void (await interaction.reply(message(TEXT.wentWrong)));

  if (interaction.isStringSelectMenu()) return onSelect(interaction, guild, state, action);
  if (interaction.isModalSubmit() && action === "form") return onForm(interaction, guild, state);
  if (!interaction.isButton()) return void (await interaction.reply(message(TEXT.wentWrong)));

  if (action === "pick" || action === "back") return void (await interaction.update(stepOne(guild, state, await charactersFor(interaction, state))));
  if (action === "next" || action === "again") {
    // A form must be the first answer, within three seconds: nothing slow before it.
    if (state.mode === "new" && (!state.cls || !state.main)) return void (await interaction.update(stepOne(guild, state)));
    const [first, last] = rest;
    const note = takeNote(interaction.user.id, guild.id);
    return void (await interaction.showModal(
      nameForm(guild, state, { first: carriesInId(first) ? first : undefined, last: carriesInId(last) ? last : undefined, note }),
    ));
  }
  await interaction.reply(message(TEXT.wentWrong));
}

async function charactersFor(interaction: BaseInteraction, state: DraftState): Promise<OwnCharacter[]> {
  if (state.mode !== "have") return [];
  return ownCharacters((await personFor(interaction.user)).id);
}

async function onSelect(interaction: StringSelectMenuInteraction, guild: { id: string; name: string }, s: DraftState, action: string | undefined) {
  const value = interaction.values[0] ?? "";
  if (action === "cls") {
    const cls = /^\d$/.test(value) ? CLASSES[Number(value)] : undefined;
    if (!cls) return void (await interaction.reply(message(TEXT.wentWrong)));
    const next: DraftState = cls === s.cls ? s : { ...s, cls, fromRole: false, main: null, off: null };
    return void (await interaction.update(stepOne(guild, next)));
  }
  if (!s.cls) return void (await interaction.reply(message(TEXT.wentWrong)));
  const specs = specsOf(s.cls);
  const spec = /^\d$/.test(value) ? specs[Number(value)] : undefined;
  if (action === "main" && spec) {
    return void (await interaction.update(stepOne(guild, { ...s, main: spec, off: s.off === spec ? null : s.off })));
  }
  if (action === "off" && (value === "-" || (spec && spec !== s.main))) {
    return void (await interaction.update(stepOne(guild, { ...s, off: value === "-" ? null : spec! })));
  }
  await interaction.reply(message(TEXT.wentWrong));
}

/** A form opened from a message's button may update that message; otherwise it replies. */
async function answer(interaction: ModalSubmitInteraction, payload: ReturnType<typeof message>) {
  if (interaction.isFromMessage()) await interaction.update(payload);
  else await interaction.reply(payload);
}

async function onForm(interaction: ModalSubmitInteraction, guild: { id: string; name: string }, s: DraftState) {
  const read = (field: string) => {
    try {
      return interaction.fields.getTextInputValue(field);
    } catch {
      return "";
    }
  };
  const note = read("note");
  const typed = s.mode === "new" ? { first: read("first"), last: read("last") } : {};

  if (s.mode === "new") {
    if (!s.cls || !s.main) return answer(interaction, stepOne(guild, s));
    // Both boxes are checked, so one try shows every problem. Logged by rule, never the name.
    const problems: string[] = [];
    for (const field of ["first", "last"] as const) {
      try {
        cleanCharacterName(typed[field], field);
      } catch (err) {
        if (!(err instanceof InvalidCharacterName)) throw err;
        console.log(`join name refused field=${err.field} rule=${err.rule}`);
        problems.push(nameProblem(err));
      }
    }
    if (problems.length > 0) {
      keepNote(interaction.user.id, guild.id, note);
      return answer(interaction, tryAgain(guild, s, problems.join("\n"), typed));
    }
  }

  const actor = await actorFor(interaction);
  let row: GuildMember;
  try {
    row = await requestToJoin(directoryFor(interaction), actor, {
      guildId: guild.id,
      fromServerId: interaction.guildId,
      commitment: featureOn("freelancers") ? COMMITMENTS[s.commitment].value : "EVERY_RAID",
      note,
      character:
        s.mode === "new" && s.cls && s.main
          ? { firstName: typed.first, lastName: typed.last, wowClass: s.cls, main: s.main, off: s.off ?? undefined }
          : undefined,
    });
  } catch (err) {
    if (err instanceof CharacterNameTaken) {
      if (s.mode === "have") {
        const ch = await prisma.character.findUnique({ where: { id: err.characterId } });
        return answer(interaction, message(TEXT.ownTaken(escapeName(ch ? `${ch.firstName} ${ch.lastName}` : "?"), escapeName(guild.name))));
      }
      keepNote(interaction.user.id, guild.id, note);
      return answer(interaction, tryAgain(guild, s, TEXT.taken(escapeName(`${typed.first ?? ""} ${typed.last ?? ""}`.trim()), escapeName(guild.name)), typed));
    }
    if (err instanceof InvalidCharacterName) {
      keepNote(interaction.user.id, guild.id, note);
      return answer(interaction, tryAgain(guild, s, nameProblem(err), typed));
    }
    if (err instanceof InvalidJoin && err.reason === "note") {
      keepNote(interaction.user.id, guild.id, note);
      return answer(interaction, tryAgain(guild, s, "Note to officers: at most 300 characters, with no hidden characters.", typed));
    }
    if (err instanceof InvalidJoin && (err.reason === "character-needed" || err.reason === "character-not-needed")) {
      // Their characters changed since step 1: start step 1 again.
      return answer(interaction, await firstView(interaction, guild.id));
    }
    if (err instanceof TooManyRequests && err.scope === "cooldown" && err.until) {
      return answer(interaction, message(TEXT.cooldown(escapeName(guild.name), err.until)));
    }
    if (err instanceof AlreadyPending || err instanceof AlreadyMember || (err instanceof AccessDenied && err.rule === "not-visitor")) {
      return answer(interaction, await firstView(interaction, guild.id));
    }
    const text = refusalText(err);
    if (text) return answer(interaction, message(text));
    throw err;
  }
  // E4: with auto-approve on, they're in already.
  if (row.status === "APPROVED" && row.decidedType) {
    return answer(interaction, message(TEXT.autoApproved(escapeName(guild.name), TYPE_NAMES[row.decidedType])));
  }
  // What they sent, as stored (names as the game shows them).
  const sent = await ownCharacters(row.personId);
  const what = (s.mode === "new" ? sent.slice(-1) : sent).map((c) => sentLine(`${c.firstName} ${c.lastName}`, c.class, c.main ?? null, c.off ?? null)).join(" · ");
  await answer(interaction, sentView(guild, escapeName(what)));
}

/** Request sent: who gets it, how they'll hear, what they sent, and Withdraw request. */
function sentView(guild: { id: string; name: string }, what: string) {
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(TEXT.sent(escapeName(guild.name), what)))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(id("withdraw", guild.id)).setLabel("Withdraw request").setStyle(ButtonStyle.Secondary)),
    );
  return privately(box);
}

/** Already in: their place, and where the schedule is (a channel mention never pings). */
async function alreadyText(guild: { id: string; name: string }, actor: Actor): Promise<string> {
  const personId = actor.kind === "person" ? actor.person.id : undefined;
  const place = personId
    ? await prisma.teamMember.findFirst({
        where: { personId, endedAt: null, team: { guildId: guild.id, removedAt: null } },
        orderBy: [{ team: { createdAt: "asc" } }, { id: "asc" }],
        select: { type: true, team: { select: { name: true, channelId: true } } },
      })
    : null;
  const words = place ? `${TYPE_NAMES[place.type]} on ${escapeName(place.team.name)}` : null;
  return TEXT.already(escapeName(guild.name), words, place?.team.channelId ? `<#${place.team.channelId}>` : null);
}

async function withdraw(interaction: ButtonInteraction, guild: { id: string; name: string }) {
  try {
    await withdrawRequest(directoryFor(interaction), await actorFor(interaction), guild.id);
  } catch (err) {
    const text = refusalText(err);
    if (text) return void (await interaction.update(message(text)));
    throw err;
  }
  await interaction.update(message(TEXT.withdrawn(escapeName(guild.name))));
}
