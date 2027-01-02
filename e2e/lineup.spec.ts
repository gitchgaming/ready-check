// The lineup builder, at both sizes: opening it from the Night page,
// placing people (drag on a desktop, click then click, tap on a phone),
// switching MS and OS, Undo, Save draft and Publish night, what a raider
// sees once it's published (and never the draft), someone else's save, and
// that only officers open the sheet.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs, signInAsMember } from "./helpers.js";

// The page's own globals, inside page.evaluate (the tests compile without the DOM's types).
type Styled = { backgroundColor: string };
declare const getComputedStyle: (el: unknown) => Styled;
declare const document: { documentElement: { scrollHeight: number } };
declare const window: { innerHeight: number };

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

const SHOTS = process.env.LINEUP_SHOTS;

/** A Mandatory night in three days with Onyxia, two Hyjal Summits and a Barrow Deeps, as the officer on this page. */
async function lineupNight(page: Page, guildId: string): Promise<{ night: string; teamId: string }> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (const instance of ["ONY", "HYJAL", "HYJAL", "BARROW"]) expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance })).toBe(201);
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.raids.length === 4)!.id;
  return { night, teamId };
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;

/** The phone's way to place people (the owner's Version 3): an open spot opens the Bench, each tap places the next. */
async function phoneAdd(page: import("@playwright/test").Page, times = 1) {
  await page.getByRole("button", { name: /^Open spot/ }).first().click();
  const dialog = page.getByRole("dialog");
  for (let i = 0; i < times; i++) await dialog.getByRole("button", { name: /^Add to group \d: / }).first().click();
  if (await dialog.count()) await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
}

test("an officer opens the lineup from the Night page, places people, saves a draft and it stays", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/night?id=${night}`);
  await page.getByRole("link", { name: "Open lineup" }).click();
  await expect(page).toHaveURL(new RegExp(`/lineup\\?night=${night}`));
  await expect(page.getByText("Nothing saved yet")).toBeVisible();
  // Always: when a locked-in raid posts in Discord (the owner).
  await expect(page.locator("[data-discord-hint]").first()).toContainText(/Discord it posts below the schedule post (24 hours before the night|a minute after you lock it in)/);
  if (isPhone(page)) {
    await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
    // An open spot opens the Bench; it stays open and moves on to the next spot (the owner).
    await page.getByRole("button", { name: /^Open spot/ }).first().click();
    const add = page.getByRole("dialog").getByRole("button", { name: /^Add to group 1: / });
    const first = (await add.first().getAttribute("aria-label"))!.replace("Add to group 1: ", "");
    await add.first().click();
    await add.first().click();
    await expect(page.getByRole("dialog").getByRole("status")).toContainText(/placed\. \d+ tanks?, \d+ healers?, \d+ damage\./);
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("button", { name: /^Open spot/ })).toHaveCount(3);
    await expect(page.getByRole("button", { name: new RegExp(`^Select ${first.split(" ")[0]}`) }).first()).toBeVisible();
  } else {
    await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
    const bench = page.getByRole("region", { name: /^Bench for/ });
    const person = bench.locator("[data-bench-row]").nth(0);
    // Click, then click an open spot.
    await person.click();
    await page.getByRole("button", { name: /^Place / }).first().click();
    // Drag another onto the next open spot.
    const drag = bench.locator("[data-bench-row]").nth(1);
    const target = page.getByRole("button", { name: /^Open spot 2, Hyjal Summit 1, group 1$/ });
    await drag.hover();
    await page.mouse.down();
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 10, { steps: 8 });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    // dnd-kit swallows clicks for 50 ms after a drop; a person is never that quick.
    await page.waitForTimeout(100);
    await expect(page.getByText("2/20").first()).toBeVisible();
  }
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  // The last change is Undo's tooltip (layout B has no line for it).
  if (!isPhone(page)) await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveAttribute("title", /^Undo: /);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /^Draft saved$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  if (!isPhone(page)) await expect(page.getByRole("button", { name: /^Hyjal Summit/ })).toContainText("2/40 placed");
});

test("Undo takes back each change, by button and by Ctrl+Z, and MS or OS switches the spec played", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The keyboard shortcut is a desktop one; the phone's Undo is in its bottom bar.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const bench = page.getByRole("region", { name: /^Bench for/ });
  for (let i = 0; i < 3; i++) {
    await bench.locator("[data-bench-row]").nth(1).click();
    await page.getByRole("button", { name: /^Place / }).first().click();
  }
  await expect(page.getByText("3/40", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("2/40", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(page.getByText("1/40", { exact: true })).toBeVisible();
  // The gold-ring key is always there (the owner's decision).
  await expect(page.getByText("Gold ring", { exact: true })).toBeVisible();
  // Someone with an OS: their grey badge plays it, with a gold ring.
  const osBadge = page.getByRole("button", { name: /^Play .+ instead$/ }).first();
  await expect(osBadge).toBeVisible();
  await osBadge.click();
  await expect(page.getByText(/ plays /).first()).toBeVisible();
  // The badge now playing is ringed in gold.
  await expect(page.getByRole("button", { name: /^OS · .+ · playing$/ }).first()).toHaveClass(/os-ring/);
  await expect(page.getByText("Gold ring", { exact: true })).toBeVisible();
});

test("on a phone, a placed person's panel swaps them, moves them to another group or takes them out, and a grey badge adds someone on OS", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's own flow.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
  const open = page.getByRole("button", { name: /^Open spot/ });
  await open.first().click();
  const dialog = page.getByRole("dialog");
  const add = dialog.getByRole("button", { name: /^Add to group 1: / });
  const name = (await add.first().getAttribute("aria-label"))!.replace("Add to group 1: ", "");
  await add.first().click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(open).toHaveCount(4);
  // Swap with someone: the Bench opens for their spot, and a tap puts someone in for them.
  await page.getByRole("button", { name: `Select ${name}` }).click();
  await dialog.getByRole("button", { name: /^Swap with someone/ }).click();
  const swap = dialog.getByRole("button", { name: /^In for / });
  const other = (await swap.first().getAttribute("aria-label"))!.replace(/^In for [^:]+: /, "");
  await swap.first().click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Select ${other}` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Select ${name}` })).toHaveCount(0);
  await expect(open).toHaveCount(4);
  // Move to another group.
  await page.getByRole("button", { name: `Select ${other}` }).click();
  await dialog.getByRole("button", { name: /^Move to another group/ }).click();
  await dialog.getByRole("button", { name: /^Group 2 · / }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Select ${other}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Group 2", pressed: true })).toBeVisible();
  await expect(open).toHaveCount(4);
  // Take out: focus goes back to the group's tab, never the page's top (QA).
  await page.getByRole("button", { name: `Select ${other}` }).click();
  await dialog.getByRole("button", { name: /^Take out of/ }).click();
  await expect(open).toHaveCount(5);
  await expect.poll(() => page.evaluate(() => { const el = (globalThis as unknown as { document: { activeElement: { tagName: string; getAttribute(n: string): string | null } | null } }).document.activeElement; return el ? `${el.tagName}:${el.getAttribute("aria-label") ?? el.getAttribute("data-group-tab") ?? ""}` : ""; })).toMatch(/^BUTTON:Group \d$/);
  // A grey OS badge on the Bench adds them playing their OS; focus goes back to the open spot's place.
  await page.getByRole("button", { name: "Group 1" }).click();
  await open.first().click();
  const os = dialog.getByRole("button", { name: /^Play .+ instead$/ });
  await expect(os.first()).toBeVisible();
  await os.first().click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(open).toHaveCount(4);
  await expect(page.getByRole("button", { name: /^OS · .+ · playing$/ }).first()).toBeVisible();
});

test("on a phone, the Bench panel keeps the card's top row in sight, closes on Escape or a tap outside, and gives focus back", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's own panel.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  for (const [w, h] of [[390, 844], [360, 640]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/lineup?night=${night}`);
    const spot = page.getByRole("button", { name: /^Open spot/ }).nth(2);
    await spot.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // The top row (name, status and totals) shows above the panel, never under it.
    const row = (await page.locator("[data-role-totals]").first().boundingBox())!;
    expect(row.y, `${w} × ${h}`).toBeGreaterThanOrEqual(0);
    expect(row.y + row.height, `${w} × ${h}`).toBeLessThanOrEqual((await dialog.boundingBox())!.y);
    // Focus stays in the panel.
    for (let i = 0; i < 30; i++) await page.keyboard.press("Tab");
    expect(await dialog.evaluate((d) => d.contains((d as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement as never))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(spot).toBeFocused();
    // A tap on the top row closes it too, as a tap outside; its lock doesn't respond.
    await spot.click();
    await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("[data-locked-in]")).toHaveCount(0);
  }
});

test("on a phone, the ··· menu holds Change order, colors and buffs, and a full group says so", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's own menu.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
  await expect(page.getByRole("button", { name: "Show buffs" })).toHaveCount(0);
  const more = page.getByRole("button", { name: /^More: / });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Class colors" }).click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(page.getByRole("button", { name: "Role colors" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Role colors" })).toHaveCount(0);
  // Fill group 1: the Bench closes when it's full, and the card says so with the next group.
  await phoneAdd(page, 5);
  await expect(page.getByText("Group 1 is full")).toBeVisible();
  await page.getByRole("button", { name: /^Go to group 2/ }).click();
  await expect(page.getByRole("button", { name: "Group 2", pressed: true })).toBeVisible();
  // From group 2, a full group 1 can't be picked to move to.
  await phoneAdd(page);
  await page.getByRole("button", { name: /^Select / }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Move to another group/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /^Group 1 · 0 open/ })).toBeDisabled();
});

test("placing by mouse or tap never scrolls: the Bench and the phone page stay where they were", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  if (!isPhone(page)) {
    const scroller = page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").first().locator("xpath=ancestor::div[@tabindex='0'][1]");
    const rows = page.locator("[data-bench-row]");
    const n = await rows.count();
    // Picking someone near the foot scrolls the Bench down to them (the click's own doing).
    await rows.nth(n - 8).click();
    const before = await scroller.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    expect(before).toBeGreaterThan(100);
    await page.getByRole("button", { name: /^Place / }).first().click();
    await page.waitForTimeout(300);
    const after = await scroller.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    expect(Math.abs(after - before)).toBeLessThan(40);
  } else {
    await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
    await page.mouse.wheel(0, 2000);
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => (globalThis as unknown as { scrollY: number }).scrollY);
    expect(before).toBeGreaterThan(50);
    // The Bench may bring the card's top row into sight, and puts the page back on close.
    await page.getByRole("button", { name: /^Open spot/ }).last().click();
    await page.getByRole("dialog").getByRole("button", { name: /^Add to group 1: / }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => (globalThis as unknown as { scrollY: number }).scrollY);
    expect(Math.abs(after - before)).toBeLessThan(80);
  }
});

test("by keyboard, Enter on a benched person places them and focus returns to the Bench", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's keyboard flow.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const bench = page.getByRole("region", { name: /^Bench for/ });
  const first = bench.locator("[data-bench-row]").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("1/40", { exact: true })).toBeVisible();
  await expect(bench.locator("[data-bench-row]").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("2/40", { exact: true })).toBeVisible();
  // Picking a plate and a spot by keyboard keeps focus on the plate that moved.
  await page.getByRole("button", { name: /^Select / }).first().focus();
  await page.keyboard.press("Space");
  const open = page.getByRole("button", { name: /^Place / }).last();
  await open.focus();
  await page.keyboard.press("Space");
  await expect(page.locator(":focus")).toHaveAttribute("aria-label", /^Select /);
});

test("a picked person's player card sits above the Bench, pushes it down, and always shows their attendance", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's box.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/lineup?night=${night}`);
  const benchRegion = page.getByRole("region", { name: /^Bench for/ });
  const before = await benchRegion.boundingBox();
  await benchRegion.locator("[data-bench-row]").first().click();
  const picked = page.locator("[data-selection]");
  await expect(picked).toBeVisible();
  // Above the Bench, which it pushes down (the owner, 2027-01-02), and headed Player card.
  await expect(picked.getByRole("heading", { name: "Player card" })).toBeVisible();
  await expect(picked.locator("[data-pc-pct]")).toBeVisible();
  const bench = (await benchRegion.boundingBox())!;
  const space = (await page.locator("[data-player-card]").boundingBox())!;
  expect(space.y + space.height).toBeLessThanOrEqual(bench.y);
  expect(bench.y).toBeGreaterThanOrEqual(before!.y);
  const mine = (await picked.boundingBox())!;
  // As wide as the Bench's one-plate column (267 px under 1800, the fluid layout).
  expect(mine.width).toBeGreaterThanOrEqual(260);
});

test("the raids never move when someone is picked, switched or let go, and the Bench comes back, at every desktop size", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's top row.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080], [2560, 1300]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/lineup?night=${night}`);
    const bench = page.getByRole("region", { name: /^Bench for/ });
    const raid = page.getByRole("region", { name: /^\w.* \(\d+\)$/ }).first();
    await expect(bench.locator("[data-bench-row]").first()).toBeVisible();
    const cards = page.getByRole("group", { name: /raids/i }).first().getByRole("button");
    // The raids, every raid card and Change order: nothing moves (the owner). The player card pushes only the Bench down (2027-01-02).
    const benchAt = await bench.boundingBox();
    const where = async () => [await raid.boundingBox(), ...(await cards.evaluateAll((els) => els.map((e) => { const r = (e as unknown as { getBoundingClientRect(): { x: number; y: number; width: number; height: number } }).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))), await page.getByRole("button", { name: "Change order" }).boundingBox()];
    const still = await where();
    // Every raid card's text fits: nothing wraps into being cut (UX, at 1280 with all three cards).
    for (const cut of await cards.evaluateAll((els) => els.map((e) => { const el = e as unknown as { scrollHeight: number; clientHeight: number; textContent: string }; return el.scrollHeight > el.clientHeight + 1 ? el.textContent : ""; }))) expect(cut, `${w}: card text cut`).toBe("");
    // The longest name, then someone else, then Done.
    await bench.locator("[data-bench-row]").filter({ hasText: "Mwwyndomwrah" }).click();
    await expect(page.locator("[data-selection]")).toBeVisible();
    expect(await where(), `${w}: picked`).toEqual(still);
    await bench.locator("[data-bench-row]").first().click();
    expect(await where(), `${w}: switched`).toEqual(still);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("[data-selection]")).toHaveCount(0);
    expect(await where(), `${w}: done`).toEqual(still);
    expect(await bench.boundingBox(), `${w}: the Bench back where it was`).toEqual(benchAt);
  }
});

test("the Bench is only as tall as what's on it, and still takes a drop anywhere below it (the owner)", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's Bench.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/lineup?night=${night}`);
  const bench = page.getByRole("region", { name: /^Bench for/ });
  const column = page.locator("[data-bench-drop]");
  await expect(bench.locator("[data-bench-row]").first()).toBeVisible();
  // Everyone on it: it fills the column and scrolls.
  const full = (await bench.boundingBox())!;
  expect(Math.abs(full.height - (await column.boundingBox())!.height)).toBeLessThanOrEqual(1);
  // One class: it shrinks, from the same top, and never below the raids' top.
  await page.getByRole("group", { name: "Show one class on the bench" }).getByRole("button").filter({ hasText: /^Priest/ }).click();
  const few = (await bench.boundingBox())!;
  expect(few.y).toBe(full.y);
  // Called out stays at its foot, even when empty (the owner), so it shrinks a little less.
  expect(few.height).toBeLessThan(full.height - 30);
  // Place one, then drag them back into the empty space under the Bench.
  const rows = bench.locator("[data-bench-row]");
  const n = await rows.count();
  await rows.first().click();
  await page.getByRole("button", { name: /^Place / }).first().click();
  await expect(rows).toHaveCount(n - 1);
  await page.locator("[data-spot]").first().hover();
  await page.mouse.down();
  const col = (await column.boundingBox())!;
  const below = (await bench.boundingBox())!;
  await page.mouse.move(col.x + col.width / 2, below.y + below.height + 60, { steps: 8 });
  await page.mouse.move(col.x + col.width / 2, below.y + below.height + 80, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  await expect(rows).toHaveCount(n);
});

test("class pills narrow the Bench together with the role filters", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's Bench.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const benchRegion = page.getByRole("region", { name: /^Bench for/ });
  const rows = benchRegion.locator("[data-bench-row]");
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  const pills = page.getByRole("group", { name: "Show one class on the bench" }).getByRole("button");
  const priest = pills.filter({ hasText: /^Priest/ });
  await priest.click();
  await expect(priest).toHaveAttribute("aria-pressed", "true");
  const priests = await rows.count();
  expect(priests).toBeGreaterThan(0);
  expect(priests).toBeLessThan(all);
  await benchRegion.getByRole("button", { name: /^Healers \d+$/ }).click();
  const healers = await rows.count();
  expect(healers).toBeLessThanOrEqual(priests);
  // Pressed again, the pill lets go.
  await priest.click();
  await expect(priest).toHaveAttribute("aria-pressed", "false");
  expect(await rows.count()).toBeGreaterThanOrEqual(healers);
});

test("selecting a buff in the buffs strip lights everyone who can bring it, on the Bench and in every raid, until it's pressed again", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's buffs.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const bench = page.getByRole("region", { name: /^Bench for/ });
  for (let i = 0; i < 3; i++) {
    await bench.locator("[data-bench-row]").first().focus();
    await page.keyboard.press("Enter");
  }
  await expect(page.getByText("3/40", { exact: true })).toBeVisible();
  // No Show buffs any more: the raid's All buffs opens the strip's panel on that raid (the owner, 2027-01-02).
  await expect(page.getByRole("button", { name: /Show buffs/ })).toHaveCount(0);
  const raid = page.getByRole("region", { name: /^\w.* \(\d+\)$/ }).first();
  await raid.getByRole("button", { name: /^All buffs, / }).click();
  const dock = page.getByRole("region", { name: "Buffs", exact: true });
  await expect(dock.getByRole("button", { name: /^Hide/ })).toHaveAttribute("aria-expanded", "true");
  for (const name of ["Raid buffs", "Boss debuffs", "Utility"]) await expect(dock.locator(`[data-dock-section="${name}"]`)).toBeVisible();
  const pill = dock.getByRole("button", { name: /^Power Word: Fortitude: light everyone/ }).first();
  await expect(pill).toHaveAccessibleName(/\d+ tonight\)$/);
  await pill.click();
  await expect(pill).toHaveAttribute("aria-pressed", "true");
  // The panel stays open, and the strip names the lit buff.
  await expect(dock.locator("[data-dock-buff]")).toHaveText("Power Word: Fortitude");
  await expect(dock.getByRole("button", { name: /^Hide/ })).toBeVisible();
  // Every Priest on the Bench is lit, and nobody else.
  const priests = bench.locator("[data-bench-row]").filter({ hasText: /Priest|Holy|Discipline|Shadow/ });
  await expect(bench.locator("[data-bench-row].lit").first()).toBeVisible();
  expect(await bench.locator("[data-bench-row].lit").count()).toBeGreaterThanOrEqual(1);
  expect(await bench.locator("[data-bench-row].lit").count()).toBeLessThanOrEqual(await priests.count());
  // The raid's ··· is always furthest right in its heading (the owner).
  const menuBox = await raid.locator("[data-raid-controls] button[aria-haspopup]").first().boundingBox();
  const countBox = await raid.locator("[data-raid-controls]").getByText(/^\d+\/\d+$/).first().boundingBox();
  expect(menuBox!.x).toBeGreaterThan(countBox!.x);
  // The owner's pick: a moving ring on those lit, everyone else dimmed to 30%, no blink.
  const lit = bench.locator("[data-bench-row].lit").first();
  const ring = await lit.evaluate((el) => {
    const g = globalThis as unknown as { getComputedStyle(e: unknown, p?: string): { animationName: string; content: string; opacity: string } };
    return { name: g.getComputedStyle(el, "::after").animationName, content: g.getComputedStyle(el, "::after").content, opacity: g.getComputedStyle(el).opacity };
  });
  expect(ring).toEqual({ name: "ring-turn", content: '""', opacity: "1" });
  const other = bench.locator("[data-bench-row]:not(.lit)").first();
  await expect(other).toHaveCSS("opacity", "0.3");
  // Pressed again, everything goes back.
  await pill.click();
  await expect(pill).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".plate.lit")).toHaveCount(0);
  await expect(other).toHaveCSS("opacity", "1");
});

test("being signed out keeps unsaved changes: signing in again in the same tab brings them back", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await page.context().clearCookies();
  page.on("dialog", (d) => void d.accept());
  await signInAs(page, "officer");
  await page.goto(`/lineup?night=${night}`);
  await expect(page.getByRole("status").filter({ hasText: "unsaved changes from before are back" })).toBeVisible();
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await expect(page.getByText("1/40", { exact: true })).toBeVisible();
  // Saved, nothing is kept: a fresh visit opens plainly.
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Draft saved$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Draft saved", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "from before are back" })).toHaveCount(0);
});

test("kept unsaved work never empties a raid that left and came back while it was kept, and keeps a changed order", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string }[] };
  const h1 = sheet.raids.find((r) => r.instance === "HYJAL")!;
  const spots = [0, 1, 2].map((i) => ({ raidId: h1.id, group: 1, slot: i + 1, key: sheet.people[i + 10]!.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publish: false })).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  // An unsaved change on Onyxia and a new card order.
  await page.locator("[data-bench-row]").first().focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Change order" }).click();
  await page.getByRole("button", { name: "Move Barrow up" }).click();
  // Hyjal 1 closes while the sheet is open, then reopens while the officer is away.
  expect(await send(page, `/api/dated-raids/${h1.id}/close`, "POST", {})).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: "left this night" })).toBeVisible();
  page.on("dialog", (d) => void d.accept());
  await page.goto("/");
  expect(await send(page, `/api/dated-raids/${h1.id}/reopen`, "POST", {})).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  await expect(page.getByRole("status").filter({ hasText: "from before are back" })).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Draft saved$/ })).toBeVisible();
  const after = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { spots: { raidId: string }[]; cards: { instance: string }[] };
  expect(after.spots.filter((x) => x.raidId === h1.id)).toHaveLength(3);
  expect(after.spots.length).toBe(4);
  // The order changed before it was kept is the order saved.
  expect(after.cards.map((c) => c.instance)).toEqual(["ONY", "BARROW", "HYJAL"]);
});

/** A second night in the lineup night's lockout, with one Barrow Deeps: the first of a few days that lands in the same week. */
async function secondNight(page: Page, teamId: string, night: string): Promise<string> {
  for (const d of [1, 2, 4, 5]) {
    const date = new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "BARROW" })).toBe(201);
    const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
    const week = weeks.find((w) => w.nights.some((n) => n.id === night));
    const other = week?.nights.find((n) => n.id !== night && n.raids.length === 1);
    if (other) return other.id;
  }
  throw new Error("no second night in the lockout");
}

for (const away of [true, false]) {
  test(`a raid saved on another night and moved back shows what's saved now, ${away ? "after kept work comes back" : "on a sheet left open"}`, async ({ page, request, baseURL, browser }) => {
    test.skip(isPhone(page), "The same handling at both sizes.");
    const { guildIds } = await reset(request, baseURL!);
    await signInAs(page, "officer");
    const { night, teamId } = await lineupNight(page, guildIds.main);
    const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string }[] };
    const hy = sheet.raids.find((r) => r.instance === "HYJAL")!;
    const spots = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ raidId: hy.id, group: 1, slot: i + 1, key: sheet.people[from + i]!.key, spec: "MAIN" }));
    expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots: spots(0, 3), publish: false })).toBe(200);
    const nightB = await secondNight(page, teamId, night);
    await page.goto(`/lineup?night=${night}`);
    await page.locator("[data-bench-row]").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
    if (away) {
      page.on("dialog", (d) => void d.accept());
      await page.goto("/");
    }
    const leader = await (await browser.newContext({ baseURL })).newPage();
    await signInAs(leader, "leader");
    expect(await send(leader, `/api/dated-raids/${hy.id}/move`, "POST", { toNightId: nightB })).toBe(200);
    const b = (await apiGet(leader, `/api/raid-nights/${nightB}/lineup`)).body as { version: number; raids: { id: string }[] };
    expect(await send(leader, `/api/raid-nights/${nightB}/lineup`, "PUT", { version: b.version, order: b.raids.map((r) => r.id), spots: spots(20, 5), publish: false })).toBe(200);
    expect(await send(leader, `/api/dated-raids/${hy.id}/move`, "POST", { toNightId: night })).toBe(200);
    if (away) await page.goto(`/lineup?night=${night}`);
    await expect(page.getByRole("status").filter({ hasText: "changed since, so it shows what's saved now" })).toBeVisible({ timeout: 8000 });
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Draft saved$/ })).toBeVisible();
    const after = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { spots: { raidId: string }[] };
    expect(after.spots.filter((x) => x.raidId === hy.id)).toHaveLength(5);
    expect(after.spots).toHaveLength(6);
    await leader.context().close();
  });
}

test("kept unsaved work is only offered to the officer who made it", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  await page.locator("[data-bench-row]").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await page.context().clearCookies();
  page.on("dialog", (d) => void d.accept());
  await signInAs(page, "leader");
  await page.goto(`/lineup?night=${night}`);
  await expect(page.getByText("Nothing saved yet", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "from before are back" })).toHaveCount(0);
});

test("a change by someone else straight after this sheet's save still shows, within a few seconds", async ({ page, request, baseURL, browser }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[] };
  const leader = await (await browser.newContext({ baseURL })).newPage();
  await signInAs(leader, "leader");
  await page.goto(`/lineup?night=${night}`);
  await page.locator("[data-bench-row]").first().focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Draft saved$/ })).toBeVisible();
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  expect(await send(leader, `/api/dated-raids/${ony.id}/close`, "POST", {})).toBe(200);
  await expect(page.getByRole("button", { name: /^Onyxia's Lair/ })).toHaveCount(0, { timeout: 6000 });
  await leader.context().close();
});

test("leaving by a link with unsaved changes asks: Stay keeps them, Save draft and leave saves them", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  // In from the Night page, so the browser's Back stays on the site.
  await page.goto(`/night?id=${night}`);
  await page.getByRole("link", { name: "Open lineup" }).click();
  if (isPhone(page)) await phoneAdd(page);
  else {
    await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").nth(1).click();
    await page.getByRole("button", { name: /^Place / }).first().click();
  }
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("link", { name: "Back to the night" }).click();
  const dialog = page.getByRole("dialog", { name: "Leave with unsaved changes?" });
  await expect(dialog).toBeVisible();
  // Esc stays; focus goes back to the link they pressed.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the night" })).toBeFocused();
  await page.getByRole("link", { name: "Back to the night" }).click();
  // Tab stays inside the dialog, and Ctrl+Z undoes nothing behind it.
  for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
  expect(await dialog.evaluate((d) => d.contains((d as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement as never))).toBe(true);
  await page.keyboard.press("Control+z");
  await dialog.getByRole("button", { name: "Stay" }).click();
  // Browser Back asks too, straight after an Esc.
  await page.goBack();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goBack();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(/\/lineup\?/);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("link", { name: "Back to the night" }).click();
  await dialog.getByRole("button", { name: "Save draft and leave" }).click();
  await expect(page).toHaveURL(/\/night\?/);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { state: string; spots: unknown[] };
  expect(sheet.state).toBe("DRAFT");
  expect(sheet.spots).toHaveLength(1);
});

test("each class has its own stripe, and Class colors tints plates by class", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same styles at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  await expect(page.getByRole("region", { name: /^Bench for/ }).getByRole("button", { pressed: false }).first()).toBeVisible();
  const stripes = await page.getByRole("region", { name: /^Bench for/ }).locator(".plate-bar").evaluateAll((bars) => [...new Set(bars.map((b) => getComputedStyle(b).backgroundColor))]);
  expect(stripes.length).toBeGreaterThan(3);
  expect(stripes).not.toContain("rgb(82, 82, 91)");
  await page.getByRole("button", { name: "Class colors" }).click();
  const tints = () => page.getByRole("region", { name: /^Bench for/ }).locator(".plate").evaluateAll((plates) => new Set(plates.map((p) => getComputedStyle(p).backgroundColor)).size);
  await expect.poll(tints).toBeGreaterThan(3);
});

// The fluid layout (the owner, 2027-01-02) replaced the 340 px cap: cards fill the row, so a plate is as wide as its group
// column, never narrower than 203 px, and every plate in a card is the same width.
test("every plate in a card is the same width, never narrower than a group column's 203 px", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "A phone shows one group at a time.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  for (const width of [1280, 1920, 3440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`/lineup?night=${night}`);
    for (const card of [/^Onyxia's Lair/, /^Hyjal Summit/, /^Barrow Deeps/]) {
      await page.getByRole("button", { name: card }).first().click();
      const cards = page.locator("[data-raid-card]");
      for (let i = 0; i < (await cards.count()); i++) {
        const widths = await cards.nth(i).locator("[data-groups] [data-spot], [data-groups] button[aria-label^='Open spot']").evaluateAll((els) => els.map((e) => Math.round((e as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect().width)));
        expect(widths.length, `${card} at ${width}`).toBeGreaterThan(0);
        expect(Math.max(...widths) - Math.min(...widths), `${card} at ${width}`).toBeLessThanOrEqual(1);
        expect(Math.min(...widths), `${card} at ${width}`).toBeGreaterThanOrEqual(203 - 12);
      }
    }
  }
});

test("the raid cards at the top keep their own width at the left, even with one card on a wide screen", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "A desktop layout.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  for (const w of [1440, 2560]) {
    await page.setViewportSize({ width: w, height: 1000 });
    await page.goto(`/lineup?night=${night}`);
    const cards = page.getByRole("group", { name: /raids/i }).first().getByRole("button");
    await expect(cards.first()).toBeVisible();
    for (const box of await cards.evaluateAll((els) => els.map((e) => (e as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect().width))) expect(box).toBeLessThanOrEqual(381);
  }
});

test("at 1440 each Hyjal shows two groups side by side, and a 10's groups stay plate-sized", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "A phone shows one group at a time.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  const top = (name: RegExp) => page.getByRole("button", { name }).first().evaluate((e) => (e as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top);
  expect(await top(/^Open spot 1, Hyjal Summit 1, group 2$/)).toBe(await top(/^Open spot 1, Hyjal Summit 1, group 1$/));
});

test("on a short 1280 × 720 screen, picking someone still leaves room for at least four people on the Bench", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "A desktop size.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/lineup?night=${night}`);
  await page.locator("[data-bench-row]").first().click();
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
  await expect(page.locator("[data-selection] [data-pc-pct]")).toBeVisible();
  // The card is never cut (QA); the column scrolls to the Bench instead.
  await page.locator("[data-bench-drop]").scrollIntoViewIfNeeded();
  const scroller = page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").first().locator("xpath=ancestor::div[@tabindex='0'][1]");
  const box = (await scroller.boundingBox())!;
  const rows = await page.locator("[data-bench-row]").evaluateAll((els, b) => els.filter((e) => {
    const r = (e as unknown as { getBoundingClientRect(): { top: number; bottom: number } }).getBoundingClientRect();
    return r.top >= b.y - 1 && r.bottom <= b.y + b.height + 1;
  }).length, box);
  expect(rows).toBeGreaterThanOrEqual(4);
});

test("on a desktop the page itself never scrolls: the Bench and the raids scroll in their own panes", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "A phone scrolls the page.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  for (const size of [{ width: 1024, height: 768 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(size);
    await page.goto(`/lineup?night=${night}`);
    await expect(page.getByRole("region", { name: /^Bench for/ })).toBeVisible();
    const extra = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(extra, `${size.width}x${size.height}`).toBeLessThanOrEqual(1);
  }
});

test("a raid closed by someone else while the sheet is open leaves the sheet, the other placements stay, and Save works", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string }[] };
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots: [{ raidId: ony.id, group: 1, slot: 1, key: sheet.people[0]!.key, spec: "MAIN" }], publish: false })).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").nth(3).click();
  await page.getByRole("button", { name: /^Place / }).first().click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  expect(await send(page, `/api/dated-raids/${ony.id}/close`, "POST", {})).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: "left this night" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Onyxia's Lair/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Draft saved$/ })).toBeVisible();
  const saved = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { spots: { raidId: string }[] };
  expect(saved.spots).toHaveLength(1);
  expect(saved.spots[0]!.raidId).not.toBe(ony.id);
});

test("a cancelled night's sheet says so and nothing on it changes", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  expect(await send(page, `/api/raid-nights/${night}/cancel`, "POST", {})).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  await expect(page.getByRole("note").filter({ hasText: "cancelled, so its lineup can't change" })).toBeVisible();
  await expect(page.getByText(/^Publishing shows it|Raiders can't see lineups/)).toHaveCount(0);
  await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").nth(3).click();
  const place = page.getByRole("button", { name: /^Place / }).first();
  if (await place.count()) await place.click();
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  await expect(page.getByText("0/40", { exact: true })).toBeVisible();
});

test("removing one of two Hyjals while the sheet is open says the other was renumbered", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[] };
  await page.goto(`/lineup?night=${night}`);
  await expect(page.getByRole("button", { name: /^Hyjal Summit/ })).toBeVisible();
  const h1 = sheet.raids.find((r) => r.instance === "HYJAL")!;
  expect(await send(page, `/api/dated-raids/${h1.id}`, "DELETE", {})).toBeLessThan(300);
  await expect(page.getByRole("status").filter({ hasText: "The others were renumbered." })).toBeVisible();
});

test("on a phone the bottom bar fits at every width, and locking a raid in publishes it (the owner)", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's bottom bar.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const save = page.getByRole("button", { name: "Save draft", exact: true });
  const line = page.locator("[data-publish-line]");
  const fits = async () => {
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      for (const el of [save, line]) {
        const box = (await el.boundingBox())!;
        expect(box.x + box.width, `${width}px`).toBeLessThanOrEqual(width);
        expect(box.x, `${width}px`).toBeGreaterThanOrEqual(0);
      }
    }
  };
  await expect(line).toHaveText("Lock a raid to publish it");
  await fits();
  await phoneAdd(page);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await fits();
  await page.getByRole("button", { name: "Lock in and publish Onyxia's Lair" }).click();
  await expect(page.locator("[data-locked-in]")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Onyxia's Lair is locked in and published\./ }).first()).toBeVisible();
  await expect(line).toHaveText("1 of 4 published");
  await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
  await phoneAdd(page);
  await fits();
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { state: string; raidStatus: Record<string, string> };
  expect(sheet.state).toBe("PUBLISHED_DRAFT");
  expect(Object.values(sheet.raidStatus).filter((x) => x === "PUBLISHED")).toHaveLength(1);
});

test("on a phone nothing covers Undo or Save draft as the page scrolls (UX)", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's bottom bar.");
  test.setTimeout(120_000);
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  // With a raid locked in, as its heading then holds the most (QA review 7: 360 × 740 and 390 × 664 too).
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[] };
  const barrowId = sheet.raids.find((r) => r.instance === "BARROW")!.id;
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots: [], finalOn: [barrowId] })).toBe(200);
  for (const [w, h] of [[390, 844], [360, 740], [390, 664], [320, 568]] as const) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("tab", { name: /^Barrow/ }).first().click();
  await expect(page.getByRole("heading", { name: /^Barrow/ })).toBeVisible();
  const height = await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { scrollHeight: number } } }).document.documentElement.scrollHeight);
  for (let y = 0; y <= height; y += 40) {
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(50);
    for (const name of ["Undo", "Save draft"]) {
      const button = page.getByRole("button", { name, exact: true });
      const box = (await button.boundingBox())!;
      // The button itself is what's on top at its top edge and its middle.
      for (const at of [box.y + 2, box.y + box.height / 2]) {
        const top = await button.evaluate((el, p) => {
          const doc = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown } }).document;
          const hit = doc.elementFromPoint(p.x, p.y) as { closest?: (s: string) => unknown } | null;
          return hit === el || (hit?.closest?.("button") ?? null) === el;
        }, { x: box.x + box.width / 2, y: at });
        expect(top, `${name} at ${w} × ${h}, scroll ${y}`).toBe(true);
      }
    }
  }
  }
});

test("published, a raider sees their line and the raid's lineup, never a newer draft", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string; name: string }[]; version: number; postAt: string };
  // The night is more than a day off, so its Discord post waits, but raiders see it on the site at once (the owner).
  expect(Date.parse(sheet.postAt)).toBeGreaterThan(Date.now());
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  const spots = sheet.people.slice(0, 40).map((p, i) => ({ raidId: ony.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
  // A newer draft moves nobody raiders can see.
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 1, order: sheet.raids.map((r) => r.id), spots: spots.slice(1), publish: false })).toBe(200);
  await signInAsMember(page, `/night?id=${night}`);
  await expect(page.getByText("Your lineup")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open lineup" })).toHaveCount(0);
  // Raids published empty offer nothing to view.
  await expect(page.getByRole("link", { name: /Barrow|Hyjal/ })).toHaveCount(0);
  // Their own line opens the raid, or View when they aren't on it.
  await page.getByRole("link", { name: /^(View Onyxia's Lair lineup|Onyxia's Lair: group \d)/ }).first().click();
  await expect(page.getByRole("heading", { level: 2, name: /^Onyxia's Lair \(40\)/ })).toBeVisible();
  await expect(page.getByText(/^Published /)).toBeVisible();
  expect((await apiGet(page, `/api/raid-nights/${night}/lineup`)).status).toBe(403);
});

test("someone else's save since is refused, keeps this sheet, and Use theirs shows theirs", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "Once is enough: the refusal is the same at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string }[] };
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  // This officer changes the sheet first, so the other save can't be taken in quietly.
  const bench = page.getByRole("region", { name: /^Bench for/ });
  await bench.locator("[data-bench-row]").nth(3).click();
  await page.getByRole("button", { name: /^Place / }).nth(3).click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  // Another officer's save lands: the live update says so and keeps this sheet.
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots: [{ raidId: ony.id, group: 1, slot: 1, key: sheet.people[0]!.key, spec: "MAIN" }], publish: false })).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: "saved a newer version" })).toBeVisible();
  // Saving anyway is refused, since the sheet was opened before theirs.
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("alert")).toContainText("after you opened it");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Use theirs" }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
});

test("the lock publishes a raid, Undo takes it back, and ··· locks in and posts now; there's no Publish button (the owner)", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const phone = isPhone(page);
  const menu = async (raid: RegExp, item: string) => {
    await page.getByRole("button", { name: new RegExp(`^${raid.source} options$`) }).first().click();
    await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click();
  };
  const ony = page.locator("[data-raid-controls]").first();
  // The phone writes the status under the raid's name (the owner's v3), the desktop in its controls.
  const status = page.locator("[data-raid-status]").first();
  const line = page.locator("[data-publish-line]");
  // The desktop card has no "Not published" chip (the fluid layout): the open lock and the tab's "0/2 published" say it. The phone keeps its words.
  if (phone) await expect(status).toHaveText("Not published");
  else await expect(page.locator("[data-raid-card] [data-raid-status]")).toHaveCount(0);
  if (phone) await expect(line).toHaveText("Lock a raid to publish it");
  else await expect(line).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Publish/ })).toHaveCount(0);
  // The lock, last in the heading: a toggle, and the card doesn't move (the owner's L1).
  const lock = page.getByRole("button", { name: "Lock in and publish Onyxia's Lair" }).first();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await expect(lock).toHaveAttribute("title", "Lock in and publish Onyxia's Lair");
  const before = await page.getByRole("region", { name: /^Onyxia's Lair/ }).first().boundingBox();
  // Measured against the raid's own heading, which shares its row (the phone's row is sticky, so the page may shift under it).
  const title = page.getByRole("heading", { name: /^Onyxia/ }).first();
  const lockAt = (await lock.boundingBox())!;
  const titleAt = (await title.boundingBox())!;
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(ony.locator("[data-locked-in]")).toBeVisible();
  // Locking published it, and says so, with what's open and an Undo (UX).
  await expect(status).toHaveText("Published");
  if (phone) await expect(line).toHaveText("1 of 4 published");
  const done = page.locator("[data-banner]").filter({ hasText: /^Onyxia's Lair is locked in and published\. 40 spots open\. It posts to Discord / }).first();
  await expect(done).toBeVisible();
  // Said once (QA): the page's one live region reads it, and the message itself is no second live region.
  await expect(done).not.toHaveAttribute("role", /.+/);
  await expect(page.locator("p[aria-live]").first()).toContainText("Onyxia's Lair is locked in and published.");
  await expect(lock).toHaveAttribute("title", /^Locked in( by .+)?\. Press to unlock and edit\.$/);
  const after = (await page.getByRole("region", { name: /^Onyxia's Lair/ }).first().boundingBox())!;
  expect(after.width).toBe(before!.width);
  const lockNow = (await lock.boundingBox())!;
  const titleNow = (await title.boundingBox())!;
  expect([lockNow.x, Math.round(lockNow.y - titleNow.y)]).toEqual([lockAt.x, Math.round(lockAt.y - titleAt.y)]);
  // The message floats and takes no space, so the lock stays under the press, and it covers neither the lock nor the bottom bar (UX).
  if (!phone) expect(Math.round(lockNow.y)).toBe(Math.round(lockAt.y));
  const float = (await page.locator("[data-banner]").boundingBox())!;
  expect(float.y >= lockNow.y + lockNow.height || float.y + float.height <= lockNow.y).toBe(true);
  if (phone) {
    const undoBox = (await page.getByRole("button", { name: "Undo", exact: true }).boundingBox())!;
    expect(float.y + float.height).toBeLessThanOrEqual(undoBox.y);
  }
  // It sits after the ···.
  const menuBox = (await page.getByRole("button", { name: "Onyxia's Lair options" }).first().boundingBox())!;
  expect((await lock.boundingBox())!.x).toBeGreaterThan(menuBox.x);
  // Undo really undoes: raiders see nothing again, and it's unlocked.
  // By keyboard, and focus goes back to the raid's lock, never the page's body (QA).
  await page.getByRole("button", { name: "Undo locking in Onyxia's Lair" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Onyxia's Lair is unlocked, and raiders see what they saw before\.$/).first()).toBeVisible();
  await expect(lock).toBeFocused();
  if (phone) await expect(status).toHaveText("Not published");
  else await expect(page.locator("[data-raid-card] [data-raid-status]")).toHaveCount(0);
  await expect(ony.locator("[data-locked-in]")).toHaveCount(0);
  expect(Object.values(((await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raidStatus: Record<string, string> }).raidStatus)).not.toContain("PUBLISHED");
  await lock.click();
  await expect(status).toHaveText("Published");
  if (!phone) {
    await expect(page.locator("[data-card-status]").first()).toHaveText("Published");
    await expect(page.locator("[data-card-status]").nth(1)).toHaveText("0/2 published");
    // Locked in: its open spots stay Open, a press says so with Unlock, and it unlocks.
    await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").first().click();
    const open = page.getByRole("button", { name: /^Open spot 1, Onyxia's Lair, group 1$/ });
    await expect(open).toHaveText("Open");
    // Their card has loaded, so it's as tall as it will be.
    await expect(page.locator("[data-selection] [data-pc-counts]")).toBeVisible();
    // The line shows in the picked person's space: nothing on the sheet moves (UX, the owner).
    const where = async () => [await page.getByRole("region", { name: /^Bench for/ }).boundingBox(), await page.getByRole("region", { name: /^Onyxia's Lair \(40\)$/ }).boundingBox()];
    const still = await where();
    await open.click();
    await expect(page.locator("[data-locked-note]")).toContainText("Onyxia's Lair is locked in.");
    expect(await where()).toEqual(still);
    await expect(page.getByText("0/40", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(ony.locator("[data-locked-in]")).toHaveCount(0);
    // Unlocked, raiders keep what was published; an edit says Changes not published until it's locked in again.
    await expect(status).toHaveText("Published");
    const bench = page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").first();
    if ((await bench.getAttribute("aria-pressed")) !== "true") await bench.click();
    await page.getByRole("button", { name: /^Place / }).first().click();
    await expect(status).toHaveText("Changes not published");
    await lock.click();
    await expect(status).toHaveText("Published");
  }
  // Locked, ··· posts it to Discord; unlocked, it locks in and posts now.
  await page.getByRole("button", { name: "Onyxia's Lair options" }).first().click();
  await expect(page.getByRole("menuitem", { name: /^Post to Discord now/ })).toBeVisible();
  await page.keyboard.press("Escape");
  if (!phone) await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
  else await page.getByRole("tab", { name: /^Barrow/ }).first().click();
  await menu(/Barrow Deeps/, "Lock in and post now");
  if (phone) await expect(line).toHaveText("2 of 4 published");
  else await expect(page.locator("[data-card-status]").last()).toHaveText("Published");
  await page.reload();
  await expect(page.locator("[data-raid-controls]").first().locator("[data-locked-in]")).toBeVisible();
  await expect(page.locator("[data-raid-status]").first()).toHaveText("Published");
});

test("on a phone, a locked-in raid opens no choices for a person, only the line with Unlock (QA)", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's panels.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  type S = { raids: { id: string; instance: string }[]; people: { key: string; name: string }[] };
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as S;
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  const spots = sheet.people.slice(0, 5).map((p, i) => ({ raidId: ony.id, group: 1, slot: i + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, finalOn: [ony.id] })).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("tab", { name: /^Onyxia/ }).first().click();
  await page.getByRole("button", { name: /^Select / }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-locked-note]")).toContainText("Onyxia's Lair is locked in.");
});

test("a raider can't open the sheet", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const { night } = await lineupNight(page, guildIds.main);
  await signInAsMember(page, `/lineup?night=${night}`);
  await expect(page.getByText("Only officers build lineups.")).toBeVisible();
});

test("screenshots for review", async ({ page, request, baseURL }) => {
  test.skip(!SHOTS, "Only when LINEUP_SHOTS names a folder.");
  test.setTimeout(120_000);
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string; groups: number }[]; people: { key: string; role: string; offRole: string | null }[] };
  // Onyxia full, Hyjal 1 mostly full, Hyjal 2 half, Barrow empty; a few on OS.
  const byRole = (r: string) => sheet.people.filter((p) => p.role === r);
  const order = [...byRole("TANK"), ...byRole("HEALER"), ...byRole("DAMAGE")];
  const spots: { raidId: string; group: number; slot: number; key: string; spec: string }[] = [];
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  order.slice(0, 40).forEach((p, i) => spots.push({ raidId: ony.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  order.slice(0, 18).forEach((p, i) => spots.push({ raidId: h1!.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: p.offRole && i % 7 === 3 ? "OFF" : "MAIN" }));
  order.slice(18, 28).forEach((p, i) => spots.push({ raidId: h2!.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publish: false })).toBe(200);
  const sizes = isPhone(page) ? [{ w: 390, h: 844, n: "phone-390" }] : [{ w: 1280, h: 800, n: "desktop-1280" }, { w: 1440, h: 900, n: "desktop-1440" }, { w: 1920, h: 1080, n: "desktop-1920" }, { w: 3440, h: 1440, n: "ultrawide-3440" }];
  for (const s of sizes) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.goto(`/lineup?night=${night}`);
    if (!isPhone(page)) await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
    else await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${s.n}-hyjal.png`, fullPage: isPhone(page) });
    if (!isPhone(page)) {
      await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").nth(1).click();
      await page.locator("[data-dock-toggle]").click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/${s.n}-picked-buffs.png` });
      await page.getByRole("button", { name: /^Onyxia's Lair/ }).first().click();
      await page.getByRole("button", { name: "Class colors" }).click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/${s.n}-onyxia-class.png` });
      await page.getByRole("button", { name: "Role colors" }).click();
    }
  }
  // The read-only lineup everyone sees once it's published.
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 1, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
  await page.setViewportSize(isPhone(page) ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto(`/lineup?night=${night}&raid=${h1!.id}`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${isPhone(page) ? "phone-390" : "desktop-1440"}-readonly.png`, fullPage: true });
  if (!isPhone(page)) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/night?id=${night}`);
    await page.screenshot({ path: `${SHOTS}/night-page-officer.png`, fullPage: true });
  }
});

test("screenshots of publishing per raid and Locked in, for review", async ({ page, request, baseURL }) => {
  test.skip(!SHOTS, "Only when LINEUP_SHOTS names a folder.");
  test.setTimeout(180_000);
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night, teamId } = await lineupNight(page, guildIds.main);
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < 3; i++) expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "BARROW" })).toBe(201);
  type S = { version: number; raids: { id: string; instance: string }[]; people: { key: string; role: string; name: string }[] };
  const read = async () => (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as S;
  let sheet = await read();
  const order = sheet.raids.map((r) => r.id);
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const barrows = sheet.raids.filter((r) => r.instance === "BARROW");
  const ppl = sheet.people;
  const spots: { raidId: string; group: number; slot: number; key: string; spec: string }[] = [];
  const fill = (raidId: string, from: number, n: number) => ppl.slice(from, from + n).forEach((p, i) => spots.push({ raidId, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  fill(ony.id, 0, 38);
  fill(h1!.id, 0, 18);
  fill(h2!.id, 18, 12);
  barrows.forEach((b, i) => fill(b.id, i * 10, 10));
  // Onyxia published; Hyjal 1 published then changed; Barrow 1 locked in with someone who then calls out.
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order, spots, publishRaids: [ony.id, h1!.id], finalOn: [barrows[0]!.id] })).toBe(200);
  const changed = spots.filter((s) => !(s.raidId === h1!.id && s.group === 4));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 1, order, spots: changed })).toBe(200);
  const outKey = spots.find((s) => s.raidId === barrows[0]!.id)!.key;
  const out = ppl.find((p) => p.key === outKey)!;
  void out;
  const shot = async (name: string, full = false) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/per-raid-${name}.png`, fullPage: full });
  };
  const sizes = isPhone(page) ? [{ w: 390, h: 844, n: "390" }, { w: 360, h: 740, n: "360" }] : [{ w: 1280, h: 800, n: "1280" }, { w: 1440, h: 900, n: "1440" }];
  for (const s of sizes) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.goto(`/lineup?night=${night}`);
    await expect(page.locator("[data-raid-controls]").first()).toBeVisible();
    await shot(`${s.n}-onyxia`);
    if (!isPhone(page)) {
      await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
      await shot(`${s.n}-hyjal-published-changed-notpublished`);
      await page.getByRole("button", { name: /^Barrow Deeps/ }).click();
      await shot(`${s.n}-barrow-locked`);
      await page.getByRole("button", { name: /^Barrow Deeps 1 options$/ }).click();
      await shot(`${s.n}-menu-open`);
      await page.keyboard.press("Escape");
      // Pick someone from another Barrow, then press a spot in the locked-in one: the line shows in the picked person's space.
      await page.getByRole("region", { name: /^Barrow Deeps 2 \(10\)$/ }).getByRole("button", { name: /^Select / }).first().click();
      await page.getByRole("region", { name: /^Barrow Deeps 1 \(10\)$/ }).getByRole("button", { name: /^Select / }).first().click();
      await expect(page.locator("[data-locked-note]")).toBeVisible();
      await shot(`${s.n}-locked-press`);
      await page.locator("[data-locked-note]").getByRole("button", { name: "Close" }).click();
    } else {
      // Version 3 (the owner): one raid tab per raid, the card with its group tabs and Details.
      await page.getByRole("tab", { name: /^Barrow 1,/ }).click();
      await shot(`${s.n}-barrow-locked`);
      await page.getByRole("button", { name: /options$/ }).nth(0).click();
      await shot(`${s.n}-menu-open`);
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: /^Onyxia/ }).click();
      await page.getByRole("button", { name: "Details" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await shot(`${s.n}-details`);
      await page.getByRole("dialog").getByRole("button", { name: /^Warden/ }).first().click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.waitForTimeout(600);
      await shot(`${s.n}-details-warden-lit`);
      await page.getByRole("button", { name: /^Stop highlighting/ }).click();
      // The Bench from an open spot, and a placed person's panel.
      await page.getByRole("tab", { name: /^Barrow 2,/ }).click();
      await page.getByRole("button", { name: /^Select / }).first().click();
      await shot(`${s.n}-person-panel`);
      await page.getByRole("dialog").getByRole("button", { name: /^Move to another group/ }).click();
      await shot(`${s.n}-person-panel-move`);
      await page.getByRole("dialog").getByRole("button", { name: /^Swap with someone/ }).click();
      await shot(`${s.n}-swap-panel`);
      await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
      await page.getByRole("tab", { name: /^Hyjal 1,/ }).click();
      await page.getByRole("button", { name: "Group 4", exact: true }).click();
      await page.getByRole("button", { name: /^Open spot/ }).first().click();
      await shot(`${s.n}-bench-panel`);
      await page.getByRole("dialog").getByRole("button", { name: /^Add to group/ }).first().click();
      await shot(`${s.n}-bench-panel-after-pick`);
      // The end of the list: the class filter, Freelancers waiting and Called out.
      await page.locator("[data-sheet-scroll]").evaluate((d) => { (d as unknown as { scrollTop: number; scrollHeight: number }).scrollTop = (d as unknown as { scrollHeight: number }).scrollHeight; });
      // Title, Done and the spot being filled stay pinned (UX).
      await expect(page.getByRole("dialog").getByRole("button", { name: "Done" })).toBeInViewport();
      await shot(`${s.n}-bench-panel-end`);
      await page.keyboard.press("Escape");
    }
  }
  if (isPhone(page)) {
    // A short phone with the Bench open: the card's top row stays in sight above it.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(`/lineup?night=${night}`);
    await page.getByRole("tab", { name: /^Hyjal 1,/ }).click();
    await page.getByRole("button", { name: "Group 4", exact: true }).click();
    await page.mouse.wheel(0, 600);
    await page.getByRole("button", { name: /^Open spot/ }).last().click();
    await shot("360x640-bench-panel");
    await page.locator("[data-sheet-scroll]").evaluate((d) => { (d as unknown as { scrollTop: number; scrollHeight: number }).scrollTop = (d as unknown as { scrollHeight: number }).scrollHeight; });
    await expect(page.getByRole("dialog").getByRole("button", { name: "Done" })).toBeInViewport();
    await shot("360x640-bench-panel-end");
    await page.keyboard.press("Escape");
    // Swap, with people on the Bench: no spots, just who could go in.
    await page.getByRole("button", { name: "Group 1", exact: true }).click();
    await page.getByRole("button", { name: /^Select / }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: /^Swap with someone/ }).click();
    await shot("360x640-swap-panel-with-bench");
    await page.keyboard.press("Escape");
    // Hyjal's Details at 390: its three slots take their own line above the tokens (UX).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: /^Hyjal 1,/ }).click();
    await page.getByRole("button", { name: "Details" }).click();
    await shot("390-hyjal-details");
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    // Onyxia's eight groups: "Warden ✕" floats above the bottom bar.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: /^Onyxia/ }).click();
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Warden/ }).first().click();
    await page.waitForTimeout(500);
    await shot("390-onyxia-warden-floating");
    await page.getByRole("button", { name: /^Stop highlighting/ }).click();
  }
  // The selected-pill highlight: rings on who gives it, everyone else dimmed (the owner's S3).
  if (!isPhone(page)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/lineup?night=${night}`);
    await page.locator("[data-dock-toggle]").click();
    await page.getByRole("button", { name: /^Power Word: Fortitude: light everyone/ }).first().click();
    await page.waitForTimeout(700);
    await shot("1440-highlight-fortitude");
    await page.getByRole("button", { name: "Class colors" }).click();
    await page.waitForTimeout(400);
    await shot("1440-highlight-fortitude-class-colors");
    await page.getByRole("button", { name: "Role colors" }).click();
  }
  // What the lock says once it publishes (the owner: the lock does what Publish did).
  await page.goto(`/lineup?night=${night}`);
  if (!isPhone(page)) await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  else await page.getByRole("tab", { name: /^Hyjal 1,/ }).click();
  await page.getByRole("button", { name: /^Lock in and publish Hyjal Summit 1/ }).first().click();
  await expect(page.getByRole("status").filter({ hasText: /is locked in and published/ }).first()).toBeVisible();
  await shot(`${isPhone(page) ? "390" : "1440"}-locked-published`);
  sheet = await read();
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order, spots: changed, finalOff: [h1!.id] })).toBe(200);
  // Publish both: Hyjal 1's published person moved to Hyjal 2.
  sheet = await read();
  const moved = spots.find((s) => s.raidId === h1!.id)!;
  const next = changed.filter((s) => s !== moved).concat([{ ...moved, raidId: h2!.id, group: 4, slot: 1 }]);
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order, spots: next })).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  if (!isPhone(page)) await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
  else await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
  if (isPhone(page)) await page.getByRole("tab", { name: /^Hyjal 2,/ }).click();
  await page.getByRole("button", { name: /^Lock in and publish Hyjal Summit 2/ }).first().click();
  await expect(page.locator("[data-banner]")).toContainText("Lock in both?");
  await shot(`${isPhone(page) ? "390" : "1440"}-publish-both`);
});

test("on a phone, nothing covers a group tab, lit or not, from 320 to 430 px (QA M1)", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  test.skip(!isPhone(page), "The phone's group tabs.");
  test.setTimeout(90_000);
  // Each tab takes a press where it shows: Playwright's trial click fails if anything else would get it.
  const reachable = async () => {
    const tabs = page.locator("[data-group-tab]");
    const details = (await page.getByRole("button", { name: "Details" }).boundingBox())!;
    for (let i = 0; i < (await tabs.count()); i++) {
      // Whole and in sight without scrolling the row, left of Details.
      const box = (await tabs.nth(i).boundingBox())!;
      expect(box.x + box.width, `tab ${i + 1}`).toBeLessThanOrEqual(details.x + 1);
      await tabs.nth(i).click({ trial: true, timeout: 2000 });
    }
  };
  for (const width of [320, 335, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/lineup?night=${night}`);
    for (const tab of [/^Onyxia/, /^Hyjal 1,/]) {
      await page.getByRole("tab", { name: tab }).first().click();
      await reachable();
      await page.getByRole("button", { name: "Details" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: /^Warden/ }).first().click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Stop highlighting/ }).first()).toBeVisible();
      await reachable();
      await page.getByRole("button", { name: /^Stop highlighting/ }).first().click();
    }
  }
});

test("a click on empty space lets go of the picked person, the lit pill and the Bench's filter, and never changes the lineup (the owner)", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The desktop's pick; the phone picks through its panels.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  const bench = page.getByRole("region", { name: /^Bench for/ });
  const empty = async () => {
    const h = (await page.getByRole("main").getByRole("heading").first().boundingBox())!;
    await page.mouse.click(h.x + h.width + 40, h.y + h.height / 2);
  };
  // A picked person pops with a steady light outline, and nobody else fades.
  const row = bench.locator("[data-bench-row]").first();
  await row.click();
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await expect(row).toHaveCSS("outline-style", "solid");
  await expect(bench.locator("[data-bench-row]").nth(1)).toHaveCSS("opacity", "1");
  await empty();
  await expect(row).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-selection]")).toHaveCount(0);
  // A lit role pill and a Bench filter go too; nothing was placed.
  await bench.getByRole("button", { name: /^Healers/ }).click();
  await expect(bench.getByRole("button", { name: /^Healers/ })).toHaveAttribute("aria-pressed", "true");
  await empty();
  await expect(bench.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".plate.lit")).toHaveCount(0);
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  // Escape does the same.
  await row.click();
  await page.keyboard.press("Escape");
  await expect(row).toHaveAttribute("aria-pressed", "false");
});

test("a lit role rings only the OS badge of someone who could play it, and never dims them (the owner, option B)", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  test.skip(isPhone(page), "The phone's Bench panel draws the same plates; its shots cover it.");
  const bench = page.getByRole("region", { name: /^Bench for/ });
  for (const lightIt of [
    () => bench.getByRole("button", { name: /^Healers/ }).click(),
    () => page.getByRole("region", { name: /^\w.* \(\d+\)$/ }).first().getByRole("button", { name: /^\d+ healers?\. Click/ }).first().click(),
  ]) {
    await lightIt();
    // Someone healing on their OS only: the row isn't dimmed or ringed, and its OS badge alone rings, without the gold ring.
    const row = bench.locator("[data-bench-row].badge-lit-row").first();
    await expect(row).toBeVisible();
    await expect(row).not.toHaveClass(/(^|\s)lit(\s|$)/);
    await expect(row).toHaveCSS("opacity", "1");
    const badge = row.locator(".badge-lit");
    await expect(badge).toHaveCount(1);
    await expect(badge).not.toHaveClass(/os-ring/);
    await expect(badge).toHaveCSS("background-color", "rgb(20, 83, 45)");
    // A badge ring never comes with the plate's ring, and the dimmed stay dimmed.
    await expect(page.locator(".plate.lit .badge-lit")).toHaveCount(0);
    // (The Bench's own Healers filter shows only those it lights; a raid's count leaves everyone listed.)
    const dim = bench.locator("[data-bench-row]:not(.lit, .badge-lit-row)");
    if (await dim.count()) await expect(dim.first()).toHaveCSS("opacity", "0.3");
    await page.keyboard.press("Escape");
    await expect(page.locator(".badge-lit")).toHaveCount(0);
  }
});

test("screenshots of the OS badge ring and the picked person, for review", async ({ page, request, baseURL }) => {
  test.skip(!SHOTS, "Only when LINEUP_SHOTS names a folder.");
  test.setTimeout(120_000);
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string; role: string; offRole: string | null }[] };
  const byRole = (r: string) => sheet.people.filter((p) => p.role === r);
  const order = [...byRole("TANK"), ...byRole("HEALER"), ...byRole("DAMAGE")];
  const [h1] = sheet.raids.filter((r) => r.instance === "HYJAL");
  // Hyjal 1 with a few on their OS, so both badge rings show.
  const spots = order.slice(0, 18).map((p, i) => ({ raidId: h1!.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: p.offRole && i % 4 === 1 ? "OFF" : "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publish: false })).toBe(200);
  const shot = async (name: string) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/os-ring-${name}.png` });
  };
  await page.goto(`/lineup?night=${night}`);
  await expect(page.locator("[data-raid-controls]").first()).toBeVisible();
  if (!isPhone(page)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: /^Hyjal Summit/ }).first().click();
    const card = page.getByRole("region", { name: /^Hyjal Summit 1/ }).first();
    for (const role of ["healers?", "tanks?"]) {
      await card.getByRole("button", { name: new RegExp(`^\\d+ ${role}\\. Click`) }).first().click();
      await shot(`1440-${role.slice(0, 4)}`);
      await page.keyboard.press("Escape");
    }
    await page.getByRole("region", { name: /^Bench for/ }).getByRole("button", { name: /^Healers/ }).click();
    await shot("1440-bench-healers");
    await page.keyboard.press("Escape");
    await page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").nth(2).click();
    await shot("1440-picked");
    return;
  }
  await page.getByRole("tab", { name: /^Hyjal 1,/ }).first().click();
  for (const role of ["Healers", "Tanks"]) {
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^\\d+ ${role.toLowerCase().slice(0, -1)}s?\\. Click`) }).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await shot(`390-${role.toLowerCase()}`);
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Group 4", exact: true }).click();
  await page.getByRole("button", { name: /^Open spot/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Healers/ }).click();
  await shot("390-bench-healers");
});

test("on a phone, a Bench row under Can play healer (OS) is placed on its OS, as it shows (UX)", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  test.skip(!isPhone(page), "The phone's Bench panel.");
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("tab", { name: /^Hyjal 1,/ }).first().click();
  await page.getByRole("button", { name: /^Open spot/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Healers/ }).click();
  const osRow = dialog.locator(".plate.badge-lit-row").first();
  // The first name: the placed plate may drop the last name where it doesn't fit.
  const name = ((await osRow.locator(".font-semibold").first().textContent()) ?? "").trim().split(" ")[0]!;
  // Its OS badge rings, with no gold ring as well.
  await expect(osRow.locator(".badge-lit")).toHaveCount(1);
  await expect(osRow.locator(".os-ring")).toHaveCount(0);
  await osRow.getByRole("button", { name: new RegExp(`: ${name}`) }).first().click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".plate").filter({ hasText: name }).first()).toContainText("playing OS");
});

test("Escape that closes a menu or a phone panel keeps what's picked or lit (engineering review)", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  await page.goto(`/lineup?night=${night}`);
  if (isPhone(page)) {
    await page.getByRole("tab", { name: /^Onyxia/ }).first().click();
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Warden/ }).first().click();
    await expect(page.getByRole("button", { name: /^Stop highlighting/ })).toBeVisible();
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Stop highlighting/ })).toBeVisible();
    return;
  }
  const row = page.getByRole("region", { name: /^Bench for/ }).locator("[data-bench-row]").first();
  await row.click();
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /options$/ }).first().click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(row).toHaveAttribute("aria-pressed", "true");
  // A second Escape, with nothing open, lets go.
  await page.keyboard.press("Escape");
  await expect(row).toHaveAttribute("aria-pressed", "false");
});

test("Save mine over it after a lock that met a newer save keeps the lock, so the raid still publishes (QA)", async ({ page, request, baseURL, browser }) => {
  test.skip(isPhone(page), "The same handling at both sizes.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, guildIds.main);
  // No live updates here, so the page only learns of the newer save when its lock is refused.
  await page.route("**/api/events", (route) => route.abort());
  await page.goto(`/lineup?night=${night}`);
  const lock = page.getByRole("button", { name: "Lock in and publish Onyxia's Lair" }).first();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  const leader = await (await browser.newContext({ baseURL })).newPage();
  await signInAs(leader, "leader");
  const sheet = (await apiGet(leader, `/api/raid-nights/${night}/lineup`)).body as { version: number; raids: { id: string; instance: string }[]; people: { key: string }[] };
  const hy = sheet.raids.find((r) => r.instance === "HYJAL")!;
  expect(await send(leader, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots: [{ raidId: hy.id, group: 1, slot: 1, key: sheet.people[0]!.key, spec: "MAIN" }], publish: false })).toBe(200);
  await lock.click();
  await page.getByRole("button", { name: "Save mine over it" }).click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-raid-status]").first()).toHaveText("Published");
  const after = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { final: string[]; raidStatus: Record<string, string> };
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  expect(after.final).toContain(ony.id);
  expect(after.raidStatus[ony.id]).toBe("PUBLISHED");
});
