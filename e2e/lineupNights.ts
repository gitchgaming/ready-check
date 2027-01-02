// The Lineup Builder's big test night, shared by the layout and buffs strip specs.
import { expect, type Page } from "@playwright/test";
import { apiGet } from "./helpers.js";

export const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(async ([p, m, b]) => (await fetch(p as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).status, [path, method, body] as const);

/** A night with Onyxia (40), two Hyjals (20) and four Barrows (10), all filled, nothing published. */
export async function bigNight(page: Page, guildId: string): Promise<string> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (const instance of ["ONY", "HYJAL", "HYJAL", "BARROW", "BARROW", "BARROW", "BARROW"]) expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance })).toBe(201);
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.raids.length === 7)!.id;
  type S = { raids: { id: string; instance: string }[]; people: { key: string }[] };
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as S;
  const spots: { raidId: string; group: number; slot: number; key: string; spec: string }[] = [];
  const fill = (raidId: string, from: number, n: number) => sheet.people.slice(from, from + n).forEach((p, i) => spots.push({ raidId, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  fill(ony.id, 0, 38);
  fill(h1!.id, 0, 18);
  fill(h2!.id, 18, 12);
  const barrows = sheet.raids.filter((r) => r.instance === "BARROW");
  barrows.forEach((b, i) => fill(b.id, i * 9, 9));
  // Three subs on Barrow 1.
  sheet.people.slice(36, 39).forEach((p, i) => spots.push({ raidId: barrows[0]!.id, group: 0, slot: i + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots })).toBe(200);
  return night;
}

