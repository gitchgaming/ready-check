import { escapeName } from "../lib/escape.js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { CharacterNameTaken, CharacterRemoved, editCharacter, InvalidCharacterName, InvalidCharacterSpecs, NAME_MAX } from "@ready-check/core/characters.js";
import { SPECS } from "@ready-check/core/specs.js";
import { personFor } from "../lib/people.js";
import { CLASS_NAME } from "../lib/words.js";
import { directoryOf } from "./join.js";
import { featureOn } from "@ready-check/core/features.js";
import { frontPage } from "./site.js";

// /character (the Discord bot page's cmd-character board): a raider's one
// character in this server's guild, as a private card with Change specs,
// Rename and Open the site. Change specs turns the card into two
// dropdowns, MS and OS, each saving at once with an Undo; Rename is a form
// that keeps what was typed when a name is refused. Class doesn't change
// here. Ids: rc-char:<specs|card|rename>:<characterId>,
// rc-char:pick:<characterId>:<main|off> (a dropdown) and
// rc-char:set:<characterId>:<main|off>:<spec or none> (Undo), parsed
// strictly; core rechecks every change (character.manageOwn).

export const CHAR_PREFIX = "rc-char:";

/** Guild and team names are escaped here (escapeName); `renamed` and `taken`'s name come escaped from the caller. */
export const CHAR_TEXT = {
  label: (guild: string) => `-# **${escapeName(guild).toUpperCase()} · YOUR CHARACTER**`,
  specsLabel: (guild: string) => `-# **${escapeName(guild).toUpperCase()} · YOUR CHARACTER · CHANGE SPECS**`,
  place: (cls: string, place: string | null) => `${cls}${place ? ` · ${place}` : ""}`,
  placeOn: (type: string, team: string) => `${type} on ${escapeName(team)}`,
  waiting: "Waiting for an officer",
  freelancer: "Freelancer",
  ms: (spec: string, role: string) => `**MS** ${spec} · ${role}`,
  os: (spec: string, role: string) => `**OS** ${spec} · ${role}`,
  osNone: "**OS** None",
  classNote: "-# Class can't change while you're on a roster. Ask an officer if you're switching class.",
  changeSpecs: "Change specs",
  rename: "Rename",
  openSite: "Open the site",
  done: "Done",
  undo: "Undo",
  msPick: "MS",
  osPick: "OS",
  none: "None",
  noOff: "No off-spec",
  saved: "-# Saved. Officers see it on the roster straight away.",
  renamed: (name: string) => `Saved. Your character is now **${name}**.`,
  formTitle: "Rename your character",
  first: "First name",
  firstHint: "2 to 12 letters, as in game.",
  last: "Last name",
  lastHint: "2 to 12 letters.",
  notJoined: (guild: string, where: string) => `You haven't asked to join ${escapeName(guild)} yet. Press Ask to join in ${where}, or use /join.`,
  noGuild: "There's no guild on Ready Check in this server yet.",
  theJoinPost: "the join post",
  badName: (field: "first" | "last") => `${field === "first" ? "First" : "Last"} name: 2 to 12 letters, as the game shows them. Accents are fine.`,
  taken: (name: string, guild: string) => `${name} is already taken in ${escapeName(guild)}. Names are one per guild. Pick another, or ask an officer if it's yours.`,
  tryAgain: "Try again",
  badSpec: "Pick an OS that isn't your MS.",
  gone: "That character was removed.",
  notYours: "That isn't your character.",
  wentWrong: "Something went wrong handling that.",
} as const;

export const data = new SlashCommandBuilder().setName("character").setDescription("See your character, change specs or rename");

const ROLE_WORD = { TANK: "Tank", HEALER: "Healer", DAMAGE: "Damage" } as const;
const TYPE_WORD = { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const;
const NO_PINGS = { parse: [] as [] };
const V2 = MessageFlags.IsComponentsV2 as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (content: string) => new TextDisplayBuilder().setContent(content);
const btn = (id: string, label: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

type Loaded = NonNullable<Awaited<ReturnType<typeof loadMine>>>;

/**
 * The person's character in this server's guild: their roster main on a
 * team here, else the oldest live character they hold a name claim with
 * here, else none (they haven't asked to join).
 */
async function loadMine(personId: string, serverId: string | null, characterId?: string) {
  if (!serverId) return undefined;
  const guild = await prisma.guild.findFirst({ where: { serverId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true, joinChannelId: true, raidersSignIn: true } });
  if (!guild) return undefined;
  const member = await prisma.guildMember.findUnique({ where: { guildId_personId: { guildId: guild.id, personId } }, select: { status: true } });
  const places = await prisma.teamMember.findMany({
    where: { personId, endedAt: null, team: { guildId: guild.id, removedAt: null } },
    orderBy: [{ team: { createdAt: "asc" } }, { id: "asc" }],
    include: { team: { select: { name: true } }, characters: { where: { endedAt: null, isMain: true }, select: { characterId: true } } },
  });
  const live = await prisma.character.findMany({ where: { personId, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } });
  const inGuild = member && (member.status === "APPROVED" || member.status === "PENDING");
  if (!inGuild) return { guild, member, character: undefined, place: null as string | null };
  const mainId = places.find((p) => p.characters.length)?.characters[0]?.characterId;
  const character = (characterId ? live.find((c) => c.id === characterId) : undefined) ?? live.find((c) => c.id === mainId) ?? live[0];
  const freelancer = await prisma.guildFreelancer.findFirst({ where: { guildId: guild.id, personId, endedAt: null }, select: { id: true } });
  const place =
    member.status === "PENDING"
      ? CHAR_TEXT.waiting
      : places[0]
        ? CHAR_TEXT.placeOn(TYPE_WORD[places[0].type], places[0].team.name)
        : freelancer
          ? CHAR_TEXT.freelancer
          : null;
  return { guild, member, character, place };
}

const specOf = (c: NonNullable<Loaded["character"]>, slot: "MAIN" | "OFF") => c.specs.find((s) => s.slot === slot);

function cardLines(m: Loaded, label: string): string {
  const c = m.character!;
  const main = specOf(c, "MAIN");
  const off = specOf(c, "OFF");
  return [
    label,
    `## ${escapeName(`${c.firstName} ${c.lastName}`)}`,
    CHAR_TEXT.place(CLASS_NAME[c.class], m.place),
    main ? CHAR_TEXT.ms(main.spec, ROLE_WORD[main.role]) : "",
    off ? CHAR_TEXT.os(off.spec, ROLE_WORD[off.role]) : CHAR_TEXT.osNone,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The card: name, class and place, MS and OS, and its three buttons. */
export function card(m: Loaded, site = featureOn("raidersOnSite") && m.guild.raidersSignIn ? frontPage() : undefined) {
  const c = m.character!;
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(btn(`${CHAR_PREFIX}specs:${c.id}`, CHAR_TEXT.changeSpecs, ButtonStyle.Primary), btn(`${CHAR_PREFIX}rename:${c.id}`, CHAR_TEXT.rename));
  if (site) buttons.addComponents(new ButtonBuilder().setURL(`${site}me`).setLabel(CHAR_TEXT.openSite).setStyle(ButtonStyle.Link));
  const box = new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(text(cardLines(m, CHAR_TEXT.label(m.guild.name))), text(CHAR_TEXT.classNote)).addActionRowComponents(buttons);
  return { components: [box], flags: V2, allowedMentions: NO_PINGS };
}

/** Change specs: an MS dropdown and an OS dropdown (None first, never the MS), each saving at once. */
export function specsView(m: Loaded, saved?: { slot: "main" | "off"; before: string }) {
  const c = m.character!;
  const main = specOf(c, "MAIN");
  const off = specOf(c, "OFF");
  const specs = SPECS[c.class];
  const msMenu = new StringSelectMenuBuilder()
    .setCustomId(`${CHAR_PREFIX}pick:${c.id}:main`)
    .setPlaceholder(CHAR_TEXT.msPick)
    .addOptions(specs.map((s) => ({ label: `${s.spec} · ${ROLE_WORD[s.role]}`, value: s.spec, default: s.spec === main?.spec })));
  const osMenu = new StringSelectMenuBuilder()
    .setCustomId(`${CHAR_PREFIX}pick:${c.id}:off`)
    .setPlaceholder(CHAR_TEXT.osPick)
    .addOptions([
      { label: CHAR_TEXT.none, description: CHAR_TEXT.noOff, value: "none", default: !off },
      ...specs.filter((s) => s.spec !== main?.spec).map((s) => ({ label: `${s.spec} · ${ROLE_WORD[s.role]}`, value: s.spec, default: s.spec === off?.spec })),
    ]);
  const box = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(text(`${CHAR_TEXT.specsLabel(m.guild.name)}\n## ${escapeName(`${c.firstName} ${c.lastName}`)}`), text(`**${CHAR_TEXT.msPick}**`))
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(msMenu))
    .addTextDisplayComponents(text(`**${CHAR_TEXT.osPick}**`))
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(osMenu));
  const buttons = new ActionRowBuilder<ButtonBuilder>();
  if (saved) {
    box.addTextDisplayComponents(text(CHAR_TEXT.saved));
    buttons.addComponents(btn(`${CHAR_PREFIX}set:${c.id}:${saved.slot}:${saved.before}`, CHAR_TEXT.undo));
  }
  buttons.addComponents(btn(`${CHAR_PREFIX}card:${c.id}`, CHAR_TEXT.done, ButtonStyle.Primary));
  box.addActionRowComponents(buttons);
  return { components: [box], flags: V2, allowedMentions: NO_PINGS };
}

export function renameForm(characterId: string, filled: { first?: string; last?: string }) {
  const field = (id: "first" | "last", label: string, hint: string) =>
    new LabelBuilder()
      .setLabel(label)
      .setDescription(hint)
      .setTextInputComponent((t) => {
        t.setCustomId(id).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(NAME_MAX).setRequired(true);
        return filled[id] ? t.setValue(filled[id]) : t;
      });
  return new ModalBuilder()
    .setCustomId(`${CHAR_PREFIX}form:${characterId}`)
    .setTitle(CHAR_TEXT.formTitle)
    .addLabelComponents(field("first", CHAR_TEXT.first, CHAR_TEXT.firstHint), field("last", CHAR_TEXT.last, CHAR_TEXT.lastHint));
}

const actorOf = async (interaction: Interaction): Promise<{ actor: Actor; personId: string }> => {
  const person = await personFor(interaction.user);
  return { actor: { kind: "person", person }, personId: person.id };
};

/** Why there's no card: no guild here, or they haven't asked to join it. */
function noCard(m: Awaited<ReturnType<typeof loadMine>>): string {
  if (!m) return CHAR_TEXT.noGuild;
  return CHAR_TEXT.notJoined(m.guild.name, m.guild.joinChannelId ? `<#${m.guild.joinChannelId}>` : CHAR_TEXT.theJoinPost);
}

function refusal(err: unknown, m?: Loaded, typed?: string): string | undefined {
  if (err instanceof InvalidCharacterName) return CHAR_TEXT.badName(err.field);
  if (err instanceof CharacterNameTaken) return CHAR_TEXT.taken(typed ?? "That name", m?.guild.name ?? "this guild");
  if (err instanceof InvalidCharacterSpecs) return CHAR_TEXT.badSpec;
  if (err instanceof CharacterRemoved) return CHAR_TEXT.gone;
  if (err instanceof AccessDenied) return CHAR_TEXT.notYours;
  return undefined;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { personId } = await actorOf(interaction);
  const m = await loadMine(personId, interaction.guildId);
  if (!m?.character) return void (await interaction.reply({ content: noCard(m), flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS }));
  await interaction.reply({ ...card(m), flags: V2 | MessageFlags.Ephemeral });
}

/** Every rc-char: button, dropdown and form. */
export async function handleComponent(interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction): Promise<void> {
  const parts = interaction.customId.split(":");
  const [, action, characterId, slot, value] = parts;
  const fail = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
  if (action === "again" && interaction.isButton()) return handleAgain(interaction);
  if (!characterId || !UUID.test(characterId)) return void (await fail(CHAR_TEXT.wentWrong));
  const { actor, personId } = await actorOf(interaction);
  const m = await loadMine(personId, interaction.guildId, characterId);
  if (!m?.character || m.character.id !== characterId) return void (await fail(CHAR_TEXT.notYours));
  const directory = directoryOf(interaction);
  let typed: string | undefined;
  try {
    if (interaction.isButton()) {
      if (action === "specs" && parts.length === 3) return void (await interaction.update(specsView(m)));
      if (action === "card" && parts.length === 3) return void (await interaction.update(card(m)));
      if (action === "rename" && parts.length === 3) return void (await interaction.showModal(renameForm(characterId, { first: m.character.firstName, last: m.character.lastName })));
      if (action === "set" && parts.length === 5 && (slot === "main" || slot === "off") && value) {
        const before = slot === "main" ? specOf(m.character, "MAIN")?.spec : (specOf(m.character, "OFF")?.spec ?? "none");
        await editCharacter(directory, actor, characterId, slot === "main" ? { main: value } : { off: value === "none" ? null : value });
        const after = await loadMine(personId, interaction.guildId, characterId);
        return void (await interaction.update(specsView(after!, before ? { slot, before } : undefined)));
      }
    }
    if (interaction.isStringSelectMenu() && action === "pick" && parts.length === 4 && (slot === "main" || slot === "off")) {
      const picked = interaction.values[0];
      if (!picked) return void (await interaction.update(specsView(m)));
      const before = slot === "main" ? specOf(m.character, "MAIN")?.spec : (specOf(m.character, "OFF")?.spec ?? "none");
      // A new MS that was the OS clears the OS, so the two never match.
      const edit = slot === "main" ? { main: picked, ...(specOf(m.character, "OFF")?.spec === picked ? { off: null } : {}) } : { off: picked === "none" ? null : picked };
      await editCharacter(directory, actor, characterId, edit);
      const after = await loadMine(personId, interaction.guildId, characterId);
      return void (await interaction.update(specsView(after!, before && before !== picked ? { slot, before } : undefined)));
    }
    if (interaction.isModalSubmit() && action === "form" && parts.length === 3) {
      const first = interaction.fields.getTextInputValue("first");
      const last = interaction.fields.getTextInputValue("last");
      typed = `${first} ${last}`;
      const saved = await editCharacter(directory, actor, characterId, { firstName: first, lastName: last });
      const after = await loadMine(personId, interaction.guildId, characterId);
      const reply = card(after!);
      reply.components[0]!.spliceComponents(0, 0, text(CHAR_TEXT.renamed(escapeName(`${saved.firstName} ${saved.lastName}`))));
      if (interaction.isFromMessage()) return void (await interaction.update(reply));
      return void (await interaction.reply({ ...reply, flags: V2 | MessageFlags.Ephemeral }));
    }
    await fail(CHAR_TEXT.wentWrong);
  } catch (err) {
    const words = refusal(err, m, typed && escapeName(typed));
    if (!words) console.error("/character:", err);
    // A refused name keeps what was typed: Try again reopens the form with it.
    if (interaction.isModalSubmit() && (err instanceof InvalidCharacterName || err instanceof CharacterNameTaken)) {
      const first = interaction.fields.getTextInputValue("first");
      const last = interaction.fields.getTextInputValue("last");
      const clean = (s: string) => (/^[\p{L}]{1,12}$/u.test(s) ? s : "");
      const again = new ActionRowBuilder<ButtonBuilder>().addComponents(btn(`${CHAR_PREFIX}again:${characterId}:${clean(first)}:${clean(last)}`.slice(0, 100), CHAR_TEXT.tryAgain, ButtonStyle.Primary));
      return void (await interaction.reply({ content: words, components: [again], flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS }));
    }
    await fail(words ?? CHAR_TEXT.wentWrong);
  }
}

/** Try again after a refused name: the form, with what was typed. */
export async function handleAgain(interaction: ButtonInteraction): Promise<void> {
  const [, , characterId, first, last] = interaction.customId.split(":");
  if (!characterId || !UUID.test(characterId)) return;
  await interaction.showModal(renameForm(characterId, { first: first || undefined, last: last || undefined }));
}
