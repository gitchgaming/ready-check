// The Lineup Builder's desktop layout (layout B, the owner, 2027-01-01, made
// fluid 2027-01-02): a one-line title bar, the raid row with Change order beside
// the last raid and Class colors at the right, the player card above the Bench,
// and raid cards of one width filling the row (cardLayout.ts): a 40 alone, the
// rest as many a row as fit without holes, group columns 8, 4 or 2.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs } from "./helpers.js";
import { bigNight, send } from "./lineupNights.js";
import { cardsPerRow, cardWidth, groupCols } from "../apps/web/client/src/lineup/cardLayout.js";

const SHOTS = process.env.LINEUP_SHOTS;

/** Every name on a plate shows whole: the longest first name fits at every size (the owner). */
async function namesWhole(page: Page) {
  const cut = await page.locator("[data-raid-card] [data-nm] > span:first-child, [data-bench-row] [data-nm] > span:first-child").evaluateAll((els) => (els as unknown as { scrollWidth: number; clientWidth: number; textContent: string | null }[]).filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
  expect(cut).toEqual([]);
  // No class word on any plate: the colour says it (the owner).
  const words = await page.locator("[data-raid-card] [data-spec]").allTextContents();
  for (const w of words) expect(w).not.toMatch(/\b(Warrior|Paladin|Hunter|Rogue|Priest|Shaman|Mage|Warlock|Druid)\b/);
}
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(2);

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
  { w: 840, h: 900 },
  { w: 1024, h: 760 },
  { w: 1100, h: 760 },
  { w: 1280, h: 800 },
  { w: 1440, h: 800 },
  { w: 2271, h: 1267 },
  { w: 3440, h: 1440 },
]) {
  test(`at ${size.w} × ${size.h}: one-line title bar, raid row, player card above the Bench, cards filling the row`, async ({ page, request, baseURL }) => {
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
    // Under 1000 px the status lines go (not decided where else they'd go; the owner).
    if (size.w >= 1000) {
      const status = await box(page, "[data-status-lines]");
      expect(status.x + status.width).toBeGreaterThan(bar.x + bar.width - 4);
      expect(status.x + status.width).toBeLessThanOrEqual(size.w);
    } else await expect(page.locator("[data-status-lines]")).toBeHidden();
    await expect(page.getByRole("link", { name: "Back to the night" })).toBeVisible();
    // The night's title is never cut; whole items go first (UX).
    const h2 = page.locator("[data-title-bar] h2");
    expect(await h2.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (el as unknown as { clientWidth: number }).clientWidth)).toBe(true);
    await expect(h2).toContainText("PM");

    // The raid row: Change order right beside the last raid tab; Class colors at the far right, never under the tabs. No Show buffs.
    const tabs = page.getByRole("group", { name: /raids on this night|Raids/i }).first();
    const tabsBox = (await tabs.boundingBox())!;
    const order = (await page.getByRole("button", { name: "Change order" }).boundingBox())!;
    expect(order.x - (tabsBox.x + tabsBox.width)).toBeLessThanOrEqual(12);
    const colors = (await page.getByRole("button", { name: /^Class colors/ }).boundingBox())!;
    expect(colors.x).toBeGreaterThan(order.x + order.width);
    expect(Math.abs(colors.y + colors.height / 2 - (order.y + order.height / 2))).toBeLessThanOrEqual(2);
    await expect(page.getByRole("button", { name: /Show buffs/ })).toHaveCount(0);
    // "· 2 raids" shows only where the tab has room for it, so the raid's name is never cut.
    for (const name of await page.locator("[data-card-name]").evaluateAll((els) => (els as unknown as { scrollWidth: number; clientWidth: number }[]).map((el) => el.scrollWidth <= el.clientWidth + 1))) expect(name).toBe(true);

    // Nobody picked: the player card's dashed box, above the Bench.
    const card = await box(page, "[data-player-card]");
    const bench = await box(page, "[data-bench-drop]");
    await expect(page.locator("[data-player-card-empty]")).toHaveText("Pick someone to place them.");
    expect(card.y + card.height).toBeLessThanOrEqual(bench.y);
    await shot(page, `${n}-onyxia-nobody-picked`);

    // Onyxia (40): alone, the row's whole width, 8, 4 or 2 columns, the most that fit; never sideways scrolling.
    const area = await box(page, "[data-raid-cards]");
    const ony = page.locator("[data-raid-card]").first();
    expect(Number(await ony.getAttribute("data-cols"))).toBe(groupCols(8, area.width, 1));
    if (size.w === 2271) expect(Number(await ony.getAttribute("data-cols"))).toBe(4);
    near((await ony.boundingBox())!.width, area.width);
    expect(await page.locator("html").evaluate((el) => (el as unknown as { scrollWidth: number }).scrollWidth)).toBeLessThanOrEqual(size.w);
    if (size.w >= 2271) {
      // The owner's window: a 4 + 4 Onyxia shows down to its buffs line without scrolling.
      const line = await box(page, "[data-raid-card] [data-buffs-line]");
      expect(line.y + line.height).toBeLessThanOrEqual(size.h);
    }
    await namesWhole(page);

    // Hyjal (20): the two the same width, side by side wherever both fit in 2 columns, else one a row.
    await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
    const per = cardsPerRow(2, 4, area.width);
    expect(per).toBe(size.w >= 1280 ? 2 : 1);
    const hyjal = page.locator("[data-raid-card]").first();
    expect(Number(await hyjal.getAttribute("data-cols"))).toBe(groupCols(4, cardWidth(area.width, per), per));
    const [hy1, hy2] = [(await hyjal.boundingBox())!, (await page.locator("[data-raid-card]").nth(1).boundingBox())!];
    near(hy1.width, hy2.width);
    near(hy1.width, cardWidth(area.width, per));
    if (per === 2) near(hy2.y, hy1.y);
    else expect(hy2.y).toBeGreaterThan(hy1.y + hy1.height - 1);
    await namesWhole(page);
    await shot(page, `${n}-hyjal`);
    // A long Bench with someone picked: the player card pushes it down (the owner, 2027-01-02).
    await page.locator("[data-bench-row]").first().click();
    await expect(page.locator("[data-selection]")).toBeVisible();
    expect((await box(page, "[data-bench-drop]")).y).toBeGreaterThan(bench.y);
    await shot(page, `${n}-hyjal-bench-picked`);
    await page.locator("[data-selection]").getByRole("button", { name: "Done" }).click();

    // Barrow (10): four of one width, as many a row as fit with no holes (4 at 3440, 2 + 2 from 1280, one a row below).
    await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
    const barrows = page.locator("[data-raid-card]");
    await expect(barrows).toHaveCount(4);
    const perB = cardsPerRow(4, 2, area.width);
    expect(Number(await page.locator("[data-raid-cards]").getAttribute("data-per-row"))).toBe(perB);
    for (let i = 0; i < 4; i++) near((await barrows.nth(i).boundingBox())!.width, cardWidth(area.width, perB));
    const tops = new Set(await Promise.all([0, 1, 2, 3].map(async (i) => Math.round((await barrows.nth(i).boundingBox())!.y / 4))));
    expect(tops.size).toBe(Math.ceil(4 / perB));
    // Subs under the groups' columns: the label, then the three subs and the next box, two a row.
    const subs = page.locator("[data-subs]").first();
    await expect(subs.getByRole("heading")).toHaveAttribute("title", "not in counts, tokens or buffs");
    expect((await subs.boundingBox())!.height).toBeLessThanOrEqual(110);
    await namesWhole(page);
    await shot(page, `${n}-barrow-nobody-picked`);

    // Picking someone placed: the card grows over the Bench, and the name always shows (QA: 0 px at 1100 and 1280).
    await page.getByRole("region", { name: /^Barrow Deeps 4 \(10\)$/ }).getByRole("button", { name: /^Select / }).first().click();
    await expect(page.locator("[data-selection]")).toBeVisible();
    expect((await box(page, "[data-bench-drop]")).y).toBeGreaterThan(bench.y);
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
