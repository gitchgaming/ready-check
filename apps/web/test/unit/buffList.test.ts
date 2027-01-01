// The lineup builder's buff list (the canvas's settled board): every row
// pinned, every giver a real class and spec, and the counting rules.
import { describe, expect, it } from "vitest";
import { SPECS } from "@ready-check/core/specs.js";
import { BUFFS, groupBuffs, raidBuffs, type Played } from "../../client/src/lineup/buffList.js";

const ids = (scope: string) => BUFFS.filter((b) => b.scope === scope).map((b) => b.id);
const p = (name: string, wowClass: Played["wowClass"], spec: string, group = 1): Played => ({ name, wowClass, spec, group });

describe("the buff list", () => {
  it("has the board's rows, by section", () => {
    expect(ids("raid")).toEqual(["kings", "fortitude", "motw", "wisdom", "spirit", "intellect", "might", "soe", "goa", "crit-aura", "battle-shout", "trueshot", "windfury", "flametongue", "furious-howl"]);
    expect(ids("group")).toHaveLength(15);
    expect(ids("boss")).toHaveLength(16);
    expect(ids("target")).toHaveLength(8);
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
    for (const id of ["tongues", "thunder-clap", "weakness", "insect-swarm"]) expect(BUFFS.find((b) => b.id === id)!.missing).toBe(false);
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
    // Windfury and Flametongue are alike, so both show until one is there.
    expect(r.missing.length).toBe(BUFFS.filter((b) => b.missing).length);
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
