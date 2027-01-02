import type { Level, ServerRole } from "../session.js";

// Which roles the Roles step shows (owner feedback, 2026-12-30: a server can
// have hundreds). A small server shows every role, as the canvas draws it. A
// big one shows the roles picked at this level, then a few likely ones, and a
// search finds the rest.

/** Up to this many roles, every one shows and there's no search. */
export const ROLES_ALL = 12;
/** Likely roles shown on a big server before anyone searches. */
export const ROLES_LIKELY = 6;
/** Search results shown at once; the rest are counted. */
export const ROLES_FOUND = 24;

const LIKELY: Record<Level, RegExp> = {
  GUILD_LEADER: /guild ?master|\bgm\b|leader|lead\b|owner|admin|founder|\bco-?gm\b/i,
  OFFICER: /officer|council|raid ?lead|class ?lead|\blead|\bmod|admin|core/i,
};

export type ShownRoles = {
  roles: ServerRole[];
  /** Whether the server has enough roles to need the search (never for someone who can't change them). */
  searchable: boolean;
  /** Pickable roles not shown (the search finds them). */
  hidden: number;
  /** Every role that could be shown (the bot's own roles never are). */
  total: number;
};

export function shownRoles(all: readonly ServerRole[], level: Level, query: string, canChange = true): ShownRoles {
  const roles = all.filter((r) => r.reason !== "managed");
  const total = roles.length;
  if (total <= ROLES_ALL) return { roles, searchable: false, hidden: 0, total };
  const picked = roles.filter((r) => r.mappedAs === level);
  // Someone who can't change roles has no search: only what's picked.
  if (!canChange) return { roles: picked, searchable: false, hidden: 0, total };
  const needle = query.trim().toLocaleLowerCase();
  const rest = roles.filter((r) => r.mappedAs !== level && r.mappable);
  let more: ServerRole[];
  if (needle) {
    const found = rest.filter((r) => r.name.toLocaleLowerCase().includes(needle));
    more = found.slice(0, ROLES_FOUND);
    return { roles: [...picked, ...more], searchable: true, hidden: found.length - more.length, total };
  }
  const score = (r: ServerRole) => (LIKELY[level].test(r.name) ? 2 : 0) + (r.youHold ? 1 : 0);
  // A role mapped at the other level isn't suggested (UX): it takes a slot for a move nobody meant.
  more = rest.filter((r) => r.mappedAs === undefined).sort((a, b) => score(b) - score(a) || b.position - a.position).slice(0, ROLES_LIKELY);
  return { roles: [...picked, ...more], searchable: true, hidden: total - picked.length - more.length, total };
}
