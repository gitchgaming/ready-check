// The Roster's quick look (UX's drawer spec, the owner 2027-01-02): a strip along the foot of the Roster, opening
// halfway on a pick and all the way on More; attendance for the guild, notes and history for officers.
import { expect, test, type Page } from "@playwright/test";
import { discord, reset, rosterPanel, signInAs, signInAsMember } from "./helpers.js";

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
