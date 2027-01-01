// A believable lineup for the guide's screenshots: each raid filled tanks,
// healers, then damage (a tenth tanks, a quarter healers) from who's in,
// five to a group, nobody twice on one night.
type Person = { key: string; role: string; state: string };
type Raid = { id: string; size: number };
export type Spot = { raidId: string; group: number; slot: number; key: string; spec: "MAIN" | "OFF" };

export function fillLineup(raids: Raid[], people: Person[], fill: (raid: Raid, i: number) => number = (r) => r.size): Spot[] {
  const used = new Set<string>();
  const spots: Spot[] = [];
  raids.forEach((raid, i) => {
    const count = fill(raid, i);
    const want = { TANK: Math.max(1, Math.round(raid.size / 10)), HEALER: Math.round(raid.size / 4) };
    const pick: Person[] = [];
    for (const role of ["TANK", "HEALER", "DAMAGE"] as const) {
      const n = role === "DAMAGE" ? raid.size - pick.length : want[role];
      for (const p of people.filter((x) => x.state === "IN" && x.role === role && !used.has(x.key)).slice(0, n)) {
        used.add(p.key);
        pick.push(p);
      }
    }
    pick.slice(0, count).forEach((p, n) => spots.push({ raidId: raid.id, group: Math.floor(n / 5) + 1, slot: (n % 5) + 1, key: p.key, spec: "MAIN" }));
  });
  return spots;
}
