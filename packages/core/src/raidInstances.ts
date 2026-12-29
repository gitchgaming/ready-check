// The raid instances a raid can be (piece 4, raid nights). A code is stored on
// TeamRaid and Raid; there's no enum, so adding one needs no migration. Sizes
// are chosen freely from RAID_SIZES (rule raid_size), since Forever runs
// instances at more than one size.

export const RAID_INSTANCES = {
  MC: "Molten Core",
  ONY: "Onyxia's Lair",
  BWL: "Blackwing Lair",
  ZG: "Zul'Gurub",
  AQ20: "Ruins of Ahn'Qiraj",
  AQ40: "Temple of Ahn'Qiraj",
  NAXX: "Naxxramas",
} as const;

export type RaidInstance = keyof typeof RAID_INSTANCES;
export const INSTANCE_CODES = Object.keys(RAID_INSTANCES) as RaidInstance[];

export const RAID_SIZES = [10, 20, 40] as const;
export type RaidSize = (typeof RAID_SIZES)[number];

export const isInstance = (raw: unknown): raw is RaidInstance => typeof raw === "string" && raw in RAID_INSTANCES;
export const isRaidSize = (raw: unknown): raw is RaidSize => typeof raw === "number" && (RAID_SIZES as readonly number[]).includes(raw);

/** "Onyxia's Lair (40)": how both doors name a raid, so the size never reads as part of the name. */
export function raidLabel(raid: { instance: string; size: number }): string {
  const name = isInstance(raid.instance) ? RAID_INSTANCES[raid.instance] : raid.instance;
  return `${name} (${raid.size})`;
}
