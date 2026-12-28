import {
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  RadioGroupBuilder,
  RadioGroupOptionBuilder,
  StringSelectMenuBuilder,
  TextInputStyle,
  escapeMarkdown,
  type BaseInteraction,
  type ButtonInteraction,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, checkAccess, type Actor } from "@ready-check/core/accessControl.js";
import { AlreadyDecided, StaleRequest, approveRequest, declineRequest, decisionRefusal, type DecisionRefusalCode } from "@ready-check/core/joins.js";
import { REASON_MAX } from "@ready-check/core/teams.js";
import { directoryOf } from "../commands/join.js";
import { personFor } from "../lib/people.js";
import { REQ_PREFIX, TYPE_LABELS, currentPost, forgetDrawn, noteDrawn, redrawPost, replacedPost, requestSummary } from "../lib/joinPosts.js";

// E4: an officer's Approve and Decline on a join request's post, and their
// forms. Every press and submit is checked again with join.decide from the
// member cache; core takes the guild from the request and checks the rest.

const NO_PINGS = { parse: [] as never[] };
const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;
const NO_TEAM = "none";
/** A form's select holds 25 options: "No team yet" and 24 teams. */
const TEAMS_SHOWN = 24;

export const REQ_TEXT = {
  notOfficer: (guild: string) => `Only officers and guild leaders of ${guild} can decide join requests.`,
  starting: "Ready Check is starting up. Try again in a minute.",
  /** E6.3: every code in core's DECISION_REFUSALS, in the site's words (text.requests.refusal); a name is escaped. */
  refusal: (code: DecisionRefusalCode | string, { by, status }: { by?: string | undefined; status?: string | undefined } = {}): string => {
    switch (code) {
      case "already_decided":
        return `${by ? escapeMarkdown(by) : "An officer"} already ${status === "DECLINED" ? "declined" : "approved"} them.`;
      case "auto_approved":
        return "They were approved automatically.";
      case "withdrew":
        return "They withdrew their request.";
      case "no_longer_waiting":
        return "They're no longer waiting to join.";
      case "replaced":
        return "That request was replaced by a newer one.";
      case "not_in_server":
        return "They're no longer in the server, so they can't be approved. You can still decline.";
      case "own_request":
        return "Another officer has to decide your request.";
      case "team_removed":
        return "That team was removed. Pick another.";
      case "already_on_team":
        return "They're already on that team. Pick another, or No team yet.";
      case "no_characters":
        return "They have no characters to place. Approve with No team yet.";
      case "bad_reason":
        return `Reason: at most ${REASON_MAX} characters, with no hidden characters.`;
      default:
        return "Something went wrong handling that.";
    }
  },
  gone: "That request no longer exists.",
  tooManyTeams: "-# This guild has more teams than fit here. Pick No team yet and place them on the site.",
  wentWrong: "Something went wrong handling that.",
} as const;

const privately = (text: string) => ({
  components: [new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text))],
  flags: V2_PRIVATE,
  allowedMentions: NO_PINGS,
});

interface ReqRef {
  action: string;
  memberId: string;
  requestedAt: number;
}

function parse(customId: string): ReqRef | undefined {
  const [action, memberId, ms] = customId.slice(REQ_PREFIX.length).split(":");
  const requestedAt = Number(ms);
  if (!action || !memberId || !Number.isSafeInteger(requestedAt)) return undefined;
  return { action, memberId, requestedAt };
}

const actorFor = async (interaction: BaseInteraction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });

/** A field's value in a submitted form: a text input or radio's value, or a select's first value. */
function field(interaction: ModalSubmitInteraction, id: string): string | undefined {
  try {
    const f = interaction.fields.getField(id) as { value?: string | null; values?: readonly string[] };
    return f.values?.[0] ?? f.value ?? undefined;
  } catch {
    return undefined;
  }
}

/** Why a decision was refused, as the officer reads it; redraws the post when it's out of date. */
async function refused(interaction: BaseInteraction, ref: ReqRef, err: unknown, guildName: string): Promise<string | undefined> {
  if (err instanceof AccessDenied) {
    if (err.rule === "cache-not-ready") return REQ_TEXT.starting;
    if (err.rule === "team-missing" || err.rule === "team-not-in-guild") return REQ_TEXT.refusal("team_removed");
    return REQ_TEXT.notOfficer(escapeMarkdown(guildName));
  }
  if (err instanceof AlreadyDecided) void redrawPost(interaction.client, ref.memberId);
  const refusal = await decisionRefusal(err);
  return refusal ? REQ_TEXT.refusal(refusal.code, refusal) : undefined;
}

/** Approve's form: the place (Trial picked for a Raider request, Freelancer for a Freelancer one) and the team. */
async function approveForm(ref: ReqRef, summary: NonNullable<Awaited<ReturnType<typeof requestSummary>>>) {
  const teams = await prisma.team.findMany({ where: { guildId: summary.guildId, removedAt: null }, orderBy: { nameKey: "asc" }, select: { id: true, name: true } });
  const picked = summary.commitment === "EVERY_RAID" ? "TRIAL" : "FREE_LANCER";
  const types = ["RAIDER", "TRIAL", "FREE_LANCER"] as const;
  const select = new StringSelectMenuBuilder()
    .setCustomId("team")
    .addOptions({ label: "No team yet", value: NO_TEAM, default: true })
    .setRequired(true);
  if (teams.length <= TEAMS_SHOWN) select.addOptions(teams.map((t) => ({ label: t.name.slice(0, 100), value: t.id })));
  const modal = new ModalBuilder()
    .setCustomId(`${REQ_PREFIX}approve-form:${ref.memberId}:${ref.requestedAt}`)
    .setTitle(`Approve ${summary.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Place").setRadioGroupComponent(
        new RadioGroupBuilder()
          .setCustomId("type")
          .setRequired(true)
          .addOptions(types.map((t) => new RadioGroupOptionBuilder().setLabel(TYPE_LABELS[t]).setValue(t).setDefault(t === picked))),
      ),
      new LabelBuilder().setLabel("Team").setStringSelectMenuComponent(select),
    );
  if (teams.length > TEAMS_SHOWN) modal.addTextDisplayComponents((t) => t.setContent(REQ_TEXT.tooManyTeams));
  return modal;
}

function declineForm(ref: ReqRef, name: string) {
  return new ModalBuilder()
    .setCustomId(`${REQ_PREFIX}decline-form:${ref.memberId}:${ref.requestedAt}`)
    .setTitle(`Decline ${name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Reason (they'll see it)").setTextInputComponent((t) =>
        t.setCustomId("reason").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(REASON_MAX),
      ),
      new LabelBuilder().setLabel("They can ask again").setRadioGroupComponent(
        new RadioGroupBuilder()
          .setCustomId("askAgain")
          .setRequired(true)
          .addOptions(
            new RadioGroupOptionBuilder().setLabel("In 7 days").setValue("week").setDefault(true),
            new RadioGroupOptionBuilder().setLabel("Straight away").setValue("now"),
          ),
      ),
    );
}

/** The post a button or form was on, when Discord says. */
const postIdOf = (interaction: object): string | undefined => (interaction as { message?: { id?: string } | null }).message?.id ?? undefined;

/** Forgets what was drawn on a post that now says it was replaced. */
function forgetPostOf(interaction: object): void {
  const id = postIdOf(interaction);
  if (id) forgetDrawn(id);
}

/** A press of Approve or Decline: checks, then opens the form. */
async function onPress(interaction: ButtonInteraction, ref: ReqRef) {
  const summary = await requestSummary(ref.memberId);
  if (!summary) return void (await interaction.reply(privately(REQ_TEXT.gone)));
  const actor = await actorFor(interaction);
  const directory = directoryOf(interaction);
  if (!(await checkAccess(directory, actor, "join.decide", { memberId: ref.memberId }))) {
    const ready = interaction.guildId ? directory.ready(interaction.guildId) : true;
    return void (await interaction.reply(privately(ready ? REQ_TEXT.notOfficer(escapeMarkdown(summary.guildName)) : REQ_TEXT.starting)));
  }
  if (summary.status !== "PENDING" || summary.requestedAt.getTime() !== ref.requestedAt) {
    // Out of date: say why, and let core's refusal word it.
    const err =
      summary.status === "PENDING"
        ? new StaleRequest()
        : await prisma.guildMember
            .findUnique({ where: { id: ref.memberId }, select: { decidedById: true, status: true } })
            .then((row) => new AlreadyDecided(row?.decidedById ?? null, row?.status ?? summary.status));
    if (err instanceof StaleRequest) {
      await interaction.update(replacedPost());
      forgetPostOf(interaction);
      return void (await interaction.followUp(privately(REQ_TEXT.refusal("replaced"))));
    }
    const text = await refused(interaction, ref, err, summary.guildName);
    return void (await interaction.reply(privately(text ?? REQ_TEXT.wentWrong)));
  }
  await interaction.showModal(ref.action === "approve" ? await approveForm(ref, summary) : declineForm(ref, summary.name));
}

/** A submitted Approve or Decline form. */
async function onSubmit(interaction: ModalSubmitInteraction, ref: ReqRef) {
  const summary = await requestSummary(ref.memberId);
  if (!summary) return void (await interaction.reply(privately(REQ_TEXT.gone)));
  const directory = directoryOf(interaction);
  const actor = await actorFor(interaction);
  try {
    if (ref.action === "approve-form") {
      const team = field(interaction, "team");
      await approveRequest(directory, actor, {
        memberId: ref.memberId,
        requestedAt: ref.requestedAt,
        type: field(interaction, "type"),
        ...(team && team !== NO_TEAM ? { teamId: team } : {}),
      });
    } else {
      await declineRequest(directory, actor, {
        memberId: ref.memberId,
        requestedAt: ref.requestedAt,
        reason: field(interaction, "reason"),
        askAgain: field(interaction, "askAgain"),
      });
    }
  } catch (err) {
    if (err instanceof StaleRequest) {
      if (!interaction.isFromMessage()) return void (await interaction.reply(privately(REQ_TEXT.refusal("replaced"))));
      await interaction.update(replacedPost());
      forgetPostOf(interaction);
      return void (await interaction.followUp(privately(REQ_TEXT.refusal("replaced"))));
    }
    const text = await refused(interaction, ref, err, summary.guildName);
    if (text) return void (await interaction.reply(privately(text)));
    throw err;
  }
  // The post shows the decision in the same step.
  const post = await currentPost(interaction.client, ref.memberId);
  if (post && interaction.isFromMessage()) {
    await interaction.update(post);
    const id = postIdOf(interaction);
    if (id) noteDrawn(id, post);
  } else await interaction.reply(privately("Done."));
}

/** Every rc-req: button and form. */
export async function handleRequest(interaction: MessageComponentInteraction | ModalSubmitInteraction): Promise<void> {
  const ref = parse(interaction.customId);
  if (!ref) return void (await interaction.reply(privately(REQ_TEXT.wentWrong)));
  if (interaction.isModalSubmit()) {
    if (ref.action === "approve-form" || ref.action === "decline-form") return onSubmit(interaction, ref);
  } else if (interaction.isButton() && (ref.action === "approve" || ref.action === "decline")) {
    return onPress(interaction, ref);
  }
  await interaction.reply(privately(REQ_TEXT.wentWrong));
}
