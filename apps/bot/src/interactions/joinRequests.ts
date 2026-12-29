import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  RadioGroupBuilder,
  RadioGroupOptionBuilder,
  StringSelectMenuBuilder,
  TextInputStyle,
  type BaseInteraction,
  type ButtonInteraction,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, checkAccess, type Actor } from "@ready-check/core/accessControl.js";
import { AlreadyDecided, StaleRequest, approveRequest, declineRequest, decisionRefusal, type DecisionRefusalCode } from "@ready-check/core/joins.js";
import { freelancerLimitOf } from "@ready-check/core/freelancers.js";
import { REASON_MAX } from "@ready-check/core/teams.js";
import { directoryOf } from "../commands/join.js";
import { personFor } from "../lib/people.js";
import { REQ_PREFIX, TYPE_LABELS, currentPost, escapeName, forgetDrawn, noteDrawn, redrawPost, replacedPost, requestSummary } from "../lib/joinPosts.js";
import { REQ_LIST_TEXT } from "../lib/requestsView.js";
import { drawList, stripList } from "./requestsList.js";
import { PICKER_TEXT, applyTap, canApprove, decision, decodeState, fingerprint, parsePickerId, pickerMessage, startPick, type Pick, type PickerTeam } from "../lib/approvePicker.js";

// E4: an officer's Approve and Decline on a join request's post, and their
// forms. Every press and submit is checked again with join.decide from the
// member cache; core takes the guild from the request and checks the rest.
// E6.4: the same buttons on /raidlead requests carry `:list:<page>`, and so
// do their forms: then each redraw (a stale press, a refused submit, a
// decision) redraws that list's page instead of the post. The mark only
// says what to redraw; every check runs the same with or without it.

const NO_PINGS = { parse: [] as never[] };
const V2_PRIVATE = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;
/** Old Approve forms still open when this deploys: their select's "no team" value. */
const NO_TEAM = "none";
/** Refusals after which the request can't be decided from this picker any more. */
const FINAL = new Set(["already_decided", "auto_approved", "withdrew", "no_longer_waiting", "replaced", "own_request", "not_in_server"]);

export const REQ_TEXT = {
  notOfficer: (guild: string) => `Only officers and guild leaders of ${guild} can decide join requests.`,
  starting: "Ready Check is starting up. Try again in a minute.",
  /** E6.3: every code in core's DECISION_REFUSALS, in the site's words (text.requests.refusal); a name is escaped. */
  refusal: (
    code: DecisionRefusalCode | string,
    { by, status, main, team }: { by?: string | undefined; status?: string | undefined; main?: string | undefined; team?: string | undefined } = {},
  ): string => {
    switch (code) {
      case "already_decided":
        return `${by ? escapeName(by) : "An officer"} already ${status === "DECLINED" ? "declined" : "approved"} them.`;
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
        return "They're already on that team. Pick another, or choose Decide later.";
      case "no_characters":
        return "They have no characters to place. Approve with Decide later.";
      case "freelancer_no_team":
        return "Freelancers aren't placed on a team. Pick their teams instead.";
      case "main_elsewhere":
        return `${main ? escapeName(main) : "Their main"} is already the main on ${team ? escapeName(team) : "another team"}. Approve with Decide later, then place them with another character.`;
      case "bad_reason":
        return `Reason: at most ${REASON_MAX} characters, with no hidden characters.`;
      case "feature_off":
        return "Freelancers aren't switched on. Approve as a Raider or Trial.";
      default:
        return "Something went wrong handling that.";
    }
  },
  gone: "That request no longer exists.",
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
  /** From /raidlead requests: the list's page to redraw. */
  list?: { page: number };
}

/** rc-req:<action>:<memberId>:<requestedAt ms>, then nothing or exactly `list:<page>` (1 to 3 digits). */
function parse(customId: string): ReqRef | undefined {
  const [action, memberId, ms, ...rest] = customId.slice(REQ_PREFIX.length).split(":");
  const requestedAt = Number(ms);
  if (!action || !memberId || !ms || !/^\d+$/.test(ms) || !Number.isSafeInteger(requestedAt)) return undefined;
  if (rest.length === 0) return { action, memberId, requestedAt };
  if (rest.length === 2 && rest[0] === "list" && /^\d{1,3}$/.test(rest[1]!)) return { action, memberId, requestedAt, list: { page: Number(rest[1]) } };
  return undefined;
}

/** The mark a form carries on, so its submit knows what to redraw. */
const mark = (ref: ReqRef) => (ref.list ? `:list:${ref.list.page}` : "");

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
    return notOfficer(ref, guildName);
  }
  if (err instanceof AlreadyDecided) void redrawPost(interaction.client, ref.memberId);
  const refusal = await decisionRefusal(err);
  return refusal ? REQ_TEXT.refusal(refusal.code, refusal) : undefined;
}

function declineForm(ref: ReqRef, name: string) {
  return new ModalBuilder()
    .setCustomId(`${REQ_PREFIX}decline-form:${ref.memberId}:${ref.requestedAt}${mark(ref)}`)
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

/** Not an officer of this request's guild: the list's sentence (as the site's), or the post's, which names the guild. */
const notOfficer = (ref: ReqRef, guildName: string) => (ref.list ? REQ_LIST_TEXT.officersOnly : REQ_TEXT.notOfficer(escapeName(guildName)));

type Summary = NonNullable<Awaited<ReturnType<typeof requestSummary>>>;

/** From the list: redraws its page as the presser (the request's own guild), then says why privately. */
async function redrawListThen(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  ref: ReqRef & { list: { page: number } },
  summary: Summary,
  text: string,
  payload: ReturnType<typeof privately> = privately(text),
) {
  const list = stripList(await drawList(interaction, summary.guildId, ref.list.page));
  if (interaction.isButton() || interaction.isFromMessage()) {
    await interaction.update(list);
    return void (await interaction.followUp(payload));
  }
  await interaction.reply(payload);
}

/** The list's line after a decision, from core's answer: "Maelis Hopeful approved as Trial on Main Raid, review <t:…:D>. We'll let them know." */
async function resultLine(summary: Summary, decided: { personId: string; decidedType: string | null; decidedTeamId?: string | null }, outcome: "approve" | { askAgain: boolean }): Promise<string> {
  const name = escapeName(summary.name);
  if (outcome !== "approve") return REQ_LIST_TEXT.declined(name, outcome.askAgain, summary.isTest);
  const place = decided.decidedTeamId
    ? await prisma.teamMember.findFirst({
        where: { personId: decided.personId, teamId: decided.decidedTeamId, endedAt: null },
        select: { reviewBy: true, team: { select: { name: true } } },
      })
    : null;
  // The place core stored, never a guess.
  if (!decided.decidedType) throw new Error("An approved request has no place type.");
  const type = decided.decidedType as keyof typeof REQ_LIST_TEXT.place;
  const review = place?.reviewBy ? `<t:${Math.floor(place.reviewBy.getTime() / 1000)}:D>` : null;
  const limit = type === "FREE_LANCER" ? await freelancerLimitOf(summary.guildId, decided.personId) : null;
  return REQ_LIST_TEXT.approved(name, REQ_LIST_TEXT.place[type], place ? escapeName(place.team.name) : null, review, summary.isTest, limit?.map(escapeName) ?? null);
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
  // From the list, the request's guild must be this server's (it comes from the row, never the id).
  if (ref.list && summary.serverId !== interaction.guildId) return void (await interaction.reply(privately(REQ_LIST_TEXT.guildGone)));
  const actor = await actorFor(interaction);
  const directory = directoryOf(interaction);
  if (!(await checkAccess(directory, actor, "join.decide", { memberId: ref.memberId }))) {
    const ready = interaction.guildId ? directory.ready(interaction.guildId) : true;
    return void (await interaction.reply(privately(ready ? notOfficer(ref, summary.guildName) : REQ_TEXT.starting)));
  }
  if (summary.status !== "PENDING" || summary.requestedAt.getTime() !== ref.requestedAt) {
    // Out of date: say why, and let core's refusal word it.
    const err =
      summary.status === "PENDING"
        ? new StaleRequest()
        : await prisma.guildMember
            .findUnique({ where: { id: ref.memberId }, select: { decidedById: true, status: true } })
            .then((row) => new AlreadyDecided(row?.decidedById ?? null, row?.status ?? summary.status));
    if (ref.list) {
      const text = err instanceof StaleRequest ? REQ_TEXT.refusal("replaced") : await refused(interaction, ref, err, summary.guildName);
      return redrawListThen(interaction, { ...ref, list: ref.list }, summary, text ?? REQ_TEXT.wentWrong);
    }
    if (err instanceof StaleRequest) {
      await interaction.update(replacedPost());
      forgetPostOf(interaction);
      return void (await interaction.followUp(privately(REQ_TEXT.refusal("replaced"))));
    }
    const text = await refused(interaction, ref, err, summary.guildName);
    return void (await interaction.reply(privately(text ?? REQ_TEXT.wentWrong)));
  }
  if (ref.action !== "approve") return void (await interaction.showModal(declineForm(ref, summary.name)));
  // Option B: one private message that redraws as they tap; from the list, the list message itself.
  const teams = await liveTeams(summary.guildId);
  const picker = pickerMessage({ ...pickerBase(ref, summary, teams), pick: startPick(summary.commitment, sortedIds(teams), featureOn("freelancers")) });
  if (ref.list) return void (await interaction.update(stripFlags(picker)));
  await interaction.reply(picker);
}

/** A submitted Approve or Decline form. */
async function onSubmit(interaction: ModalSubmitInteraction, ref: ReqRef) {
  const summary = await requestSummary(ref.memberId);
  if (!summary) return void (await interaction.reply(privately(REQ_TEXT.gone)));
  if (ref.list && summary.serverId !== interaction.guildId) return void (await interaction.reply(privately(REQ_LIST_TEXT.guildGone)));
  const directory = directoryOf(interaction);
  const actor = await actorFor(interaction);
  let line: string | undefined;
  try {
    if (ref.action === "approve-form") {
      const team = field(interaction, "team");
      const row = await approveRequest(directory, actor, {
        memberId: ref.memberId,
        requestedAt: ref.requestedAt,
        type: field(interaction, "type"),
        ...(team && team !== NO_TEAM ? { teamId: team } : {}),
      });
      if (ref.list) line = await resultLine(summary, row, "approve");
    } else {
      const row = await declineRequest(directory, actor, {
        memberId: ref.memberId,
        requestedAt: ref.requestedAt,
        reason: field(interaction, "reason"),
        askAgain: field(interaction, "askAgain"),
      });
      if (ref.list) line = await resultLine(summary, row, { askAgain: row.mayAskAgainAt === null });
    }
  } catch (err) {
    if (ref.list) {
      if (err instanceof AccessDenied && err.rule !== "team-missing" && err.rule !== "team-not-in-guild") {
        return void (await interaction.reply(privately((await refused(interaction, ref, err, summary.guildName)) ?? REQ_TEXT.wentWrong)));
      }
      const text = err instanceof StaleRequest ? REQ_TEXT.refusal("replaced") : await refused(interaction, ref, err, summary.guildName);
      if (!text) throw err;
      return redrawListThen(interaction, { ...ref, list: ref.list }, summary, text);
    }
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
  // From the list: the list shows the decision in the same step, and the post redraws itself from core's announcement.
  if (ref.list) {
    const list = stripList(await drawList(interaction, summary.guildId, ref.list.page, line));
    if (interaction.isFromMessage()) return void (await interaction.update(list));
    return void (await interaction.reply({ ...list, flags: V2_PRIVATE }));
  }
  // The post shows the decision in the same step.
  const post = await currentPost(interaction.client, ref.memberId);
  if (post && interaction.isFromMessage()) {
    await interaction.update(post);
    const id = postIdOf(interaction);
    if (id) noteDrawn(id, post);
  } else await interaction.reply(privately("Done."));
}

// ---------------------------------------------------------------- option B's picker

/** The guild's live teams, for the picker. */
const liveTeams = (guildId: string): Promise<PickerTeam[]> =>
  prisma.team.findMany({ where: { guildId, removedAt: null }, select: { id: true, name: true } });
/** A to Z, as the picker and the site list them. */
const sortedIds = (teams: PickerTeam[]) =>
  [...teams].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "en") || (a.id < b.id ? -1 : 1)).map((t) => t.id);
const pickerBase = (ref: { memberId: string; requestedAt: number; list?: { page: number } | undefined }, summary: Summary, teams: PickerTeam[]) => ({
  memberId: ref.memberId,
  requestedAt: ref.requestedAt,
  name: summary.name,
  commitment: summary.commitment,
  teams,
  list: ref.list,
});
/** An update keeps the message's own flags; only a new message sets them. */
const stripFlags = <T extends { flags?: unknown }>(payload: T) => {
  const { flags: _flags, ...rest } = payload;
  return rest;
};

/**
 * A tap on the picker: every check a press of Approve runs, again (the
 * request, its server, join.decide, still waiting and unchanged); then a
 * place or team redraws this message, Cancel closes it, and Approve decides.
 */
async function onPick(interaction: ButtonInteraction, parsed: NonNullable<ReturnType<typeof parsePickerId>>) {
  const ref: ReqRef = { action: "approve", memberId: parsed.memberId, requestedAt: parsed.requestedAt, ...(parsed.list ? { list: parsed.list } : {}) };
  const summary = await requestSummary(ref.memberId);
  if (!summary) return void (await interaction.update(stripFlags(privately(REQ_TEXT.gone))));
  if (summary.serverId !== interaction.guildId) {
    return void (await interaction.update(stripFlags(privately(ref.list ? REQ_LIST_TEXT.guildGone : REQ_TEXT.notOfficer(escapeName(summary.guildName))))));
  }
  const directory = directoryOf(interaction);
  const actor = await actorFor(interaction);
  const end = async (text: string) => {
    if (ref.list) return redrawListThen(interaction, { ...ref, list: ref.list }, summary, text);
    await interaction.update(stripFlags(privately(text)));
  };
  if (!(await checkAccess(directory, actor, "join.decide", { memberId: ref.memberId }))) {
    const ready = interaction.guildId ? directory.ready(interaction.guildId) : true;
    return void (await interaction.update(stripFlags(privately(ready ? notOfficer(ref, summary.guildName) : REQ_TEXT.starting))));
  }
  // An old picker (before Pick now or Decide later): the new choices from the start, deciding nothing.
  if (parsed.old && summary.status === "PENDING" && summary.requestedAt.getTime() === ref.requestedAt) {
    const teams = await liveTeams(summary.guildId);
    return void (await interaction.update(stripFlags(pickerMessage({ ...pickerBase(ref, summary, teams), pick: startPick(summary.commitment, sortedIds(teams), featureOn("freelancers")), notice: PICKER_TEXT.oldPicker }))));
  }
  if (summary.status !== "PENDING" || summary.requestedAt.getTime() !== ref.requestedAt) {
    if (summary.status === "PENDING") return end(REQ_TEXT.refusal("replaced"));
    const row = await prisma.guildMember.findUnique({ where: { id: ref.memberId }, select: { decidedById: true, status: true, personId: true, decidedType: true, decidedTeamId: true } });
    // A second tap on Approve by the officer who just approved: the result line again, never "already approved".
    if (!parsed.old && parsed.tap.kind === "ok" && row?.status === "APPROVED" && actor.kind === "person" && row.decidedById === actor.person.id && summary.requestedAt.getTime() === ref.requestedAt) {
      const line = await resultLine(summary, row, "approve");
      if (ref.list) return void (await interaction.update(stripList(await drawList(interaction, summary.guildId, ref.list.page, line))));
      return void (await interaction.update(stripFlags(privately(line))));
    }
    return end((await refused(interaction, ref, new AlreadyDecided(row?.decidedById ?? null, row?.status ?? summary.status), summary.guildName)) ?? REQ_TEXT.wentWrong);
  }
  if (parsed.tap.kind === "cancel") {
    if (ref.list) return void (await interaction.update(stripList(await drawList(interaction, summary.guildId, ref.list.page))));
    return void (await interaction.update(stripFlags(privately(PICKER_TEXT.cancelled))));
  }
  const teams = await liveTeams(summary.guildId);
  const base = pickerBase(ref, summary, teams);
  const pick: Pick | undefined = parsed.fp === fingerprint(teams) ? decodeState(parsed.state, teams) : undefined;
  // The teams changed since this was drawn (or the id isn't one we draw): start again, deciding nothing.
  if (!pick) {
    return void (await interaction.update(stripFlags(pickerMessage({ ...base, pick: startPick(summary.commitment, sortedIds(teams), featureOn("freelancers")), notice: PICKER_TEXT.teamsChanged }))));
  }
  if (parsed.tap.kind !== "ok") return void (await interaction.update(stripFlags(pickerMessage({ ...base, pick: applyTap(pick, parsed.tap, teams) }))));
  // Approve is disabled on Pick now with no team; a forged press decides nothing.
  if (!canApprove(pick, teams.map((t) => t.id))) return void (await interaction.update(stripFlags(pickerMessage({ ...base, pick, notice: PICKER_TEXT.pickATeam }))));
  let line: string;
  try {
    const row = await approveRequest(directory, actor, { memberId: ref.memberId, requestedAt: ref.requestedAt, type: pick.place, ...decision(pick, teams) });
    line = await resultLine(summary, row, "approve");
  } catch (err) {
    const refusal = await decisionRefusal(err);
    const text = err instanceof StaleRequest ? REQ_TEXT.refusal("replaced") : await refused(interaction, ref, err, summary.guildName);
    if (!text) throw err;
    const teamGone = err instanceof AccessDenied && (err.rule === "team-missing" || err.rule === "team-not-in-guild");
    if ((err instanceof AccessDenied && !teamGone) || (refusal && FINAL.has(refusal.code)) || err instanceof StaleRequest) return end(text);
    // Something they can fix here: the picker again, with why; a removed team starts again with the teams as they are.
    const fresh = await liveTeams(summary.guildId);
    const again = teamGone || refusal?.code === "team_removed" ? startPick(summary.commitment, sortedIds(fresh), featureOn("freelancers")) : pick;
    return void (await interaction.update(stripFlags(pickerMessage({ ...pickerBase(ref, summary, fresh), pick: again, notice: text }))));
  }
  // The officer channel post redraws itself from core's announcement.
  if (ref.list) return void (await interaction.update(stripList(await drawList(interaction, summary.guildId, ref.list.page, line))));
  await interaction.update(stripFlags(privately(line)));
}

/** Every rc-req: button and form. */
export async function handleRequest(interaction: MessageComponentInteraction | ModalSubmitInteraction): Promise<void> {
  const picked = parsePickerId(interaction.customId);
  if (picked && interaction.isButton()) return onPick(interaction, picked);
  const ref = parse(interaction.customId);
  if (!ref) return void (await interaction.reply(privately(REQ_TEXT.wentWrong)));
  if (interaction.isModalSubmit()) {
    if (ref.action === "approve-form" || ref.action === "decline-form") return onSubmit(interaction, ref);
  } else if (interaction.isButton() && (ref.action === "approve" || ref.action === "decline")) {
    return onPress(interaction, ref);
  } else if (interaction.isButton() && ref.action === "approve-free" && !ref.list) {
    // Feature 3's button under the old refusal: replaced by the picker.
    return void (await interaction.reply(privately(PICKER_TEXT.replacedButton)));
  }
  await interaction.reply(privately(REQ_TEXT.wentWrong));
}
