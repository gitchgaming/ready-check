// The lineup sheet's changes (client/src/lineup/sheet.ts): placing, swapping,
// once per card, taking out, MS and OS, Fill from, moving cards, the Bench and
// the counts that leave out anyone no longer in.
import { describe, expect, it } from "vitest";
import { canGive } from "../../client/src/lineup/buffList.js";
import type { LineupCard, LineupPerson, LineupRaid, Spot } from "../../client/src/lineup/api.js";
import { alsoIn, bench, counted, keptOutSpots, savedShortName, takeOutSaved, benchOrder, buffsOf, cardFill, clashes, elsewhere, fill, fillOffered, moveCard, nextSubSlot, orderOf, orderedCards, place, roleCounts, sameSheet, setSpec, subsOf, takeOut, type Sheet } from "../../client/src/lineup/sheet.js";

const person = (key: string, over: Partial<LineupPerson> = {}): LineupPerson => ({
  key,
  name: `${key} Vale`,
  wowClass: "WARRIOR",
  type: "RAIDER",
  lead: null,
  role: "DAMAGE",
  spec: "Arms",
  offRole: null,
  offSpec: null,
  state: "IN",
  outAt: null,
  mark: null,
  attendance: { satOut: null, satOutLast: null, noShows: 0, noShowLast: null, calledOut: 0, held: 0 },
  saved: [],
  ...over,
});
const raid = (id: string, instance: string, size: number, name: string): LineupRaid => ({ id, instance, size, subs: instance !== "ONY", name, label: `${name} (${size})`, groups: size / 5 });
const raids = [raid("o", "ONY", 40, "Onyxia's Lair"), raid("h1", "HYJAL", 20, "Hyjal Summit 1"), raid("h2", "HYJAL", 20, "Hyjal Summit 2"), raid("b", "BARROW", 10, "Barrow Deeps")];
const cards: LineupCard[] = [
  { key: "o", instance: "ONY", name: "Onyxia's Lair", short: "Onyxia", raidIds: ["o"] },
  { key: "h1", instance: "HYJAL", name: "Hyjal Summit", short: "Hyjal", raidIds: ["h1", "h2"] },
  { key: "b", instance: "BARROW", name: "Barrow Deeps", short: "Barrow", raidIds: ["b"] },
];
const people = [person("Aldo", { role: "TANK", spec: "Protection", offRole: "DAMAGE", offSpec: "Fury" }), person("Brumm", { role: "HEALER", spec: "Holy", wowClass: "PRIEST" }), person("Cedra"), person("Dorn", { state: "OUT" })];
const ctx = { cards, raids, people };
const empty: Sheet = { spots: [], order: orderOf(cards) };
const at = (raidId: string, group = 1, slot = 1) => ({ raidId, group, slot });
const spot = (key: string, raidId: string, group = 1, slot = 1, spec: Spot["spec"] = "MAIN"): Spot => ({ key, raidId, group, slot, spec });

describe("placing", () => {
  it("places someone, names the change, and plays their MS", () => {
    const c = place(empty, ctx, "Aldo", at("h1"));
    expect(c.sheet.spots).toEqual([spot("Aldo", "h1")]);
    expect(c.label).toBe("Aldo into Hyjal Summit 1, group 1");
  });

  it("moves someone within a card, never twice on one card", () => {
    const one = place(empty, ctx, "Aldo", at("h1")).sheet;
    const c = place(one, ctx, "Aldo", at("h2", 2, 3));
    expect(c.sheet.spots).toEqual([spot("Aldo", "h2", 2, 3)]);
    expect(c.label).toBe("Aldo moved to Hyjal Summit 2, group 2");
    // Another card keeps its own spot.
    expect(place(one, ctx, "Aldo", at("o")).sheet.spots).toHaveLength(2);
  });

  it("swaps two placed people, and sends someone in the way back to the Bench", () => {
    const two = place(place(empty, ctx, "Aldo", at("h1")).sheet, ctx, "Brumm", at("h1", 1, 2)).sheet;
    const swapped = place(two, ctx, "Aldo", at("h1", 1, 2));
    expect(swapped.sheet.spots).toEqual(expect.arrayContaining([spot("Aldo", "h1", 1, 2), spot("Brumm", "h1", 1, 1)]));
    expect(swapped.label).toBe("Aldo and Brumm swapped");
    const benched = place(two, ctx, "Cedra", at("h1", 1, 2));
    expect(benched.sheet.spots).toEqual(expect.arrayContaining([spot("Aldo", "h1"), spot("Cedra", "h1", 1, 2)]));
    expect(benched.label).toBe("Cedra in for Brumm. Brumm is on the bench.");
  });

  it("takes out, and switches MS and OS only to an OS they have", () => {
    const one = place(empty, ctx, "Aldo", at("h1")).sheet;
    expect(takeOut(one, ctx, one.spots[0]!).sheet.spots).toEqual([]);
    const os = setSpec(one, people, one.spots[0]!, "OFF");
    expect(os.sheet.spots[0]!.spec).toBe("OFF");
    expect(os.label).toBe("Aldo plays Fury");
    const b = place(empty, ctx, "Brumm", at("h1")).sheet;
    expect(setSpec(b, people, b.spots[0]!, "OFF").label).toBe("");
  });
});

describe("the card's numbers", () => {
  it("counts only who's in, from the spec they play", () => {
    const s: Sheet = { ...empty, spots: [spot("Aldo", "h1", 1, 1, "OFF"), spot("Brumm", "h1", 1, 2), spot("Dorn", "h1", 1, 3)] };
    expect(roleCounts(s.spots, people)).toEqual({ TANK: 0, HEALER: 1, DAMAGE: 1 });
    expect(cardFill(s, ctx, cards[1]!)).toEqual({ placed: 2, size: 40, bench: 1, off: 1 });
  });

  it("benches who's in and not on the card, by role, with OS players under a role's filter", () => {
    const s: Sheet = { ...empty, spots: [spot("Brumm", "h1")] };
    const all = bench(s, people, cards[1]!, "ALL");
    expect(all.total).toBe(2);
    expect(all.groups.map((g) => [g.role, g.people.map((p) => p.key)])).toEqual([
      ["TANK", ["Aldo"]],
      ["DAMAGE", ["Cedra"]],
    ]);
    const damage = bench(s, people, cards[1]!, "DAMAGE");
    expect(damage.groups.map((g) => [g.os, g.people.map((p) => p.key)])).toEqual([
      [false, ["Cedra"]],
      [true, ["Aldo"]],
    ]);
  });

  it("finds someone twice on one card", () => {
    expect(clashes({ ...empty, spots: [spot("Aldo", "h1"), spot("Aldo", "h2")] }, cards)).toEqual(new Set(["Aldo"]));
    expect(clashes({ ...empty, spots: [spot("Aldo", "h1"), spot("Aldo", "o")] }, cards).size).toBe(0);
    // Twice on Hyjal marks them on Hyjal only, never on Onyxia where they play once.
    const both: Sheet = { ...empty, spots: [spot("Aldo", "h1"), spot("Aldo", "h2"), spot("Aldo", "o")] };
    expect(clashes(both, cards, cards[1]!)).toEqual(new Set(["Aldo"]));
    expect(clashes(both, cards, cards[0]!).size).toBe(0);
    // Each plate says where the other spot is.
    const [a, b] = both.spots;
    expect(alsoIn(both, raids, cards, a!, "Aldo")).toBe(`Also in Hyjal 2, group ${b!.group}`);
    expect(alsoIn(both, raids, cards, b!, "Aldo")).toBe(`Also in Hyjal 1, group ${a!.group}`);
  });

  it("counts a raid's buffs from who plays there", () => {
    const b = buffsOf({ ...empty, spots: [spot("Brumm", "h1")] }, people, raids[1]!);
    expect(b.placed).toBe(1);
    expect(b.present.map((p) => p.buff.id)).toContain("fortitude");
    expect(b.missing.map((m) => m.id)).toContain("kings");
  });
});

describe("the night's order and Fill from", () => {
  it("offers Fill from a 40 onto 20s or a 40, never onto a 10 or from a smaller raid", () => {
    expect(fillOffered(raids, cards[0], cards[1]!)).toBe(true);
    expect(fillOffered(raids, cards[0], cards[2]!)).toBe(false);
    expect(fillOffered(raids, cards[1], cards[2]!)).toBe(false);
    expect(fillOffered(raids, cards[2], cards[1]!)).toBe(false);
    expect(fillOffered(raids, undefined, cards[1]!)).toBe(false);
  });

  it("moves whole cards, and the order sent keeps each card's raids together", () => {
    const c = moveCard(empty, cards, "b", -1);
    expect(orderedCards(cards, c.sheet.order).map((x) => x.key)).toEqual(["o", "b", "h1"]);
    expect(c.sheet.order).toEqual(["o", "b", "h1", "h2"]);
    expect(moveCard(empty, cards, "o", -1).label).toBe("");
  });

  it("fills a 40's groups 1 to 4 into the first 20 and 5 to 8 into the second, for who's still in", () => {
    const s: Sheet = { ...empty, spots: [spot("Aldo", "o", 1, 1), spot("Dorn", "o", 1, 2), spot("Brumm", "o", 5, 1, "MAIN"), spot("Cedra", "o", 8, 5)] };
    const c = fill(s, ctx, cards[0]!, cards[1]!);
    const added = c.sheet.spots.filter((x) => x.raidId !== "o");
    expect(added).toEqual([spot("Aldo", "h1", 1, 1), spot("Brumm", "h2", 1, 1), spot("Cedra", "h2", 4, 1)]);
    expect(c.label).toBe("Hyjal filled from Onyxia");
  });

  it("says when two sheets differ", () => {
    const a: Sheet = { ...empty, spots: [spot("Aldo", "h1")] };
    expect(sameSheet(a, { ...a, spots: [...a.spots] })).toBe(true);
    expect(sameSheet(a, empty)).toBe(false);
    expect(sameSheet(a, { ...a, spots: [spot("Aldo", "h1", 1, 1, "OFF")] })).toBe(false);
  });
});

describe("someone no longer in (QA S5)", () => {
  it("stays in the raid they were saved in: never moved to another, and a swap sends them to the Bench", () => {
    const s: Sheet = { ...empty, spots: [spot("Dorn", "h1"), spot("Cedra", "h2", 2, 1)] };
    expect(place(s, ctx, "Dorn", at("h2", 3)).label).toBe("");
    expect(place(s, ctx, "Dorn", at("h1", 2)).sheet.spots).toContainEqual(spot("Dorn", "h1", 2));
    const swapped = place(s, ctx, "Cedra", at("h1"));
    expect(swapped.sheet.spots).toEqual([spot("Cedra", "h1")]);
  });
});

describe("the Bench's order and the buff highlight (the owner, 2027-01-01)", () => {
  it("sorts each role by rank, then class, then name", () => {
    const list = [
      person("zed", { type: "FREE_LANCER", wowClass: "MAGE" }),
      person("amy", { type: "TRIAL", wowClass: "WARRIOR" }),
      person("bo", { wowClass: "WARRIOR" }),
      person("al", { wowClass: "WARRIOR" }),
      person("cy", { wowClass: "MAGE" }),
      person("lead", { lead: "GUILD_LEADER", wowClass: "WARRIOR" }),
      person("off", { lead: "OFFICER", wowClass: "ROGUE" }),
    ].sort(benchOrder);
    // The guild leader and officers sort among the Raiders (the owner).
    expect(list.map((p) => p.key)).toEqual(["cy", "off", "al", "bo", "lead", "amy", "zed"]);
  });

  it("lights whoever could bring a buff by class and spec, alike rows and pets included", () => {
    expect(canGive("fortitude", "PRIEST", ["Holy"])).toBe(true);
    expect(canGive("fortitude", "MAGE", ["Frost"])).toBe(false);
    expect(canGive("trueshot", "HUNTER", ["Survival"])).toBe(false);
    expect(canGive("trueshot", "HUNTER", ["Survival", "Marksmanship"])).toBe(true);
    // Sunder Armor or Expose Armor: a Rogue lights for Sunder too.
    expect(canGive("sunder", "ROGUE", ["Combat"])).toBe(true);
    expect(canGive("dust-cloud", "HUNTER", ["Beast Mastery"])).toBe(true);
  });
});

describe("subs (owner, 2027-01-01)", () => {
  const sub = (raidId: string, slot = 1) => at(raidId, 0, slot);
  it("adds a sub, who leaves the Bench and never counts", () => {
    const one = place(place(empty, ctx, "Aldo", at("h1")).sheet, ctx, "Brumm", sub("h1"));
    expect(one.label).toBe("Brumm is a sub for Hyjal Summit 1");
    expect(subsOf(one.sheet, "h1").map((s) => s.key)).toEqual(["Brumm"]);
    const card = cards[1]!;
    expect(bench(one.sheet, people, card, "ALL").total).toBe(1); // Cedra: Dorn is out
    expect(roleCounts(one.sheet.spots.filter((s) => s.raidId === "h1"), people)).toEqual({ TANK: 1, HEALER: 0, DAMAGE: 0 });
    expect(cardFill(one.sheet, ctx, card)).toMatchObject({ placed: 1, bench: 1 });
    expect(buffsOf(one.sheet, people, raids[1]!).placed).toBe(1);
  });

  it("swaps a sub in for someone placed, who becomes the sub", () => {
    const s = place(place(empty, ctx, "Aldo", at("h1")).sheet, ctx, "Brumm", sub("h1", 3)).sheet;
    const c = place(s, ctx, "Brumm", at("h1"));
    expect(c.sheet.spots).toEqual(expect.arrayContaining([spot("Brumm", "h1"), spot("Aldo", "h1", 0, 3)]));
    expect(c.label).toBe("Brumm in for Aldo. Aldo is a sub.");
  });

  it("swaps a sub in for someone who called out, who leaves the raid rather than become a sub", () => {
    const s = { ...empty, spots: [spot("Dorn", "h1"), spot("Brumm", "h1", 0, 1)] };
    const c = place(s, ctx, "Brumm", at("h1"));
    expect(c.sheet.spots).toEqual([spot("Brumm", "h1")]);
    expect(subsOf(c.sheet, "h1")).toEqual([]);
    // They called out, so they're not on the Bench: the line says only who went in (UX).
    expect(c.label).toBe("Brumm in for Dorn.");
    expect(place({ ...empty, spots: [spot("Dorn", "h1")] }, ctx, "Cedra", at("h1")).label).toBe("Cedra in for Dorn.");
  });

  it("takes one place per card: a sub for Hyjal 2 who's placed in Hyjal 1 moves there", () => {
    const s = place(empty, ctx, "Aldo", at("h1")).sheet;
    const c = place(s, ctx, "Aldo", sub("h2"));
    expect(c.sheet.spots).toEqual([spot("Aldo", "h2", 0, 1)]);
    expect(c.label).toBe("Aldo moved to Hyjal Summit 2's subs");
    expect(elsewhere(c.sheet, raids, cards, "Aldo", cards[0]!)).toEqual(["Hyjal Summit 2, sub"]);
  });

  it("finds the next free place in the list, up to ten", () => {
    let s = empty;
    expect(nextSubSlot(s, "h1")).toBe(1);
    s = { ...s, spots: Array.from({ length: 10 }, (_, i) => spot(`p${i}`, "h1", 0, i + 1)) };
    expect(nextSubSlot(s, "h1")).toBeUndefined();
    s = { ...s, spots: s.spots.filter((x) => x.slot !== 4) };
    expect(nextSubSlot(s, "h1")).toBe(4);
  });
});

describe("who's already saved (owner, 2027-01-01)", () => {
  const savedTo = (raidId: string, raidName: string) => [{ raidId, raidNightId: "n1", instance: "HYJAL", raidName }];
  it("keeps someone saved to Hyjal 2 out of Hyjal 1, says why, and lets them into Hyjal 2", () => {
    const people = [person("Aldo", { saved: savedTo("h2", "Hyjal Summit 2") }), person("Brumm")];
    const c = place(empty, { ...ctx, people }, "Aldo", at("h1"));
    expect(c.sheet).toBe(empty);
    expect(c.label).toBe("");
    expect(c.blocked).toBe("Aldo is saved to Hyjal Summit 2 this lockout, so they can't join this one. If that's wrong, fix Who was in on that raid's result.");
    expect(place(empty, { ...ctx, people }, "Aldo", at("h2")).sheet.spots).toHaveLength(1);
    // A swap that would send them into Hyjal 1 is refused too.
    const two = { ...empty, spots: [spot("Aldo", "h2"), spot("Brumm", "h1")] };
    expect(place(two, { ...ctx, people }, "Brumm", at("h2")).blocked).toContain("Aldo is saved to Hyjal Summit 2");
  });

  it("folds someone saved to another copy of every raid on a card at the bottom of its Bench", () => {
    const people = [person("Aldo", { saved: savedTo("x", "Hyjal Summit 3 · Alt Raid") }), person("Brumm", { saved: savedTo("h2", "Hyjal Summit 2") }), person("Cedra")];
    const list = bench(empty, people, cards[1]!, "ALL");
    expect(list.saved.map((p) => p.key)).toEqual(["Aldo"]);
    expect(list.total).toBe(2);
    // Onyxia is another raid's lockout: nobody is kept out of it.
    expect(bench(empty, people, cards[0]!, "ALL").saved).toEqual([]);
  });

  it("doesn't count someone placed before their save came in, and Take out takes them out", () => {
    const people = [person("Aldo", { role: "TANK", saved: savedTo("h2", "Hyjal Summit 2") }), person("Brumm", { role: "HEALER" })];
    const s: Sheet = { ...empty, spots: [spot("Aldo", "h1"), spot("Brumm", "h1", 1, 2)] };
    expect(roleCounts(s.spots, people, raids)).toEqual({ TANK: 0, HEALER: 1, DAMAGE: 0 });
    // A sub saved elsewhere blocks Lock in too, so Take out takes them as well.
    const withSub: Sheet = { ...s, spots: [...s.spots, spot("Aldo", "h1", 0, 1)] };
    expect(keptOutSpots(withSub, people, raids[1]!)).toHaveLength(2);
    expect(cardFill(s, { raids, people }, cards[1]!).placed).toBe(1);
    expect(buffsOf(s, people, raids[1]!).placed).toBe(1);
    expect(counted(people, spot("Aldo", "h2"), raids)?.key).toBe("Aldo");
    expect(keptOutSpots(s, people, raids[1]!)).toEqual([spot("Aldo", "h1")]);
    const out = takeOutSaved(s, people, raids[1]!);
    expect(out.sheet.spots).toEqual([spot("Brumm", "h1", 1, 2)]);
    expect(out.label).toBe("1 person saved elsewhere out of Hyjal Summit 1");
  });

  it("Fill skips someone saved to another copy", () => {
    const people = [person("Aldo", { saved: savedTo("h2", "Hyjal Summit 2") }), person("Brumm")];
    const s: Sheet = { ...empty, spots: [spot("Aldo", "o"), spot("Brumm", "o", 1, 2)] };
    const filled = fill(s, { raids, people }, cards[0]!, cards[1]!);
    expect(filled.sheet.spots.filter((x) => x.raidId === "h1").map((x) => x.key)).toEqual(["Brumm"]);
    expect(filled.label).toBe("Hyjal filled from Onyxia. 1 person saved to another copy left out");
  });

  it("names a saved raid short for a plate", () => {
    expect(savedShortName(savedTo("h2", "Hyjal Summit 2")[0]!, cards)).toBe("Hyjal 2");
    expect(savedShortName(savedTo("x", "Hyjal Summit 3 · Alt Raid")[0]!, cards)).toBe("Hyjal 3");
  });
});
