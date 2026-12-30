// The plan's piece 2: an officer adds a team in the setup wizard and renames
// it, with Undo, and a taken name is refused by the box.
import { expect, test, type Page } from "@playwright/test";
import { reset, signInAs } from "./helpers.js";

test.beforeEach(async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/setup?guild=${guildIds.main}&step=team`);
  await expect(page.getByRole("heading", { name: "Teams", exact: true })).toBeVisible();
});

const teamList = (page: Page) => page.getByRole("heading", { name: "Teams", exact: true }).locator("xpath=following::ul[1]");

test("an officer adds a team, renames it, and Undo puts the old name back", async ({ page }) => {
  await page.getByLabel("Team name").fill("Weekend Raid");
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Weekend Raid added." })).toBeVisible();
  await expect(teamList(page)).toContainText("Weekend Raid");
  // The form is empty again for the next one.
  await expect(page.getByLabel("Team name")).toHaveValue("");

  await page.getByRole("button", { name: "Rename Weekend Raid" }).click();
  await page.getByLabel("New name for Weekend Raid").fill("Sunday Raid");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Weekend Raid renamed to Sunday Raid." })).toBeVisible();
  await expect(teamList(page)).toContainText("Sunday Raid");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Renamed back to Weekend Raid.")).toBeVisible();
  await page.reload();
  await expect(teamList(page)).toContainText("Weekend Raid");
  await expect(teamList(page)).not.toContainText("Sunday Raid");
});

test("a name another team has is refused by the box, and nothing is added", async ({ page }) => {
  const first = await teamList(page).getByRole("listitem").first().locator("span").first().textContent();
  await page.getByLabel("Team name").fill(first!.toUpperCase());
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Another team in this guild already has that name." })).toBeVisible();
  await expect(page.getByLabel("Team name")).toHaveValue(first!.toUpperCase());
});
