import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { escapeName } from "./joinPosts.js";

// Feature 4, slice 1 on Discord: /roster's Manage message. One private
// message that each press redraws: the team's people (a select, 25 a page),
// that person's actions, Add someone in steps, Make a Freelancer, and the
// last change's result with Undo. Ids are rc-mg:<action>:<id>:<version or
// page>[:<state>], parsed strictly; every press reruns core as the presser.
// The words are the site's (text.manage), checked by a test.

export const MANAGE_PREFIX = "rc-mg:";
export const PAGE_SIZE = 25;
const NO_PINGS = { parse: [] as never[] };

export const MANAGE_TEXT = {
  manage: "Manage",
  title: (team: string) => `## Manage ${team}`,
  pickPerson: "Pick someone to manage",
  add: "Add someone",
  addHeading: (team: string) => `## Add a player to ${team}`,
  pickToAdd: "Pick who to add",
  noCandidates: "Everyone approved is on this team already.",
  cantBeAdded: (names: string[]) => `Can't be added, as every character of theirs is the main on another team: ${names.join(", ")}`,
  placeLabel: "Place",
  place: { RAIDER: "Raider", TRIAL: "Trial" } as const,
  pickMain: "Pick their main",
  mainElsewhere: (character: string, team: string) => `${character} is the main on ${team}, so it isn't listed.`,
  keepFreelancing: "Keep freelancing for other teams",
  stopFreelancing: "Stop freelancing",
  keepFreelancingLine: "On: they stay in every team's Freelancers too.",
  makeFreelancer: "Make a Freelancer",
  pickFreelancer: "Pick who to make a Freelancer",
  noFreelancerCandidates: "Everyone approved is a Freelancer already.",
  takeOff: "Take off",
  takeOffTitle: (name: string) => `Take ${name} off`,
  reasonLabel: "Reason (optional). They'll see it.",
  removeFreelancer: "Remove as Freelancer",
  removeFreelancerLine: (guild: string) => `Ends their Freelancer place for every team in ${guild}.`,
  back: "Back",
  previous: "Previous",
  next: "Next",
  undo: "Undo",
  undone: "Undone.",
  added: (name: string, team: string, place: string) => `${name} added to ${team} as a ${place}`,
  takenOff: (name: string) => `${name} taken off`,
  madeFreelancer: (name: string) => `${name} made a Freelancer`,
  removedFreelancer: (name: string) => `${name} removed as Freelancer`,
  placeLine: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
  gone: "That team was removed.",
  /** A press whose place or Freelancer row belongs to another server (Discord only). */
  notHere: "That isn't in this server.",
  noOne: "No one on this team yet.",
  /** Core's PLACE_REFUSALS, the site's words (text.manage.refusal). */
  refusal: (code: string, team?: string, character?: string): string => {
    switch (code) {
      case "stale":
        return "Their place changed since. Here it is now.";
      case "too_late":
        return "It's too late to undo this. Make the change by hand.";
      case "placed_again":
        return `Can't undo: they've been placed on ${team ?? "that team"} again.`;
      case "team_removed":
        return team ? `Can't undo: ${team} was removed.` : "That team was removed.";
      case "not_member":
        return "Can't undo: they're no longer in the guild.";
      case "no_free_main":
        return `Can't undo: ${character ?? "their main"} is now the main on ${team ?? "another team"}, and they have no other character to use.`;
      case "no_character":
        return "Can't undo: they have no character left to use.";
      case "freelancer_again":
        return "Can't undo: they're a Freelancer again already.";
      case "not_undoable":
        return "That change can't be undone.";
      case "already_on_team":
        return "They're on this team already.";
      case "main_elsewhere":
        return team ? `That character is the main on ${team} now. Pick another.` : "That character is the main on another team now. Pick another.";
      case "place_ended":
        return "They're no longer on this team.";
      case "feature_off":
        return "Freelancers aren't switched on yet.";
      case "remove_self":
        return "You can't remove yourself.";
      case "remove_owner":
        return "The server owner can't be removed.";
      case "remove_holds_role":
        return "They hold an officer or guild leader role. Take the role away in Discord first.";
      case "remove_standing":
        return "Only someone above them can remove them.";
      case "removal_changed":
        return "What this would end changed since. Here it is now.";
      default:
        return "That didn't work. Refresh and try again.";
    }
  },
};

export const MANAGE_ACTIONS = [
  "open", // the roster's Manage button: teamId, page
  "people", // the person select: teamId, page
  "ppage", // people's Previous and Next: teamId, page
  "back", // back to the team: teamId, page
  "off", // Take off (opens the form): teamMemberId, version
  "offm", // its form: teamMemberId, version
  "rmf", // Remove as Freelancer (opens the form): guildFreelancerId, version
  "rmfm", // its form: guildFreelancerId, version
  "add", // Add someone: teamId, page
  "addp", // who: teamId, page
  "addt", // Raider or Trial: teamId, personId, r|t
  "addm", // the main: teamId, personId, r|t
  "addk", // Keep or Stop freelancing: teamId, personId, <r|t><main index><k|s>
  "mkf", // Make a Freelancer: teamId, page
  "mkfp", // who: teamId, page
  "uoff", // Undo of Take off: teamMemberId, version
  "uadd", // Undo of Add: teamMemberId, version
  "urmf", // Undo of Remove as Freelancer: guildFreelancerId, version
] as const;
export type ManageAction = (typeof MANAGE_ACTIONS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NUMBER = /^(0|[1-9][0-9]{0,8})$/;
const STATE = /^[rt]([0-9])?[ks]?$/;

export type ParsedManage =
  | { action: Exclude<ManageAction, "addt" | "addm" | "addk">; id: string; n: number; teamId?: string }
  | { action: "addt" | "addm" | "addk"; id: string; personId: string; state: string };

export const manageId = (action: ManageAction, id: string, n: number | string, state?: string): string =>
  `${MANAGE_PREFIX}${action}:${id}:${n}${state !== undefined ? `:${state}` : ""}`;

/** Reads a Manage id, strictly: anything else is null (and the press is refused). */
export function parseManageId(customId: string): ParsedManage | null {
  if (!customId.startsWith(MANAGE_PREFIX) || customId.length > 100) return null;
  const parts = customId.slice(MANAGE_PREFIX.length).split(":");
  const action = parts[0] as ManageAction;
  if (!(MANAGE_ACTIONS as readonly string[]).includes(action)) return null;
  if (action === "addt" || action === "addm" || action === "addk") {
    if (parts.length !== 4) return null;
    const [, id, personId, state] = parts as [string, string, string, string];
    if (!UUID.test(id) || !UUID.test(personId)) return null;
    if (action === "addt" ? !/^[rt]$/.test(state) : action === "addm" ? !/^[rt]$/.test(state) : !/^[rt][0-9][ks]$/.test(state)) return null;
    if (!STATE.test(state)) return null;
    return { action, id, personId, state };
  }
  // Remove as Freelancer's ids also carry the team the message is about, as a guild place has none.
  const withTeam = action === "rmf" || action === "rmfm" || action === "urmf";
  if (parts.length !== (withTeam ? 4 : 3)) return null;
  const [, id, n, teamId] = parts as [string, string, string, string?];
  if (!UUID.test(id) || !NUMBER.test(n) || (withTeam && !UUID.test(teamId ?? ""))) return null;
  return { action, id, n: Number(n), ...(withTeam ? { teamId: teamId! } : {}) };
}

export interface ManagePerson {
  /** p:<teamMemberId> for a place, f:<guildFreelancerId> for a guild Freelancer in the fold. */
  value: string;
  name: string;
  type: "RAIDER" | "TRIAL" | "FREE_LANCER";
  version: number;
}

export interface ResultLine {
  text: string;
  at: Date;
  undo?: { action: "uoff" | "uadd" | "urmf"; id: string; version: number; teamId?: string };
}

const button = (id: string, label: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const private_ = MessageFlags.IsComponentsV2 as const;

function withResult(box: ContainerBuilder, result: ResultLine | undefined): void {
  if (!result) return;
  const stamp = Math.floor(result.at.getTime() / 1000);
  box.addTextDisplayComponents((t) => t.setContent(`**${result.text}** <t:${stamp}:R>`));
  if (result.undo) box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button(manageId(result.undo.action, result.undo.id, result.undo.version, result.undo.teamId), MANAGE_TEXT.undo, ButtonStyle.Primary)));
}

/** The team's Manage message: the last change's result, Add someone and Make a Freelancer, then the people, A to Z, 25 a page. */
export function manageHome(team: { id: string; name: string }, people: ManagePerson[], requestedPage: number, result?: ResultLine, notice?: string) {
  const pages = Math.max(1, Math.ceil(people.length / PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), pages - 1);
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent([MANAGE_TEXT.title(escapeName(team.name)), ...(notice ? [`**${notice}**`] : [])].join("\n")));
  withResult(box, result);
  box.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(button(manageId("add", team.id, 0), MANAGE_TEXT.add, ButtonStyle.Primary), ...(featureOn("freelancers") ? [button(manageId("mkf", team.id, 0), MANAGE_TEXT.makeFreelancer)] : [])),
  );
  const shown = people.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  if (shown.length === 0) box.addTextDisplayComponents((t) => t.setContent(MANAGE_TEXT.noOne));
  else
    box.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(manageId("people", team.id, page))
          .setPlaceholder(MANAGE_TEXT.pickPerson)
          .addOptions(shown.map((p) => ({ label: p.name.slice(0, 100), value: p.value, description: MANAGE_TEXT.placeLine[p.type] }))),
      ),
    );
  if (pages > 1)
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button(manageId("ppage", team.id, Math.max(0, page - 1)), MANAGE_TEXT.previous).setDisabled(page === 0),
        button(manageId("ppage", team.id, Math.min(pages - 1, page + 1)), MANAGE_TEXT.next).setDisabled(page >= pages - 1),
      ),
    );
  return { components: [box], flags: private_, allowedMentions: NO_PINGS };
}

/** One person's actions: Take off for a place; Remove as Freelancer, with what it ends, for a guild Freelancer. */
export function managePerson(team: { id: string; name: string }, guildName: string, person: ManagePerson, page: number) {
  const [kind, rowId] = person.value.split(":") as ["p" | "f", string];
  const lines = [`## ${escapeName(person.name)}`, MANAGE_TEXT.placeLine[person.type], ...(kind === "f" ? [MANAGE_TEXT.removeFreelancerLine(escapeName(guildName))] : [])];
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  box.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      kind === "p"
        ? button(manageId("off", rowId, person.version), MANAGE_TEXT.takeOff, ButtonStyle.Danger)
        : button(manageId("rmf", rowId, person.version, team.id), MANAGE_TEXT.removeFreelancer, ButtonStyle.Danger),
      button(manageId("back", team.id, page), MANAGE_TEXT.back),
    ),
  );
  return { components: [box], flags: private_, allowedMentions: NO_PINGS };
}

/** Take off's and Remove as Freelancer's form: an optional reason, which they'll see. */
export function reasonForm(action: "offm" | "rmfm", rowId: string, version: number, title: string, teamId?: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(manageId(action, rowId, version, teamId))
    .setTitle(title.slice(0, 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("reason").setLabel(MANAGE_TEXT.reasonLabel.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(200),
      ),
    );
}

export interface CandidateOption {
  personId: string;
  name: string;
  /** Other characters, for the option's second line. */
  others: string[];
}

/** A person select for Add someone or Make a Freelancer, 25 a page, with those who can't be added named below. */
export function pickStep(
  heading: string,
  team: { id: string },
  action: "addp" | "mkfp",
  pageAction: "add" | "mkf",
  options: CandidateOption[],
  requestedPage: number,
  empty: string,
  placeholder: string,
  cantBeAdded: string[] = [],
  notice?: string,
) {
  const pages = Math.max(1, Math.ceil(options.length / PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), pages - 1);
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent([heading, ...(notice ? [`**${notice}**`] : [])].join("\n")));
  const shown = options.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  if (shown.length === 0) box.addTextDisplayComponents((t) => t.setContent(empty));
  else
    box.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(manageId(action, team.id, page))
          .setPlaceholder(placeholder)
          .addOptions(shown.map((o) => ({ label: o.name.slice(0, 100), value: o.personId, ...(o.others.length ? { description: o.others.join(", ").slice(0, 100) } : {}) }))),
      ),
    );
  if (cantBeAdded.length) box.addTextDisplayComponents((t) => t.setContent(`-# ${MANAGE_TEXT.cantBeAdded(cantBeAdded.slice(0, 20).map(escapeName))}`));
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (pages > 1)
    row.addComponents(
      button(manageId(pageAction, team.id, Math.max(0, page - 1)), MANAGE_TEXT.previous).setDisabled(page === 0),
      button(manageId(pageAction, team.id, Math.min(pages - 1, page + 1)), MANAGE_TEXT.next).setDisabled(page >= pages - 1),
    );
  row.addComponents(button(manageId("back", team.id, 0), MANAGE_TEXT.back));
  box.addActionRowComponents(row);
  return { components: [box], flags: private_, allowedMentions: NO_PINGS };
}

/** Add someone's later steps: Raider or Trial; their main; Keep freelancing. */
export function addStep(
  team: { id: string; name: string },
  person: { personId: string; name: string },
  step: { kind: "type" } | { kind: "main"; type: "r" | "t"; free: string[]; taken: { name: string; team: string }[] } | { kind: "keep"; type: "r" | "t"; main: number },
  notice?: string,
) {
  const lines = [MANAGE_TEXT.addHeading(escapeName(team.name)), `**${escapeName(person.name)}**`, ...(notice ? [`**${notice}**`] : [])];
  const box = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  if (step.kind === "type") {
    box.addTextDisplayComponents((t) => t.setContent(MANAGE_TEXT.placeLabel));
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button(manageId("addt", team.id, person.personId, "r"), MANAGE_TEXT.place.RAIDER),
        button(manageId("addt", team.id, person.personId, "t"), MANAGE_TEXT.place.TRIAL),
      ),
    );
  } else if (step.kind === "main") {
    box.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(manageId("addm", team.id, person.personId, step.type))
          .setPlaceholder(MANAGE_TEXT.pickMain)
          .addOptions(step.free.slice(0, 10).map((name, i) => ({ label: name.slice(0, 100), value: String(i) }))),
      ),
    );
    if (step.taken.length) box.addTextDisplayComponents((t) => t.setContent(step.taken.map((c) => `-# ${MANAGE_TEXT.mainElsewhere(escapeName(c.name), escapeName(c.team))}`).join("\n")));
  } else {
    box.addTextDisplayComponents((t) => t.setContent(MANAGE_TEXT.keepFreelancingLine));
    box.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button(manageId("addk", team.id, person.personId, `${step.type}${step.main}k`), MANAGE_TEXT.keepFreelancing, ButtonStyle.Primary),
        button(manageId("addk", team.id, person.personId, `${step.type}${step.main}s`), MANAGE_TEXT.stopFreelancing),
      ),
    );
  }
  box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button(manageId("add", team.id, 0), MANAGE_TEXT.back)));
  return { components: [box], flags: private_, allowedMentions: NO_PINGS };
}

/** A plain answer in place of the Manage message (no access, the team's gone). */
export function manageNotice(text: string) {
  return { components: [new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(text))], flags: private_, allowedMentions: NO_PINGS };
}
