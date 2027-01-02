// The raids a team can add (piece 4, raid nights): WoW Forever's, each at its
// one size (Forever's raids have fixed sizes, no flex). A code is stored on
// TeamRaid and Raid; there's no enum, so adding one needs no migration.
// Sources, checked 2026-12-29: the first tier opened on 9 December 2026 with
// Barrow Deeps (10), Hyjal Summit (20) and Onyxia's Lair (40); the next raids
// (a 10 and a 20, spring 2027) aren't named yet. Add them here when they are.
// Boss counts, checked 2026-12-30: Onyxia's Lair 1; Hyjal Summit 13 (Blizzard's
// raid overview, worldofwarcraft.blizzard.com/news/24303009); Barrow Deeps 8
// (Warcraft Wiki and RankedBoost; from beta data, so names may still change).

export const RAID_INSTANCES = {
  BARROW: { name: "Barrow Deeps", short: "Barrow", size: 10, bosses: 8 },
  HYJAL: { name: "Hyjal Summit", short: "Hyjal", size: 20, bosses: 13 },
  ONY: { name: "Onyxia's Lair", short: "Onyxia", size: 40, bosses: 1 },
} as const;

/**
 * Codes from before the list followed WoW Forever (Vanilla's raids). They're
 * never offered and can't be added, but raids stored with them keep their
 * names, so nothing already planned breaks.
 */
export const RETIRED_INSTANCES: Record<string, string> = {
  MC: "Molten Core",
  BWL: "Blackwing Lair",
  ZG: "Zul'Gurub",
  AQ20: "Ruins of Ahn'Qiraj",
  AQ40: "Temple of Ahn'Qiraj",
  NAXX: "Naxxramas",
};

export type RaidInstance = keyof typeof RAID_INSTANCES;
export const INSTANCE_CODES = Object.keys(RAID_INSTANCES) as RaidInstance[];

/** Every size a raid can be stored at (rule raid_size); each instance has one of them. */
export const RAID_SIZES = [10, 20, 40] as const;
export type RaidSize = (typeof RAID_SIZES)[number];

export const isInstance = (raw: unknown): raw is RaidInstance => typeof raw === "string" && Object.hasOwn(RAID_INSTANCES, raw);
export const isRaidSize = (raw: unknown): raw is RaidSize => typeof raw === "number" && (RAID_SIZES as readonly number[]).includes(raw);
/** The one size an instance runs at. */
export const instanceSize = (instance: RaidInstance): RaidSize => RAID_INSTANCES[instance].size;

/** An instance code's name, retired codes included. */
export const instanceName = (instance: string) => (isInstance(instance) ? RAID_INSTANCES[instance].name : (RETIRED_INSTANCES[instance] ?? instance));
/** The short name the lineup sheet uses on tabs and buttons ("Take out of Hyjal"): a retired raid's full name. */
export const instanceShort = (instance: string) => (isInstance(instance) ? RAID_INSTANCES[instance].short : instanceName(instance));

/**
 * "Onyxia's Lair (40)": how both doors name a raid, so the size never reads as
 * part of the name. With a title, "Main group: Barrow Deeps (10)"; `number`
 * tells a lockout's untitled raids of one kind apart ("Barrow Deeps 2 (10)").
 */
export function raidLabel(raid: { instance: string; size: number; title?: string | null }, number?: number): string {
  const name = instanceName(raid.instance);
  if (raid.title) return `${raid.title}: ${name} (${raid.size})`;
  return `${name}${number ? ` ${number}` : ""} (${raid.size})`;
}

/** A Mandatory night needs the whole roster, whatever its raids (owner, 2026-12-31). */
export const FULL_RAID = 40;

/** How many bosses a raid has; null for a retired one, which can't have a result. */
export const bossTotal = (instance: string): number | null => (isInstance(instance) ? RAID_INSTANCES[instance].bosses : null);

/** A night's raids: biggest first, then by instance code and number, then as added, so both doors list them the same way. */
export const RAID_ORDER = [
  { size: "desc" as const },
  { instance: "asc" as const },
  { number: { sort: "asc" as const, nulls: "last" as const } },
  { weekly: { createdAt: "asc" as const } },
  { createdAt: "asc" as const },
  { id: "asc" as const },
];

/**
 * Raids with the name both doors show: its title, or the raid's own name with
 * its number when the lockout holds more than one untitled raid of that kind
 * ("Barrow Deeps 1", "Barrow Deeps 2"). The number is the raid's own
 * (Raid.number, set by raidNumbers.ts), so it keeps it when it moves.
 */
export function raidNames<R extends { instance: string; size: number; title: string | null; number: number | null }>(raids: readonly R[]): { raid: R; name: string; label: string }[] {
  return raids.map((raid) => {
    const n = raid.title ? undefined : (raid.number ?? undefined);
    const name = raid.title ?? `${instanceName(raid.instance)}${n ? ` ${n}` : ""}`;
    return { raid, name, label: raidLabel(raid, n) };
  });
}

/** A night's raids as one line: "Barrow Deeps 1 (10) · Barrow Deeps 2 (10)". */
export const raidsLine = (raids: readonly { instance: string; size: number; title: string | null; number: number | null }[], join = " · ") =>
  raidNames(raids).map((r) => r.label).join(join);
