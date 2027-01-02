// The Lineup page's player card (the owner, 2027-01-02; reviews/ux-drawers/build-spec.md → Lineup page):
// at the top of the Bench on a computer, at the top of a placed person's sheet on a phone, where the
// buffs strip hides while the sheet is open. Attendance, saves and the officer note, from the player page's answer.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs, signInAsMember } from "./helpers.js";
import { bigNight, send } from "./lineupNights.js";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 820;
const NOTE = "Brings world buffs every week.";

async function open(page: Page, request: Parameters<typeof reset>[0], baseURL: string) {
  const { guildIds } = await reset(request, baseURL);
  await signInAs(page, "officer");
  const night = await bigNight(page, guildIds.main);
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { people: { key: string; name: string | null }[]; raids: { id: string }[] };
  return { night, sheet };
}

test("on a computer the picked person's card shows their attendance, saves and note, folds to one line, and opens their player page", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's card.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const { night } = await open(page, request, baseURL!);
  await page.goto(`/lineup?night=${night}`);
  const region = page.getByRole("region", { name: /^Onyxia's Lair \(40\)$/ });
  const plate = region.getByRole("button", { name: /^Select / }).first();
  await plate.click();
  const card = page.locator("[data-selection]");
  await expect(card.getByRole("heading", { name: "Player card" })).toBeVisible();
  // The note, written on their player page, shows here.
  const key = (await page.locator("[data-pc-open]").getAttribute("href"))!.split("member=")[1]!;
  expect(await send(page, `/api/members/${key}/note`, "PUT", { text: NOTE })).toBe(200);
  await page.reload();
  await plate.click();
  await expect(card.locator("[data-pc-note]")).toContainText(NOTE);
  await expect(card.locator("[data-pc-counts]")).toHaveText(/^\d+ no-show · \d+ excused · \d+ called out · last 4 lockouts/);
  await expect(card.locator("[data-pc-saved]")).toBeVisible();
  // Its squares name each night for screen readers.
  for (const label of await card.locator("[data-pc] ol li").evaluateAll((els) => els.map((e) => (e as unknown as { getAttribute(n: string): string | null }).getAttribute("aria-label")))) expect(label).toMatch(/: (Was there|Called out|No-show|Excused)( \(Optional night, in the lineup\))?$/);
  // The Bench sits below it and keeps its own scroll; on a short screen the column scrolls instead, and the Bench keeps room for four people.
  const bench = page.locator("[data-bench-drop]");
  const space = (await page.locator("[data-player-card]").boundingBox())!;
  expect(space.y + space.height).toBeLessThanOrEqual((await bench.boundingBox())!.y);
  // Less folds it to the percentage, remembered across a reload.
  await card.getByRole("button", { name: "Less ▴" }).click();
  await expect(card.locator("[data-pc-note]")).toHaveCount(0);
  await expect(card.locator("[data-pc-counts]")).toHaveCount(0);
  await page.reload();
  await plate.click();
  await expect(card.getByRole("button", { name: "More ▾" })).toHaveAttribute("aria-expanded", "false");
  await card.getByRole("button", { name: "More ▾" }).click();
  await expect(card.locator("[data-pc-note]")).toContainText(NOTE);
  // Open player page goes to their page.
  await card.getByRole("link", { name: "Open player page ›" }).click();
  await expect(page).toHaveURL(/\/player\?member=/);
});

test("on a phone a placed person's sheet opens with their card at its top, and the buffs strip hides until it closes", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(page), "The phone's sheet.");
  const { night } = await open(page, request, baseURL!);
  await page.goto(`/lineup?night=${night}`);
  const dock = page.getByRole("region", { name: "Buffs", exact: true });
  await expect(dock).toBeVisible();
  await page.getByRole("button", { name: /^Select / }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const card = sheet.locator("[data-pc-sheet]");
  await expect(card.getByRole("heading", { name: "Player card" })).toBeVisible();
  await expect(card.locator("[data-pc-pct]")).toBeVisible();
  // The card comes first in the sheet, above MS / OS.
  expect((await card.boundingBox())!.y).toBeLessThan((await sheet.getByRole("radiogroup").first().boundingBox())!.y);
  await expect(dock).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(dock).toBeVisible();
});

for (const [w, h] of [[1280, 720], [1280, 800], [1366, 768], [1440, 900]] as const) {
  test(`at ${w} × ${h}: the player card is never cut, and the Bench below it keeps room for four people`, async ({ page, request, baseURL }) => {
    test.skip(isPhone(page), "The computer's card.");
    await page.setViewportSize({ width: w, height: h });
    const { night } = await open(page, request, baseURL!);
    await page.goto(`/lineup?night=${night}`);
    await page.getByRole("region", { name: /^Onyxia's Lair \(40\)$/ }).getByRole("button", { name: /^Select / }).first().click();
    const card = page.locator("[data-selection]");
    await expect(card.locator("[data-pc-counts]")).toBeVisible();
    // Nothing inside it is clipped: every line sits within the card's own box (QA: toBeVisible passes for lines scrolled out).
    const box = (await card.boundingBox())!;
    for (const sel of ["[data-pc-pct]", "[data-pc-counts]", "[data-pc-saved]", "[data-pc-toggle]", "[data-pc-open]"]) {
      const r = (await card.locator(sel).boundingBox())!;
      expect(r.y + r.height, `${sel} inside the card`).toBeLessThanOrEqual(box.y + box.height + 0.5);
    }
    const space = await page.locator("[data-player-card]").evaluate((el) => { const e = el as unknown as { scrollHeight: number; clientHeight: number }; return e.scrollHeight - e.clientHeight; });
    expect(space).toBeLessThanOrEqual(1);
    expect((await page.locator("[data-bench-drop]").boundingBox())!.height).toBeGreaterThanOrEqual(419);
  });
}

test("a card that doesn't load says what's missing, and Try again loads it", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "The computer's card.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const { night } = await open(page, request, baseURL!);
  let fail = true;
  await page.route("**/api/members/*/player*", (route) => (fail ? route.fulfill({ status: 500, body: "{}" }) : route.continue()));
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("region", { name: /^Onyxia's Lair \(40\)$/ }).getByRole("button", { name: /^Select / }).first().click();
  const failed = page.locator("[data-pc-failed]");
  await expect(failed).toContainText("the officer note", { timeout: 15_000 });
  fail = false;
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("[data-selection] [data-pc-pct]")).toBeVisible();
});

test("a raider never reads the card's answer, so the officer note never reaches them", async ({ page, request, baseURL }) => {
  test.skip(isPhone(page), "One size is enough for the server's answer.");
  const { sheet } = await open(page, request, baseURL!);
  const key = sheet.people[0]!.key;
  expect(await send(page, `/api/members/${key}/note`, "PUT", { text: NOTE })).toBe(200);
  await signInAsMember(page);
  const answer = await page.evaluate(async (k) => {
    const res = await fetch(`/api/members/${k}/player`);
    return { status: res.status, body: await res.text() };
  }, key);
  expect(answer.status).toBeGreaterThanOrEqual(401);
  expect(answer.body).not.toContain(NOTE);
});
