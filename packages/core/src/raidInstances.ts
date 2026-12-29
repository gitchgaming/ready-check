// The raids a team can add (piece 4, raid nights): WoW Forever's, each at its
// one size (Forever's raids have fixed sizes, no flex). A code is stored on
// TeamRaid and Raid; there's no enum, so adding one needs no migration.
// Sources, checked 2026-12-29: the first tier opened on 9 December 2026 with
// Barrow Deeps (10), Hyjal Summit (20) and Onyxia's Lair (40); the next raids
// (a 10 and a 20, spring 2027) aren't named yet. Add them here when they are.

export const RAID_INSTANCES = {
  BARROW: { name: "Barrow Deeps", size: 10 },
  HYJAL: { name: "Hyjal Summit", size: 20 },
  ONY: { name: "Onyxia's Lair", size: 40 },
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

/** "Onyxia's Lair (40)": how both doors name a raid, so the size never reads as part of the name. */
export function raidLabel(raid: { instance: string; size: number }): string {
  const name = isInstance(raid.instance) ? RAID_INSTANCES[raid.instance].name : (RETIRED_INSTANCES[raid.instance] ?? raid.instance);
  return `${name} (${raid.size})`;
}
