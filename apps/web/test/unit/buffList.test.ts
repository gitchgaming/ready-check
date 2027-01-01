// The lineup builder's buff list (the canvas's settled board): every row
// pinned, every giver a real class and spec, and the counting rules.
import { describe, expect, it } from "vitest";
import { SPECS } from "@ready-check/core/specs.js";
import { BUFFS, blessingPlan, groupBuffs, raidBuffs, type Played } from "../../client/src/lineup/buffList.js";
import { buffTitle } from "../../client/src/lineup/buffWords.js";

const ids = (scope: string) => BUFFS.filter((b) => b.scope === scope).map((b) => b.id);
const p = (name: string, wowClass: Played["wowClass"], spec: string, group = 1): Played => ({ name, wowClass, spec, group });

describe("the buff list", () => {
  it("has the board's rows, by section", () => {
    expect(ids("raid")).toEqual(["kings", "fortitude", "motw", "wisdom", "spirit", "intellect", "might", "soe", "goa", "crit-aura", "battle-shout", "trueshot", "windfury", "flametongue", "furious-howl"]);
    // 15 on the board, less Sanctity Aura (gone in Forever) and Aspect of the Pack (it dazes the group).
    expect(ids("group")).toHaveLength(13);
    // 16 on the board; the Forever buff research (2027-01-01) adds Dust Cloud and Scorpid Sting, moves both Judgements here
    // and drops the four caster-only debuffs.
    expect(ids("boss")).toHaveLength(16);
    // 8 on the board, less the Judgements, plus Rebirth, Healthstone and Ritual of Summoning.
    expect(ids("target")).toHaveLength(9);
    expect(ids("resist")).toHaveLength(4);
    expect(new Set(BUFFS.map((b) => b.id)).size).toBe(BUFFS.length);
  });

  it("names only real classes and specs", () => {
    for (const b of BUFFS)
      for (const g of b.givers) {
        expect(SPECS[g.wowClass], b.id).toBeDefined();
        for (const s of g.spec ?? []) expect(SPECS[g.wowClass].map((x) => x.spec), `${b.id}: ${s}`).toContain(s);
      }
  });

  it("never shows group buffs, one-target items or resistances as missing (settled 10)", () => {
    for (const b of BUFFS.filter((x) => ["group", "target", "resist"].includes(x.scope))) expect(b.missing, b.id).toBe(false);
    for (const id of ["tongues", "thunder-clap", "weakness", "insect-swarm", "scorpid-sting"]) expect(BUFFS.find((b) => b.id === id)!.missing).toBe(false);
  });

  it("in Forever the casters' own debuffs help only their caster, so they're off the list (the buff research)", () => {
    for (const id of ["shadow-weaving", "improved-scorch", "winters-chill", "improved-shadow-bolt"]) expect(BUFFS.find((b) => b.id === id), id).toBeUndefined();
  });

  it("counts Hunter pets only as the first Hunter's wolf: a tallstrider or carrion bird is never assumed", () => {
    const r = raidBuffs([p("Rae", "HUNTER", "Marksmanship"), p("Sly", "HUNTER", "Survival")]);
    expect(r.present.find((c) => c.buff.id === "furious-howl")?.from).toEqual(["Rae"]);
    expect(r.present.map((c) => c.buff.id)).not.toContain("dust-cloud");
    expect(r.present.map((c) => c.buff.id)).not.toContain("ap-reduction");
    // Scorpid Sting and Insect Swarm count once.
    expect(r.present.find((c) => c.buff.id === "scorpid-sting")?.from).toEqual(["Rae", "Sly"]);
  });

  it("follows the settled answers: Battle Shout from Warriors only, Trueshot from Marksmanship only, one crit aura", () => {
    expect(BUFFS.find((b) => b.id === "battle-shout")!.givers).toEqual([{ wowClass: "WARRIOR" }]);
    expect(BUFFS.find((b) => b.id === "trueshot")!.givers).toEqual([{ wowClass: "HUNTER", spec: ["Marksmanship"] }]);
    expect(BUFFS.filter((b) => /Moonkin|Leader of the Pack/.test(b.name))).toHaveLength(1);
  });
});

describe("counting a raid", () => {
  it("with nobody placed, every missing-able buff is missing", () => {
    const r = raidBuffs([]);
    expect(r.present).toEqual([]);
    // Alike rows replace each other, so each pair shows once (Sunder or Expose, Faerie Fire or Recklessness, Windfury or Flametongue).
    const pairs = new Set(BUFFS.filter((b) => b.missing && b.alike).map((b) => b.alike));
    expect(r.missing.length).toBe(BUFFS.filter((b) => b.missing && !b.alike).length + pairs.size);
    const ids = r.missing.map((b) => b.id);
    expect(ids).toContain("sunder");
    expect(ids).not.toContain("expose");
    expect(ids).not.toContain("recklessness");
    expect(ids).not.toContain("flametongue");
  });

  it("names who can bring each buff, with the spec where it matters, and what replaces it", () => {
    const find = (id: string) => BUFFS.find((b) => b.id === id)!;
    expect(buffTitle(find("sunder"))).toContain("Brought by: Warrior.");
    expect(buffTitle(find("sunder"))).toContain("Same as Expose Armor (Rogue)");
    expect(buffTitle(find("trueshot"))).toContain("Brought by: Hunter (Marksmanship).");
    expect(buffTitle(find("ap-reduction"))).toContain("Warrior, Druid, Hunter (carrion bird pet) or Paladin (Retribution)");
    // Paladin auras share a key only because each Paladin gives one: never "same as".
    expect(buffTitle(find("devotion"))).not.toContain("Same as");
    expect(buffTitle(find("kings"), ["Aldric"])).toContain("From Aldric.");
    // A camp object is named only while the buff is missing, and never counts.
    expect(buffTitle(find("kings"), undefined, true)).toContain("Missing. A camp's Fish Bowl (Fishing) covers it at 8% instead of 10%.");
    expect(buffTitle(find("kings"), ["Aldric"])).not.toContain("Fish Bowl");
    expect(BUFFS.filter((x) => x.camp)).toHaveLength(9);
  });

  it("counts the spec played: a Fury warrior gives Battle Shout and Sunder, a Balance druid the crit aura", () => {
    const r = raidBuffs([p("Rae", "WARRIOR", "Fury"), p("Bo", "DRUID", "Balance")]);
    const has = (id: string) => r.present.find((c) => c.buff.id === id)?.from;
    expect(has("battle-shout")).toEqual(["Rae"]);
    expect(has("sunder")).toEqual(["Rae"]);
    expect(has("crit-aura")).toEqual(["Bo"]);
    expect(has("trueshot")).toBeUndefined();
    // Sunder present covers Expose Armor; Faerie Fire covers Curse of Recklessness.
    expect(r.missing.map((b) => b.id)).not.toContain("expose");
    expect(r.missing.map((b) => b.id)).not.toContain("recklessness");
  });

  it("gives one air totem per Shaman: Windfury first, Grace of Air needs a second; Windfury covers Flametongue", () => {
    const one = raidBuffs([p("Sha", "SHAMAN", "Enhancement")]);
    expect(one.present.find((c) => c.buff.id === "windfury")?.from).toEqual(["Sha"]);
    expect(one.missing.map((b) => b.id)).toContain("goa");
    expect(one.missing.map((b) => b.id)).not.toContain("flametongue");
    const two = raidBuffs([p("Sha", "SHAMAN", "Enhancement"), p("Ma", "SHAMAN", "Restoration")]);
    expect(two.present.find((c) => c.buff.id === "goa")?.from).toEqual(["Ma"]);
  });
});

describe("counting a group", () => {
  it("lists the group's own buffs, one aura per Paladin", () => {
    expect(groupBuffs([])).toEqual([]);
    const g = groupBuffs([p("Pal", "PALADIN", "Retribution"), p("Lock", "WARLOCK", "Affliction")]);
    expect(g.map((c) => c.buff.id)).toEqual(["devotion", "blood-pact"]);
    const two = groupBuffs([p("Pal", "PALADIN", "Holy"), p("Ret", "PALADIN", "Retribution")]);
    expect(two.map((c) => c.buff.id)).toEqual(["devotion", "retribution-aura"]);
  });
});

describe("one per caster (the owner's class table, 2027-01-01)", () => {
  const ids = (r: ReturnType<typeof raidBuffs>) => ({ has: r.present.map((c) => c.buff.id), missing: r.missing.map((b) => b.id) });

  it("gives each class its top Blessing per Paladin, and Kings counts only when every class has it", () => {
    const one = [p("Ada", "PALADIN", "Holy"), p("Rae", "WARRIOR", "Fury"), p("Mo", "MAGE", "Frost")];
    const plan = blessingPlan(one);
    expect(plan.rows).toEqual([{ name: "Ada", key: undefined, byClass: { WARRIOR: "might", MAGE: "wisdom", PALADIN: "wisdom" } }]);
    expect(plan.short.kings).toEqual(["WARRIOR", "MAGE", "PALADIN"]);
    const r = ids(raidBuffs(one));
    expect(r.has).toEqual(expect.arrayContaining(["might", "wisdom"]));
    expect(r.missing).toContain("kings");
    expect(buffTitle(BUFFS.find((b) => b.id === "kings")!, undefined, true, plan)).toContain("Missing for Warriors, Mages and Paladins: needs another Paladin");
    const two = ids(raidBuffs([...one, p("Bea", "PALADIN", "Retribution")]));
    expect(two.has).toEqual(expect.arrayContaining(["kings", "might"]));
    expect(two.missing).not.toContain("kings");
    // Half the Paladins are melee, so Paladins take Might and Kings and go without Wisdom until a third.
    expect(two.missing).toContain("wisdom");
    const three = ids(raidBuffs([...one, p("Bea", "PALADIN", "Retribution"), p("Cy", "PALADIN", "Holy")]));
    expect(three.has).toEqual(expect.arrayContaining(["kings", "might", "wisdom"]));
  });

  it("gives Hunters Kings first, as Might is melee only in Forever, and follows the seated specs for Druids", () => {
    expect(blessingPlan([p("Ada", "PALADIN", "Holy"), p("Sly", "HUNTER", "Survival")]).rows[0]!.byClass.HUNTER).toBe("kings");
    expect(blessingPlan([p("Ada", "PALADIN", "Holy"), p("Bo", "DRUID", "Feral (bear)")]).rows[0]!.byClass.DRUID).toBe("might");
    expect(blessingPlan([p("Ada", "PALADIN", "Holy"), p("Bo", "DRUID", "Restoration")]).rows[0]!.byClass.DRUID).toBe("wisdom");
  });

  it("keeps one curse per Warlock: Elements first, Recklessness only without a Druid", () => {
    const one = ids(raidBuffs([p("Vel", "WARLOCK", "Affliction")]));
    expect(one.has).toContain("elements");
    expect(one.has).not.toContain("recklessness");
    expect(one.has).not.toContain("tongues");
    const two = ids(raidBuffs([p("Vel", "WARLOCK", "Affliction"), p("Kre", "WARLOCK", "Destruction")]));
    expect(two.has).toEqual(expect.arrayContaining(["elements", "recklessness"]));
    const withDruid = ids(raidBuffs([p("Vel", "WARLOCK", "Affliction"), p("Kre", "WARLOCK", "Destruction"), p("Bo", "DRUID", "Balance")]));
    expect(withDruid.has).toEqual(expect.arrayContaining(["elements", "tongues", "faerie-fire"]));
    expect(withDruid.has).not.toContain("recklessness");
  });

  it("keeps one Judgement per Paladin: Wisdom, then Light, then the Crusader", () => {
    const one = ids(raidBuffs([p("Ada", "PALADIN", "Holy")]));
    expect(one.has).toContain("jow");
    expect(one.has).not.toContain("jol");
    const two = ids(raidBuffs([p("Ada", "PALADIN", "Holy"), p("Bea", "PALADIN", "Protection")]));
    expect(two.has).toEqual(expect.arrayContaining(["jow", "jol"]));
    expect(two.has).not.toContain("crusader");
  });
});
