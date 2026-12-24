import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ContainerBuilder,
  DiscordAPIError,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  RadioGroupBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { cleanCharacterName, InvalidCharacterName } from "@ready-check/core/characters.js";
import { SPECS } from "@ready-check/core/specs.js";
import type { WowClass } from "@ready-check/core/generated/prisma/client.js";

// /trial: STAGING ONLY, and only until E3 builds the real /join. A try-out of
// the phase 1 join screens (class and specs, the name form, "Request sent")
// and the officers' post (Approve and Decline, the outcome DM), so they can be
// tried on a phone before they're built for real. Registered only where
// ghostsAllowed() (as /ghosts), so never in a release image. It writes nothing
// to the database: drafts and requests live in memory and go on a restart. The
// team is made up, and anyone may press Approve: the real one checks officers.

export const PREFIX = "trial:";
export const GUILD_NAME = "Test Guild";
export const TEAMS = ["Main Raid", "Weekend Raid"] as const;
const NO_TEAM = "none";
const REVIEW_WEEKS = 4;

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
const CLASSES = Object.keys(CLASS_LABELS) as WowClass[];

export type Commitment = "every" | "free";
const COMMITMENTS: Record<Commitment, { name: string; hint: string }> = {
  every: { name: "Every raid", hint: "You're expected at every mandatory raid, and call out when you can't." },
  free: { name: "Fill in when free", hint: "You sign up for the raids that suit you." },
};

type PlaceType = "RAIDER" | "TRIAL" | "FREELANCER";
const PLACE_LABELS: Record<PlaceType, string> = { RAIDER: "Raider", TRIAL: "Trial", FREELANCER: "Freelancer" };

export interface Draft {
  cls: WowClass;
  /** True while the class came from one of their roles and they haven't changed it. */
  fromRole: boolean;
  /** Null until they pick one: a default would invite a wrong submit. */
  main: string | null;
  off: string | null;
  commitment: Commitment;
  first?: string;
  last?: string;
  note?: string;
}

interface JoinRequest {
  id: string;
  userId: string;
  draft: Draft & { main: string; first: string; last: string };
  joinedAt: number | null;
  sentAt: number;
  /** Where the officers' post went, so a withdrawal can update it. */
  post?: { channelId: string; messageId: string };
  decided?: { by: string; text: string };
}

// In memory only (staging's trial): one draft per person, the open requests, and
// outcomes waiting for someone whose DMs are closed.
const drafts = new Map<string, Draft>();
const requests = new Map<string, JoinRequest>();
const waitingOutcomes = new Map<string, string>();

/** Forgets everything (tests). */
export function resetTrial(): void {
  drafts.clear();
  requests.clear();
  waitingOutcomes.clear();
}

export const data = new SlashCommandBuilder()
  .setName("trial")
  .setDescription("Staging only: try the join screens and the officers' post")
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName("join")
      .setDescription("Ask to join the test guild, as a raider would")
      .addChannelOption((o) =>
        o.setName("officers-channel").setDescription("Where the officers' post goes (this channel if left out)"),
      ),
  );

const specsOf = (cls: WowClass) => SPECS[cls].map((s) => s.spec);
const specLabel = (cls: WowClass, spec: string) => {
  const role = SPECS[cls].find((s) => s.spec === spec)?.role;
  return role === "HEALER" ? `${spec} (healer)` : role === "TANK" ? `${spec} (tank)` : `${spec} (damage)`;
};

/** The class named by one of the member's roles ("Shaman", "Shamans"), if exactly one does. */
export function classFromRoles(roleNames: string[]): WowClass | undefined {
  const found = new Set<WowClass>();
  for (const name of roleNames) {
    const word = name.trim().toLowerCase().replace(/s$/, "");
    for (const cls of CLASSES) if (CLASS_LABELS[cls].toLowerCase() === word) found.add(cls);
  }
  return found.size === 1 ? [...found][0] : undefined;
}

export function newDraft(cls: WowClass | undefined): Draft {
  const c = cls ?? "WARRIOR";
  return { cls: c, fromRole: cls !== undefined, main: null, off: null, commitment: "every" };
}

const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;

// ---------------------------------------------------------------- step 1

/** Step 1, privately: class, specs and how often they raid. */
export function stepOne(draft: Draft, notice?: string) {
  const box = new ContainerBuilder();
  if (notice) box.addTextDisplayComponents((t) => t.setContent(notice)).addSeparatorComponents(new SeparatorBuilder());
  box.addTextDisplayComponents((t) => t.setContent(`## Join ${GUILD_NAME} · step 1 of 2`));
  box.addTextDisplayComponents((t) =>
    t.setContent(
      `**Your character's class**${draft.fromRole ? `\nPicked from your ${CLASS_LABELS[draft.cls]} role. Change it if this character is another class.` : ""}`,
    ),
  );
  const classButton = (cls: WowClass) =>
    new ButtonBuilder()
      .setCustomId(`${PREFIX}class:${cls}`)
      .setLabel(CLASS_LABELS[cls])
      .setStyle(cls === draft.cls ? ButtonStyle.Primary : ButtonStyle.Secondary);
  box.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(CLASSES.slice(0, 5).map(classButton)),
    new ActionRowBuilder<ButtonBuilder>().addComponents(CLASSES.slice(5).map(classButton)),
  );

  box.addTextDisplayComponents((t) => t.setContent("**Main spec**"));
  box.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${PREFIX}main`)
        .setPlaceholder("Pick a main spec")
        .addOptions(specsOf(draft.cls).map((s) => ({ label: specLabel(draft.cls, s), value: s, default: s === draft.main }))),
    ),
  );
  box.addTextDisplayComponents((t) => t.setContent("**Off-spec** (optional)"));
  box.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`${PREFIX}off`).addOptions(
        { label: "None", value: NO_TEAM, default: draft.off === null },
        ...specsOf(draft.cls)
          .filter((s) => s !== draft.main)
          .map((s) => ({ label: specLabel(draft.cls, s), value: s, default: s === draft.off })),
      ),
    ),
  );

  box.addTextDisplayComponents((t) => t.setContent("**How often can you raid?**"));
  for (const id of ["every", "free"] as const) {
    const c = COMMITMENTS[id];
    box.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents((t) => t.setContent(`${id === draft.commitment ? "**" + c.name + "** (picked)" : c.name}\n-# ${c.hint}`))
        .setButtonAccessory((b) =>
          b
            .setCustomId(`${PREFIX}commit:${id}`)
            .setLabel(id === draft.commitment ? "Picked" : "Pick")
            .setStyle(id === draft.commitment ? ButtonStyle.Primary : ButtonStyle.Secondary),
        ),
    );
  }
  box.addSeparatorComponents(new SeparatorBuilder());
  box.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${PREFIX}next`)
        .setLabel("Next: your name")
        .setStyle(ButtonStyle.Primary)
        .setDisabled(draft.main === null),
      new ButtonBuilder().setCustomId(`${PREFIX}cancel`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
    ),
  );
  return { components: [box], flags: V2_PRIVATE, allowedMentions: { parse: [] } };
}

const summaryLine = (d: Draft & { main: string }) =>
  `${CLASS_LABELS[d.cls]} · ${d.main}${d.off ? ` (off-spec ${d.off})` : ""} · ${COMMITMENTS[d.commitment].name}`;

// ---------------------------------------------------------------- step 2

/** Step 2, the form: first name, last name and a note, filled back in after a refusal. */
export function nameForm(draft: Draft & { main: string }): ModalBuilder {
  const name = (id: "first" | "last", label: string) =>
    new LabelBuilder()
      .setLabel(label)
      .setDescription("2 to 12 letters, as in game. Accents are fine.")
      .setTextInputComponent((t) => {
        t.setCustomId(id).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(12).setRequired(true);
        const value = draft[id];
        return value ? t.setValue(value) : t;
      });
  return new ModalBuilder()
    .setCustomId(`${PREFIX}form`)
    .setTitle(`Join ${GUILD_NAME} · step 2 of 2`)
    .addTextDisplayComponents((t) =>
      t.setContent(`${summaryLine(draft)}\nOfficers see what you enter here.`),
    )
    .addLabelComponents(
      name("first", "First name"),
      name("last", "Last name"),
      new LabelBuilder()
        .setLabel("Note to officers (optional)")
        .setTextInputComponent((t) => {
          t.setCustomId("note").setStyle(TextInputStyle.Paragraph).setMaxLength(200).setRequired(false);
          return draft.note ? t.setValue(draft.note) : t;
        }),
    );
}

const FIELD_NAMES = { first: "First name", last: "Last name" } as const;
/** What a refused name part says: which box, and which rule (never the value). */
export function nameProblem(err: InvalidCharacterName): string {
  const field = FIELD_NAMES[err.field];
  if (err.rule === "space") return `${field}: one word only. Put the second part in Last name.`;
  if (err.rule === "letters") return `${field}: letters only (accents are fine).`;
  return `${field}: 2 to 12 letters.`;
}

function tryAgain(problem: string) {
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) => t.setContent(`## Join ${GUILD_NAME} · step 2 of 2\n${problem}`))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}next`).setLabel("Try again").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`${PREFIX}back`).setLabel("Back to step 1").setStyle(ButtonStyle.Secondary),
      ),
    );
  return { components: [box], flags: V2_PRIVATE, allowedMentions: { parse: [] } };
}

const fullName = (r: JoinRequest) => `${r.draft.first} ${r.draft.last}`;

/** "Request sent", privately. */
export function requestSent(r: JoinRequest) {
  const box = new ContainerBuilder().addTextDisplayComponents((t) =>
    t.setContent(
      [
        "## Request sent",
        `**${escapeMarkdown(fullName(r))}**, ${summaryLine(r.draft)}`,
        "Status: **Pending**",
        "An officer will review it. You'll get a DM from Ready Check when it's decided.",
        "-# Add alts any time with /profile (coming later).",
      ].join("\n"),
    ),
  );
  return { components: [box], flags: V2_PRIVATE, allowedMentions: { parse: [] } };
}

// ---------------------------------------------------------------- the officers' post

/** The officers' post: what the person asked for, then Approve and Decline, or the decision. */
export function officerPost(r: JoinRequest) {
  const lines = [
    `## Join request · ${GUILD_NAME}`,
    `**${escapeMarkdown(fullName(r))}**, ${CLASS_LABELS[r.draft.cls]}`,
    `${r.draft.main} (main)${r.draft.off ? `, ${r.draft.off} (off)` : ""}`,
    `Asks for: ${COMMITMENTS[r.draft.commitment].name}`,
  ];
  if (r.draft.note) lines.push(`Note: “${escapeMarkdown(r.draft.note)}”`);
  lines.push(`Discord: <@${r.userId}>${r.joinedAt ? ` · in the server since <t:${Math.floor(r.joinedAt / 1000)}:R>` : ""}`);
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  if (r.decided) {
    box.addSeparatorComponents(new SeparatorBuilder());
    box.addTextDisplayComponents((t) => t.setContent(r.decided!.text));
  } else {
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}approve:${r.id}`).setLabel("Approve").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`${PREFIX}decline:${r.id}`).setLabel("Decline").setStyle(ButtonStyle.Secondary),
      ),
    );
  }
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] } };
}

/** Approve's form: Raider, Trial or Freelancer (Trial for "every raid", Freelancer for "fill in"), and the team. */
export function approveForm(r: JoinRequest): ModalBuilder {
  const picked: PlaceType = r.draft.commitment === "every" ? "TRIAL" : "FREELANCER";
  return new ModalBuilder()
    .setCustomId(`${PREFIX}approved:${r.id}`)
    .setTitle(`Approve ${fullName(r)}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Approve as")
        .setDescription(`Picked from what they asked for. A Trial is reviewed in ${REVIEW_WEEKS} weeks.`)
        .setRadioGroupComponent(
          new RadioGroupBuilder().setCustomId("type").addOptions(
            (Object.keys(PLACE_LABELS) as PlaceType[]).map((t) => ({ label: PLACE_LABELS[t], value: t, default: t === picked })),
          ),
        ),
      new LabelBuilder()
        .setLabel("On team")
        .setRadioGroupComponent(
          new RadioGroupBuilder()
            .setCustomId("team")
            .addOptions(
              ...TEAMS.map((name, i) => ({ label: name, value: String(i), default: i === 0 })),
              { label: "No team yet", value: NO_TEAM, description: "An officer adds them to a team later." },
            ),
        ),
    );
}

/** Decline's form: an optional reason, sent to them. */
export function declineForm(r: JoinRequest): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`${PREFIX}declined:${r.id}`)
    .setTitle(`Decline ${fullName(r)}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Reason, sent to them (optional)")
        .setTextInputComponent((t) => t.setCustomId("reason").setStyle(TextInputStyle.Paragraph).setMaxLength(200).setRequired(false)),
    );
}

/** The DM each outcome sends. */
export function outcomeText(r: JoinRequest, outcome: { type?: PlaceType; team?: string; reason?: string; declined?: boolean }): string {
  if (outcome.declined) {
    return [
      `Your request to join ${GUILD_NAME} wasn't accepted. You can ask again later.`,
      ...(outcome.reason ? [`From the officers: “${escapeMarkdown(outcome.reason)}”`] : []),
    ].join("\n");
  }
  if (!outcome.team) return `You're approved in ${GUILD_NAME}. An officer will add you to a team.`;
  const type = PLACE_LABELS[outcome.type ?? "TRIAL"];
  const trial = outcome.type === "TRIAL" ? " As a Trial you raid like everyone else; officers check in after a few weeks." : "";
  return `You're in ${GUILD_NAME}. ${escapeMarkdown(fullName(r))} (${CLASS_LABELS[r.draft.cls]}) is a ${type} on ${outcome.team}.${trial}`;
}

// ---------------------------------------------------------------- handlers

const memberRoleNames = (interaction: Interaction): string[] => {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  const ids = Array.isArray(roles) ? roles : [...roles.cache.keys()];
  return ids.map((id) => interaction.guild?.roles.cache.get(id)?.name).filter((n): n is string => !!n);
};

const officersChannels = new Map<string, string>();

/** Their open request, if they have one. */
const openRequest = (userId: string) => [...requests.values()].find((r) => r.userId === userId && !r.decided);

/** While a request is open, /trial join shows it instead of a new step 1. */
export function pendingView(r: JoinRequest) {
  const box = new ContainerBuilder()
    .addTextDisplayComponents((t) =>
      t.setContent(
        [
          `## Your request to ${GUILD_NAME}`,
          `**Pending** · sent <t:${Math.floor(r.sentAt / 1000)}:R>`,
          `**${escapeMarkdown(fullName(r))}**, ${summaryLine(r.draft)}`,
          "Officers haven't decided yet. Until then you can't be placed on a team, and only you and the officers see your character.",
        ].join("\n"),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}withdraw:${r.id}`).setLabel("Withdraw request").setStyle(ButtonStyle.Secondary),
      ),
    );
  return { components: [box], flags: V2_PRIVATE, allowedMentions: { parse: [] } };
}

async function withdraw(interaction: ButtonInteraction, id: string): Promise<void> {
  const r = requests.get(id);
  if (!r || r.userId !== interaction.user.id || r.decided) {
    await interaction.reply({ content: "That request is no longer open.", flags: MessageFlags.Ephemeral });
    return;
  }
  r.decided = { by: "them", text: "Withdrawn by them." };
  await interaction.update({
    components: [new TextDisplayBuilder().setContent("Request withdrawn. You can ask again with /trial join.")],
    flags: MessageFlags.IsComponentsV2,
  });
  if (r.post) {
    const channel = await interaction.client.channels.fetch(r.post.channelId).catch(() => null);
    if (channel && "messages" in channel) {
      const message = await channel.messages.fetch(r.post.messageId).catch(() => null);
      await message?.edit(officerPost(r)).catch(() => null);
    }
  }
}

export async function execute(interaction: ChatInputCommandInteraction, _client?: Client): Promise<void> {
  const open = openRequest(interaction.user.id);
  if (open) {
    await interaction.reply(pendingView(open));
    return;
  }
  const draft = newDraft(classFromRoles(memberRoleNames(interaction)));
  drafts.set(interaction.user.id, draft);
  const channel = interaction.options.getChannel("officers-channel");
  officersChannels.set(interaction.user.id, channel?.id ?? interaction.channelId);
  const waiting = waitingOutcomes.get(interaction.user.id);
  waitingOutcomes.delete(interaction.user.id);
  const notice = waiting ? `**News from ${GUILD_NAME}.** We couldn't DM you, so here it is:\n${waiting}` : undefined;
  await interaction.reply(stepOne(draft, notice));
}

const EXPIRED = `This try-out was reset (the bot restarted). Start again with /trial join.`;

async function onButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, value] = interaction.customId.split(":");
  if (action === "approve" || action === "decline") return decide(interaction, action, value!);
  if (action === "withdraw") return withdraw(interaction, value!);
  const draft = drafts.get(interaction.user.id);
  if (!draft) {
    await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
    return;
  }
  if (action === "class" && value && Object.hasOwn(CLASS_LABELS, value)) {
    const cls = value as WowClass;
    if (cls !== draft.cls) Object.assign(draft, { cls, fromRole: false, main: null, off: null });
    await interaction.update(stepOne(draft));
  } else if (action === "commit" && (value === "every" || value === "free")) {
    draft.commitment = value;
    await interaction.update(stepOne(draft));
  } else if (action === "next") {
    // A form must be the first answer, within three seconds: no work before it.
    if (draft.main === null) await interaction.update(stepOne(draft));
    else await interaction.showModal(nameForm({ ...draft, main: draft.main }));
  } else if (action === "back") {
    await interaction.update(stepOne(draft));
  } else if (action === "cancel") {
    drafts.delete(interaction.user.id);
    await interaction.update({
      components: [new TextDisplayBuilder().setContent("Cancelled. Nothing was sent.")],
      flags: MessageFlags.IsComponentsV2,
    });
  } else {
    await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
  }
}


async function onSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  const draft = drafts.get(interaction.user.id);
  if (!draft) {
    await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
    return;
  }
  const value = interaction.values[0];
  const specs = specsOf(draft.cls);
  if (interaction.customId === `${PREFIX}main` && value && specs.includes(value)) {
    draft.main = value;
    if (draft.off === value) draft.off = null;
  } else if (interaction.customId === `${PREFIX}off`) {
    draft.off = value && value !== NO_TEAM && specs.includes(value) && value !== draft.main ? value : null;
  }
  await interaction.update(stepOne(draft));
}

async function onForm(interaction: ModalSubmitInteraction): Promise<void> {
  const draft = drafts.get(interaction.user.id);
  if (!draft) {
    await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
    return;
  }
  draft.first = interaction.fields.getTextInputValue("first");
  draft.last = interaction.fields.getTextInputValue("last");
  draft.note = interaction.fields.getTextInputValue("note").trim() || undefined;
  const main = draft.main;
  if (main === null) {
    await reply(interaction, stepOne(draft));
    return;
  }
  // Both boxes are checked, so one try shows every problem.
  const problems: string[] = [];
  const clean = (raw: string, field: "first" | "last") => {
    try {
      return cleanCharacterName(raw, field);
    } catch (err) {
      if (!(err instanceof InvalidCharacterName)) throw err;
      problems.push(nameProblem(err));
      return "";
    }
  };
  const first = clean(draft.first, "first");
  const last = clean(draft.last, "last");
  if (problems.length > 0) {
    await reply(interaction, tryAgain(problems.join("\n")));
    return;
  }
  const request: JoinRequest = {
    id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
    userId: interaction.user.id,
    draft: { ...draft, main, first, last },
    joinedAt: memberJoinedAt(interaction),
    sentAt: Date.now(),
  };
  requests.set(request.id, request);
  drafts.delete(interaction.user.id);
  const channelId = officersChannels.get(interaction.user.id) ?? interaction.channelId;
  const channel = channelId ? await interaction.client.channels.fetch(channelId).catch(() => null) : null;
  if (channel && "send" in channel && typeof channel.send === "function") {
    const sent = await channel.send(officerPost(request)).catch((err: unknown) => {
      console.error("Trial: couldn't post for officers:", err);
      return null;
    });
    if (sent) request.post = { channelId: channel.id, messageId: sent.id };
  }
  // Say so when the officers' post couldn't go out, rather than claim it did.
  if (!request.post) {
    requests.delete(request.id);
    drafts.set(interaction.user.id, draft);
    await reply(interaction, tryAgain("Your request couldn't be posted for the officers (the bot can't post in that channel). Try again, or pick another officers' channel with /trial join."));
    return;
  }
  await reply(interaction, requestSent(request));
}

function memberJoinedAt(interaction: Interaction): number | null {
  const member = interaction.member;
  if (!member) return null;
  if ("joinedTimestamp" in member && typeof member.joinedTimestamp === "number") return member.joinedTimestamp;
  if ("joined_at" in member && typeof member.joined_at === "string") return Date.parse(member.joined_at);
  return null;
}

/** A form opened from a message's button may update that message; otherwise it replies. */
async function reply(interaction: ModalSubmitInteraction, payload: ReturnType<typeof stepOne>) {
  if (interaction.isFromMessage()) await interaction.update(payload);
  else await interaction.reply(payload);
}

async function decide(interaction: ButtonInteraction, action: "approve" | "decline", id: string): Promise<void> {
  const r = requests.get(id);
  if (!r) {
    await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
    return;
  }
  if (r.decided) {
    await interaction.reply({ content: `Already decided by ${r.decided.by}.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.showModal(action === "approve" ? approveForm(r) : declineForm(r));
}

async function onDecision(interaction: ModalSubmitInteraction, kind: "approved" | "declined", id: string): Promise<void> {
  const r = requests.get(id);
  if (!r) {
    await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
    return;
  }
  const by = escapeMarkdown(interaction.member && "displayName" in interaction.member ? interaction.member.displayName : interaction.user.username);
  if (r.decided) {
    await interaction.reply({ content: `Already decided by ${r.decided.by}.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  let dm: string;
  let decision: string;
  if (kind === "approved") {
    const type = (interaction.fields.getField("type", ComponentType.RadioGroup).value ?? "TRIAL") as PlaceType;
    const teamValue = interaction.fields.getField("team", ComponentType.RadioGroup).value;
    const team = teamValue && teamValue !== NO_TEAM ? TEAMS[Number(teamValue)] : undefined;
    dm = outcomeText(r, { type, team });
    decision = team ? `Approved by ${by} · ${PLACE_LABELS[type]} on ${team}` : `Approved by ${by} · no team yet`;
  } else {
    const reason = interaction.fields.getTextInputValue("reason").trim() || undefined;
    dm = outcomeText(r, { declined: true, reason });
    decision = `Declined by ${by}${reason ? " · reason sent" : ""}`;
  }
  // Decided before anything awaits, so a second officer's press sees it.
  r.decided = { by, text: decision };
  const reached = await sendDm(interaction.client, r.userId, dm);
  r.decided.text = `${decision}\n-# ${reached ? "They were sent a DM." : "Their DMs are closed. They'll see this the next time they use /trial."}`;
  if (!reached) waitingOutcomes.set(r.userId, dm);
  if (interaction.isFromMessage()) await interaction.update(officerPost(r));
  else await interaction.reply({ content: decision, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

/** DMs the person; false when Discord refuses (closed DMs: 50007). */
async function sendDm(client: Client, userId: string, text: string): Promise<boolean> {
  try {
    const user = await client.users.fetch(userId);
    await user.send({ content: text, allowedMentions: { parse: [] } });
    return true;
  } catch (err) {
    if (!(err instanceof DiscordAPIError && err.code === 50007)) console.error("Trial: DM failed:", err);
    return false;
  }
}

/** Routes the trial's own buttons, selects and forms (custom ids starting "trial:"). */
export async function handleComponent(interaction: Interaction): Promise<void> {
  if (interaction.isButton()) return onButton(interaction);
  if (interaction.isStringSelectMenu()) return onSelect(interaction);
  if (interaction.isModalSubmit()) {
    const [, kind, id] = interaction.customId.split(":");
    if (kind === "form") return onForm(interaction);
    if ((kind === "approved" || kind === "declined") && id) return onDecision(interaction, kind, id);
  }
  if (interaction.isRepliable()) await interaction.reply({ content: EXPIRED, flags: MessageFlags.Ephemeral });
}
