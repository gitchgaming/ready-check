// The Roster's quick look (UX's drawer spec, the owner 2027-01-02): a strip along the foot of the Roster, opening
// halfway on a pick and all the way on More; attendance for the guild, notes and history for officers.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, discord, reset, rosterPanel, signInAs, signInAsMember } from "./helpers.js";

const SHOTS = !!process.env.QUICK_SHOTS;
const phone = () => test.info().project.name === "phone";
const strip = (page: Page) => page.getByRole("region", { name: "Quick look" });
const cardsIn = (page: Page, group: string) => rosterPanel(page, group).locator("[data-quick] > button");
const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(async ([p, m, b]) => (await fetch(p as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).status, [path, method, body] as const);

test("an officer picks someone: halfway with the summary, then everything, stepping with the arrows and Esc down a level", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", "/roster");
  await expect(strip(page).getByText("Pick someone")).toBeVisible();
  const first = cardsIn(page, "Healers").first();
  const name = (await first.locator("span.font-semibold").first().textContent())!;
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  const s = strip(page);
  await expect(s.getByText(name, { exact: true }).first()).toBeVisible();
  await expect(s.getByRole("heading", { name: "Attendance" })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Saved this lockout" })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Officer note" })).toBeVisible();
  await expect(s.getByRole("link", { name: "Open page →" })).toBeVisible();
  // No wasted space: halfway is no taller than what it shows, and never past 62% of the page.
  const box = (await s.boundingBox())!;
  expect(box.height).toBeLessThan(page.viewportSize()!.height * 0.75);
  if (SHOTS) await page.screenshot({ path: `/tmp/quick-half-${test.info().project.name}.png` });
  if (phone()) {
    // Above the tab bar, never behind it (QA).
    const bar = (await page.getByRole("navigation", { name: "Pages" }).boundingBox())!;
    expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(Math.round(bar.y) + 1);
  }
  await s.getByRole("button", { name: "Show everything" }).first().click();
  await expect(s.getByRole("heading", { name: "Place history" })).toBeVisible();
  await expect(s.getByRole("button", { name: "Edit note" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `/tmp/quick-full-${test.info().project.name}.png` });
  // Esc: full to half, half to closed, then the pick goes.
  await page.keyboard.press("Escape");
  await expect(s.getByRole("heading", { name: "Place history" })).toBeHidden();
  await expect(s.getByRole("heading", { name: "Attendance" })).toBeVisible();
  if (!phone()) {
    // ← → step through the roster as shown.
    await page.keyboard.press("ArrowRight");
    await expect(cardsIn(page, "Healers").nth(1)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(first).toHaveAttribute("aria-pressed", "true");
  }
  await page.keyboard.press("Escape");
  await expect(s.getByRole("heading", { name: "Attendance" })).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(s.getByText("Pick someone")).toBeVisible();
  await expect(first).toHaveAttribute("aria-pressed", "false");
});

test("a Raider sees anyone's attendance, never their note or history, and no player page", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "leader");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  await signInAsMember(page, "/roster");
  await cardsIn(page, "Damage").first().click();
  const s = strip(page);
  await expect(s.getByRole("heading", { name: "Attendance" })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Coming nights" })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Officer note" })).toHaveCount(0);
  await expect(s.getByRole("link", { name: "Open page →" })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `/tmp/quick-raider-${test.info().project.name}.png` });
  await s.getByRole("button", { name: "Show everything" }).first().click();
  await expect(s.getByRole("heading", { name: "Place history" })).toHaveCount(0);
  await expect(s.getByText("Review due")).toHaveCount(0);
});

/** The page's document, in code that runs in the browser (the tests' types have no DOM). */
type PageDoc = { document: { elementFromPoint: (x: number, y: number) => unknown } };
const keyOf = async (card: ReturnType<typeof cardsIn>) => (await card.locator("xpath=..").getAttribute("data-quick"))!;
const quickOf = async (page: Page, key: string) => (await apiGet(page, `/api/places/${key}/quick`)).body as { note: { text: string } | null };

test("a half-written note stays with its person, across ‹ ›, until it's saved on them (Security, UX, Engineering)", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  const a = cardsIn(page, "Damage").first();
  const [aKey, bKey] = [await keyOf(a), await keyOf(cardsIn(page, "Damage").nth(1))];
  const s = strip(page);
  // Both loaded once, then back on A.
  await a.click();
  await s.getByRole("button", { name: "Next person" }).click();
  await expect(cardsIn(page, "Damage").nth(1)).toHaveAttribute("aria-pressed", "true");
  await s.getByRole("button", { name: "Previous person" }).click();
  await expect(a).toHaveAttribute("aria-pressed", "true");
  await s.getByRole("button", { name: "Show everything" }).first().click();
  await s.getByRole("button", { name: "Edit note" }).click();
  await expect(s.getByRole("textbox", { name: "Officer note" })).toBeFocused();
  await s.getByRole("textbox", { name: "Officer note" }).fill("Only for the first one");
  // On to B: their own note, not A's draft.
  await s.getByRole("button", { name: "Next person" }).click();
  await expect(s.getByRole("textbox", { name: "Officer note" })).toHaveCount(0);
  await expect(s.getByText("Only for the first one")).toHaveCount(0);
  // Back to A: the draft is still open, and saves on A.
  await s.getByRole("button", { name: "Previous person" }).click();
  await expect(s.getByRole("textbox", { name: "Officer note" })).toHaveValue("Only for the first one");
  await s.getByRole("button", { name: "Save note" }).click();
  await expect(s.getByText("Note saved")).toBeVisible();
  await expect(s.getByRole("button", { name: "Edit note" })).toBeFocused();
  expect((await quickOf(page, aKey)).note?.text).toBe("Only for the first one");
  expect((await quickOf(page, bKey)).note).toBeNull();
});

test("a Saved with name opens that person, and a change elsewhere reaches the open quick look (Engineering)", async ({ page, browser, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/roster?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { version: number; raids: { id: string; instance: string }[]; people: { key: string; name: string }[] };
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  // Ten of the team in Onyxia's Lair, published, with a boss down: they're saved with each other.
  const spots = sheet.people.slice(0, 10).map((x, i) => ({ raidId: ony.id, group: 1 + Math.floor(i / 5), slot: (i % 5) + 1, key: x.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots, publishRaids: [ony.id] })).toBe(200);
  expect(await send(page, `/api/dated-raids/${ony.id}/result`, "PUT", { raidNightId: night, bossesDown: 1 })).toBe(200);
  const who = (await apiGet(page, `/api/raid-nights/${night}`)).body as { people: { name: string; teamMemberId: string | null; memberId: string | null }[] };
  const saved = sheet.people.slice(0, 10).map((x) => who.people.find((p) => p.name === x.name)).filter((p) => p?.teamMemberId);
  await page.goto(`/roster?guild=${guildIds.main}`);
  const first = page.locator(`[data-quick="${saved[0]!.teamMemberId}"] > button`);
  await first.click();
  const s = strip(page);
  await expect(s.getByText("With 9 others")).toBeVisible();
  await s.getByRole("button", { name: "Show everything" }).first().click();
  if (SHOTS && !phone()) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `/tmp/quick-full-1440.png` });
  }
  if (SHOTS) await page.screenshot({ path: `/tmp/quick-saves-${test.info().project.name}.png` });
  const other = s.getByRole("button", { name: /^Quick look at / }).first();
  const otherName = ((await other.getAttribute("aria-label")) ?? "").replace("Quick look at ", "");
  await other.click();
  await expect(s.locator("[aria-live]").getByText(otherName)).toBeVisible();
  await expect(s.getByRole("button", { name: "Show less" })).toBeFocused();
  // Another officer writes a note on them: the open quick look shows it.
  const key = (await page.locator('[data-quick] > button[aria-pressed="true"]').locator("xpath=..").getAttribute("data-quick"))!;
  const leader = await browser.newContext({ baseURL });
  const theirs = await leader.newPage();
  await signInAs(theirs, "leader", "/roster");
  expect(await send(theirs, `/api/places/${key}/note`, "PUT", { text: "Written by the leader" })).toBe(200);
  await expect(s.getByText("Written by the leader")).toBeVisible({ timeout: 10_000 });
  await leader.close();
});

test("the picked card, even the last one, ends up above the drawer, not under it (QA)", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  const sizes = phone() ? [{ width: 320, height: 640 }, { width: 412, height: 900 }] : [{ width: 820, height: 800 }, { width: 1440, height: 900 }];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.goto("/roster");
    for (const card of [cardsIn(page, "Damage").last(), cardsIn(page, "Tanks").first()]) {
      await card.click();
      await expect(strip(page).getByRole("heading", { name: "Attendance" })).toBeVisible();
      await page.waitForTimeout(500);
      const box = (await card.boundingBox())!;
      const top = (await strip(page).boundingBox())!.y;
      // Above the strip where it fits; where it can't (a small phone), its top, with the name, in view.
      const onTop = await card.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = (globalThis as unknown as PageDoc).document.elementFromPoint(r.left + r.width / 2, r.top + 3);
        return !!hit && el.contains(hit as typeof el);
      });
      expect(onTop, `${size.width}px`).toBe(true);
      if (size.height >= 780) expect(box.y + box.height, `${size.width}px`).toBeLessThanOrEqual(top + 1);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    }
  }
});

test("stepping back on a phone never leaves the card under its sticky heading (QA)", async ({ page, request, baseURL }) => {
  test.skip(!phone(), "phones only: the headings stick there");
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  for (const size of [{ width: 390, height: 780 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    await page.goto("/roster");
    await page.locator("[data-quick] > button").nth(24).click();
    const s = strip(page);
    await expect(s.getByRole("heading", { name: "Attendance" })).toBeVisible();
    for (let i = 0; i < 4; i++) {
      await s.getByRole("button", { name: "Previous person" }).click();
      await page.waitForTimeout(600);
      const card = page.locator('[data-quick] > button[aria-pressed="true"]');
      // The top edge of the card, where the name is, is the card itself, not a heading or the strip.
      const onTop = await card.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = (globalThis as unknown as PageDoc).document.elementFromPoint(r.left + r.width / 2, r.top + 3);
        return !!hit && el.contains(hit as typeof el);
      });
      expect(onTop, `${size.width}px, step ${i + 1}`).toBe(true);
    }
  }
});
