import { randomUUID } from "node:crypto";
import { FeatureOff, featureOn } from "./features.js";
import { prisma } from "./db.js";
import { authorize, type Actor, type MemberDirectory } from "./accessControl.js";
import { withAudit, writeAudit, type AuditEntry, type Tx } from "./audit.js";
import { cleanTimezone } from "./guilds.js";
import type { Character, CharacterSpec, Prisma, SpecRole, SpecSlot, WowClass } from "./generated/prisma/client.js";
import { SPECS, specInfo } from "./specs.js";

// E1 of phase 1: a person's characters. Every Forever character has a first
// and a last name, 2 to 12 letters each, from NAME_LETTERS, stored in the
// game's form ("Zul Ky"). Full names are unique within a guild, ignoring
// capitals but not accents: CharacterNameClaim holds one row per name taken
// in a guild, under a unique index, and every path that reads or writes a
// person's characters or claims takes one lock per person first, so a create
// and a join can't race past each other. The contract is
// /mnt/project-files/rework/e1-characters-contract.md.

export const NAME_MIN = 2;
export const NAME_MAX = 12;
/** The most characters a person has that aren't removed. */
export const CHARACTER_LIMIT = 10;

function range(from: number, to: number, except: number[] = []): string {
  let out = "";
  for (let c = from; c <= to; c++) if (!except.includes(c)) out += String.fromCodePoint(c);
  return out;
}

/**
 * Every letter a name may hold: A–Z, a–z, Latin-1's letters and Latin
 * Extended-A, close to what Western WoW realms allow. An explicit list, not
 * the Latin script, which also holds fullwidth letters, small capitals, IPA
 * and ligatures that look like the letters here (and so could imitate
 * someone). Left out: İ ı Ĳ ĳ (U+0130–0133), ĸ, Ŀ ŀ, ŉ and ſ.
 */
export const NAME_LETTERS: string =
  range(0x41, 0x5a) +
  range(0x61, 0x7a) +
  range(0xc0, 0xd6) +
  range(0xd8, 0xf6) +
  range(0xf8, 0xff) +
  range(0x100, 0x17f, [0x130, 0x131, 0x132, 0x133, 0x138, 0x13f, 0x140, 0x149, 0x17f]);

const LETTERS = new Set(NAME_LETTERS);

export type NameField = "first" | "last";
export type NameRule = "length" | "letters" | "space";

/** A name part that breaks a rule. The value itself is never repeated. */
export class InvalidCharacterName extends Error {
  constructor(
    readonly field: NameField,
    readonly rule: NameRule,
  ) {
    super(`The character's ${field} name breaks the ${rule} rule.`);
    this.name = "InvalidCharacterName";
  }
}

/** The game's form: the first letter a capital (when its capital is one allowed letter), the rest lower case. */
function gameCase(letters: string[]): string {
  const first = letters[0]!;
  const upper = first.toUpperCase();
  const head = [...upper].length === 1 && LETTERS.has(upper) ? upper : first;
  const rest = letters.slice(1).map((c) => {
    const lower = c.toLowerCase();
    return [...lower].length === 1 && LETTERS.has(lower) ? lower : c;
  });
  return head + rest.join("");
}

/**
 * One part of a name as stored: NFC, trimmed, 2 to 12 letters from
 * NAME_LETTERS, in the game's form. Throws InvalidCharacterName otherwise:
 * "space" for a space inside the part (two words in one box), "letters" for
 * anything else that isn't a letter, then "length".
 */
export function cleanCharacterName(raw: unknown, field: NameField): string {
  if (typeof raw !== "string") throw new InvalidCharacterName(field, "letters");
  const part = raw.normalize("NFC").trim();
  const letters = [...part];
  // Spaces and line breaks only: JavaScript's \s also matches the BOM, which is "letters".
  if (letters.some((c) => /[\p{Zs}\t\n\v\f\r\u2028\u2029]/u.test(c))) throw new InvalidCharacterName(field, "space");
  if (letters.some((c) => !LETTERS.has(c))) throw new InvalidCharacterName(field, "letters");
  if (letters.length < NAME_MIN || letters.length > NAME_MAX) throw new InvalidCharacterName(field, "length");
  return gameCase(letters);
}

/**
 * How full names compare within a guild: NFC, then toLowerCase(), computed
 * here and never by Postgres's lower(), which follows the database's locale.
 * Capitals clash, accents don't ("Zül Ky" and "Zul Ky" are different). On
 * purpose, toLowerCase keeps ß apart from ss: don't "fix" it with case folding.
 */
export function characterNameKey(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.normalize("NFC").toLowerCase();
}

export type SpecsRefusal =
  | "class-unknown"
  | "main-missing"
  | "main-not-in-class"
  | "off-not-in-class"
  | "off-same-as-main"
  | "specs-required";

export class InvalidCharacterSpecs extends Error {
  constructor(readonly reason: SpecsRefusal) {
    super(`The character's specs aren't valid (${reason}).`);
    this.name = "InvalidCharacterSpecs";
  }
}

export interface SpecRow {
  spec: string;
  role: SpecRole;
  slot: SpecSlot;
}

const isClass = (value: unknown): value is WowClass => typeof value === "string" && Object.hasOwn(SPECS, value);

/** A main spec and an optional off-spec from the class's list, with their roles. */
export function cleanSpecs(wowClass: unknown, specs: { main?: unknown; off?: unknown }): SpecRow[] {
  if (!isClass(wowClass)) throw new InvalidCharacterSpecs("class-unknown");
  if (specs.main === undefined || specs.main === null || specs.main === "") throw new InvalidCharacterSpecs("main-missing");
  const main = typeof specs.main === "string" ? specInfo(wowClass, specs.main) : undefined;
  if (!main) throw new InvalidCharacterSpecs("main-not-in-class");
  const rows: SpecRow[] = [{ spec: main.spec, role: main.role, slot: "MAIN" }];
  if (specs.off !== undefined && specs.off !== null) {
    const off = typeof specs.off === "string" ? specInfo(wowClass, specs.off) : undefined;
    if (!off) throw new InvalidCharacterSpecs("off-not-in-class");
    if (off.spec === main.spec) throw new InvalidCharacterSpecs("off-same-as-main");
    rows.push({ spec: off.spec, role: off.role, slot: "OFF" });
  }
  return rows;
}

/** The name is taken in that guild. It names the person's own character that clashed, never whose the name is. */
export class CharacterNameTaken extends Error {
  constructor(
    readonly guildId: string,
    readonly characterId: string,
  ) {
    super("That name is taken in this guild.");
    this.name = "CharacterNameTaken";
  }
}

export class TooManyCharacters extends Error {
  constructor() {
    super(`You can have up to ${CHARACTER_LIMIT} characters.`);
    this.name = "TooManyCharacters";
  }
}

/** It's on a roster; an officer takes it off first. */
export class CharacterOnRoster extends Error {
  constructor(readonly teamIds: string[]) {
    super("This character is on a roster.");
    this.name = "CharacterOnRoster";
  }
}

export class CharacterRemoved extends Error {
  constructor() {
    super("This character was removed.");
    this.name = "CharacterRemoved";
  }
}

/** Their only character, while they're pending or approved in a guild. */
export class LastCharacter extends Error {
  constructor() {
    super("Add another character first.");
    this.name = "LastCharacter";
  }
}

/** The first key of the two-key advisory lock on a person's characters and claims. */
export const CHARACTER_LOCK = 0x43_48_41_52; // "CHAR"

/** Takes the person's lock for the rest of the transaction. Every path that reads or writes their characters or claims takes it. */
export async function lockPersonCharacters(tx: Tx, personId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHARACTER_LOCK}::int, hashtext(${personId}))`;
}

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id that isn't a UUID becomes the nil UUID, which no record has, so access refuses it rather than the database throwing. */
const asUuid = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : NIL_UUID);

/** The guilds where the person's name claims belong: their memberships that are pending, approved or archived (kept for a reinstate). */
/**
 * The memberships that claim a person's new and renamed characters in their
 * guild: waiting or approved. Someone in the Archive (archive.ts) keeps only
 * the claims they had when archived: removal and a request that ends from the
 * Archive don't release them, and nothing new is claimed there (Security), so
 * an archived person can't take more names from the guild. A rename leaves
 * the archived guild's claim on the name it had.
 */
export const CLAIMS_NEW_NAMES = { status: { in: ["PENDING", "APPROVED"] } } satisfies Prisma.GuildMemberWhereInput;

async function claimGuildIds(tx: Tx, personId: string): Promise<string[]> {
  const rows = await tx.guildMember.findMany({
    where: { personId, ...CLAIMS_NEW_NAMES },
    select: { guildId: true },
  });
  return rows.map((r) => r.guildId);
}

/**
 * Claims the character's key in the guild, replacing any claim it held
 * there. A clash returns false without breaking the transaction (ON CONFLICT
 * DO NOTHING, so a racing insert is waited for, then counted as a clash).
 * While a request from the Archive waits, a claim it replaces keeps the name
 * it had in the Archive (`keptNameKey`), so a request that ends puts it back
 * (releaseNamesSinceArchive; QA: a rename, then a decline, lost it).
 */
async function claim(tx: Tx, guildId: string, characterId: string, nameKey: string): Promise<boolean> {
  const before = await tx.characterNameClaim.findUnique({ where: { guildId_characterId: { guildId, characterId } }, select: { nameKey: true, keptNameKey: true } });
  const fromArchive =
    (await tx.guildMember.count({ where: { guildId, archivedAt: { not: null }, person: { characters: { some: { id: characterId } } } } })) > 0;
  await tx.characterNameClaim.deleteMany({ where: { guildId, characterId } });
  return insertClaim(tx, guildId, characterId, nameKey, keptFor(fromArchive, before, nameKey));
}

/** The Archive's name a new claim keeps: "" marks a character that had no name here in the Archive, so an ended request takes its claim away (Security). */
function keptFor(fromArchive: boolean, before: { nameKey: string; keptNameKey: string | null } | undefined | null, nameKey: string): string | null {
  const carried = fromArchive ? (before ? (before.keptNameKey ?? before.nameKey) : "") : null;
  return carried === nameKey ? null : carried;
}

async function insertClaim(tx: Tx, guildId: string, characterId: string, nameKey: string, kept: string | null): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "CharacterNameClaim" ("id", "guildId", "characterId", "nameKey", "keptNameKey")
    VALUES (${randomUUID()}::uuid, ${guildId}::uuid, ${characterId}::uuid, ${nameKey}, ${kept})
    ON CONFLICT DO NOTHING
    RETURNING "id"`;
  return rows.length === 1;
}

async function claimEverywhere(tx: Tx, guildIds: string[], characterId: string, nameKey: string): Promise<void> {
  for (const guildId of guildIds) {
    if (!(await claim(tx, guildId, characterId, nameKey))) throw new CharacterNameTaken(guildId, characterId);
  }
}

/**
 * Claims every live character of the person in the guild (E3, when they ask
 * to join), or throws CharacterNameTaken for the first that clashes. Call it
 * inside the change's transaction; it takes the person's lock.
 */
export async function claimNamesInGuild(tx: Tx, personId: string, guildId: string): Promise<void> {
  await lockPersonCharacters(tx, personId);
  const characters = await tx.character.findMany({
    where: { personId, removedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, nameKey: true },
  });
  // All of theirs go first, then each is claimed again, so two of their own characters
  // that swapped names never clash with each other (QA); a clash rolls it all back.
  const before = new Map(
    (await tx.characterNameClaim.findMany({ where: { guildId, character: { personId } }, select: { characterId: true, nameKey: true, keptNameKey: true } })).map((c) => [c.characterId, c]),
  );
  const fromArchive = (await tx.guildMember.count({ where: { guildId, personId, archivedAt: { not: null } } })) > 0;
  await tx.characterNameClaim.deleteMany({ where: { guildId, character: { personId } } });
  for (const ch of characters) {
    if (!(await insertClaim(tx, guildId, ch.id, ch.nameKey, keptFor(fromArchive, before.get(ch.id), ch.nameKey)))) throw new CharacterNameTaken(guildId, ch.id);
  }
}

/** Frees the person's names in the guild (E3 and E4: declined, left or removed). Takes the person's lock. */
export async function releaseNamesInGuild(tx: Tx, personId: string, guildId: string): Promise<void> {
  await lockPersonCharacters(tx, personId);
  await tx.characterNameClaim.deleteMany({ where: { guildId, character: { personId } } });
}

/**
 * A request made from the Archive ended (withdrawn, declined or removed): they
 * keep the names they had when archived, but not those of characters made
 * since, which asking claimed (Security). Takes the person's lock.
 */
export async function releaseNamesSinceArchive(tx: Tx, personId: string, guildId: string, archivedAt: Date): Promise<void> {
  await lockPersonCharacters(tx, personId);
  await tx.characterNameClaim.deleteMany({ where: { guildId, character: { personId, createdAt: { gt: archivedAt } } } });
  // A character renamed since gets back the name it had in the Archive, if
  // it's still free here; if someone took it while the request waited, or it
  // had none ("", Security), the claim goes, as they may not take a new name
  // from the guild. All of theirs go first, then each kept name comes back, so
  // two of their own characters that swapped names both get theirs back.
  const renamed = await tx.characterNameClaim.findMany({ where: { guildId, character: { personId }, keptNameKey: { not: null } }, select: { characterId: true, keptNameKey: true } });
  await tx.characterNameClaim.deleteMany({ where: { guildId, character: { personId }, keptNameKey: { not: null } } });
  for (const c of renamed) {
    if (!c.keptNameKey) continue;
    await tx.$executeRaw`
      INSERT INTO "CharacterNameClaim" ("id", "guildId", "characterId", "nameKey")
      VALUES (${randomUUID()}::uuid, ${guildId}::uuid, ${c.characterId}::uuid, ${c.keptNameKey})
      ON CONFLICT DO NOTHING`;
  }
}

/** Approved: the names they had in the Archive are no longer theirs to go back to. */
export async function forgetKeptNames(tx: Tx, personId: string, guildId: string): Promise<void> {
  await tx.characterNameClaim.updateMany({ where: { guildId, character: { personId }, keptNameKey: { not: null } }, data: { keptNameKey: null } });
}

/** The teams whose active rosters hold the character. */
async function rosterTeams(tx: Tx, characterId: string): Promise<string[]> {
  const rows = await tx.rosterCharacter.findMany({ where: { characterId, endedAt: null }, select: { teamId: true } });
  return [...new Set(rows.map((r) => r.teamId))];
}

export interface NewCharacter {
  personId: string;
  firstName: unknown;
  lastName: unknown;
  wowClass: unknown;
  main: unknown;
  off?: unknown;
}

export type CharacterWithSpecs = Character & { specs: CharacterSpec[] };

const specChange = (wowClass: WowClass, specs: SpecRow[]) => ({
  class: wowClass,
  main: specs.find((s) => s.slot === "MAIN")?.spec ?? null,
  off: specs.find((s) => s.slot === "OFF")?.spec ?? null,
});

const nameText = (firstName: string, lastName: string) => ({ kind: "characterName", text: `${firstName} ${lastName}` });

/** A new character's input, checked against E1's rules and ready to insert. */
export interface PreparedCharacter {
  firstName: string;
  lastName: string;
  wowClass: WowClass;
  specs: SpecRow[];
  nameKey: string;
}

/** Checks a new character's names, class and specs (InvalidCharacterName, InvalidCharacterSpecs). */
export function prepareCharacter(input: Omit<NewCharacter, "personId">): PreparedCharacter {
  const firstName = cleanCharacterName(input.firstName, "first");
  const lastName = cleanCharacterName(input.lastName, "last");
  const specs = cleanSpecs(input.wowClass, { main: input.main, off: input.off });
  return { firstName, lastName, wowClass: input.wowClass as WowClass, specs, nameKey: characterNameKey(firstName, lastName) };
}

/**
 * Inserts a prepared character inside the caller's transaction, with its own
 * character.create audit row, claiming its name in each guild where the
 * person is pending or approved (so a join request inserts its membership
 * row first). Takes the person's lock. Access is the caller's job.
 */
export async function createCharacterInTx(tx: Tx, actor: Actor, personId: string, c: PreparedCharacter): Promise<CharacterWithSpecs> {
  await lockPersonCharacters(tx, personId);
  const live = await tx.character.count({ where: { personId, removedAt: null } });
  if (live >= CHARACTER_LIMIT) throw new TooManyCharacters();
  // While alts are switched off, a person has one live character: their main.
  if (live >= 1 && !featureOn("alts")) throw new FeatureOff("alts");
  const ch = await tx.character.create({
    data: { personId, firstName: c.firstName, lastName: c.lastName, nameKey: c.nameKey, class: c.wowClass, specs: { create: c.specs } },
    include: { specs: true },
  });
  await claimEverywhere(tx, await claimGuildIds(tx, personId), ch.id, c.nameKey);
  await writeAudit(tx, actor, characterCreated(personId, ch.id, c));
  return ch;
}

const characterCreated = (personId: string, characterId: string, c: PreparedCharacter): AuditEntry => ({
  action: "character.create",
  subjectIds: [personId],
  targetIds: [characterId],
  change: { after: specChange(c.wowClass, c.specs) },
  texts: [nameText(c.firstName, c.lastName)],
});

/** Creates one of the person's characters, claiming its name in each guild they're pending or approved in. */
export async function createCharacter(directory: MemberDirectory, actor: Actor, input: NewCharacter): Promise<CharacterWithSpecs> {
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "character.manageOwn", { personId });
  const c = prepareCharacter(input);

  return withAudit(
    actor,
    (ch: CharacterWithSpecs) => characterCreated(personId, ch.id, c),
    async (tx) => {
      await lockPersonCharacters(tx, personId);
      const live = await tx.character.count({ where: { personId, removedAt: null } });
      if (live >= CHARACTER_LIMIT) throw new TooManyCharacters();
      if (live >= 1 && !featureOn("alts")) throw new FeatureOff("alts");
      const ch = await tx.character.create({
        data: { personId, firstName: c.firstName, lastName: c.lastName, nameKey: c.nameKey, class: c.wowClass, specs: { create: c.specs } },
        include: { specs: true },
      });
      await claimEverywhere(tx, await claimGuildIds(tx, personId), ch.id, c.nameKey);
      return ch;
    },
  );
}

export interface CharacterEdit {
  firstName?: unknown;
  lastName?: unknown;
  wowClass?: unknown;
  main?: unknown;
  /** null clears the off-spec. */
  off?: unknown;
}

/**
 * Renames a character, changes its specs, or (to fix a mistake) its class.
 * A class change must give main and off (or off: null), and is refused while
 * the character is on a roster. A rename moves its claims, all or none.
 * Nothing to change writes nothing.
 */
export async function editCharacter(
  directory: MemberDirectory,
  actor: Actor,
  characterId: string,
  edit: CharacterEdit,
): Promise<CharacterWithSpecs> {
  const id = asUuid(characterId);
  await authorize(directory, actor, "character.manageOwn", { characterId: id });
  const owner = await prisma.character.findUniqueOrThrow({ where: { id }, select: { personId: true } });
  // Input is checked before any write; it doesn't depend on the row.
  const newFirst = edit.firstName === undefined ? undefined : cleanCharacterName(edit.firstName, "first");
  const newLast = edit.lastName === undefined ? undefined : cleanCharacterName(edit.lastName, "last");

  // Everything else is worked out from the row as it stands under the
  // person's lock, so two edits at once never undo each other.
  let skipped: CharacterWithSpecs | undefined;
  const updated = await withAudit(
    actor,
    (r: { result: CharacterWithSpecs; entry: AuditEntry }) => r.entry,
    async (tx) => {
      await lockPersonCharacters(tx, owner.personId);
      const current = await tx.character.findUniqueOrThrow({ where: { id }, include: { specs: true } });
      if (current.removedAt) throw new CharacterRemoved();
      const firstName = newFirst ?? current.firstName;
      const lastName = newLast ?? current.lastName;
      const classChanges = edit.wowClass !== undefined && edit.wowClass !== current.class;
      if (classChanges && (edit.main === undefined || edit.off === undefined)) throw new InvalidCharacterSpecs("specs-required");
      const wowClass = (edit.wowClass === undefined ? current.class : edit.wowClass) as WowClass;
      const before = specChange(current.class, current.specs);
      const specs = cleanSpecs(wowClass, {
        main: edit.main === undefined ? before.main : edit.main,
        off: edit.off === undefined ? before.off : edit.off,
      });
      const after = specChange(wowClass, specs);
      const nameKey = characterNameKey(firstName, lastName);
      const renamed = firstName !== current.firstName || lastName !== current.lastName;
      const specsChanged = JSON.stringify(before) !== JSON.stringify(after);
      if (!renamed && !specsChanged) throw new NothingToChange(current);
      if (classChanges) {
        const teams = await rosterTeams(tx, id);
        if (teams.length > 0) throw new CharacterOnRoster(teams);
      }
      if (specsChanged) {
        await tx.characterSpec.deleteMany({ where: { characterId: id } });
        await tx.characterSpec.createMany({ data: specs.map((s) => ({ ...s, characterId: id })) });
      }
      const result = await tx.character.update({
        where: { id },
        data: { firstName, lastName, nameKey, class: wowClass },
        include: { specs: true },
      });
      if (nameKey !== current.nameKey) {
        // Only where they're waiting or approved: an archived guild's claim stays on the name it had (Security).
        const claiming = new Set(await claimGuildIds(tx, current.personId));
        const held = await tx.characterNameClaim.findMany({ where: { characterId: id }, select: { guildId: true } });
        await claimEverywhere(tx, held.map((c) => c.guildId).filter((g) => claiming.has(g)), id, nameKey);
      }
      const entry: AuditEntry = {
        action: "character.edit",
        subjectIds: [current.personId],
        targetIds: [id],
        change: specsChanged ? { before, after } : undefined,
        texts: renamed
          ? [{ kind: "characterNameBefore", text: `${current.firstName} ${current.lastName}` }, nameText(firstName, lastName)]
          : undefined,
      };
      return { result, entry };
    },
  ).catch((err: unknown) => {
    // Nothing to change rolls back, so it writes no audit row and announces nothing.
    if (err instanceof NothingToChange) {
      skipped = err.character;
      return undefined;
    }
    throw err;
  });
  return updated?.result ?? skipped!;
}

/** Thrown inside editCharacter's transaction when nothing would change, so it rolls back. */
class NothingToChange extends Error {
  constructor(readonly character: CharacterWithSpecs) {
    super("Nothing to change.");
  }
}

/**
 * Removes a character, softly: its claims go, history stays. Refused while
 * it's on a roster, and for a person's last character while they're pending
 * or approved in a guild. Removing a removed character does nothing.
 */
export async function removeCharacter(directory: MemberDirectory, actor: Actor, characterId: string): Promise<void> {
  const id = asUuid(characterId);
  await authorize(directory, actor, "character.manageOwn", { characterId: id });
  const current = await prisma.character.findUniqueOrThrow({ where: { id } });
  if (current.removedAt) return;

  await withAudit(
    actor,
    {
      action: "character.remove",
      subjectIds: [current.personId],
      targetIds: [id],
      texts: [nameText(current.firstName, current.lastName)],
    },
    async (tx) => {
      await lockPersonCharacters(tx, current.personId);
      // Another remove may have won the lock first.
      const fresh = await tx.character.findUniqueOrThrow({ where: { id }, select: { removedAt: true } });
      if (fresh.removedAt) throw new AlreadyRemoved();
      const teams = await rosterTeams(tx, id);
      if (teams.length > 0) throw new CharacterOnRoster(teams);
      const others = await tx.character.count({ where: { personId: current.personId, removedAt: null, id: { not: id } } });
      if (others === 0 && (await claimGuildIds(tx, current.personId)).length > 0) throw new LastCharacter();
      await tx.characterNameClaim.deleteMany({ where: { characterId: id } });
      await tx.character.update({ where: { id }, data: { removedAt: new Date() } });
    },
  ).catch((err: unknown) => {
    if (!(err instanceof AlreadyRemoved)) throw err;
  });
}

/** Thrown inside removeCharacter's transaction when a racing remove got there first: no audit row. */
class AlreadyRemoved extends Error {}

/** Sets the person's own timezone (null: views use guild time). */
export async function setTimezone(
  directory: MemberDirectory,
  actor: Actor,
  input: { personId: string; timezone: unknown },
): Promise<string | null> {
  const personId = asUuid(input.personId);
  await authorize(directory, actor, "profile.manageOwn", { personId });
  const timezone = input.timezone === null ? null : cleanTimezone(input.timezone);
  const current = await prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { timezone: true } });
  if (current.timezone === timezone) return timezone;
  await withAudit(
    actor,
    {
      action: "profile.timezone",
      subjectIds: [personId],
      targetIds: [personId],
      // A zone says roughly where someone lives, so it goes in AuditText, which Forget me can clear, never in change.
      change: { cleared: timezone === null },
      texts: timezone === null ? undefined : [{ kind: "timezone", text: timezone }],
    },
    (tx) => tx.person.update({ where: { id: personId }, data: { timezone } }),
  );
  return timezone;
}

/** The person's live characters with their specs, oldest first. */
export async function listOwnCharacters(directory: MemberDirectory, actor: Actor, personId: string): Promise<CharacterWithSpecs[]> {
  const id = asUuid(personId);
  await authorize(directory, actor, "character.manageOwn", { personId: id });
  const characters = await prisma.character.findMany({
    where: { personId: id, removedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { specs: true },
  });
  // Main spec first within each character.
  for (const ch of characters) ch.specs.sort((a, b) => (a.slot === b.slot ? 0 : a.slot === "MAIN" ? -1 : 1));
  return characters;
}
