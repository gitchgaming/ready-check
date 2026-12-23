import type { SpecRole, WowClass } from "./generated/prisma/client.js";

// Every class's talent specs and the raid role each fills, as Classic has
// them. CharacterSpec.spec holds one of these names; a character's main spec
// and its off-spec (Dual Spec) both come from its class's list. Feral druids
// tank or deal damage, so Feral appears once per role.

export interface SpecInfo {
  spec: string;
  role: SpecRole;
}

export const SPECS: Record<WowClass, readonly SpecInfo[]> = {
  DRUID: [
    { spec: "Balance", role: "DAMAGE" },
    { spec: "Feral (bear)", role: "TANK" },
    { spec: "Feral (cat)", role: "DAMAGE" },
    { spec: "Restoration", role: "HEALER" },
  ],
  HUNTER: [
    { spec: "Beast Mastery", role: "DAMAGE" },
    { spec: "Marksmanship", role: "DAMAGE" },
    { spec: "Survival", role: "DAMAGE" },
  ],
  MAGE: [
    { spec: "Arcane", role: "DAMAGE" },
    { spec: "Fire", role: "DAMAGE" },
    { spec: "Frost", role: "DAMAGE" },
  ],
  PALADIN: [
    { spec: "Holy", role: "HEALER" },
    { spec: "Protection", role: "TANK" },
    { spec: "Retribution", role: "DAMAGE" },
  ],
  PRIEST: [
    { spec: "Discipline", role: "HEALER" },
    { spec: "Holy", role: "HEALER" },
    { spec: "Shadow", role: "DAMAGE" },
  ],
  ROGUE: [
    { spec: "Assassination", role: "DAMAGE" },
    { spec: "Combat", role: "DAMAGE" },
    { spec: "Subtlety", role: "DAMAGE" },
  ],
  SHAMAN: [
    { spec: "Elemental", role: "DAMAGE" },
    { spec: "Enhancement", role: "DAMAGE" },
    { spec: "Restoration", role: "HEALER" },
  ],
  WARLOCK: [
    { spec: "Affliction", role: "DAMAGE" },
    { spec: "Demonology", role: "DAMAGE" },
    { spec: "Destruction", role: "DAMAGE" },
  ],
  WARRIOR: [
    { spec: "Arms", role: "DAMAGE" },
    { spec: "Fury", role: "DAMAGE" },
    { spec: "Protection", role: "TANK" },
  ],
};

/** The spec's info for a class, or undefined if the class has no such spec. */
export function specInfo(wowClass: WowClass, spec: string): SpecInfo | undefined {
  return SPECS[wowClass].find((s) => s.spec === spec);
}
