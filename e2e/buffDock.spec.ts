// The Lineup Builder's buffs strip (the owner's final design, 2027-01-02): always
// on screen along the foot of the page, beside the Bench on a computer and
// above the Undo / Save bar on a phone. Show slides the panel up; a raid picked
// there (or by its card's All buffs) scrolls its card to the top with an
// outline drawn whole; pressing a buff lights who brings it and the panel stays;
// ‹ › and ← → step; Esc steps back one thing at a time. Also the names on
// plates: last names show on a card only where every plate there fits them.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs } from "./helpers.js";
import { bigNight, send } from "./lineupNights.js";

const SHOTS = process.env.LINEUP_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/dock-${name}.png` });
};
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 820;
const dockOf = (page: Page) => page.getByRole("region", { name: "Buffs", exact: true });
type Rect = { x: number; y: number; width: number; height: number; top: number; bottom: number; left: number; right: number };
const rect = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => (el as unknown as { getBoundingClientRect(): { toJSON(): Rect } }).getBoundingClientRect().toJSON());

async function open(page: Page, request: Parameters<typeof reset>[0], baseURL: string, size?: { width: number; height: number }) {
  const { guildIds } = await reset(request, baseURL);
  await signInAs(page, "officer");
  const night = await bigNight(page, guildIds.main);
  if (size) await page.setViewportSize(size);
  await page.goto(`/lineup?night=${night}`);
  await expect(page.locator("[data-buffs-line]").first()).toBeVisible();
  return night;
}

test("on a computer the strip runs from the Bench's edge to the page's, and Show slides the panel up over the cards, never the Bench", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's strip.");
  await open(page, request, baseURL!, { width: 1440, height: 900 });
  const dock = dockOf(page);
  await expect(dock).toBeVisible();
  const bench = await rect(page, "[data-bench-drop]");
  const strip = await rect(page, "[data-dock]");
  expect(Math.round(strip.left)).toBe(Math.round(bench.right + 12));
  expect(strip.right).toBeLessThanOrEqual(1440);
  // Folded, only its top shows, and its list can't be reached.
  const list = dock.locator("[data-dock-list]");
  await expect(list).toHaveAttribute("inert", "");
  const folded = await dock.boundingBox();
  expect(900 - folded!.y).toBeLessThanOrEqual(80);
  await expect(dock.locator("[data-dock-buff]")).toHaveText("Pick a buff");
  await expect(dock.locator("[data-dock-where]")).toHaveText("Light up who brings each one");
  await shot(page, "1440-folded");
  const toggle = dock.locator("[data-dock-toggle]");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(list).not.toHaveAttribute("inert");
  await page.waitForTimeout(400);
  // Open: max(260 px, 36vh) tall, every buff with a count, the Bench still whole and in full view.
  const up = (await dock.boundingBox())!;
  expect(Math.round(up.height)).toBe(Math.round(Math.max(260, 0.36 * 900)));
  expect(900 - up.y).toBeGreaterThanOrEqual(up.height - 2);
  await expect(dock.locator('[data-dock-section="Resistances"]')).toBeVisible();
  const benchNow = await rect(page, "[data-bench-drop]");
  expect(benchNow.right).toBeLessThan(up.x);
  await shot(page, "1440-open-all");
  // The cards can always be scrolled up out from under it.
  const scroller = page.locator("[data-card-scroll]");
  await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
  await scroller.evaluate((el) => {
    const box = el as unknown as { scrollTop: number; scrollHeight: number };
    box.scrollTop = box.scrollHeight;
  });
  const last = await page.locator("[data-raid-card]").last().boundingBox();
  expect(last!.y + last!.height).toBeLessThanOrEqual(up.y + 1);
  // Hide folds it again.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(list).toHaveAttribute("inert", "");
});

test("a raid's All buffs picks it: its card comes to the top of the cards with a whole outline, and its list puts missing first", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's strip.");
  await open(page, request, baseURL!, { width: 1440, height: 900 });
  await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
  const card4 = page.getByRole("region", { name: "Barrow Deeps 4 (10)" });
  await card4.getByRole("button", { name: /^All buffs, / }).click();
  const dock = dockOf(page);
  await expect(dock.getByRole("button", { name: /^Barrow 4\b/ })).toHaveAttribute("aria-pressed", "true");
  await expect(dock.locator("[data-dock-toggle]")).toHaveAttribute("aria-expanded", "true");
  await expect(card4).toHaveAttribute("data-picked", "");
  await page.waitForTimeout(900);
  // Scrolled to the top of the cards area, and the outline inside its border, so nothing clips it (the owner).
  const area = await rect(page, "[data-card-scroll]");
  const card = (await card4.boundingBox())!;
  expect(Math.abs(card.y - area.top)).toBeLessThanOrEqual(8);
  expect(card.x).toBeGreaterThanOrEqual(area.left);
  expect(card.x + card.width).toBeLessThanOrEqual(area.right);
  await expect(card4).toHaveCSS("outline-offset", "-2px");
  await expect(card4).toHaveCSS("outline-style", "solid");
  await shot(page, "1440-picked-barrow4");
  // Missing first, in amber, then covered with a ✓; then group buffs and Blessings where there are any.
  const rows = dock.locator('[data-dock-section="Raid buffs"] [data-dock-row]');
  const tones = await rows.evaluateAll((els) => els.map((el) => (el as unknown as { getAttribute(n: string): string | null }).getAttribute("data-tone")));
  expect(tones.length).toBeGreaterThan(0);
  expect(tones.join(",")).toMatch(/^(missing,)*(have,?)*$/);
  // The card's line names the same count the picker shows.
  const picker = dock.getByRole("button", { name: /^Barrow 4\b/ });
  const missing = Number(((await picker.textContent()) ?? "").match(/(\d+) missing/)?.[1] ?? 0);
  expect(await dock.locator('[data-dock-row][data-tone="missing"]').count()).toBeGreaterThanOrEqual(missing);
  // All raids drops the pick and the outline.
  await dock.getByRole("button", { name: "All raids" }).click();
  await expect(card4).not.toHaveAttribute("data-picked", "");
  // With focus still on a raid in the strip, ← → step and Esc steps back (engineering).
  await dock.getByRole("button", { name: /^Barrow 2\b/ }).click();
  await page.keyboard.press("ArrowRight");
  await expect(dock.locator("[data-dock-where]")).toHaveText(/· 1 of /);
  await page.keyboard.press("Escape");
  await expect(dock.getByRole("button", { name: "All raids" })).toHaveAttribute("aria-pressed", "true");
  // Picking again, then leaving the tab, drops it too.
  await dock.getByRole("button", { name: /^Barrow 2\b/ }).click();
  await expect(page.getByRole("region", { name: "Barrow Deeps 2 (10)" })).toHaveAttribute("data-picked", "");
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  await expect(dock.getByRole("button", { name: "All raids" })).toHaveAttribute("aria-pressed", "true");
  await expect(dock.getByRole("button", { name: /^Hyjal 1\b/ })).toBeVisible();
  await expect(dock.getByRole("button", { name: /^Barrow/ })).toHaveCount(0);
});

test("pressing a buff lights who brings it and the panel stays; ‹ › and the arrow keys step and wrap; Esc steps back one thing at a time", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's strip.");
  await open(page, request, baseURL!, { width: 1440, height: 900 });
  const dock = dockOf(page);
  await page.getByRole("region", { name: "Onyxia's Lair (40)" }).getByRole("button", { name: /^All buffs, / }).click();
  const first = dock.locator("[data-dock-row]").first();
  await first.getByRole("button").click();
  await expect(first.getByRole("button")).toHaveAttribute("aria-pressed", "true");
  await expect(dock.locator("[data-dock-toggle]")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".plate.lit").first()).toBeVisible();
  const where = dock.locator("[data-dock-where]");
  await expect(where).toHaveText(/^(Missing|Covered) · 1 of \d+$/);
  const total = Number((await where.textContent())!.match(/of (\d+)/)![1]);
  // The name is read out politely.
  await expect(dock.locator("[aria-live=polite]")).toHaveText(/^Lit: /);
  await dock.getByRole("button", { name: "Next buff" }).click();
  await expect(where).toHaveText(/· 2 of /);
  await dock.getByRole("button", { name: "Previous buff" }).click();
  await dock.getByRole("button", { name: "Previous buff" }).click();
  await expect(where).toHaveText(new RegExp(`· ${total} of ${total}$`));
  // The arrow keys do the same, from anywhere but a field, a picker or a tab row.
  await page.locator("body").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("ArrowRight");
  await expect(where).toHaveText(/· 1 of /);
  await shot(page, "1440-stepping");
  // Esc: first the picked raid goes, then the panel, then the light.
  await page.keyboard.press("Escape");
  await expect(dock.getByRole("button", { name: "All raids" })).toHaveAttribute("aria-pressed", "true");
  await expect(dock.locator("[data-dock-toggle]")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(dock.locator("[data-dock-toggle]")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".plate.lit").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".plate.lit")).toHaveCount(0);
  // ✕ turns the light off too.
  await dock.getByRole("button", { name: "Next buff" }).click();
  await expect(page.locator(".plate.lit").first()).toBeVisible();
  await dock.getByRole("button", { name: "Turn off the light" }).click();
  await expect(page.locator(".plate.lit")).toHaveCount(0);
  await expect(dock.getByRole("button", { name: "Turn off the light" })).toHaveCount(0);
});

test("the strip's controls take keyboard focus in reading order, and dragging from the Bench still works with the panel open", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's strip.");
  await open(page, request, baseURL!, { width: 1440, height: 900 });
  const dock = dockOf(page);
  await dock.getByRole("button", { name: "All raids" }).focus();
  const order: string[] = [];
  for (let i = 0; i < 5; i++) {
    order.push(await page.evaluate(() => {
      const el = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null; textContent: string | null } | null } }).document.activeElement;
      return (el?.getAttribute("aria-label") ?? el?.textContent ?? "").trim();
    }));
    await page.keyboard.press("Tab");
  }
  expect(order[0]).toBe("All raids");
  expect(order.indexOf("Previous buff")).toBeGreaterThan(0);
  expect(order.indexOf("Next buff")).toBe(order.indexOf("Previous buff") + 1);
  expect(order.some((o) => o.startsWith("Show"))).toBe(true);
  await dock.locator("[data-dock-toggle]").click();
  // The panel covers the cards' foot, never the Bench: a Bench row drags onto an open spot above it.
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  const row = page.locator("[data-bench-row]").first();
  const name = ((await row.locator("[data-nm]").textContent()) ?? "").trim().split(/\s/)[0]!;
  const spot = page.getByRole("region", { name: "Hyjal Summit 2 (20)" }).getByRole("button", { name: /^Open spot/ }).first();
  // Brought up near the top of the cards, above the open panel.
  await spot.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "center" }));
  await page.waitForTimeout(200);
  const from = (await row.boundingBox())!;
  const to = (await spot.boundingBox())!;
  const dockTop = (await dock.boundingBox())!.y;
  expect(to.y + to.height).toBeLessThan(dockTop);
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByRole("region", { name: "Hyjal Summit 2 (20)" }).locator("[data-nm]").filter({ hasText: name }).first()).toBeVisible();
});

test("on a phone the strip sits above the Undo / Save bar, and each missing buff names who on the Bench could bring it", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's strip.");
  await open(page, request, baseURL!);
  const dock = dockOf(page);
  const bar = await rect(page, "[data-phone-bar]");
  const strip = (await dock.boundingBox())!;
  expect(Math.round(strip.x)).toBe(0);
  // Folded, its top sits right on the bar.
  const head = await dock.locator("[data-dock-stepper]").boundingBox();
  expect(head!.y + head!.height).toBeLessThanOrEqual(bar.top + 1);
  await page.getByRole("tab", { name: /^Barrow 1/ }).click();
  await page.getByRole("button", { name: /^All buffs, / }).first().click();
  await expect(dock.locator("[data-dock-toggle]")).toHaveAttribute("aria-expanded", "true");
  const givers = dock.locator("[data-bench-givers]");
  if (await dock.locator('[data-dock-row][data-tone="missing"]').count()) await expect(givers.first()).toHaveText(/^(Bench: .+|Nobody on the Bench)$/);
  await shot(page, "390-open-barrow");
  // The page scrolls far enough to bring its last line above the open panel.
  await page.mouse.wheel(0, 20_000);
  await page.waitForTimeout(300);
  const line = (await page.locator("[data-buffs-line]").last().boundingBox())!;
  expect(line.y + line.height).toBeLessThanOrEqual((await dock.boundingBox())!.y + 1);
});

// Names on plates (the owner, 2027-01-02): a card shows last names only where every plate on it fits them, so neighbours
// always match; the spec and the rank mark shrink per plate. The longest first name always shows whole.
for (const w of [840, 1024, 1280, 1440, 2271]) {
  test(`at ${w}: last names show on a whole card or not at all, and no first name is ever cut`, async ({ page, request, baseURL }) => {
    test.skip(isPhone(page), "The computer's cards.");
    await open(page, request, baseURL!, { width: w, height: 900 });
    for (const tab of [/^Onyxia's Lair/, /^Hyjal Summit/, /^Barrow Deeps/]) {
      await page.getByRole("button", { name: tab }).first().click();
      await page.waitForTimeout(150);
      const cards = page.locator("[data-raid-card]");
      for (let i = 0; i < (await cards.count()); i++) {
        const levels = await cards.nth(i).locator("[data-groups] [data-level]").evaluateAll((els) => els.map((el) => Number((el as unknown as { getAttribute(n: string): string | null }).getAttribute("data-level"))));
        const full = levels.filter((l) => l === 0).length;
        expect(full === 0 || full === levels.length).toBe(true);
      }
      const cut = await page.locator("[data-nm] > span:first-child").evaluateAll((els) => (els as unknown as { scrollWidth: number; clientWidth: number; textContent: string | null }[]).filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
      expect(cut).toEqual([]);
    }
  });
}

// What everyone sees once it's published follows the same rule (engineering): one card, last names on every plate or none.
for (const w of [390, 1440]) {
  test(`at ${w}: a published lineup shows last names on a whole card or not at all`, async ({ page, request, baseURL }) => {
    test.skip(isPhone(page) !== w < 820, "One size a project.");
    const night = await open(page, request, baseURL!);
    type S = { version: number; raids: { id: string }[]; spots: { raidId: string; group: number; slot: number; key: string; spec: string }[] };
    const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as S;
    const spots = sheet.spots.map(({ raidId, group, slot, key, spec }) => ({ raidId, group, slot, key, spec }));
    expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
    await page.setViewportSize({ width: w, height: 900 });
    for (const raid of sheet.raids) {
      await page.goto(`/lineup?night=${night}&raid=${raid.id}`);
      await expect(page.locator("[data-level]").first()).toBeVisible();
      await page.waitForTimeout(150);
      const levels = await page.locator("section [data-level]").evaluateAll((els) => els.map((el) => Number((el as unknown as { getAttribute(n: string): string | null }).getAttribute("data-level"))));
      const full = levels.filter((l) => l === 0).length;
      expect(levels.length).toBeGreaterThan(4);
      expect(full === 0 || full === levels.length, `${raid.id}: ${levels.join(",")}`).toBe(true);
    }
  });
}

test("with the strip open, a notice and its Undo sit above it, and a low card's ··· menu opens over it (QA)", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's strip.");
  await open(page, request, baseURL!, { width: 1440, height: 760 });
  const dock = dockOf(page);
  await dock.locator("[data-dock-toggle]").click();
  await expect(dock.locator("[data-dock-toggle]")).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Lock in and publish Onyxia's Lair" }).first().click();
  const banner = page.locator("[data-banner]");
  await expect(banner).toBeVisible();
  const b = (await banner.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual((await dock.boundingBox())!.y + 1);
  // Nothing covers its Undo: a trial click fails if anything is on top.
  await banner.getByRole("button", { name: /Undo/ }).click({ trial: true, timeout: 3000 });
  await page.keyboard.press("Escape");
  // The last Barrow card's ··· menu, with the strip open over the cards' foot.
  await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
  await dock.locator("[data-dock-toggle]").click();
  const last = page.locator("[data-raid-card]").last();
  await last.scrollIntoViewIfNeeded();
  await last.getByRole("button", { name: /options$/ }).click();
  const item = page.getByRole("menuitem").first();
  await expect(item).toBeVisible();
  await item.click({ trial: true, timeout: 3000 });
});

// QA (PR 138): on a narrow phone every buff's name and where line shows whole, for every raid and all of them, and Hide and ✕ stay in reach.
for (const w of [320, 360, 390]) {
  test(`at ${w}: every buff's name and line fit the strip, with Hide and ✕ beside or below them`, async ({ page, request, baseURL }) => {
    test.skip(!isPhone(page), "The phone's strip.");
    test.setTimeout(180_000); // every buff of every raid, one step at a time
    await open(page, request, baseURL!, { width: w, height: 760 });
    const dock = dockOf(page);
    const where = dock.locator("[data-dock-where]");
    const picks = dock.getByRole("group").getByRole("button");
    // A phone's picker holds All raids and the raid on screen, so each raid's tab in turn.
    const tabs = page.getByRole("tab", { name: /^(Onyxia|Hyjal|Barrow)/ });
    const tabCount = await tabs.count();
    expect(tabCount).toBeGreaterThan(1);
    let benchLines = 0;
    for (let t = 0; t < tabCount; t++) {
    await tabs.nth(t).click();
    for (let r = t ? 1 : 0; r < (await picks.count()); r++) {
      await picks.nth(r).click();
      await expect(picks.nth(r)).toHaveAttribute("aria-pressed", "true");
      // A short Blessing's line names who goes without in place of the count, so step until the first buff comes round again.
      const buff = dock.locator("[data-dock-buff]");
      await dock.getByRole("button", { name: "Next buff" }).click();
      await expect(buff).not.toHaveText("Pick a buff");
      const first = await buff.textContent();
      for (let i = 1; i <= 60; i++) {
        if (i > 1 && (await buff.textContent()) === first) break;
        expect(i, "the stepper comes round").toBeLessThan(60);
        const cut = await dock.locator("[data-dock-buff], [data-dock-where]").evaluateAll((els) =>
          els.flatMap((el) => {
            const e = el as unknown as { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; textContent: string | null };
            return e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1 ? [e.textContent] : [];
          }),
        );
        expect(cut, `tab ${t}, pick ${r}, buff ${i} at ${w}`).toEqual([]);
        // The lit buff's box in the list never covers who on the Bench brings it (QA).
        const lit = dock.locator("[data-dock-row]:has(> button[aria-pressed=true])");
        if (await lit.locator("[data-bench-givers]").count()) {
          benchLines++;
          const box = (await lit.locator("> button").boundingBox())!;
          expect((await lit.locator("[data-bench-givers]").boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height - 0.5);
        }
        // Hide and ✕ beside or below the name, never off the screen: checked on the first buff of each pick.
        if (i === 1) {
          for (const name of ["Next buff", "Previous buff", "Turn off the light"]) await dock.getByRole("button", { name }).click({ trial: true, timeout: 3000 });
          await dock.locator("[data-dock-toggle]").click({ trial: true, timeout: 3000 });
        }
        const was = await buff.textContent();
        await dock.getByRole("button", { name: "Next buff" }).click();
        await expect(buff).not.toHaveText(was!);
      }
      await dock.getByRole("button", { name: "Turn off the light" }).click();
    }
    }
    expect(benchLines).toBeGreaterThan(0);
    await shot(page, `${w}-narrow`);
  });
}
