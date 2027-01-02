import { prisma } from "./db.js";
import { authorize, checkAccess, type Actor, type MemberDirectory } from "./accessControl.js";
import { audited, NothingToChange } from "./teams.js";
import { raidNames } from "./raidInstances.js";
import { raidOff } from "./raidState.js";
import { countedPlaces } from "./nightRoster.js";
import { lockNights, lockRaid, lockTeamForRaids, teamOf } from "./raidNights.js";
import { startLineupOf } from "./countedNoShows.js";
import { writeAudit, type AuditEntry } from "./audit.js";
import { killRuns, lineupPeople, loadRun, lockoutSaves, playedAs, SaveRefused, savedByPerson, subPeople, thereOn, WHO_MAX, writeListInTx, type Db } from "./raidSaves.js";
import type { WowClass } from "./generated/prisma/client.js";

// A started night's page (UX's started-night build spec, the owner 2027-01-01
// and 2027-01-02): who was in each of its raids, in one read, and one person's
// change at a time, so two officers never overwrite each other. Each raid's
// list is its Who was in (raidSaves.ts): the lineup until an officer changes
// it, then the stored rows. Attendance is the guild's to see, so whoever may
// see the night reads the lists; raiders read them from the published lineup
// only, and a raid with nothing published, no result and no list set by hand
// shows nobody ("Not filled in yet"). Only officers (raid.manage) change them,
// and only they get the subs, where else people are saved (which reads
// drafts) and who may be excused.

export interface NightWhoRaid {
  raidId: string;
  /** "Hyjal Summit 2". */
  name: string;
  instance: string;
  size: number;
  /** A boss died in it that night, so those in it are saved. */
  kill: boolean;
  /** An officer changed its list. */
  edited: boolean;
  /** It had a lineup that night (published, or for officers a draft). */
  lineup: boolean;
  /** Raiders: there's something to show (a published lineup, a result or a list set by hand). Always true for officers. */
  shown: boolean;
  /** Who was in it, by guild membership, in the list's order. */
  in: string[];
  /** Officers only: its subs that night who aren't in it. */
  subs: string[];
}

export interface NightWhoPerson {
  /** Their guild membership: what a change names. */
  key: string;
  /** Their place on the team that night; null for a Freelancer. */
  teamMemberId: string | null;
  name: string | null;
  wowClass: WowClass | null;
  spec: string | null;
  /** Officers only: whether they may be Excused: anyone with a place on a Mandatory night, else (a sign-up) only if in the published lineup at the start (the owner, 2027-01-02). */
  excusable?: boolean;
  /** Officers only: the raids they're saved to this lockout, by instance, from any night. */
  saves?: { raidId: string; raidName: string; instance: string }[];
}

export interface NightWho {
  raidNightId: string;
  started: boolean;
  canChange: boolean;
  raids: NightWhoRaid[];
  /** Everyone named in a list or who could be added (officers), by key. */
  people: Record<string, NightWhoPerson>;
}

async function nightOf(raidNightId: string) {
  const night = await prisma.raidNight.findUnique({
    where: { id: raidNightId },
    select: { id: true, guildId: true, teamId: true, weekStart: true, startsAt: true, kind: true, removedAt: true, cancelledAt: true },
  });
  if (!night || night.removedAt) throw new SaveRefused("not_found");
  return night;
}

/** The raids on a night, or that ran on it and moved on, in the night's order. */
async function raidsOf(raidNightId: string) {
  const raids = await prisma.raid.findMany({
    where: { removedAt: null, OR: [{ raidNightId }, { runs: { some: { raidNightId } } }] },
    select: {
      id: true,
      instance: true,
      size: true,
      title: true,
      number: true,
      cancelledAt: true,
      closedAt: true,
      satOutNightId: true,
      raidNightId: true,
      runs: { where: { raidNightId }, select: { id: true } },
    },
  });
  return raids.sort((a, b) => b.size - a.size || a.instance.localeCompare(b.instance) || (a.number ?? 0) - (b.number ?? 0) || a.id.localeCompare(b.id));
}

/** Who was in each raid of a started night (night.view; the guild's to see). */
export async function nightWho(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown }): Promise<NightWho> {
  const raidNightId = asId(input.raidNightId);
  const teamId = await teamOf("raidNight", raidNightId).catch(() => {
    throw new SaveRefused("not_found");
  });
  const manage = await checkAccess(directory, actor, "raid.manage", { teamId });
  if (!manage) await authorize(directory, actor, "night.view", { teamId });
  const night = await nightOf(raidNightId);
  const started = night.startsAt <= new Date();
  if (!started) return { raidNightId, started, canChange: false, raids: [], people: {} };
  // A raid that ran on the night, or is on it and wasn't off (cancelled, closed before the start, or sat out).
  const raids = (await raidsOf(raidNightId)).filter((r) => r.runs.length > 0 || (r.raidNightId === raidNightId && !r.cancelledAt && !raidOff(r, night)));
  const names = new Map(raidNames(raids).map((r) => [r.raid.id, r.name]));
  const out: NightWhoRaid[] = [];
  const everyone = new Set<string>();
  for (const r of raids) {
    const { raid, run } = await loadRun(prisma, r.id, raidNightId).catch(() => ({ raid: null, run: null }));
    if (!raid || !run) continue;
    const lineup = await lineupPeople(prisma, raidNightId, r.id, !manage);
    const shown = manage || lineup.length > 0 || run.whoSetAt !== null || run.bossesDown !== null;
    const listed = run.whoSetAt ? run.players.map((p) => p.personId) : shown ? await defaultWhoFor(raidNightId, r.id, manage) : [];
    const subs = manage ? (await subPeople(prisma, raidNightId, r.id)).filter((id) => !listed.includes(id)) : [];
    for (const id of [...listed, ...subs]) everyone.add(id);
    out.push({
      raidId: r.id,
      name: names.get(r.id) ?? r.instance,
      instance: r.instance,
      size: r.size,
      kill: killRuns(raid.runs).some((k) => k.id === run.id),
      edited: run.whoSetAt !== null,
      lineup: lineup.length > 0,
      shown,
      in: listed,
      subs,
    });
  }
  // Officers can add anyone on the team that night, and the night's Freelancers.
  const places = await countedPlaces(night.teamId, night.guildId, night.startsAt);
  const placeOf = new Map(places.map((p) => [p.personId, p.teamMemberId]));
  if (manage) {
    for (const p of places) everyone.add(p.personId);
    for (const id of (await thereOn(prisma, raidNightId)).freelancers) everyone.add(id);
  }
  const ids = [...everyone];
  const [members, played, excusable, saves] = await Promise.all([
    prisma.guildMember.findMany({ where: { guildId: night.guildId, personId: { in: ids } }, select: { id: true, personId: true } }),
    playedAs(prisma, night.guildId, night.teamId, ids, night.startsAt),
    manage ? startLineupOf(prisma, raidNightId) : Promise.resolve(new Set<string>()),
    manage ? savedByPerson(prisma, night, ids) : Promise.resolve(new Map()),
  ]);
  const keyOf = new Map(members.map((m) => [m.personId, m.id]));
  const people: Record<string, NightWhoPerson> = {};
  for (const id of ids) {
    const key = keyOf.get(id);
    if (!key) continue;
    const p = played.get(id);
    const teamMemberId = placeOf.get(id) ?? null;
    people[key] = {
      key,
      teamMemberId,
      name: p?.name ?? null,
      wowClass: p?.wowClass ?? null,
      spec: p?.spec ?? null,
      ...(manage
        ? {
            excusable: (night.kind === "MANDATORY" && teamMemberId !== null) || excusable.has(id),
            saves: (saves.get(id) ?? []).map((s: { raidId: string; raidName: string; instance: string }) => ({ raidId: s.raidId, raidName: s.raidName, instance: s.instance })),
          }
        : {}),
    };
  }
  const toKeys = (list: string[]) => list.flatMap((id) => (keyOf.has(id) ? [keyOf.get(id)!] : []));
  return { raidNightId, started, canChange: manage, raids: out.map((r) => ({ ...r, in: toKeys(r.in), subs: toKeys(r.subs) })), people };
}

/**
 * A raid's list until an officer changes it: its lineup less anyone who wasn't there, keeping those marked No-show or
 * Excused, who stay where they are on the page (the spec: "Someone marked stays where they are"). Saves leave marked
 * people out wherever the list came from (raidSaves.ts's whoOf). For raiders, the published lineup only.
 */
async function listedOf(db: Db, raidNightId: string, raidId: string, publishedOnly = false): Promise<string[]> {
  const { there, away } = await thereOn(db, raidNightId);
  const marked = (id: string) => {
    const why = away(id);
    return why === "NO_SHOW" || why === "EXCUSED";
  };
  return (await lineupPeople(db, raidNightId, raidId, publishedOnly)).filter((id) => there.has(id) || marked(id));
}
const defaultWhoFor = (raidNightId: string, raidId: string, manage: boolean) => listedOf(prisma, raidNightId, raidId, !manage);

/**
 * One person's change on a started night (officers, raid.manage): out of `from`, into `to`, or both (a move). `wasIn`
 * names what the page showed for `from` (and `to`), so a change someone else made since saves nothing (`stale`).
 */
export async function changeNightWho(
  directory: MemberDirectory,
  actor: Actor,
  input: { raidNightId: unknown; key: unknown; from: unknown; to: unknown },
): Promise<NightWho> {
  const raidNightId = asId(input.raidNightId);
  const key = asId(input.key);
  const from = input.from === null || input.from === undefined ? null : asId(input.from);
  const to = input.to === null || input.to === undefined ? null : asId(input.to);
  if (!from && !to) throw new SaveRefused("bad_request");
  if (from && to && from === to) throw new SaveRefused("bad_request");
  const teamId = await teamOf("raidNight", raidNightId).catch(() => {
    throw new SaveRefused("not_found");
  });
  await authorize(directory, actor, "raid.manage", { teamId });
  // Filled from Called out ends the call-out too, as the officer's own change (the spec: "Adding them marks them
  // there"), in the same transaction, so a refusal keeps it (Security, PR 136).
  if (to) await authorize(directory, actor, "attendance.manage", { teamId });
  let endedCallOut: AuditEntry | null = null;
  await audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    await lockNights(tx, [raidNightId]);
    const raidIds = [from, to].filter((r): r is string => r !== null).sort();
    for (const r of raidIds) await lockRaid(tx, r);
    const member = await tx.guildMember.findUnique({ where: { id: key }, select: { guildId: true, personId: true, status: true } });
    if (!member || member.guildId !== team.guildId) throw new SaveRefused("not_member");
    const callOut = to ? await tx.callOut.findFirst({ where: { raidNightId, personId: member.personId, endedAt: null, night: { kind: "MANDATORY" } }, select: { id: true } }) : null;
    if (callOut) {
      await tx.callOut.update({ where: { id: callOut.id }, data: { endedAt: new Date() } });
      endedCallOut = { action: "attendance.in", guildId: team.guildId, teamId, subjectIds: [member.personId], targetIds: [raidNightId, callOut.id], change: { byOfficer: true } };
    }
    const changes: { raidId: string; count: number }[] = [];
    for (const [raidId, adding] of [
      [from, false],
      [to, true],
    ] as const) {
      if (!raidId) continue;
      const { raid, night, run } = await loadRun(tx, raidId, raidNightId);
      if (raid.teamId !== teamId) throw new SaveRefused("not_found");
      if (raid.cancelledAt) throw new SaveRefused("raid_cancelled");
      if (night.cancelledAt && !run.id) throw new SaveRefused("night_cancelled");
      const list = run.whoSetAt ? run.players.map((p) => p.personId) : await listedOf(tx, raidNightId, raidId);
      const has = list.includes(member.personId);
      // Back in from a call-out, someone in the lineup is in its list already.
      if (adding && has && endedCallOut) continue;
      if (has === adding) throw new SaveRefused("stale");
      if (adding && member.status !== "APPROVED") throw new SaveRefused("not_member");
      // Never in two copies of one raid on a night (Engineering, PR 136): a move from one is the way.
      if (adding) {
        const copies = await tx.raid.findMany({ where: { id: { notIn: [raidId, ...(from ? [from] : [])] }, instance: raid.instance, removedAt: null, cancelledAt: null, OR: [{ raidNightId }, { runs: { some: { raidNightId } } }] }, select: { id: true } });
        for (const c of copies) {
          const loaded = await loadRun(tx, c.id, raidNightId).catch(() => null);
          if (!loaded) continue;
          const listed = loaded.run.whoSetAt ? loaded.run.players.map((p) => p.personId) : await listedOf(tx, raidNightId, c.id);
          if (listed.includes(member.personId)) throw new SaveRefused("other_copy");
        }
      }
      const next = adding ? [...list, member.personId] : list.filter((id) => id !== member.personId);
      if (next.length > WHO_MAX) throw new SaveRefused("too_many");
      await writeListInTx(tx, actor, raid, raidNightId, night.startsAt, run, next);
      changes.push({ raidId, count: next.length });
    }
    // Nothing more to store: rolls back quietly, unless the call-out's end was the change (its own audit row).
    if (changes.length === 0 && !endedCallOut) throw new NothingToChange(null);
    // Back in from a call-out and already in the list: that's the one change.
    if (changes.length === 0) return { result: null, entry: endedCallOut! };
    if (endedCallOut) await writeAudit(tx, actor, endedCallOut);
    return {
      result: null,
      entry: {
        action: "raid.whoWasIn",
        guildId: team.guildId,
        teamId,
        targetIds: [...changes.map((c) => c.raidId), raidNightId],
        subjectIds: [member.personId],
        change: { person: from && to ? "moved" : to ? "added" : "taken out", after: changes.map((c) => c.count) },
      },
    };
  });
  return nightWho(directory, actor, { raidNightId });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function asId(v: unknown): string {
  if (typeof v !== "string" || !UUID.test(v)) throw new SaveRefused("not_found");
  return v.toLowerCase();
}

/**
 * "Add everyone who was in" (or "who signed up") for a raid that had no lineup that night: everyone there who isn't in
 * another of the night's raids joins its list, A to Z (officers, raid.manage).
 */
export async function fillRaidFromNight(directory: MemberDirectory, actor: Actor, input: { raidNightId: unknown; raidId: unknown }): Promise<NightWho> {
  const raidNightId = asId(input.raidNightId);
  const raidId = asId(input.raidId);
  const teamId = await teamOf("raidNight", raidNightId).catch(() => {
    throw new SaveRefused("not_found");
  });
  await authorize(directory, actor, "raid.manage", { teamId });
  await audited(actor, async (tx) => {
    const team = await lockTeamForRaids(tx, teamId);
    await lockNights(tx, [raidNightId]);
    await lockRaid(tx, raidId);
    const { raid, night, run } = await loadRun(tx, raidId, raidNightId);
    if (raid.teamId !== teamId) throw new SaveRefused("not_found");
    if (raid.cancelledAt) throw new SaveRefused("raid_cancelled");
    if (night.cancelledAt && !run.id) throw new SaveRefused("night_cancelled");
    const list = run.whoSetAt ? run.players.map((p) => p.personId) : await listedOf(tx, raidNightId, raidId);
    // Anyone in another raid of the night stays there.
    const others = await tx.raid.findMany({ where: { id: { not: raidId }, removedAt: null, OR: [{ raidNightId }, { runs: { some: { raidNightId } } }] }, select: { id: true } });
    const elsewhere = new Set<string>();
    for (const o of others) {
      const loaded = await loadRun(tx, o.id, raidNightId).catch(() => null);
      if (!loaded) continue;
      for (const id of loaded.run.whoSetAt ? loaded.run.players.map((p) => p.personId) : await listedOf(tx, raidNightId, o.id)) elsewhere.add(id);
    }
    const { there } = await thereOn(tx, raidNightId);
    const played = await playedAs(tx, raid.guildId, raid.teamId, [...there], night.startsAt);
    // Nor anyone saved to another copy this lockout: they're left out rather than refusing the rest (QA, PR 136).
    const savedTo = new Set(
      (await lockoutSaves(tx, raid.guildId, raid.weekStart, { instance: raid.instance, forTeamId: raid.teamId })).filter((s) => s.raidId !== raid.id).map((s) => s.characterId),
    );
    const adding = [...there]
      .filter((id) => !list.includes(id) && !elsewhere.has(id))
      .filter((id) => !savedTo.has(played.get(id)?.characterId ?? ""))
      .sort((a, b) => (played.get(a)?.name ?? "\uffff").localeCompare(played.get(b)?.name ?? "\uffff"));
    if (adding.length === 0) throw new NothingToChange(null);
    const next = [...list, ...adding].slice(0, WHO_MAX);
    await writeListInTx(tx, actor, raid, raidNightId, night.startsAt, run, next);
    return {
      result: null,
      entry: { action: "raid.whoWasIn", guildId: team.guildId, teamId, targetIds: [raidId, raidNightId], change: { before: { count: list.length }, after: { count: next.length, filled: true } } },
    };
  });
  return nightWho(directory, actor, { raidNightId });
}
