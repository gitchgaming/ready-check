import type { Commitment, TeamMemberType, WowClass } from "./generated/prisma/client.js";

/**
 * E5's realistic test pool: one fixed plan, data only, used by `/ghosts seed`
 * on staging (as ghosts) and by the browser tests' world (as ordinary
 * people). The same every time, so tests, screenshots and staging show the
 * same guild. seed.ts builds it; this file only describes it.
 */

export const SEED_TEAMS = ["Main Raid", "Alt Raid"] as const;
export type SeedTeam = (typeof SEED_TEAMS)[number];

export interface SeedCharacter {
  firstName: string;
  lastName: string;
  wowClass: WowClass;
  main: string;
  off?: string;
}

export interface SeedPlace {
  team: SeedTeam;
  type: TeamMemberType;
  /** When they were placed, in days before the run (fractions allowed). */
  placedDaysAgo: number;
  /** Indexes into the person's characters: those on this roster, and its main. */
  characters: number[];
  main: number;
  /** A Trial whose review date was cleared. */
  noReviewDate?: boolean;
  /** A place an officer ended, with a reason. */
  ended?: { daysAgo: number; reason: string };
}

export type SeedStatus = "APPROVED" | "PENDING" | "WITHDRAWN" | "DECLINED";

export interface SeedPerson {
  /** seed:01 to seed:62: who they are, run after run. */
  key: string;
  displayName: string;
  status: SeedStatus;
  commitment: Commitment;
  /** When they asked (pending people ask at the run, in plan order). */
  askedDaysAgo: number;
  /** When it was decided (or withdrawn): a day after asking, or 2 days ago for the decline. */
  decidedDaysAgo?: number;
  note?: string;
  characters: SeedCharacter[];
  places: SeedPlace[];
  /** Browser tests only: in the guild's records but no longer in the Discord server. */
  leftDiscord?: boolean;
}

const ch = (firstName: string, lastName: string, wowClass: WowClass, main: string, off?: string): SeedCharacter => ({
  firstName,
  lastName,
  wowClass,
  main,
  ...(off ? { off } : {}),
});

// Every roster main in the plan, by group, so the counts are easy to read.
// Tank and healer mains come first; two of them play off-role (a Druid main
// tank with Restoration, a Paladin healer with Protection), for the pool's
// "healers who can tank" filter.
const MAIN_TANKS: SeedCharacter[] = [
  ch("Brakka", "Ironhelm", "WARRIOR", "Protection", "Fury"),
  ch("Thalorindale", "Oakshield", "WARRIOR", "Protection"),
  ch("Grumbark", "Mossmane", "DRUID", "Feral (bear)", "Restoration"),
  ch("Aldric", "Dawnward", "PALADIN", "Protection", "Holy"),
  ch("Hroth", "Stonefist", "WARRIOR", "Protection", "Arms"),
  ch("Ursoth", "Barkhide", "DRUID", "Feral (bear)", "Feral (cat)"),
];
const MAIN_HEALERS: SeedCharacter[] = [
  ch("Selene", "Brightvale", "PRIEST", "Holy", "Discipline"),
  ch("Mirabel", "Lightsong", "PRIEST", "Discipline"),
  ch("Odelia", "Sunfall", "PRIEST", "Holy", "Shadow"),
  ch("Cassian", "Shieldheart", "PALADIN", "Holy", "Protection"),
  ch("Liora", "Dawnbringer", "PALADIN", "Holy", "Retribution"),
  ch("Fenna", "Willowbough", "DRUID", "Restoration", "Balance"),
  ch("Tamsin", "Greenbrook", "DRUID", "Restoration"),
  ch("Rokhan", "Tidecaller", "SHAMAN", "Restoration", "Elemental"),
  ch("Zuli", "Rainsong", "SHAMAN", "Restoration", "Enhancement"),
  ch("Lúthien", "Mördöttir", "PRIEST", "Holy"),
];
const MAIN_DAMAGE: SeedCharacter[] = [
  ch("Mwwyndomwrah", "Wolfsbrwmmer", "MAGE", "Frost"),
  ch("Ignis", "Emberfall", "MAGE", "Fire"),
  ch("Aurelia", "Starweaver", "MAGE", "Arcane"),
  ch("Morvane", "Duskwhisper", "WARLOCK", "Affliction"),
  ch("Krezzik", "Shadowhammer", "WARLOCK", "Destruction"),
  ch("Velka", "Grimsoul", "WARLOCK", "Demonology"),
  ch("Sly", "Quickstep", "ROGUE", "Combat"),
  ch("Vex", "Nightblade", "ROGUE", "Assassination"),
  ch("Eldra", "Sunfall", "ROGUE", "Subtlety"),
  ch("Éldra", "Sunfall", "HUNTER", "Marksmanship"),
  ch("Rook", "Wildstride", "HUNTER", "Beast Mastery"),
  ch("Tarn", "Trailfinder", "HUNTER", "Survival"),
  ch("Gorrum", "Axebreaker", "WARRIOR", "Fury", "Protection"),
  ch("Bjorna", "Frostmane", "WARRIOR", "Arms"),
  ch("Kaelen", "Stormfury", "SHAMAN", "Enhancement", "Restoration"),
  ch("Nerys", "Thunderveil", "SHAMAN", "Elemental"),
  ch("Corvin", "Voidgaze", "PRIEST", "Shadow", "Holy"),
  ch("Isolde", "Moonglade", "DRUID", "Balance", "Restoration"),
];

// Alts, given out in order to those planned to have them.
const ALTS: SeedCharacter[] = [
  ch("Healbot", "Brightvale", "PRIEST", "Holy"),
  ch("Stabby", "Ironhelm", "ROGUE", "Combat"),
  ch("Frostbolt", "Emberfall", "MAGE", "Frost"),
  ch("Petpal", "Mossmane", "HUNTER", "Beast Mastery"),
  ch("Bubbles", "Dawnward", "PALADIN", "Holy"),
  ch("Totemic", "Rainsong", "SHAMAN", "Elemental"),
  ch("Doomlock", "Grimsoul", "WARLOCK", "Destruction"),
  ch("Treehug", "Greenbrook", "DRUID", "Restoration"),
  ch("Smashy", "Axebreaker", "WARRIOR", "Protection"),
  ch("Shieldy", "Shieldheart", "WARRIOR", "Protection"),
  ch("Sneaky", "Shieldheart", "ROGUE", "Subtlety"),
];
// The one who has 7 alts (8 characters, the cap is 10): one of every other class.
const MANY_ALTS: SeedCharacter[] = [
  ch("Altoholic", "Druid", "DRUID", "Balance"),
  ch("Altoholic", "Hunter", "HUNTER", "Marksmanship"),
  ch("Altoholic", "Mage", "MAGE", "Fire"),
  ch("Altoholic", "Paladin", "PALADIN", "Retribution"),
  ch("Altoholic", "Priest", "PRIEST", "Shadow"),
  ch("Altoholic", "Rogue", "ROGUE", "Subtlety"),
  ch("Altoholic", "Shaman", "SHAMAN", "Enhancement"),
];

const OTHERS = {
  // Main Raid Trials.
  trials: [
    ch("Pell", "Newcomer", "PALADIN", "Retribution", "Holy"),
    ch("Wren", "Fairwind", "HUNTER", "Marksmanship"),
    ch("Dagny", "Coldwater", "WARRIOR", "Fury"),
    ch("Ossian", "Glimmer", "MAGE", "Frost"),
    ch("Yara", "Thornbloom", "DRUID", "Restoration", "Feral (bear)"),
  ],
  // Main Raid Freelancers, also Raiders on Alt Raid.
  freelancers: [
    ch("Garrick", "Fillmore", "ROGUE", "Combat"),
    ch("Hesper", "Halfmoon", "PRIEST", "Discipline", "Holy"),
    ch("Torvald", "Sometimes", "SHAMAN", "Restoration", "Elemental"),
  ],
  // Alt Raid only.
  altRaiders: [
    ch("Ansel", "Brightforge", "WARRIOR", "Protection", "Fury"),
    ch("Briar", "Nettlefoot", "DRUID", "Restoration"),
    ch("Cyrus", "Ashgrove", "MAGE", "Arcane"),
    ch("Delphine", "Silverleaf", "HUNTER", "Beast Mastery"),
  ],
  altTrial: [ch("Emrys", "Latecomer", "WARLOCK", "Affliction")],
  altFreelancers: [
    ch("Fiora", "Driftwood", "ROGUE", "Assassination"),
    ch("Gideon", "Wayfarer", "PALADIN", "Holy", "Protection"),
    ch("Halvard", "Roamer", "WARRIOR", "Arms"),
  ],
  noTeam: [
    ch("Ingrid", "Benchwarmer", "PRIEST", "Holy"),
    ch("Jarek", "Standby", "HUNTER", "Survival"),
    ch("Kestrel", "Offline", "MAGE", "Fire"),
    ch("Lysander", "Former", "WARLOCK", "Demonology"),
  ],
  pending: [
    ch("Maelis", "Hopeful", "DRUID", "Feral (bear)", "Restoration"),
    ch("Niall", "Eager", "WARRIOR", "Protection"),
    ch("Orla", "Brightside", "PRIEST", "Holy", "Discipline"),
    ch("Pip", "Smallfoot", "ROGUE", "Combat"),
    ch("Quillon", "Drifter", "MAGE", "Frost"),
    ch("Rhea", "Passerby", "HUNTER", "Marksmanship"),
  ],
  withdrawn: [ch("Soren", "Secondguess", "SHAMAN", "Elemental")],
  declined: [ch("Tobias", "Notyet", "WARLOCK", "Destruction")],
};

/** The full 300-character note, over 7 lines, that the officers' post cuts at 5. */
export const LONG_NOTE = [
  "Hello officers! A bit about me.",
  "I raided as a main tank for two tiers.",
  "I can play feral or restoration.",
  "Free Tuesdays, Thursdays and most Sundays.",
  "Consumables farmed, attunements done.",
  "A friend in your guild told me you are great.",
  "Thanks for reading! I hope to see you in a raid soon. Cheers, Maelis.",
].join("\n");

const FRIENDLY_NOTE = "Found you through a friend.\nI can make most raid nights.";
const SHORT_NOTE = "Returning player, still gearing up.";

/** A display name of 32 characters, the longest Discord allows. */
export const LONG_DISPLAY_NAME = "Captain Bartholomew of the Gates";

const pad = (n: number) => String(n).padStart(2, "0");

function build(): SeedPerson[] {
  const people: SeedPerson[] = [];
  let altIndex = 0;
  const nextAlts = (n: number) => {
    const alts = ALTS.slice(altIndex, altIndex + n);
    altIndex += n;
    return alts;
  };
  const add = (p: Omit<SeedPerson, "key" | "displayName" | "askedDaysAgo" | "decidedDaysAgo"> & Partial<SeedPerson>) => {
    const i = people.length;
    // Asked 50 to 60 days ago, before any planned placement (45 days at most).
    const askedDaysAgo = p.askedDaysAgo ?? 50 + (i % 11);
    people.push({
      key: `seed:${pad(i + 1)}`,
      displayName: p.displayName ?? p.characters[0].firstName,
      askedDaysAgo,
      ...(p.status === "APPROVED" ? { decidedDaysAgo: askedDaysAgo - 1 } : {}),
      ...p,
    } as SeedPerson);
  };
  const all = (n: number) => Array.from({ length: n }, (_, i) => i);

  // Main Raid's 34 Raiders, each placed 45 days ago. Alts: the first six
  // have one, the next two have two, one has seven, and one has an alt
  // that isn't on the roster.
  const raiderMains = [...MAIN_TANKS, ...MAIN_HEALERS, ...MAIN_DAMAGE];
  raiderMains.forEach((main, i) => {
    let alts: SeedCharacter[] = [];
    if (i < 6) alts = nextAlts(1);
    else if (i < 8) alts = nextAlts(2);
    else if (i === 8) alts = MANY_ALTS;
    else if (i === 9) alts = nextAlts(1);
    if (alts.length === 0 && i <= 9) throw new Error("The seed plan ran out of alts.");
    const characters = [main, ...alts];
    const rostered = i === 9 ? [0] : all(characters.length);
    const places: SeedPlace[] = [{ team: "Main Raid", type: "RAIDER", placedDaysAgo: 45, characters: rostered, main: 0 }];
    // One also raids on Alt Raid with their alt as main there (seed 01),
    // and one is a Freelancer there (seed 02).
    if (i === 0) places.push({ team: "Alt Raid", type: "RAIDER", placedDaysAgo: 30, characters: [0, 1], main: 1 });
    if (i === 1) places.push({ team: "Alt Raid", type: "FREE_LANCER", placedDaysAgo: 20, characters: [0], main: 0 });
    add({
      status: "APPROVED",
      commitment: "EVERY_RAID",
      characters,
      places,
      ...(i === 10 ? { displayName: LONG_DISPLAY_NAME } : {}),
    });
  });

  // Main Raid's 5 Trials: review due 12 and 3 days ago, later today
  // (placed 3 hours short of 28 days ago), week 1, and one with no date.
  const trialTimes = [40, 31, 28 - 3 / 24, 3, 10];
  OTHERS.trials.forEach((main, i) =>
    add({
      status: "APPROVED",
      commitment: "EVERY_RAID",
      characters: [main],
      places: [{ team: "Main Raid", type: "TRIAL", placedDaysAgo: trialTimes[i], characters: [0], main: 0, ...(i === 4 ? { noReviewDate: true } : {}) }],
    }),
  );

  // Main Raid's 3 Freelancers, all Raiders on Alt Raid too.
  for (const main of OTHERS.freelancers) {
    add({
      status: "APPROVED",
      commitment: "WHEN_FREE",
      characters: [main],
      places: [
        { team: "Main Raid", type: "FREE_LANCER", placedDaysAgo: 25, characters: [0], main: 0 },
        { team: "Alt Raid", type: "RAIDER", placedDaysAgo: 25, characters: [0], main: 0 },
      ],
    });
  }

  // Alt Raid only: 4 Raiders, 1 Trial due 5 days ago, 3 Freelancers.
  for (const main of OTHERS.altRaiders) {
    add({ status: "APPROVED", commitment: "EVERY_RAID", characters: [main], places: [{ team: "Alt Raid", type: "RAIDER", placedDaysAgo: 35, characters: [0], main: 0 }] });
  }
  for (const main of OTHERS.altTrial) {
    add({ status: "APPROVED", commitment: "EVERY_RAID", characters: [main], places: [{ team: "Alt Raid", type: "TRIAL", placedDaysAgo: 33, characters: [0], main: 0 }] });
  }
  for (const main of OTHERS.altFreelancers) {
    add({ status: "APPROVED", commitment: "WHEN_FREE", characters: [main], places: [{ team: "Alt Raid", type: "FREE_LANCER", placedDaysAgo: 15, characters: [0], main: 0 }] });
  }

  // 4 approved with no team: one had a Main Raid place an officer ended,
  // and one has since left the Discord server (browser tests only).
  OTHERS.noTeam.forEach((main, i) =>
    add({
      status: "APPROVED",
      commitment: i % 2 ? "WHEN_FREE" : "EVERY_RAID",
      characters: [main],
      places:
        i === 3
          ? [{ team: "Main Raid", type: "RAIDER", placedDaysAgo: 30, characters: [0], main: 0, ended: { daysAgo: 6, reason: "Moved to another guild's raid times." } }]
          : [],
      ...(i === 2 ? { leftDiscord: true } : {}),
    }),
  );

  // 6 pending, asked at the run in this order: 4 as Raider, 2 as
  // Freelancer, 3 with a note (one the full 300 characters), and one with
  // two characters.
  OTHERS.pending.forEach((main, i) =>
    add({
      status: "PENDING",
      commitment: i < 4 ? "EVERY_RAID" : "WHEN_FREE",
      askedDaysAgo: 0,
      characters: i === 1 ? [main, ch("Niallette", "Eager", "PRIEST", "Shadow")] : [main],
      places: [],
      ...(i === 0 ? { note: LONG_NOTE } : i === 2 ? { note: FRIENDLY_NOTE } : i === 4 ? { note: SHORT_NOTE } : {}),
    }),
  );

  add({ status: "WITHDRAWN", commitment: "EVERY_RAID", askedDaysAgo: 12, decidedDaysAgo: 11, characters: OTHERS.withdrawn, places: [] });
  add({ status: "DECLINED", commitment: "EVERY_RAID", askedDaysAgo: 3, decidedDaysAgo: 2, characters: OTHERS.declined, places: [] });
  return people;
}

/** The 62 planned people, in the order a run makes them. */
export const SEED_PLAN: readonly SeedPerson[] = build();
