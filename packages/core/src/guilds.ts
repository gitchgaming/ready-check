import { prisma } from "./db.js";
import { FeatureOff, featureOn } from "./features.js";
import { AccessDenied, authorize, type AccessOptions, type Actor, type MemberDirectory } from "./accessControl.js";
import { retimeNightsInTx } from "./raidNights.js";
import { withAudit } from "./audit.js";
import type { Guild } from "./generated/prisma/client.js";

/** The advisory lock class for one server's guild creates (two-key form, apart from the person lock's). */
const GUILD_SERVER_LOCK = 0x47_53_52_56; // "GSRV"

// D5: creating a guild (the server owner, in a server the site lists) and
// fixing its name and timezone (the owner or a guild leader). Access is
// checked before the input, so a stranger learns nothing from validation.

/** A field that isn't valid; the value itself is never repeated. */
export class InvalidGuildInput extends Error {
  constructor(readonly field: "name" | "timezone" | "alertsChannelId" | "autoApprove" | "setupStep" | "raidersSignIn") {
    super(`The guild's ${field} isn't valid.`);
    this.name = "InvalidGuildInput";
  }
}

/** Another guild in the server already has this name, ignoring capitals. */
export class GuildNameTaken extends Error {
  constructor() {
    super("Another guild in this server already has that name.");
    this.name = "GuildNameTaken";
  }
}

export const GUILD_NAME_MIN = 2;
export const GUILD_NAME_MAX = 50;

// Control and format characters (C0, DEL, C1, zero-width characters and
// joiners, soft hyphen, every bidi mark, embedding, override and isolate,
// tag characters), and characters that draw nothing (the Hangul fillers,
// the combining grapheme joiner, the braille blank): none belongs in a
// name, the bidi ones can make it read differently than it's stored, and
// the blank ones can make it look empty.
const FORBIDDEN = /[\p{Cc}\p{Cf}\u034F\u115F\u1160\u3164\uFFA0\u2800\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u;

/** Whether text holds a control, format or blank-drawing character (FORBIDDEN). */
export const hasForbiddenCharacters = (text: string) => FORBIDDEN.test(text);

/**
 * Free text typed in a paragraph box (a join note, a reason): line endings
 * become \n, then it's NFC and trimmed. Returns undefined when it's empty,
 * or null when it's longer than `max` code points or holds a forbidden
 * character other than its newlines (a tab is refused).
 */
export function cleanParagraph(raw: string, max: number): string | undefined | null {
  const text = raw.replace(/\r\n?/g, "\n").normalize("NFC").trim();
  if (!text) return undefined;
  if (hasForbiddenCharacters(text.replaceAll("\n", "")) || [...text].length > max) return null;
  return text;
}

/**
 * A guild name as stored: NFC, trimmed, inner whitespace collapsed to one
 * space, 2 to 50 code points. Throws InvalidGuildInput("name") otherwise.
 */
export function cleanGuildName(raw: unknown): string {
  if (typeof raw !== "string") throw new InvalidGuildInput("name");
  const nfc = raw.normalize("NFC");
  if (FORBIDDEN.test(nfc)) throw new InvalidGuildInput("name");
  const name = nfc.trim().replace(/\s+/gu, " ");
  const length = [...name].length;
  if (length < GUILD_NAME_MIN || length > GUILD_NAME_MAX) throw new InvalidGuildInput("name");
  // Marks alone (variation selectors, combining marks) draw nothing either.
  if (!name.replace(/[\p{M}\s]/gu, "")) throw new InvalidGuildInput("name");
  return name;
}

/** How names compare for uniqueness: NFC, lower case. */
export const guildNameKey = (name: string) => name.normalize("NFC").toLowerCase();

const UTC_ALIASES = new Set(["UTC", "ETC/UTC", "ETC/UCT", "UCT", "ETC/UNIVERSAL", "UNIVERSAL", "ETC/ZULU", "ZULU"]);

/**
 * A timezone as stored: any IANA zone Intl accepts, as Intl resolves it
 * (so "europe/london" is "Europe/London"), and UTC by that name. Offsets
 * such as "+05:00" aren't zones and are refused.
 */
export function cleanTimezone(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(raw)) {
    throw new InvalidGuildInput("timezone");
  }
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat("en", { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    throw new InvalidGuildInput("timezone");
  }
  return UTC_ALIASES.has(resolved.toUpperCase()) ? "UTC" : resolved;
}

/** Throws GuildNameTaken when another guild in the server has this name, ignoring capitals. */
async function checkNameFree(serverId: string, name: string, exceptGuildId?: string): Promise<void> {
  const key = guildNameKey(name);
  const others = await prisma.guild.findMany({ where: { serverId }, select: { id: true, name: true } });
  if (others.some((g) => g.id !== exceptGuildId && guildNameKey(g.name) === key)) throw new GuildNameTaken();
}

/** A unique violation (the guild_name_ci index, when two changes race) as GuildNameTaken. */
function nameRace(err: unknown): never {
  if ((err as { code?: unknown })?.code === "P2002") throw new GuildNameTaken();
  throw err;
}

/**
 * Creates a guild in a server the site lists (`options.allowedServerIds`),
 * for that server's owner. Audited as guild.create, with the name only in
 * AuditText.
 */
export async function createGuild(
  directory: MemberDirectory,
  actor: Actor,
  input: { serverId: string; name: unknown; timezone: unknown },
  options: AccessOptions,
): Promise<Guild> {
  if (!(options.allowedServerIds ?? []).includes(input.serverId)) throw new AccessDenied("guild.create", "server-not-listed");
  await authorize(directory, actor, "guild.create", { serverId: input.serverId }, options);
  const name = cleanGuildName(input.name);
  const timezone = cleanTimezone(input.timezone);
  await checkNameFree(input.serverId, name);
  try {
    return await withAudit(
      actor,
      (guild: Guild) => ({
        action: "guild.create",
        guildId: guild.id,
        targetIds: [guild.id],
        change: { serverId: guild.serverId, timezone: guild.timezone },
        texts: [{ kind: "guildName", text: guild.name }],
      }),
      async (tx) => {
        if (!featureOn("multipleGuilds")) {
          // One guild per server while several guilds are switched off; the
          // server's advisory lock makes two racing creates take turns.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${GUILD_SERVER_LOCK}::int, hashtext(${input.serverId}))`;
          if ((await tx.guild.count({ where: { serverId: input.serverId } })) > 0) throw new FeatureOff("multipleGuilds");
        }
        // No team comes with it, even while several teams is off: the wizard's
        // Team step names the one team (owner, 2026-12-30). Setup carries on at Roles.
        return tx.guild.create({ data: { serverId: input.serverId, name, timezone, setupStep: "roles" } });
      },
    );
  } catch (err) {
    nameRace(err);
  }
}

/**
 * Fixes a guild's name or timezone, or both (only what's given changes).
 * Audited as guild.editBasics, with the new name only in AuditText; a call
 * that changes nothing writes nothing.
 */
export async function updateGuildBasics(
  directory: MemberDirectory,
  actor: Actor,
  input: { guildId: string; name?: unknown; timezone?: unknown },
): Promise<Guild> {
  await authorize(directory, actor, "guild.editBasics", { guildId: input.guildId });
  const guild = await prisma.guild.findUnique({ where: { id: input.guildId } });
  if (!guild) throw new AccessDenied("guild.editBasics", "guild-missing");
  const name = input.name === undefined ? guild.name : cleanGuildName(input.name);
  const timezone = input.timezone === undefined ? guild.timezone : cleanTimezone(input.timezone);
  const nameChanged = name !== guild.name;
  const timezoneChanged = timezone !== guild.timezone;
  if (!nameChanged && !timezoneChanged) return guild;
  if (nameChanged) await checkNameFree(guild.serverId, name, guild.id);
  try {
    return await withAudit(
      actor,
      {
        action: "guild.editBasics",
        guildId: guild.id,
        targetIds: [guild.id],
        change: {
          nameChanged,
          ...(timezoneChanged ? { timezone: { before: guild.timezone, after: timezone } } : {}),
        },
        texts: nameChanged ? [{ kind: "guildName", text: name }] : [],
      },
      async (tx) => {
        // The guild row first (lock order), then its coming nights keep their local times (piece 4's follow-up).
        await tx.$queryRaw`SELECT "id" FROM "Guild" WHERE "id" = ${guild.id}::uuid FOR UPDATE`;
        if (timezoneChanged) await retimeNightsInTx(tx, guild.id, guild.timezone, timezone);
        return tx.guild.update({ where: { id: guild.id }, data: { name, timezone } });
      },
    );
  } catch (err) {
    nameRace(err);
  }
}

const SNOWFLAKE = /^\d{17,20}$/;

/**
 * E4: a guild leader's settings: the officer channel (a Discord channel id,
 * or null for none) and auto-approve. The caller (the site) has already
 * checked the channel is in the guild's own server and the bot can post
 * there, since core's directory knows no channels. A no-op writes nothing.
 */
export async function updateGuildSettings(
  directory: MemberDirectory,
  actor: Actor,
  guildId: string,
  input: { alertsChannelId?: unknown; autoApprove?: unknown },
): Promise<Guild> {
  await authorize(directory, actor, "guild.settings", { guildId });
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) throw new AccessDenied("guild.settings", "guild-missing");
  const channel = input.alertsChannelId;
  if (channel !== undefined && channel !== null && (typeof channel !== "string" || !SNOWFLAKE.test(channel))) {
    throw new InvalidGuildInput("alertsChannelId");
  }
  if (input.autoApprove !== undefined && typeof input.autoApprove !== "boolean") {
    throw new InvalidGuildInput("autoApprove");
  }
  const alertsChannelId = channel === undefined ? guild.alertsChannelId : (channel as string | null);
  const autoApprove = input.autoApprove === undefined ? guild.autoApprove : (input.autoApprove as boolean);
  if (alertsChannelId === guild.alertsChannelId && autoApprove === guild.autoApprove) return guild;
  return withAudit(
    actor,
    {
      action: "guild.settings",
      guildId: guild.id,
      targetIds: [guild.id],
      change: {
        before: { alertsChannelId: guild.alertsChannelId, autoApprove: guild.autoApprove },
        after: { alertsChannelId, autoApprove },
      },
    },
    (tx) => tx.guild.update({ where: { id: guild.id }, data: { alertsChannelId, autoApprove } }),
  );
}

/**
 * Whether the guild's raiders may sign in to the site (owner, 2026-12-30;
 * Settings' "Raiders on the website"). Officers and up, audited; off by
 * default. The deployment's switch still has to be on too. Turning it off
 * leaves ending sessions to the caller (the site), which knows the
 * allowlist. Answers whether anything changed.
 */
export async function setRaiderSignIn(directory: MemberDirectory, actor: Actor, guildId: string, on: unknown): Promise<{ guild: Guild; changed: boolean }> {
  await authorize(directory, actor, "guild.raiderSignIn", { guildId });
  if (typeof on !== "boolean") throw new InvalidGuildInput("raidersSignIn");
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) throw new AccessDenied("guild.raiderSignIn", "guild-missing");
  if (guild.raidersSignIn === on) return { guild, changed: false };
  const updated = await withAudit(
    actor,
    { action: "guild.raiderSignIn", guildId: guild.id, targetIds: [guild.id], change: { before: { raidersSignIn: guild.raidersSignIn }, after: { raidersSignIn: on } } },
    (tx) => tx.guild.update({ where: { id: guild.id }, data: { raidersSignIn: on } }),
  );
  return { guild: updated, changed: true };
}

/** The setup wizard's steps in order (the site's WIZARD_STEPS); rule guild_setup_step holds the same list. */
export const SETUP_STEPS = ["guild", "roles", "team", "joins", "posts", "nights", "raids", "done"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/**
 * Records that the wizard opened a step (owner, 2026-12-30: setup carries on
 * at the step they left off at). Only ever moves forward; reaching Done ends
 * it (null), and a guild already done, or made before this was kept, stays
 * as it is. Returns the stored step afterwards. A no-op writes nothing.
 */
export async function recordSetupStep(directory: MemberDirectory, actor: Actor, guildId: string, step: unknown): Promise<SetupStep | null> {
  await authorize(directory, actor, "guild.setupProgress", { guildId });
  if (typeof step !== "string" || !(SETUP_STEPS as readonly string[]).includes(step)) throw new InvalidGuildInput("setupStep");
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { setupStep: true } });
  if (!guild) throw new AccessDenied("guild.setupProgress", "guild-missing");
  const now = guild.setupStep as SetupStep | null;
  if (now === null || SETUP_STEPS.indexOf(step as SetupStep) <= SETUP_STEPS.indexOf(now)) return now;
  const next = step === "done" ? null : (step as SetupStep);
  const moved = await withAudit(
    actor,
    { action: "guild.setupStep", guildId, targetIds: [guildId], change: { before: { setupStep: now }, after: { setupStep: next } } },
    // Only from the step read above, so two tabs never move it back.
    async (tx) => (await tx.guild.updateMany({ where: { id: guildId, setupStep: now }, data: { setupStep: next } })).count,
  );
  if (moved === 0) return ((await prisma.guild.findUnique({ where: { id: guildId }, select: { setupStep: true } }))?.setupStep ?? null) as SetupStep | null;
  return next;
}
