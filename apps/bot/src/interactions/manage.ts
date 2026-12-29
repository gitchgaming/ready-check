import { MessageFlags, type BaseInteraction, type MessageComponentInteraction, type ModalSubmitInteraction } from "discord.js";
import { featureOn } from "@ready-check/core/features.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, checkAccess, type Actor, type MemberDirectory } from "@ready-check/core/accessControl.js";
import { addToTeam, endPlace, getRoster, TeamRemoved, type RosterEntry } from "@ready-check/core/teams.js";
import { addFreelancer, endFreelancer, freelancerCandidates, restoreFreelancer } from "@ready-check/core/freelancers.js";
import { addCandidates, placeRefusal, restorePlace, undoAdd } from "@ready-check/core/places.js";
import { directoryOf } from "../commands/join.js";
import { personFor } from "../lib/people.js";
import { ROSTER_TEXT } from "../lib/rosterView.js";
import {
  addStep,
  MANAGE_TEXT,
  manageHome,
  manageNotice,
  managePerson,
  parseManageId,
  pickStep,
  reasonForm,
  type ManagePerson,
  type ParsedManage,
  type ResultLine,
} from "../lib/manageView.js";

// Feature 4, slice 1: /roster's Manage message (lib/manageView.ts draws it).
// Every press reruns core as the presser: the ids only say which record and
// page to try, and the team must be a live team of this server's guilds.

type Payload = ReturnType<typeof manageNotice>;
const actorOf = async (interaction: BaseInteraction): Promise<Actor> => ({ kind: "person", person: await personFor(interaction.user) });
const fullName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`;

/** The team, if it's a live team of a guild in this server. */
async function teamHere(interaction: BaseInteraction, teamId: string) {
  const team = await prisma.team.findUnique({ where: { id: teamId }, include: { guild: { select: { id: true, name: true, serverId: true } } } });
  if (!team || team.removedAt || team.guild.serverId !== interaction.guildId) return null;
  return team;
}

const nameOf = (e: RosterEntry) => {
  const main = e.characters.find((c) => c.isMain) ?? e.characters[0];
  return main ? fullName(main) : e.displayName;
};

/** The team's people as Manage lists them: places and the guild's Freelancers it shows, A to Z. */
async function peopleOf(directory: MemberDirectory, actor: Actor, teamId: string): Promise<ManagePerson[]> {
  const entries = await getRoster(directory, actor, teamId);
  return entries
    .map((e) => ({
      value: e.teamMemberId ? `p:${e.teamMemberId}` : `f:${e.guildFreelancerId}`,
      name: nameOf(e),
      type: e.teamMemberId ? (e.type === "TRIAL" ? ("TRIAL" as const) : ("RAIDER" as const)) : ("FREE_LANCER" as const),
      version: e.version,
    }))
    .filter((p) => p.value !== "f:null")
    // While Freelancers are switched off, Manage lists none of them.
    .filter((p) => p.type !== "FREE_LANCER" || featureOn("freelancers"))
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.value.localeCompare(b.value));
}

/** An answer for core's refusals: access in the roster's words, the rest in PLACE_REFUSALS' words; anything else is thrown. */
function refusalText(err: unknown): string {
  if (err instanceof AccessDenied) return err.rule === "cache-not-ready" ? ROSTER_TEXT.starting : ROSTER_TEXT.officersOnly;
  if (err instanceof TeamRemoved) return MANAGE_TEXT.gone;
  const refusal = placeRefusal(err);
  if (!refusal) throw err;
  return MANAGE_TEXT.refusal(refusal.code, refusal.team, refusal.character);
}

async function home(interaction: BaseInteraction, teamId: string, page: number, result?: ResultLine, notice?: string): Promise<Payload> {
  const team = await teamHere(interaction, teamId);
  if (!team) return manageNotice(MANAGE_TEXT.gone);
  try {
    const people = await peopleOf(directoryOf(interaction), await actorOf(interaction), team.id);
    if (!(await checkAccess(directoryOf(interaction), await actorOf(interaction), "roster.manage", { teamId: team.id }))) return manageNotice(ROSTER_TEXT.officersOnly);
    return manageHome(team, people, page, result, notice);
  } catch (err) {
    return manageNotice(refusalText(err));
  }
}

/** The roster's Manage button: a new private message for this team. */
export async function openManage(interaction: MessageComponentInteraction, teamId: string): Promise<void> {
  const payload = await home(interaction, teamId, 0);
  await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
}

/**
 * A press on a place or a guild Freelancer row (Take off, Remove as
 * Freelancer, their forms and Undos) is answered only when that row's guild,
 * read from the records, is in the server the press came from, and a team
 * the id names is that guild's: as /raidlead requests checks (security's
 * review of feature 4).
 */
async function rowHere(interaction: BaseInteraction, parsed: ParsedManage): Promise<boolean> {
  if (!("n" in parsed)) return true;
  switch (parsed.action) {
    case "off":
    case "offm":
    case "uoff":
    case "uadd": {
      const place = await prisma.teamMember.findUnique({ where: { id: parsed.id }, select: { team: { select: { guild: { select: { serverId: true } } } } } });
      return place?.team.guild.serverId === interaction.guildId;
    }
    case "rmf":
    case "rmfm":
    case "urmf": {
      const row = await prisma.guildFreelancer.findUnique({ where: { id: parsed.id }, select: { guildId: true, guild: { select: { serverId: true } } } });
      if (!row || row.guild.serverId !== interaction.guildId || !parsed.teamId) return false;
      const team = await prisma.team.findUnique({ where: { id: parsed.teamId }, select: { guildId: true } });
      return team?.guildId === row.guildId;
    }
    default:
      return true;
  }
}

/** The team a place or a Freelancer row's press is about, read from the records. */
async function teamOfPlace(teamMemberId: string): Promise<string | null> {
  return (await prisma.teamMember.findUnique({ where: { id: teamMemberId }, select: { teamId: true } }))?.teamId ?? null;
}

async function placeName(teamMemberId: string): Promise<string> {
  const rows = await prisma.rosterCharacter.findMany({
    where: { teamMemberId },
    orderBy: [{ isMain: "desc" }, { addedAt: "desc" }],
    take: 1,
    include: { character: true },
  });
  return rows[0] ? fullName(rows[0].character) : "";
}

async function freelancerName(guildFreelancerId: string): Promise<string> {
  const row = await prisma.guildFreelancer.findUnique({
    where: { id: guildFreelancerId },
    select: { person: { select: { characters: { where: { removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1 } } } },
  });
  const c = row?.person.characters[0];
  return c ? fullName(c) : "";
}

/** Add someone: who can be added (those with a free character), A to Z, and who can't, named. */
async function addPick(interaction: BaseInteraction, teamId: string, page: number, notice?: string): Promise<Payload> {
  const team = await teamHere(interaction, teamId);
  if (!team) return manageNotice(MANAGE_TEXT.gone);
  try {
    const candidates = await addCandidates(directoryOf(interaction), await actorOf(interaction), team.id);
    const can = candidates.filter((c) => c.canAdd).map((c) => ({ personId: c.personId, name: fullName(c.characters[0]!), others: c.characters.slice(1).map(fullName) }));
    const cant = candidates.filter((c) => !c.canAdd).map((c) => fullName(c.characters[0]!));
    return pickStep(MANAGE_TEXT.addHeading(team.name), team, "addp", "add", can, page, MANAGE_TEXT.noCandidates, MANAGE_TEXT.pickToAdd, cant, notice);
  } catch (err) {
    return manageNotice(refusalText(err));
  }
}

/** Add someone after Who: Raider or Trial; then the main, if they have more than one free; then Keep freelancing, for a guild Freelancer; then the change. */
async function addNext(interaction: BaseInteraction, teamId: string, personId: string, state: string): Promise<Payload> {
  const team = await teamHere(interaction, teamId);
  if (!team) return manageNotice(MANAGE_TEXT.gone);
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  let candidates;
  try {
    candidates = await addCandidates(directory, actor, team.id);
  } catch (err) {
    return manageNotice(refusalText(err));
  }
  const person = candidates.find((c) => c.personId === personId && c.canAdd);
  // Placed, removed or out of free characters since: back to who, saying so.
  if (!person) return addPick(interaction, team.id, 0, MANAGE_TEXT.refusal("stale"));
  const who = { personId, name: fullName(person.characters[0]!) };
  if (state === "") return addStep(team, who, { kind: "type" });
  const type = state[0] as "r" | "t";
  const free = person.characters.filter((c) => !c.mainOn);
  const mainText = state.length > 1 ? state[1] : undefined;
  // While alts are switched off, there's no main to choose: their oldest free character.
  if (mainText === undefined && free.length > 1 && featureOn("alts") && state.length === 1) {
    return addStep(team, who, { kind: "main", type, free: free.map(fullName), taken: person.characters.filter((c) => c.mainOn).map((c) => ({ name: fullName(c), team: c.mainOn! })) });
  }
  const main = Number(mainText ?? "0");
  if (!free[main]) return addStep(team, who, { kind: "type" }, MANAGE_TEXT.refusal("stale"));
  const keep = state[2];
  // While Freelancers are switched off, an existing one isn't asked and stays as they are.
  if (person.freelancer && featureOn("freelancers") && keep === undefined) return addStep(team, who, { kind: "keep", type, main });
  const place = type === "t" ? ("TRIAL" as const) : ("RAIDER" as const);
  try {
    const added = await addToTeam(directory, actor, {
      teamId: team.id,
      personId,
      type: place,
      mainId: free[main]!.id,
      ...(person.freelancer ? { alsoFreelances: keep !== "s" } : {}),
    });
    return home(interaction, team.id, 0, { text: MANAGE_TEXT.added(fullName(free[main]!), team.name, MANAGE_TEXT.place[place]), at: added.addedAt, undo: { action: "uadd", id: added.id, version: added.version } });
  } catch (err) {
    return addPick(interaction, team.id, 0, refusalText(err));
  }
}

/** Make a Freelancer: the guild's approved members who aren't one. */
async function freelancerPick(interaction: BaseInteraction, teamId: string, page: number, notice?: string): Promise<Payload> {
  const team = await teamHere(interaction, teamId);
  if (!team) return manageNotice(MANAGE_TEXT.gone);
  try {
    const people = await freelancerCandidates(directoryOf(interaction), await actorOf(interaction), team.guildId);
    const options = people.map((p) => ({ personId: p.personId, name: fullName(p.characters[0]!), others: p.characters.slice(1).map(fullName) }));
    return pickStep(`## ${MANAGE_TEXT.makeFreelancer}`, team, "mkfp", "mkf", options, page, MANAGE_TEXT.noFreelancerCandidates, MANAGE_TEXT.pickFreelancer, [], notice);
  } catch (err) {
    return manageNotice(refusalText(err));
  }
}

/** Every rc-mg: press, select and form. */
export async function handleManage(interaction: MessageComponentInteraction | ModalSubmitInteraction): Promise<void> {
  const parsed = parseManageId(interaction.customId);
  const redraw = async (payload: Payload) => {
    if (interaction.isModalSubmit() && !interaction.isFromMessage()) {
      await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
      return;
    }
    await (interaction as MessageComponentInteraction).update(payload);
  };
  if (!parsed) {
    await interaction.reply({ ...manageNotice(MANAGE_TEXT.refusal("stale")), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
    return;
  }
  if (parsed.action === "open" && interaction.isMessageComponent()) return openManage(interaction, parsed.id);
  if (!(await rowHere(interaction, parsed))) {
    if (interaction.isModalSubmit() && !interaction.isFromMessage()) {
      await interaction.reply({ ...manageNotice(MANAGE_TEXT.notHere), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
    } else await (interaction as MessageComponentInteraction).update(manageNotice(MANAGE_TEXT.notHere));
    return;
  }
  // The forms open in place of an update, so they come before anything that redraws.
  if ((parsed.action === "off" || parsed.action === "rmf") && interaction.isButton()) return openForm(interaction, parsed);
  await redraw(await answer(interaction, parsed));
}

async function openForm(interaction: MessageComponentInteraction, parsed: Extract<ParsedManage, { n: number }>): Promise<void> {
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  const allowed =
    parsed.action === "off"
      ? await checkAccess(directory, actor, "roster.manage", { teamMemberId: parsed.id })
      : await checkAccess(directory, actor, "freelancer.manage", { guildFreelancerId: parsed.id });
  if (!allowed) {
    await interaction.update(manageNotice(ROSTER_TEXT.officersOnly));
    return;
  }
  const form =
    parsed.action === "off"
      ? reasonForm("offm", parsed.id, parsed.n, MANAGE_TEXT.takeOffTitle(await placeName(parsed.id)))
      : reasonForm("rmfm", parsed.id, parsed.n, MANAGE_TEXT.removeFreelancer, parsed.teamId);
  await interaction.showModal(form);
}

async function answer(interaction: MessageComponentInteraction | ModalSubmitInteraction, parsed: ParsedManage): Promise<Payload> {
  const directory = directoryOf(interaction);
  const actor = await actorOf(interaction);
  const picked = interaction.isStringSelectMenu() ? (interaction.values[0] ?? "") : "";
  const reason = interaction.isModalSubmit() ? interaction.fields.getTextInputValue("reason") : "";
  switch (parsed.action) {
    case "people": {
      const team = await teamHere(interaction, parsed.id);
      if (!team) return manageNotice(MANAGE_TEXT.gone);
      try {
        const person = (await peopleOf(directory, actor, team.id)).find((p) => p.value === picked);
        if (!person) return home(interaction, team.id, parsed.n, undefined, MANAGE_TEXT.refusal("stale"));
        return managePerson(team, team.guild.name, person, parsed.n);
      } catch (err) {
        return manageNotice(refusalText(err));
      }
    }
    case "ppage":
    case "back":
    case "open":
      return home(interaction, parsed.id, parsed.n);
    case "off":
    case "rmf":
      return home(interaction, parsed.teamId ?? (await teamOfPlace(parsed.id)) ?? "", 0);
    case "offm": {
      const teamId = await teamOfPlace(parsed.id);
      if (!teamId) return manageNotice(MANAGE_TEXT.gone);
      const name = await placeName(parsed.id);
      try {
        await endPlace(directory, actor, parsed.id, { reason, version: parsed.n });
        const row = await prisma.teamMember.findUniqueOrThrow({ where: { id: parsed.id } });
        return home(interaction, teamId, 0, { text: MANAGE_TEXT.takenOff(name), at: row.endedAt ?? new Date(), undo: { action: "uoff", id: parsed.id, version: row.version } });
      } catch (err) {
        return home(interaction, teamId, 0, undefined, refusalText(err));
      }
    }
    case "rmfm": {
      const teamId = parsed.teamId!;
      const name = await freelancerName(parsed.id);
      try {
        await endFreelancer(directory, actor, parsed.id, { reason, version: parsed.n });
        const row = await prisma.guildFreelancer.findUniqueOrThrow({ where: { id: parsed.id } });
        return home(interaction, teamId, 0, { text: MANAGE_TEXT.removedFreelancer(name), at: row.endedAt ?? new Date(), undo: { action: "urmf", id: parsed.id, version: row.version, teamId } });
      } catch (err) {
        return home(interaction, teamId, 0, undefined, refusalText(err));
      }
    }
    case "uoff":
    case "uadd": {
      const teamId = await teamOfPlace(parsed.id);
      if (!teamId) return manageNotice(MANAGE_TEXT.gone);
      try {
        if (parsed.action === "uoff") await restorePlace(directory, actor, parsed.id, parsed.n);
        else await undoAdd(directory, actor, parsed.id, parsed.n);
        return home(interaction, teamId, 0, { text: MANAGE_TEXT.undone, at: new Date() });
      } catch (err) {
        return home(interaction, teamId, 0, undefined, refusalText(err));
      }
    }
    case "urmf": {
      const teamId = parsed.teamId!;
      try {
        await restoreFreelancer(directory, actor, parsed.id, parsed.n);
        return home(interaction, teamId, 0, { text: MANAGE_TEXT.undone, at: new Date() });
      } catch (err) {
        return home(interaction, teamId, 0, undefined, refusalText(err));
      }
    }
    case "add":
      return addPick(interaction, parsed.id, parsed.n);
    case "addp":
      return addNext(interaction, parsed.id, picked, "");
    case "addt":
      return addNext(interaction, parsed.id, parsed.personId, parsed.state);
    case "addm":
      return addNext(interaction, parsed.id, parsed.personId, `${parsed.state}${/^[0-9]$/.test(picked) ? picked : "x"}`);
    case "addk":
      return addNext(interaction, parsed.id, parsed.personId, parsed.state);
    case "mkf":
      return freelancerPick(interaction, parsed.id, parsed.n);
    case "mkfp": {
      const team = await teamHere(interaction, parsed.id);
      if (!team) return manageNotice(MANAGE_TEXT.gone);
      try {
        const row = await addFreelancer(directory, actor, { guildId: team.guildId, personId: picked });
        const name = await freelancerName(row.id);
        return home(interaction, team.id, 0, { text: MANAGE_TEXT.madeFreelancer(name), at: row.addedAt });
      } catch (err) {
        return freelancerPick(interaction, team.id, 0, refusalText(err));
      }
    }
  }
}
