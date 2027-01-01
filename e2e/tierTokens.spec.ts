// The raid cards' tier tokens and the page's one highlight (the owner's
// comment on the tier token research; UX, 2027-01-01): a token group, a role
// count and the Bench's pills light people like a buff pill, only one at a
// time, and the Bench's filter stays when something else is lit.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs } from "./helpers.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const SHOTS = process.env.LINEUP_SHOTS;

/** A Mandatory night in three days with four Barrow Deeps, the first two filled, as the officer on this page. */
async function barrowNight(page: Page, guildId: string): Promise<string> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < 4; i++) expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "BARROW" })).toBe(201);
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.raids.length === 4)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string }[]; people: { key: string; role: string }[] };
  const byRole = (r: string) => sheet.people.filter((p) => p.role === r);
  const order = [...byRole("TANK"), ...byRole("HEALER"), ...byRole("DAMAGE")];
  const spots = sheet.raids.slice(0, 2).flatMap((raid, r) => order.slice(r * 10, r * 10 + 10).map((p, i) => ({ raidId: raid.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" })));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publish: false })).toBe(200);
  return night;
}

test("a raid's tier tokens light who can use them, and only one thing is lit at a time", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's cards and Bench.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const night = await barrowNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const raid = page.getByRole("region", { name: "Barrow Deeps 1 (10)" });
  // On the line under the title, with Show buffs closed: roles, tokens, then the slots (the owner).
  await expect(raid.getByRole("group", { name: "Tier tokens: Gloves, Legs" })).toBeVisible();
  await expect(raid.getByText("Gloves, Legs", { exact: true }).first()).toBeVisible();
  const warden = raid.getByRole("button", { name: /^Warden \d+/ });
  await expect(warden).toHaveAttribute("aria-label", /Warden: Hunter, Mage, Druid · Gloves, Legs/);
  await warden.click();
  await expect(warden).toHaveAttribute("aria-pressed", "true");
  // The classes stay in the tooltip and label only.
  await expect(raid.getByText("Hunter, Mage, Druid")).toHaveCount(0);
  const lit = page.locator(".plate.lit");
  await expect(lit.first()).toBeVisible();
  // A full Bench never squeezes its class pills' row (UX).
  const classRow = page.getByRole("group", { name: "Show one class on the bench" });
  const pill = classRow.getByRole("button").first();
  expect((await classRow.boundingBox())!.height).toBeGreaterThanOrEqual((await pill.boundingBox())!.height);
  // A role count replaces it, and the same role pill is lit on every card.
  const healers = raid.getByRole("button", { name: /^\d+ healers?\. Click to highlight them\.$/ });
  await expect(healers).toHaveText(/^\d+$/);
  await healers.click();
  await expect(warden).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: /^\d+ healers?\./, pressed: true })).toHaveCount(4);
  // A Bench pill filters and lights; a buff lit next keeps the filter.
  const bench = page.getByRole("region", { name: /^Bench for/ });
  const benchHealers = bench.getByRole("button", { name: /^Healers \d+/ });
  await benchHealers.click();
  await expect(benchHealers).toHaveAttribute("aria-pressed", "true");
  await expect(benchHealers).toHaveClass(/buff-on/);
  await expect(page.getByRole("button", { name: /^\d+ healers?\./, pressed: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Show buffs" }).click();
  const fortitude = raid.getByRole("button", { name: /^Power Word: Fortitude: light everyone/ }).first();
  await fortitude.click();
  await expect(fortitude).toHaveAttribute("aria-pressed", "true");
  await expect(benchHealers).toHaveAttribute("aria-pressed", "true");
  await expect(benchHealers).not.toHaveClass(/buff-on/);
  // Pressing the filled pill turns the filter off and leaves the buff lit.
  await benchHealers.click();
  await expect(benchHealers).toHaveAttribute("aria-pressed", "false");
  await expect(fortitude).toHaveAttribute("aria-pressed", "true");
  await fortitude.click();
  await expect(lit).toHaveCount(0);
});

/** A Hyjal Summit with twenty placed: ten Harbinger classes and ten Warden ones where the pool has them, for two-digit counts. */
async function hyjalNight(page: Page, guildId: string): Promise<string> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
  type Weeks = { weeks: { nights: { id: string }[] }[] };
  const ids = async () => ((await apiGet(page, `/api/teams/${teamId}/schedule`)).body as Weeks).weeks.flatMap((w) => w.nights.map((n) => n.id));
  const before = await ids();
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "HYJAL" })).toBe(201);
  const night = (await ids()).find((id) => !before.includes(id))!;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string }[]; people: { key: string; wowClass: string }[] };
  const of = (classes: string[]) => sheet.people.filter((p) => classes.includes(p.wowClass));
  const first = [...of(["WARRIOR", "SHAMAN", "WARLOCK"]).slice(0, 10), ...of(["HUNTER", "MAGE", "DRUID"]).slice(0, 10)];
  const order = [...first, ...sheet.people.filter((p) => !first.includes(p))].slice(0, 20);
  const spots = order.map((p, i) => ({ raidId: sheet.raids[0]!.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publish: false })).toBe(200);
  return night;
}

test("a 498 px Hyjal card keeps its tokens and roles on one row, the slots on two small lines", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's cards.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const night = await hyjalNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const raid = page.getByRole("region", { name: "Hyjal Summit (20)" });
  const tokens = raid.getByRole("group", { name: "Tier tokens: Shoulders, Chest, Boots" });
  await expect(tokens).toBeVisible();
  await expect(raid.getByRole("button", { name: /^(Harbinger|Warden) \d\d/ }).first()).toBeVisible();
  await raid.evaluate((el) => { el.style.width = "498px"; el.style.flex = "none"; });
  const slots = raid.getByText("Shoulders, Chest, Boots", { exact: true }).first();
  // Three slots at 498 px go on two 11 px lines, whole, and the row keeps its height.
  await expect.poll(() => slots.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).fontSize)).toBe("11px");
  const card = (await raid.boundingBox())!;
  const pills = await raid.getByRole("button", { name: /^(\d+ (tanks?|healers?|damage dealers?)\.|Harbinger|Sentinel|Warden)/ }).all();
  expect(pills).toHaveLength(6);
  const boxes = await Promise.all(pills.map((p) => p.boundingBox()));
  // One row: role circles 24 px, token headers 28 px, centred on one line, all inside the card, the circles at the far right.
  const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
  for (const [i, b] of boxes.entries()) {
    expect(Math.round(b!.height)).toBe(i < 3 ? 28 : 24);
    expect(Math.abs(mid(b!) - mid(boxes[0]!))).toBeLessThan(1.5);
    expect(b!.x + b!.width).toBeLessThanOrEqual(card.x + card.width - 8);
  }
  expect(boxes[2]!.x + boxes[2]!.width).toBeLessThan(boxes[3]!.x);
  const s = (await slots.boundingBox())!;
  expect(s.height).toBeGreaterThan(20);
  expect(s.height).toBeLessThanOrEqual(28);
  expect(s.x + s.width).toBeLessThanOrEqual(boxes[0]!.x);
  // Selected: a soft grey background, not the white ring.
  const warden = raid.getByRole("button", { name: /^Warden \d+/ });
  await warden.click();
  await expect(warden).toHaveAttribute("aria-pressed", "true");
  await expect(warden).not.toHaveClass(/buff-on/);
  await expect.poll(() => warden.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor)).toBe("rgb(63, 63, 70)");
  await page.mouse.move(0, 0);
  if (SHOTS) await raid.screenshot({ path: `${SHOTS}/tokens-hyjal-498-warden.png` });
});

test("tier token screenshots for review", async ({ page, request, baseURL }) => {
  test.skip(!SHOTS, "Only when LINEUP_SHOTS names a folder.");
  test.skip(isPhone(page), "The phone's tokens arrive with its Details panel.");
  test.setTimeout(120_000);
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const night = await barrowNight(page, guildIds.main);
  const sizes = isPhone(page) ? [{ w: 390, h: 844, n: "phone-390" }] : [{ w: 1280, h: 800, n: "desktop-1280" }, { w: 1440, h: 900, n: "desktop-1440" }];
  for (const s of sizes) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.goto(`/lineup?night=${night}`);
    await page.getByRole("button", { name: /^Warden \d+/ }).first().click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${SHOTS}/tokens-${s.n}-warden.png` });
    if (!isPhone(page)) {
      const bench = page.getByRole("region", { name: /^Bench for/ });
      await bench.getByRole("button", { name: /^Healers \d+/ }).click();
      await page.getByRole("button", { name: "Show buffs" }).click();
      await page.getByRole("button", { name: /^Power Word: Fortitude: light everyone/ }).first().click();
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${SHOTS}/tokens-${s.n}-filter-and-buff.png` });
    }
  }
});
