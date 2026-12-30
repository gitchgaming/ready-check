// The setup wizard: one step at a time, through the optional raid nights and
// raids (with a title, and two of one raid numbered), to the summary.
import { expect, test } from "@playwright/test";
import { reset, signInAs } from "./helpers.js";

test("an officer goes through the wizard and adds a raid night with two raids", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/setup?guild=${guildIds.main}&step=guild`);
  await expect(page.getByRole("heading", { name: "Name your guild" })).toBeVisible();
  await expect(page.getByText(/^Step 1 of 8\b/).filter({ visible: true })).toBeVisible();
  if (process.env.WIZARD_SHOTS) await page.screenshot({ path: `/tmp/wizard-guild-${test.info().project.name}.png`, fullPage: true });

  await expect(page.getByRole("link", { name: "Save and exit" })).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { name: "Who runs the guild?" })).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { name: "Name your team" })).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { name: "Where should join requests go?" })).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { name: "Where should Ready Check post?" })).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  // With no nights yet, it's Continue.
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();

  // Raid nights, optional: the zone is named on the time.
  await expect(page.getByText(/^Step 6 of 8( · Raid nights)? · Optional$/).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^When does .+ raid\?$/ })).toBeVisible();
  // Add a night adds a card at once (Wednesday, 8:00 PM, 3 hours), edited in place.
  await page.getByRole("button", { name: "Add a night" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Wednesdays, 8:00–11:00 PM CT added." })).toBeVisible();
  await page.getByLabel("Length").selectOption({ label: "4 hours" });
  await expect(page.getByRole("status").filter({ hasText: "Saved: Wednesdays, 8:00 PM–12:00 AM CT." })).toBeVisible();
  if (process.env.WIZARD_SHOTS) await page.screenshot({ path: `/tmp/wizard-nights-${test.info().project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Save nights" }).click();

  // Raids: two Barrow Deeps are numbered until one has a title.
  await expect(page.getByRole("heading", { name: "What do you run each night?" })).toBeVisible();
  await page.getByRole("button", { name: "Add Barrow Deeps, 10 players" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Barrow Deeps \(10\) added to Wednesdays/ })).toBeVisible();
  await page.getByRole("button", { name: "Add Barrow Deeps, 10 players" }).click();
  await expect(page.getByRole("button", { name: "Remove Barrow Deeps 2 (10)" })).toBeVisible();
  await page.getByLabel("Title for Barrow Deeps 1 (10)").fill("Main group");
  await page.getByLabel("Title for Barrow Deeps 1 (10)").press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Saved: Main group: Barrow Deeps (10)." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Main group (10)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Barrow Deeps (10)" })).toBeVisible();
  if (process.env.WIZARD_SHOTS) await page.screenshot({ path: `/tmp/wizard-raids-${test.info().project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Finish setup" }).click();

  // Done: everything, with Edit.
  await expect(page.getByRole("heading", { name: /is ready$/ })).toBeVisible();
  await expect(page.getByText("Wednesdays, 8:00 PM–12:00 AM CT", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("2 raids a week", { exact: true })).toBeVisible();
  if (process.env.WIZARD_SHOTS) await page.screenshot({ path: `/tmp/wizard-done-${test.info().project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Edit: Raid nights" }).click();
  await expect(page.getByText(/^Step 6 of 8( · Raid nights)? · Optional$/).filter({ visible: true })).toBeVisible();
});

test("the raid steps can be skipped", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/setup?guild=${guildIds.main}&step=nights`);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("Raids go on raid nights, and there are none yet.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: /is ready$/ })).toBeVisible();
  // Skipped steps say so, rather than looking unreached (UX).
  if (test.info().project.name === "desktop") {
    const steps = page.getByRole("navigation", { name: "Setup steps" });
    await expect(steps.getByRole("button", { name: "6 Raid nights Skipped" })).toBeVisible();
    await expect(steps.getByRole("button", { name: "7 Raids Skipped" })).toBeVisible();
  }
});
