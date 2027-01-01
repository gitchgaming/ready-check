import { createContext, useContext } from "react";
import type { BenchPick, Light, LightOf } from "./highlightRules.js";

// The page's one highlight, shared by every pill and plate; its rules are in
// highlightRules.ts.

export * from "./highlightRules.js";

export type HighlightValue = {
  light: Light | null;
  bench: BenchPick;
  /** Light this, or turn it off if it's already lit. */
  toggle: (l: LightOf) => void;
  /** How many tonight a buff could come from (the buff pills' labels). */
  count: (buffId: string) => number;
};

export const HighlightContext = createContext<HighlightValue | null>(null);
export const useHighlight = () => useContext(HighlightContext);
