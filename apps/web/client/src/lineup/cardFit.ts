import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { FitLevel } from "./nameFit.js";

// The last-name step of nameFit.ts, shared by a raid card's plates (or the Bench's).

/** A raid card's shared choice: plates report the level they'd need alone, and last names show only if every one is at 0. */
export type CardFit = { full: boolean; report: (key: string, level: FitLevel | null) => void };
export const CardFitContext = createContext<CardFit | null>(null);
export const useCardFit = () => useContext(CardFitContext);

/** A raid card's side of it (or the Bench's). */
export function useCardFitValue(): CardFit {
  const levels = useRef(new Map<string, FitLevel>());
  const [full, setFull] = useState(true);
  const report = useCallback((key: string, at: FitLevel | null) => {
    if (at === null) levels.current.delete(key);
    else levels.current.set(key, at);
    setFull([...levels.current.values()].every((l) => l === 0));
  }, []);
  return useMemo(() => ({ full, report }), [full, report]);
}
