import type { Tx } from "./audit.js";

// Raid numbers ("Hyjal Summit 2"). A lockout's untitled raids of one kind are
// numbered across all its nights, and a raid keeps its number when it moves,
// so it's stored (Raid.number). Until the lockout's first night starts the
// numbers follow the weekly plan: weekly raids by their usual night, then
// one-offs, each in the order added. From then on they stay, and a raid added
// late takes the next one. The only one of its kind has none.

/**
 * Weekly nights in lockout order (owner, 2026-12-30): from the guild's reset
 * weekday (Guild.resetWeekday, Tuesday unless changed) to the day before it,
 * then by time. The one place that order is worked out.
 */
export function inLockoutOrder<T extends { weekday: number; hour: number; minute: number }>(nights: T[], resetWeekday: number): T[] {
  const day = (w: number) => (w - resetWeekday + 7) % 7;
  return [...nights].sort((a, b) => day(a.weekday) - day(b.weekday) || a.hour - b.hour || a.minute - b.minute);
}

/** The weekly plan's own numbers by weekly raid, from its nights in lockout order with their raids as added. */
export function weeklyNumbers(nights: readonly { raids: readonly { id: string; instance: string; title: string | null }[] }[]): Map<string, number> {
  const byKind = new Map<string, string[]>();
  for (const n of nights) for (const r of n.raids) if (!r.title) byKind.set(r.instance, [...(byKind.get(r.instance) ?? []), r.id]);
  return new Map([...byKind.values()].filter((ids) => ids.length > 1).flatMap((ids) => ids.map((id, i) => [id, i + 1] as const)));
}

/** Renumbers a team's lockouts after raids were added, removed or renamed. The caller holds the team's lock (lockTeamForRaids). */
export async function numberLockouts(tx: Tx, team: { id: string; guild: { resetWeekday: number } }, weekStarts: Date[], now = new Date()): Promise<void> {
  const weeks = [...new Set(weekStarts.map((w) => w.getTime()))].map((ms) => new Date(ms));
  if (weeks.length === 0) return;
  const [raids, started] = await Promise.all([
    tx.raid.findMany({
      where: { teamId: team.id, weekStart: { in: weeks } },
      select: { id: true, instance: true, title: true, number: true, weekStart: true, createdAt: true, removedAt: true, weekly: { select: { id: true, createdAt: true } }, usual: { select: { weekday: true, hour: true, minute: true } } },
    }),
    tx.raidNight.findMany({ where: { teamId: team.id, weekStart: { in: weeks }, removedAt: null, startsAt: { lte: now } }, select: { weekStart: true } }),
  ]);
  const settled = new Set(started.map((n) => n.weekStart.getTime()));
  const day = (w: number) => (w - team.guild.resetWeekday + 7) % 7;
  const groups = new Map<string, typeof raids>();
  for (const r of raids) {
    const key = `${r.weekStart.getTime()}|${r.instance}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const group of groups.values()) {
    const wanted = new Map<string, number | null>();
    const counted = group
      .filter((r) => !r.removedAt && !r.title)
      .sort((a, b) => {
        if (!a.weekly || !b.weekly || !a.usual || !b.usual) return Number(!a.weekly) - Number(!b.weekly) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
        const [x, y] = [a.usual, b.usual];
        return day(x.weekday) - day(y.weekday) || x.hour - y.hour || x.minute - y.minute || a.weekly.createdAt.getTime() - b.weekly.createdAt.getTime() || a.weekly.id.localeCompare(b.weekly.id);
      });
    if (settled.has(group[0]!.weekStart.getTime())) {
      // Removed raids' numbers aren't given again.
      let last = Math.max(0, ...group.map((r) => r.number ?? 0));
      for (const r of counted) wanted.set(r.id, r.number ?? (counted.length > 1 ? ++last : null));
    } else counted.forEach((r, i) => wanted.set(r.id, counted.length > 1 ? i + 1 : null));
    for (const r of group) {
      // A removed raid keeps its number once the lockout is under way; before that nobody has seen it, so it's free again.
      if (r.removedAt && settled.has(r.weekStart.getTime())) continue;
      const number = wanted.get(r.id) ?? null;
      if (number !== r.number) await tx.raid.update({ where: { id: r.id }, data: { number } });
    }
  }
}
