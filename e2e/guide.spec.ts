// The user guide (/guide): public, at both sizes. Its front page asks who
// you are first (option A), search finds pages, and a page's Discord |
// Website switch is remembered from one page to the next.
import { expect, test } from "@playwright/test";
import { reset } from "./helpers.js";

test("signed out, the guide's front page asks who you are and lists your pages", async ({ page }) => {
  await page.goto("/guide");
  await expect(page.getByRole("heading", { level: 1, name: "How can we help?" })).toBeVisible();
  await page.getByRole("button", { name: /^Officer/ }).click();
  await expect(page.getByRole("button", { name: /^Officer/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Start with these" })).toBeVisible();
  await page.getByRole("link", { name: /^Join requests/ }).first().click();
  await expect(page).toHaveURL(/\/guide\/join-requests$/);
  await expect(page.getByRole("heading", { level: 1, name: "Join requests" })).toBeVisible();
  // The choice is kept.
  await page.goto("/guide");
  await expect(page.getByRole("button", { name: /^Officer/ })).toHaveAttribute("aria-pressed", "true");
});

test("search finds a page by what it says", async ({ page }) => {
  await page.goto("/guide");
  await page.getByRole("searchbox", { name: "Search the guide" }).fill("bench");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("link").first()).toBeVisible();
  await results.getByRole("link", { name: /Sign up, the bench/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Sign up, the bench/ })).toBeVisible();
});

test("the Discord | Website switch shows each way and is remembered", async ({ page }) => {
  await page.goto("/guide/call-out");
  const site = page.getByRole("button", { name: "Website", exact: true });
  await expect(page.getByRole("button", { name: "Discord", exact: true })).toHaveAttribute("aria-pressed", "true");
  await site.click();
  await expect(site).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("On your own card, switch to")).toBeVisible();
  await page.goto("/guide/your-character");
  await expect(page.getByRole("button", { name: "Website", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("img", { name: /My character on the website/ })).toBeVisible();
});

test("a page that isn't in the guide says so", async ({ page }) => {
  await page.goto("/guide/no-such-page");
  await expect(page.getByRole("heading", { name: "That page isn't in the guide." })).toBeVisible();
  await page.getByRole("link", { name: "Back to the guide" }).click();
  await expect(page).toHaveURL(/\/guide$/);
});

for (const width of [360, 390]) {
  test(`the guide never scrolls sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/guide", "/guide/build-a-lineup"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const wide = await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { scrollWidth: number } } }).document.documentElement.scrollWidth);
      expect(wide, path).toBeLessThanOrEqual(width);
    }
  });
}

test("signed out, the guide follows the switches, here with several teams and alts on (QA)", async ({ page, request, baseURL }) => {
  // The world's reset turns the switches back on, after the switches-off tests.
  await reset(request, baseURL!);
  await page.goto("/guide/roster");
  await expect(page.getByText(/^Roster shows one team at a time: /)).toBeVisible();
  await page.goto("/guide/words-we-use");
  await expect(page.getByText("The character someone raids on a team. Others are alts.", { exact: true })).toBeVisible();
});
