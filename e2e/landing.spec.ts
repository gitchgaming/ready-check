// The front page for visitors who aren't signed in (the owner's pick, option A):
// only "/" shows it; a deep link keeps the small sign-in card, and signed in, "/" is Home.
import { expect, test } from "@playwright/test";
import { reset, signInAs } from "./helpers.js";

test.beforeEach(async ({ request, baseURL }) => {
  await reset(request, baseURL!);
});

test("signed out, the front page is the landing page, with How it works opening the user guide", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Know who's coming before the pull." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What it does" })).toBeAttached();
  await expect(page.getByRole("heading", { level: 3, name: "Lineup builder" })).toBeAttached();
  await expect(page.getByText(/under construction/i)).toHaveCount(0);
  const signIn = page.getByRole("link", { name: "Sign in with Discord" });
  expect(new URL((await signIn.getAttribute("href"))!, "http://x").searchParams.get("next")).toBe("/");
  const howItWorks = page.getByRole("link", { name: "How it works" });
  expect(await howItWorks.count()).toBeGreaterThan(0);
  for (const link of await howItWorks.all()) await expect(link).toHaveAttribute("href", "/guide");
  await howItWorks.filter({ visible: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "How can we help?" })).toBeVisible();
});

test("a deep link signed out keeps the small sign-in card", async ({ page }) => {
  await page.goto("/schedule");
  await expect(page.getByRole("link", { name: "Sign in with Discord" })).toBeVisible();
  await expect(page.getByText("Know who's coming before the pull.")).toHaveCount(0);
});

test("signed in, the front page is still Home", async ({ page }) => {
  await signInAs(page, "officer");
  await expect(page.getByText("Needs you", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Know who's coming before the pull.")).toHaveCount(0);
});
