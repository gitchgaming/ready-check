import { listNames, text } from "../text.js";
import { alternatives, type BlessingPlan, type Buff, type Giver } from "./buffList.js";

// The buff chip's hover words, apart from the chips so the unit tests can read them.

const T = text.lineup;
const CLASS_WORD: Record<string, string> = text.roster.className;

const giver = (g: Giver) => {
  const cls = CLASS_WORD[g.wowClass] ?? g.wowClass;
  if (g.pet) return T.giverPet(cls, g.pet.toLowerCase());
  return g.spec ? T.giverSpec(cls, listOr(g.spec)) : cls;
};
const listAnd = (xs: readonly string[]) => listNames([...xs]);
const listOr = (xs: readonly string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** The chip's hover: what it does, who can bring it, what replaces it, and who brings it here. */
export function buffTitle(buff: Buff, from?: string[], missing = false, plan?: BlessingPlan) {
  const others = alternatives(buff);
  const short = plan && (buff.id === "kings" || buff.id === "might" || buff.id === "wisdom") ? plan.short[buff.id] : [];
  return [
    `${buff.name}: ${buff.does}`,
    missing && short.length && plan?.rows.length ? T.blessingShort(listAnd(short.map((c) => T.classPlural(CLASS_WORD[c] ?? c)))) : "",
    T.givenBy(listOr(buff.givers.map(giver))),
    others.length ? T.sameAs(listOr(others.map((o) => `${o.name} (${listOr(o.givers.map(giver))})`))) : "",
    missing && buff.camp ? T.camp(buff.camp.name, buff.camp.profession, buff.camp.value) : "",
    from?.length ? `${T.gives(from.join(", "))}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const classWord = (c: string) => CLASS_WORD[c] ?? c;
