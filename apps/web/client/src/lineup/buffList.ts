// The buffs and debuffs the lineup builder counts: the design canvas's
// "Buffs and debuffs the lineup builder counts" board, settled by the owner
// on Dec 29 (every suggested answer stands). Sources: oxm.gg's Forever comp
// tool (the tie breaker), wowtbc.gg's Forever planner, wowraidcomp.com and
// rankedboost.com's raid buffs page; the saved copies are in the project's
// rework/buff-sources folder, whose README lists every row with its Forever
// spell id and source (the Forever buff research, 2027-01-01: Hunter pets,
// Scorpid Sting, caster-only debuffs, camp objects, one Blessing per class per
// Paladin, one curse per Warlock, one Judgement per Paladin). This file is the data: when the game changes
// a buff, change its row here (a test pins every row, so update it too).
//
// Each row says who gives it: a class, or a class and one spec ("spec"
// means only someone playing that spec in the spot). `missing` is whether a
// raid without it shows it as missing; group buffs, one-target items and
// resistances never do. Rows with the same `alike` count as one (they don't
// stack, so one covers the other). Shaman totems name their `element`: each
// Shaman puts down one totem per element, so a second air totem needs a
// second Shaman.

export type WowClass = "DRUID" | "HUNTER" | "MAGE" | "PALADIN" | "PRIEST" | "ROGUE" | "SHAMAN" | "WARLOCK" | "WARRIOR";
export type BuffScope = "raid" | "group" | "boss" | "target" | "resist";
/** `pet`: only that Hunter pet gives it. The sheet doesn't know each Hunter's pet, so the first Hunter counts as the wolf and other pets never count, only name themselves in the hover (the buff research, 2027-01-01). */
export type Giver = { wowClass: WowClass; spec?: readonly string[]; pet?: "Wolf" | "Carrion Bird" | "Tallstrider" };

export interface Buff {
  id: string;
  name: string;
  scope: BuffScope;
  kind: string;
  givers: readonly Giver[];
  /** Shown as missing when nobody brings it (raid-wide buffs and boss debuffs only). */
  missing: boolean;
  /** Rows that don't stack share one key, and count as one. */
  alike?: string;
  /** A Shaman totem's element: one per element per Shaman. */
  element?: "air" | "earth" | "fire" | "water";
  /** What it does in Forever, for the chip's hover. */
  does: string;
  /** A camp object that copies it, weaker: named in the hover only while it's missing, and never counted (the buff research, 2027-01-01). */
  camp?: { name: string; profession: string; value: string };
}

const any = (wowClass: WowClass): Giver => ({ wowClass });
const spec = (wowClass: WowClass, ...specs: string[]): Giver => ({ wowClass, spec: specs });

export const BUFFS: readonly Buff[] = [
  // Raid-wide buffs (15): reach the whole raid; missing ones are listed first.
  { id: "kings", name: "Blessing of Kings", scope: "raid", kind: "Stats", givers: [any("PALADIN")], missing: true, does: "Increases total stats by 10% for 1 hour.", camp: { name: "Fish Bowl", profession: "Fishing", value: "8% instead of 10%" } },
  { id: "fortitude", name: "Power Word: Fortitude", scope: "raid", kind: "Stats", givers: [any("PRIEST")], missing: true, does: "Increases Stamina by 70; Prayer of Fortitude reaches the raid.", camp: { name: "First Aid Kit", profession: "First Aid", value: "56 Stamina instead of 70" } },
  { id: "motw", name: "Mark of the Wild", scope: "raid", kind: "Stats", givers: [any("DRUID")], missing: true, does: "Grants armor, all stats and all resistances; Gift of the Wild reaches the raid.", camp: { name: "Enchanted Lute", profession: "Enchanting", value: "308 armor, 13 stats, 22 resistances instead of 385, 16, 27" } },
  { id: "wisdom", name: "Blessing of Wisdom", scope: "raid", kind: "Casters", givers: [any("PALADIN")], missing: true, does: "Restores mana every 5 seconds for 1 hour.", camp: { name: "Mana Well", profession: "Alchemy", value: "29 mana every 5 seconds instead of 36" } },
  { id: "spirit", name: "Divine Spirit", scope: "raid", kind: "Casters", givers: [any("PRIEST")], missing: true, does: "Increases Spirit by 40; baseline for every Priest.", camp: { name: "Faction Banner", profession: "Tailoring", value: "32 Spirit instead of 40" } },
  { id: "intellect", name: "Arcane Intellect", scope: "raid", kind: "Casters", givers: [any("MAGE")], missing: true, does: "Increases Intellect by 31; Arcane Brilliance reaches the raid.", camp: { name: "Incense Candle", profession: "Herbalism", value: "25 Intellect instead of 31" } },
  { id: "might", name: "Blessing of Might", scope: "raid", kind: "Attack power", givers: [any("PALADIN")], missing: true, does: "Increases melee attack power for 1 hour.", camp: { name: "Lodestone", profession: "Mining", value: "90 attack power instead of 112" } },
  { id: "soe", name: "Strength of Earth Totem", scope: "raid", kind: "Stats", givers: [any("SHAMAN")], missing: true, element: "earth", does: "Increases Strength of party or raid members.", camp: { name: "Sharpening Wheel", profession: "Blacksmithing", value: "34 Strength instead of 42" } },
  { id: "goa", name: "Grace of Air Totem", scope: "raid", kind: "Stats", givers: [any("SHAMAN")], missing: true, element: "air", does: "Increases Agility; stacks with Windfury, but both are air, so it takes two Shamans. A lone Shaman can drop Grace of Air with Flametongue instead of Windfury." },
  { id: "crit-aura", name: "Moonkin Aura / Leader of the Pack", scope: "raid", kind: "Stats", givers: [spec("DRUID", "Balance", "Feral (bear)", "Feral (cat)")], missing: true, does: "Grants 3% critical strike chance; the two auras don't stack.", camp: { name: "Camp Chair", profession: "Skinning", value: "2% crit instead of 3%" } },
  { id: "battle-shout", name: "Battle Shout", scope: "raid", kind: "Attack power", givers: [any("WARRIOR")], missing: true, does: "Increases melee attack power within 20 yards." },
  { id: "trueshot", name: "Trueshot Aura", scope: "raid", kind: "Attack power", givers: [spec("HUNTER", "Marksmanship")], missing: true, does: "Increases ranged attack power within 45 yards." },
  { id: "windfury", name: "Windfury Totem", scope: "raid", kind: "Attack power", givers: [any("SHAMAN")], missing: true, element: "air", alike: "weapon-totem", does: "Each main-hand hit has a 20% chance of an extra attack." },
  { id: "flametongue", name: "Flametongue Totem", scope: "raid", kind: "Attack power", givers: [any("SHAMAN")], missing: true, element: "fire", alike: "weapon-totem", does: "Adds Fire damage to main-hand attacks; doesn't stack with Windfury." },
  { id: "furious-howl", name: "Furious Howl", scope: "raid", kind: "Attack power", givers: [{ wowClass: "HUNTER", pet: "Wolf" }], missing: true, does: "The Hunter's wolf increases melee attack power of party or raid members within 15 yards by 84 for 1 minute." },

  // Group buffs (13; Sanctity Aura is gone in Forever and Aspect of the Pack dazes the group, so both are off): only the giver's group of five, never missing.
  { id: "dark-inspiration", name: "Dark Inspiration", scope: "group", kind: "Stats", givers: [spec("PRIEST", "Shadow")], missing: false, does: "Increases party members' Spirit by 15% for 10 seconds." },
  { id: "devotion", name: "Devotion Aura", scope: "group", kind: "Stats", givers: [any("PALADIN")], missing: false, alike: "paladin-aura", does: "Grants armor to party members; one aura per Paladin." },
  { id: "blood-pact", name: "Blood Pact", scope: "group", kind: "Stats", givers: [any("WARLOCK")], missing: false, does: "Increases party members' Stamina while the Imp is out." },
  { id: "mana-spring", name: "Mana Spring Totem", scope: "group", kind: "Casters", givers: [any("SHAMAN")], missing: false, does: "Restores mana every 2 seconds to party members." },
  { id: "mana-tide", name: "Mana Tide Totem", scope: "group", kind: "Casters", givers: [spec("SHAMAN", "Restoration")], missing: false, does: "Restores mana every 3 seconds for 12 seconds to party members." },
  { id: "tremor", name: "Tremor Totem", scope: "group", kind: "Utility", givers: [any("SHAMAN")], missing: false, does: "Removes Fear, Charm and Sleep from nearby party members." },
  { id: "grounding", name: "Grounding Totem", scope: "group", kind: "Utility", givers: [any("SHAMAN")], missing: false, does: "Redirects one harmful spell to the totem." },
  { id: "stoneskin", name: "Stoneskin / Windwall Totem", scope: "group", kind: "Utility", givers: [any("SHAMAN")], missing: false, does: "Reduces Physical or ranged damage taken by party members." },
  { id: "healing-stream", name: "Healing Stream Totem", scope: "group", kind: "Utility", givers: [any("SHAMAN")], missing: false, does: "Restores health every 2 seconds to party members." },
  { id: "cleansing", name: "Poison / Disease Cleansing Totem", scope: "group", kind: "Utility", givers: [any("SHAMAN")], missing: false, does: "Removes a poison or a disease from nearby party members." },
  { id: "retribution-aura", name: "Retribution Aura", scope: "group", kind: "Utility", givers: [any("PALADIN")], missing: false, alike: "paladin-aura", does: "Deals Holy damage to anything that strikes a party member." },
  { id: "concentration", name: "Concentration Aura", scope: "group", kind: "Utility", givers: [any("PALADIN")], missing: false, alike: "paladin-aura", does: "Gives party members a chance to ignore spell interruption." },
  { id: "vampiric-embrace", name: "Vampiric Embrace", scope: "group", kind: "Utility", givers: [spec("PRIEST", "Shadow")], missing: false, does: "Heals party members for 10% of the Priest's Shadow damage." },

  // Debuffs on the boss (16): one is enough; a second of the same does nothing.
  { id: "sunder", name: "Sunder Armor", scope: "boss", kind: "Armor", givers: [any("WARRIOR")], missing: true, alike: "armor-stacks", does: "Reduces armor by 450 per application, up to 5. Which armor cuts stack is not confirmed by Blizzard." },
  { id: "expose", name: "Expose Armor", scope: "boss", kind: "Armor", givers: [any("ROGUE")], missing: true, alike: "armor-stacks", does: "Reduces armor by 2,250 at 5 combo points; replaces Sunder Armor. Which armor cuts stack is not confirmed by Blizzard." },
  { id: "faerie-fire", name: "Faerie Fire", scope: "boss", kind: "Armor", givers: [any("DRUID")], missing: true, alike: "armor-flat", does: "Reduces armor by 505 for 40 seconds. Which armor cuts stack is not confirmed by Blizzard." },
  { id: "recklessness", name: "Curse of Recklessness", scope: "boss", kind: "Armor", givers: [any("WARLOCK")], missing: true, alike: "armor-flat", does: "Reduces armor by 505; counts once with Faerie Fire. Which armor cuts stack is not confirmed by Blizzard." },
  { id: "dust-cloud", name: "Dust Cloud", scope: "boss", kind: "Armor", givers: [{ wowClass: "HUNTER", pet: "Tallstrider" }], missing: true, alike: "armor-flat", does: "The Hunter's tallstrider reduces armor by 505 for 30 seconds; counts once with Faerie Fire. Which armor cuts stack is not confirmed by Blizzard." },
  { id: "elements", name: "Curse of the Elements", scope: "boss", kind: "Spell damage", givers: [any("WARLOCK")], missing: true, does: "Reduces magic resistances by 75 and raises magic damage taken by 10%." },
  { id: "crusader", name: "Judgement of the Crusader", scope: "boss", kind: "Spell damage", givers: [any("PALADIN")], missing: false, does: "Increases Holy damage taken; mostly helps the Paladins themselves. One Judgement per Paladin." },
  { id: "tongues", name: "Curse of Tongues", scope: "boss", kind: "Spell damage", givers: [any("WARLOCK")], missing: false, does: "Increases the target's casting time by 60%." },
  {
    id: "ap-reduction",
    name: "Attack Power reduction",
    scope: "boss",
    kind: "Their damage",
    givers: [any("WARRIOR"), any("DRUID"), { wowClass: "HUNTER", pet: "Carrion Bird" }, spec("PALADIN", "Retribution")],
    missing: true,
    does: "Reduces the target's melee attack power (Demoralizing Shout or Roar, or a carrion bird's Screech).",
  },
  { id: "thunder-clap", name: "Thunder Clap", scope: "boss", kind: "Their damage", givers: [any("WARRIOR")], missing: false, does: "Slows nearby enemies' attack speed by 20%." },
  { id: "weakness", name: "Curse of Weakness", scope: "boss", kind: "Their damage", givers: [any("WARLOCK")], missing: false, does: "Reduces physical damage dealt by the target." },
  { id: "insect-swarm", name: "Insect Swarm", scope: "boss", kind: "Their damage", givers: [spec("DRUID", "Balance")], missing: false, alike: "hit-reduction", does: "Reduces the target's chance to hit by 2%." },
  { id: "scorpid-sting", name: "Scorpid Sting", scope: "boss", kind: "Their damage", givers: [any("HUNTER")], missing: false, alike: "hit-reduction", does: "Reduces the target's chance to hit by 2% for 20 seconds; counts once with Insect Swarm." },
  { id: "hunters-mark", name: "Hunter's Mark", scope: "boss", kind: "Attack power", givers: [any("HUNTER")], missing: true, does: "Increases ranged attack power against the target." },

  // One-target and fight-specific (8): present when someone brings them, never missing.
  { id: "power-infusion", name: "Power Infusion", scope: "target", kind: "Casters", givers: [spec("PRIEST", "Discipline")], missing: false, does: "Increases one target's spell damage and healing by 20% for 15 seconds." },
  { id: "innervate", name: "Innervate", scope: "target", kind: "Casters", givers: [any("DRUID")], missing: false, does: "Greatly increases one target's mana regeneration for 20 seconds." },
  { id: "fear-ward", name: "Fear Ward", scope: "target", kind: "Utility", givers: [any("PRIEST")], missing: false, does: "Absorbs the next Fear on one target." },
  { id: "amplify", name: "Amplify / Dampen Magic", scope: "target", kind: "Utility", givers: [any("MAGE")], missing: false, does: "Raises or lowers spell damage and healing taken." },
  { id: "thorns", name: "Thorns", scope: "target", kind: "Utility", givers: [any("DRUID")], missing: false, does: "Deals Nature damage to anything that strikes the target." },
  { id: "rebirth", name: "Rebirth", scope: "target", kind: "Utility", givers: [any("DRUID")], missing: false, does: "Brings a dead raid member back to life in combat." },
  { id: "healthstone", name: "Healthstone", scope: "target", kind: "Utility", givers: [any("WARLOCK")], missing: false, does: "A stone that restores health when used; one per player." },
  { id: "summoning", name: "Ritual of Summoning", scope: "target", kind: "Utility", givers: [any("WARLOCK")], missing: false, does: "Summons a raid member to the Warlock, with two helpers." },
  { id: "soulstone", name: "Soulstone", scope: "target", kind: "Utility", givers: [any("WARLOCK")], missing: false, does: "Lets the target resurrect themselves after dying." },
  { id: "jow", name: "Judgement of Wisdom", scope: "boss", kind: "Their damage", givers: [any("PALADIN")], missing: false, does: "Attacks on the target can restore mana to the attacker." },
  { id: "jol", name: "Judgement of Light", scope: "boss", kind: "Their damage", givers: [any("PALADIN")], missing: false, does: "Attacks on the target can heal the attacker." },

  // Resistances (4): only for fights that need them, never missing.
  { id: "fire-res", name: "Fire Resistance", scope: "resist", kind: "Resistance", givers: [any("PALADIN"), any("SHAMAN")], missing: false, does: "Grants 60 Fire resistance (aura or totem)." },
  { id: "frost-res", name: "Frost Resistance", scope: "resist", kind: "Resistance", givers: [any("PALADIN"), any("SHAMAN")], missing: false, does: "Grants 60 Frost resistance (aura or totem)." },
  { id: "shadow-res", name: "Shadow Resistance", scope: "resist", kind: "Resistance", givers: [any("PALADIN"), any("PRIEST")], missing: false, does: "Grants 60 Shadow resistance (aura or Prayer of Shadow Protection)." },
  { id: "nature-res", name: "Nature Resistance", scope: "resist", kind: "Resistance", givers: [any("HUNTER"), any("SHAMAN")], missing: false, does: "Grants 60 Nature resistance (Aspect of the Wild or totem)." },
];

/** One person in a spot, playing a spec. */
export interface Played {
  name: string;
  wowClass: WowClass | null;
  spec: string;
  group: number;
  /** The spot's person, so a pressed buff can blink who brings it. */
  key?: string;
}

// A pet giver never counts from the class alone; Furious Howl counts the first Hunter as the wolf (in raidBuffs).
const gives = (b: Buff, p: Played) => b.givers.some((g) => !g.pet && g.wowClass === p.wowClass && (!g.spec || g.spec.includes(p.spec)));

export interface BuffCount {
  buff: Buff;
  /** Who gives it (first names), most relevant first. */
  from: string[];
  /** The same people's keys, where known. */
  keys: string[];
}

export type Blessing = "kings" | "might" | "wisdom";

/** Specs that fight in melee or tank, for the classes whose Blessings follow who's seated. */
const MELEE_SPECS = new Set(["Feral (bear)", "Feral (cat)", "Enhancement", "Protection", "Retribution"]);
const MELEE_ORDER: readonly Blessing[] = ["might", "kings", "wisdom"];
const CASTER_ORDER: readonly Blessing[] = ["wisdom", "kings", "might"];
/** Classes that use mana, so want Wisdom. */
const MANA: ReadonlySet<WowClass> = new Set(["DRUID", "HUNTER", "MAGE", "PALADIN", "PRIEST", "SHAMAN", "WARLOCK"]);

/** Each class's Blessings, best first (the owner's pick, 2027-01-01: auto-assigned per class, no editing yet). */
function blessingOrder(wowClass: WowClass, people: readonly Played[]): readonly Blessing[] {
  if (wowClass === "WARRIOR" || wowClass === "ROGUE") return MELEE_ORDER;
  if (wowClass === "MAGE" || wowClass === "WARLOCK" || wowClass === "PRIEST") return CASTER_ORDER;
  // In Forever Might is melee attack power only, so Hunters take it last.
  if (wowClass === "HUNTER") return ["kings", "wisdom", "might"];
  const seated = people.filter((p) => p.wowClass === wowClass);
  const melee = seated.filter((p) => MELEE_SPECS.has(p.spec)).length;
  return melee * 2 >= seated.length && melee > 0 ? MELEE_ORDER : CASTER_ORDER;
}

export interface BlessingPlan {
  /** The classes seated, in the game's order. */
  classes: WowClass[];
  /** One row per Paladin: their name and the Greater Blessing they give each class. */
  rows: { name: string; key?: string; byClass: Partial<Record<WowClass, Blessing>> }[];
  /** For each Blessing, the classes that want it and don't get it. */
  short: Record<Blessing, WowClass[]>;
}

/**
 * Greater Blessings go per class, and each player carries one per Paladin: with
 * N Paladins each class seated gets its top N. A Blessing counts as there only
 * when every class that wants it has it: Kings everyone, Might the classes with
 * it in their top two, Wisdom the mana users.
 */
export function blessingPlan(people: readonly Played[]): BlessingPlan {
  const order: WowClass[] = ["WARRIOR", "ROGUE", "HUNTER", "MAGE", "WARLOCK", "PRIEST", "DRUID", "SHAMAN", "PALADIN"];
  const classes = order.filter((c) => people.some((p) => p.wowClass === c));
  const paladins = people.filter((p) => p.wowClass === "PALADIN").slice(0, 3);
  const orders = new Map(classes.map((c) => [c, blessingOrder(c, people)]));
  const rows = paladins.map((p, i) => ({ name: p.name, key: p.key, byClass: Object.fromEntries(classes.map((c) => [c, orders.get(c)![i]!])) as Partial<Record<WowClass, Blessing>> }));
  const wants = (c: WowClass, b: Blessing) => (b === "kings" ? true : b === "might" ? orders.get(c)!.slice(0, 2).includes("might") : MANA.has(c));
  const short = { kings: [], might: [], wisdom: [] } as Record<Blessing, WowClass[]>;
  for (const b of ["kings", "might", "wisdom"] as const)
    for (const c of classes) if (wants(c, b) && !orders.get(c)!.slice(0, paladins.length).includes(b)) short[b].push(c);
  return { classes, rows, short };
}

/** Each Warlock keeps one curse on the boss: Elements first, Recklessness only while no Druid brings Faerie Fire, then Tongues and Weakness. */
function curseShare(people: readonly Played[]): Map<string, Played[]> {
  const locks = people.filter((p) => p.wowClass === "WARLOCK");
  const fire = people.some((p) => p.wowClass === "DRUID");
  const wanted = ["elements", ...(fire ? [] : ["recklessness"]), "tongues", "weakness"];
  return new Map(wanted.map((id, i) => [id, locks.slice(i, i + 1)]));
}

/** Each Paladin keeps one Judgement up: Wisdom, then Light, then the Crusader. */
function judgementShare(people: readonly Played[]): Map<string, Played[]> {
  const paladins = people.filter((p) => p.wowClass === "PALADIN");
  return new Map(["jow", "jol", "crusader"].map((id, i) => [id, paladins.slice(i, i + 1)]));
}

/**
 * Which raid-wide buffs, boss debuffs, one-target items and resistances a
 * raid has, counted from the spec played in each spot. Shaman air totems
 * share out: the first Shaman's air totem is Windfury, a second's is Grace of
 * Air. Alike rows count once: one present covers the others.
 */
export function raidBuffs(people: readonly Played[]): { missing: Buff[]; present: BuffCount[]; blessings: BlessingPlan } {
  const shamans = people.filter((p) => p.wowClass === "SHAMAN");
  const blessings = blessingPlan(people);
  const curses = curseShare(people);
  const judgements = judgementShare(people);
  const present: BuffCount[] = [];
  for (const b of BUFFS.filter((x) => x.scope !== "group")) {
    let by = people.filter((p) => gives(b, p));
    if (b.id === "goa") by = shamans.length >= 2 ? shamans.slice(1) : [];
    if (b.id === "windfury") by = shamans.slice(0, 1);
    if (b.id === "furious-howl") by = people.filter((p) => p.wowClass === "HUNTER").slice(0, 1);
    if (b.id === "kings" || b.id === "might" || b.id === "wisdom") {
      const blessing: Blessing = b.id;
      by = blessings.short[blessing].length ? [] : people.filter((p) => p.wowClass === "PALADIN" && blessings.rows.some((r) => r.key === p.key && r.name === p.name && Object.values(r.byClass).includes(blessing)));
      // A Blessing no class wants (Might with only casters) is there in effect, but nobody gives it: leave it out of both lists.
      if (!by.length && !blessings.short[blessing].length && blessings.rows.length) continue;
    }
    if (curses.has(b.id) || (b.givers.every((g) => g.wowClass === "WARLOCK") && ["elements", "recklessness", "tongues", "weakness"].includes(b.id))) by = curses.get(b.id) ?? [];
    if (judgements.has(b.id)) by = judgements.get(b.id)!;
    if (by.length) present.push({ buff: b, from: by.map((p) => p.name), keys: by.flatMap((p) => (p.key ? [p.key] : [])) });
  }
  const covered = new Set(present.map((c) => c.buff.alike).filter(Boolean));
  // Alike rows replace each other, so a missing pair shows once (the first row, naming the other: the owner).
  const shown = new Set<string>();
  const missing = BUFFS.filter((b) => {
    if (!b.missing || b.scope === "group" || present.some((c) => c.buff.id === b.id) || (b.alike && covered.has(b.alike))) return false;
    if (!b.alike) return true;
    if (shown.has(b.alike)) return false;
    shown.add(b.alike);
    return true;
  }).filter((b) => !(blessings.rows.length && (b.id === "kings" || b.id === "might" || b.id === "wisdom") && !blessings.short[b.id].length));
  return { missing, present, blessings };
}

/** The raid-wide rows that give the same thing as this one and replace it (Sunder Armor and Expose Armor); never group auras. */
export const alternatives = (b: Buff): Buff[] => (b.alike && b.scope !== "group" ? BUFFS.filter((x) => x.alike === b.alike && x.id !== b.id) : []);

/** A group's own buffs (its five spots): each Paladin gives one aura. */
export function groupBuffs(people: readonly Played[]): BuffCount[] {
  const out: BuffCount[] = [];
  let auras = people.filter((p) => p.wowClass === "PALADIN").length;
  for (const b of BUFFS.filter((x) => x.scope === "group")) {
    const by = people.filter((p) => gives(b, p));
    const from = by.map((p) => p.name);
    if (!from.length) continue;
    if (b.alike === "paladin-aura") {
      if (auras === 0) continue;
      auras--;
    }
    out.push({ buff: b, from, keys: by.flatMap((p) => (p.key ? [p.key] : [])) });
  }
  return out;
}

/**
 * Whether someone could bring a buff's effect, playing any of these specs: by
 * class and spec alone, pets and share-outs aside, and alike rows included (the
 * owner: pressing a pill lights everyone who could provide it).
 */
export function canGive(buffId: string, wowClass: string | null, specs: readonly (string | null)[]): boolean {
  const b = BUFFS.find((x) => x.id === buffId);
  if (!b || !wowClass) return false;
  return [b, ...alternatives(b)].some((x) => x.givers.some((g) => g.wowClass === wowClass && (!g.spec || specs.some((s) => !!s && g.spec!.includes(s)))));
}
