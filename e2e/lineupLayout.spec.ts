// The Lineup Builder's desktop layout B (the owner, 2027-01-01): a one-line
// title bar, the raid row with Change order beside the last raid and the view
// buttons at the right, the player card above the Bench, and raid cards sized
// by their raid: a column per group of 5, the same width on every card,
// halving when a card doesn't fit (8, 4 + 4, 2 × 4), never stretched.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs } from "./helpers.js";

const SHOTS = process.env.LINEUP_SHOTS;
const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(async ([p, m, b]) => (await fetch(p as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).status, [path, method, body] as const);

/** Each group column, a group's gap, and a card's padding and border: the page's own numbers. */
const COL = 249;
const GAP = 6;
const EDGE = 22;
const width = (cols: number) => cols * COL + (cols - 1) * GAP + EDGE;

/** A night with Onyxia (40), two Hyjals (20) and four Barrows (10), all filled, nothing published. */
async function bigNight(page: Page, guildId: string): Promise<string> {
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

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/layout-${name}.png` });
};

test.beforeEach(({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1024, "Desktop only; the phone keeps its own layout.");
});

for (const size of [
  { w: 1024, h: 760 },
  { w: 1100, h: 760 },
  { w: 1280, h: 800 },
  { w: 1440, h: 800 },
  { w: 2271, h: 1267 },
]) {
  test(`at ${size.w} × ${size.h}: one-line title bar, raid row, player card above the Bench, cards sized by raid`, async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    const { guildIds } = await reset(request, baseURL!);
    await signInAs(page, "officer");
    const night = await bigNight(page, guildIds.main);
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.goto(`/lineup?night=${night}`);
    await expect(page.locator("[data-raid-card]").first()).toBeVisible();
    const n = `${size.w}`;

    // The title bar is one line, with the short status at its right end.
    const bar = await box(page, "[data-title-bar]");
    expect(bar.height).toBeLessThanOrEqual(48);
    const status = await box(page, "[data-status-lines]");
    expect(status.x + status.width).toBeGreaterThan(bar.x + bar.width - 4);
    expect(status.x + status.width).toBeLessThanOrEqual(size.w);
    await expect(page.getByRole("link", { name: "Back to the night" })).toBeVisible();
    // The night's title is never cut; whole items go first (UX).
    const h2 = page.locator("[data-title-bar] h2");
    expect(await h2.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (el as unknown as { clientWidth: number }).clientWidth)).toBe(true);
    await expect(h2).toContainText("PM");

    // The raid row: Change order right beside the last raid tab; the view buttons at the far right, never under the tabs.
    const tabs = page.getByRole("group", { name: /raids on this night|Raids/i }).first();
    const tabsBox = (await tabs.boundingBox())!;
    const order = (await page.getByRole("button", { name: "Change order" }).boundingBox())!;
    expect(order.x - (tabsBox.x + tabsBox.width)).toBeLessThanOrEqual(12);
    const buffs = (await page.getByRole("button", { name: "Show buffs" }).boundingBox())!;
    expect(buffs.x).toBeGreaterThan(order.x + order.width);
    expect(Math.abs(buffs.y + buffs.height / 2 - (order.y + order.height / 2))).toBeLessThanOrEqual(2);

    // Nobody picked: the player card's dashed box, above the Bench.
    const card = await box(page, "[data-player-card]");
    const bench = await box(page, "[data-bench-drop]");
    await expect(page.locator("[data-player-card-empty]")).toHaveText("Pick someone to place them.");
    expect(card.y + card.height).toBeLessThanOrEqual(bench.y);
    await shot(page, `${n}-onyxia-nobody-picked`);

    // Onyxia (40): its columns halve until it fits, and it never scrolls sideways.
    const area = await box(page, "[data-raid-cards]");
    const ony = page.locator("[data-raid-card]").first();
    const onyCols = Number(await ony.getAttribute("data-cols"));
    expect([2, 4, 8]).toContain(onyCols);
    const onyBox = (await ony.boundingBox())!;
    // With room, its Subs and buffs go beside the groups and the card takes the row (UX, 2027-01-02).
    const onyBeside = (await ony.getAttribute("data-beside")) !== null;
    expect(onyBeside).toBe(area.width >= width(onyCols) + 400);
    expect(Math.round(onyBox.width)).toBe(onyBeside ? Math.round(area.width) : width(onyCols));
    expect(onyBox.width).toBeLessThanOrEqual(area.width + 1);
    if (onyCols < 8) expect(width(onyCols * 2)).toBeGreaterThan(area.width);
    if (size.w === 2271) {
      // The owner's window: a 4 + 4 Onyxia shows down to its buffs without scrolling.
      const raidBuffs = (await ony.getByRole("button", { name: /^Raid buffs/ }).boundingBox())!;
      expect(raidBuffs.y + raidBuffs.height).toBeLessThanOrEqual(size.h);
    }

    // Hyjal (20): always 2 columns, 2 over 2, and the two side by side wherever both fit (the owner).
    await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
    const hyjal = page.locator("[data-raid-card]").first();
    const hCols = Number(await hyjal.getAttribute("data-cols"));
    expect(hCols).toBe(2);
    // Beside: each 20 takes half the row, with Subs and buffs to the right of its groups.
    const hyBeside = (area.width - 10) / 2 >= width(2) + 260;
    expect((await hyjal.getAttribute("data-beside")) !== null).toBe(hyBeside);
    expect(Math.round((await hyjal.boundingBox())!.width)).toBe(hyBeside ? Math.round((area.width - 10) / 2) : width(2));
    const [hy1, hy2] = [(await hyjal.boundingBox())!, (await page.locator("[data-raid-card]").nth(1).boundingBox())!];
    if (2 * width(2) + 10 <= area.width) expect(Math.round(hy2.y)).toBe(Math.round(hy1.y));
    else expect(hy2.y).toBeGreaterThan(hy1.y + hy1.height - 1);
    await shot(page, `${n}-hyjal`);
    // A long Bench with someone picked: the Bench stays put.
    await page.locator("[data-bench-row]").first().click();
    await expect(page.locator("[data-selection]")).toBeVisible();
    expect((await box(page, "[data-bench-drop]")).y).toBe(bench.y);
    await shot(page, `${n}-hyjal-bench-picked`);
    await page.locator("[data-selection]").getByRole("button", { name: "Done" }).click();

    // Barrow (10): 2 columns, the same width as every other card's, never stretched.
    await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
    const barrows = page.locator("[data-raid-card]");
    await expect(barrows).toHaveCount(4);
    for (let i = 0; i < 4; i++) expect(Math.round((await barrows.nth(i).boundingBox())!.width)).toBe(width(2));
    // Subs are plates like any other, 241 px wide (UX).
    const subs = page.locator("[data-subs]").first();
    await expect(subs.getByRole("heading")).toHaveAttribute("title", "not in counts, tokens or buffs");
    expect(Math.round((await subs.locator(".plate").first().boundingBox())!.width)).toBe(241);
    await shot(page, `${n}-barrow-nobody-picked`);

    // Picking someone placed: the Bench doesn't move, and the name always shows (QA: 0 px at 1100 and 1280).
    await page.getByRole("region", { name: /^Barrow Deeps 4 \(10\)$/ }).getByRole("button", { name: /^Select / }).first().click();
    await expect(page.locator("[data-selection]")).toBeVisible();
    expect((await box(page, "[data-bench-drop]")).y).toBe(bench.y);
    const name = await box(page, "[data-selection-name]");
    expect(name.width).toBeGreaterThan(60);
    await expect(page.locator("[data-selection]").getByRole("button", { name: /^Take out of/ })).toBeVisible();
    // Barrow 4's people are in Onyxia too: said short, the whole place on hover.
    await expect(page.locator("[data-selection-where]")).toContainText("also Onyxia");
    await expect(page.locator("[data-selection-where]")).toHaveAttribute("title", /Elsewhere tonight: Onyxia's Lair, group \d/);
    await shot(page, `${n}-barrow-picked-placed`);

    // Someone on the Bench (the longest name there).
    await page.locator("[data-selection]").getByRole("button", { name: "Done" }).click();
    await expect(page.locator("[data-player-card-empty]")).toBeVisible();
  });
}

test("the player card keeps a long name on a narrow Bench column, with where they are on its own line", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const night = await bigNight(page, guildIds.main);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  // Someone on the Bench: no Take out.
  const row = page.locator("[data-bench-row]").first();
  await row.click();
  await expect(page.locator("[data-selection]")).toBeVisible();
  await expect(page.locator("[data-selection]").getByRole("button", { name: /^Take out/ })).toHaveCount(0);
  const name = await box(page, "[data-selection-name]");
  const where = await box(page, "[data-selection-where]");
  expect(name.width).toBeGreaterThan(60);
  expect(where.y).toBeGreaterThan(name.y + 4);
  await shot(page, "1280-hyjal-picked-bench");
});

// Engineering: with unsaved changes and a team name at its 50-character limit, nothing in the title bar may run
// past its edge or make the page scroll sideways. "Inside the window" alone missed this, so it compares widths.
for (const w of [1024, 1100, 1180, 1280, 1440]) {
  test(`at ${w}: the title bar fits with unsaved changes and a 50-character team name`, async ({ page, request, baseURL }) => {
    test.setTimeout(60_000);
    const { guildIds } = await reset(request, baseURL!);
    await signInAs(page, "leader");
    const night = await bigNight(page, guildIds.main);
    const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string }[] };
    const long = "Wednesday and Thursday Main Raid Team of Ascendant";
    expect(long.length).toBe(50);
    expect(await send(page, `/api/teams/${teams[0]!.id}`, "PATCH", { name: long })).toBe(200);
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto(`/lineup?night=${night}`);
    await expect(page.locator("[data-raid-card]").first()).toBeVisible();
    await page.getByRole("region", { name: /^Onyxia's Lair/ }).getByRole("button", { name: /^Select / }).first().click();
    await page.locator("[data-selection]").getByRole("button", { name: /^Take out of/ }).click();
    await expect(page.getByRole("button", { name: "Save draft" })).toBeEnabled();
    await expect(page.locator("[data-title-bar]")).toContainText(/unsaved/i);
    const fit = await page.locator("[data-title-bar]").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
    expect(fit.scroll).toBeLessThanOrEqual(fit.client);
    expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(w);
    // The status ends inside the bar, never past it.
    const status = await box(page, "[data-status-lines]");
    expect(status.x + status.width).toBeLessThanOrEqual(fit.right + 1);
    // Undo keeps its name for screen readers where only its icon shows.
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
    await expect(page.locator("[data-title-bar] h2")).toHaveJSProperty("scrollWidth", await page.locator("[data-title-bar] h2").evaluate((el) => el.clientWidth));
    await shot(page, `${w}-long-team-unsaved`);
  });
}

// Called out is always under the Bench on a raid night, empty or not, so the column looks the same every night (the owner).
test("Called out always shows under the Bench, with a line when nobody has", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const night = await bigNight(page, guildIds.main);
  await page.setViewportSize({ width: 2271, height: 1267 });
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  const out = page.locator("[data-called-out]");
  await expect(out).toBeVisible();
  await expect(out).toContainText("Called out · 0");
  await expect(out).toContainText("Nobody has called out.");
  await shot(page, "2271-hyjal-nobody-out");
  // Four call out: their names replace the line.
  const { people } = (await apiGet(page, `/api/raid-nights/${night}`)).body as { people: { teamMemberId: string | null }[] };
  for (const p of people.filter((x) => x.teamMemberId).slice(-4)) expect(await send(page, `/api/raid-nights/${night}/people/${p.teamMemberId}`, "PUT", { out: true })).toBe(200);
  await page.reload();
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  await expect(out).toContainText("Called out · 4");
  await expect(out).not.toContainText("Nobody has called out.");
  await expect(out.getByRole("listitem")).toHaveCount(4);
  await shot(page, "2271-hyjal-four-out");
});
