// A server owner's first visit, from an empty database, following only the
// links a new owner would click: Home leads into the setup wizard, Create
// guild carries on to Roles, and every later way back into setup (Home, the
// menu's Settings, /setup itself) continues the wizard or opens Settings,
// never an old one-page setup.
import { expect, test, type Page } from "@playwright/test";
import { discord, menuLink, signInAs } from "./helpers.js";

const stepHeading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });

test("a new owner goes from Home through the wizard, and comes back to where they stopped", async ({ page, request, baseURL }) => {
  await discord(request, baseURL!, { op: "empty" });
  await signInAs(page, "owner", "/");

  // Home: the one next step.
  await page.getByRole("link", { name: "Next: set up your guild here." }).click();
  await expect(page).toHaveURL(/\/setup\?.*step=guild/);
  await expect(page.getByText(/^Step 1 of 8\b/).filter({ visible: true })).toBeVisible();
  await expect(stepHeading(page, "Name your guild")).toBeVisible();
  await expect(page.getByText(/See every setting on one page/)).toHaveCount(0);

  await page.getByLabel("Server").selectOption({ label: "Main Server" });
  await page.getByLabel(/^Guild name/).fill("New Guild");
  await page.getByRole("button", { name: "Create guild" }).click();

  // Straight on to Roles, in the wizard.
  await expect(stepHeading(page, "Who runs the guild?")).toBeVisible();
  await expect(page.getByText(/^Step 2 of 8\b/).filter({ visible: true })).toBeVisible();
  await expect(page).toHaveURL(/step=roles/);
  // Only Guild is checked: the one team that comes with the guild doesn't check Team off before it's reached (owner, 2026-12-30).
  if (test.info().project.name === "desktop") {
    const steps = page.getByRole("navigation", { name: "Setup steps" });
    await expect(steps.getByText("1 (done)")).toBeAttached();
    await expect(steps.getByText(/\(done\)/)).toHaveCount(1);
  }

  // Save and exit, then back in from Home: setup carries on at Roles.
  await page.getByRole("link", { name: "Save and exit" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Setup isn't finished. Carry on where you left off.")).toBeVisible();
  await page.getByRole("link", { name: "Continue setup" }).click();
  await expect(stepHeading(page, "Who runs the guild?")).toBeVisible();
  await expect(page).toHaveURL(/step=roles/);
  await page.goto("/setup");
  await expect(stepHeading(page, "Who runs the guild?")).toBeVisible();
});

test("Settings is the summary, and each Edit opens that one step and returns", async ({ page, request, baseURL }) => {
  const { guildIds } = (await discord(request, baseURL!, { op: "reset" })) as { guildIds: { main: string } };
  await signInAs(page, "leader", "/");
  await (await menuLink(page, "Settings")).click();
  await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: /^(Edit|Add): Join requests$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/setup\\?.*guild=${guildIds.main}`));
  await expect(stepHeading(page, "Where should join requests go?")).toBeVisible();
  await expect(page.getByText(/Step \d of 8/)).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();

  // A set-up guild's /setup opens the wizard too, at its summary or first unfinished step.
  await page.goto(`/setup?guild=${guildIds.main}`);
  await expect(page).toHaveURL(/step=/);
  await expect(page.getByText(/Step \d of 8/).filter({ visible: true })).toBeVisible();
});
