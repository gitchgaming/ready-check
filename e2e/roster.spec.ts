// E6.1: the roster page and the page menu, at both sizes, against E5's seed.
import { expect, test } from "@playwright/test";
import { apiGet, discord, reset, signInAs } from "./helpers.js";

test("the menu opens Roster on Main Raid, a team can be picked, and a reload keeps it", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await menu.getByRole("link", { name: "Roster" }).click();
  await expect(menu.getByRole("link", { name: "Roster" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Main Raid", level: 3 })).toBeVisible();
  await expect(page.getByText("34 Raiders · 5 Trials · 6 guild Freelancers")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Trials (5)" })).toBeVisible();
  await expect(page.getByText("Review due").first()).toBeVisible();

  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(page).toHaveURL(/team=/);
  await expect(page.getByText("8 Raiders · 1 Trial · 4 guild Freelancers")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Alt Raid", level: 3 })).toBeVisible();
});

test("a place added elsewhere shows by itself, without moving focus", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(page.getByText("8 Raiders · 1 Trial · 4 guild Freelancers")).toBeVisible();
  await page.getByLabel("Team").focus();
  await discord(request, baseURL!, { op: "placeOnAltRaid" });
  await expect(page.getByText("9 Raiders · 1 Trial · 4 guild Freelancers")).toBeVisible({ timeout: 4000 });
  await expect(page.getByLabel("Team")).toBeFocused();
});

// Feature 3: the guild's Freelancers, last on every team, folded with their count.
test("the guild's Freelancers are last on every team, folded, and open to show who and where else they raid", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  const fold = page.locator("details").filter({ has: page.locator("summary", { hasText: "Freelancers (6)" }) });
  await expect(fold).toBeVisible();
  await expect(fold).not.toHaveAttribute("open", "");
  await expect(fold.getByText("Guild Freelancers who can sign up for this team.")).toBeHidden();
  await fold.locator("summary").click();
  await expect(fold.getByText("Guild Freelancers who can sign up for this team.")).toBeVisible();
  await expect(fold.getByText(/^Also Raider on Alt Raid \(/).first()).toBeVisible();
  await expect(fold.locator("li")).toHaveCount(6);
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(page.locator("summary", { hasText: "Freelancers (4)" })).toBeVisible();
});

test("the owner who's no officer has no Roster in the menu, and the page says why", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "owner");
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link", { name: "Setup" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Roster" })).toHaveCount(0);
  await page.goto("/roster");
  await expect(page.getByText("Rosters are for officers for now.")).toBeVisible();
});

test("the staging roster route is gone", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  expect((await apiGet(page, "/api/staging/roster")).status).toBe(404);
});

test("a team that isn't the guild's says so, with a link to the first team", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/roster?guild=${guildIds.main}&team=00000000-0000-4000-8000-000000000001`);
  await expect(page.locator("p", { hasText: "That team isn't here any more." })).toBeVisible();
  await page.getByRole("link", { name: "Open the guild's first team" }).click();
  await expect(page.getByRole("heading", { name: "Main Raid", level: 3 })).toBeVisible();
});

test("the roster leads to the requests page when anyone is waiting", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(page.getByText("6 waiting to join")).toBeVisible();
  await page.getByRole("link", { name: "Review requests" }).click();
  await expect(page.getByRole("heading", { name: "6 waiting to join", level: 3 })).toBeVisible();
});
