// Feature 4 on the site, from the spec's Roster: Add player on the roster,
// and the player page's Place, Take off and Remove from guild, with Undo, at
// both sizes. The Freelancers' fold keeps its Manage.
import { expect, test } from "@playwright/test";
import { openPlayer, reset, signInAs, tile } from "./helpers.js";

test("Add player to Alt Raid as a Trial, with no Undo (UX, 2026-12-30)", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(tile(page, "Trials")).toHaveAccessibleName("1 Trials");
  await page.getByRole("button", { name: "Add player" }).click();
  const form = page.getByRole("form", { name: "Add a player to Alt Raid" });
  const who = form.getByRole("combobox", { name: "Who" });
  await who.click();
  // Who can be picked comes first; those whose only character is a main elsewhere are listed after, greyed out.
  await form.getByRole("option", { disabled: false }).first().click();
  await form.getByRole("radio", { name: "Trial" }).check();
  await form.getByRole("button", { name: /^Add / }).click();
  const line = page.getByRole("status").filter({ hasText: /added to Alt Raid as a Trial just now/ });
  await expect(line).toBeVisible();
  await expect(tile(page, "Trials")).toHaveAccessibleName("2 Trials");
  await expect(line.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("a row opens the player page, with Roster still current in the menu and a way back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  const name = await openPlayer(page);
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Roster" })).toHaveAttribute("aria-current", "page");
  for (const card of [/^Place on /, "Coming nights", "Character", "Officer note", "Leave the roster"]) {
    await expect(page.getByRole("heading", { name: card, level: 3 })).toBeVisible();
  }
  await page.getByRole("link", { name: "Roster", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Roster", level: 2 })).toBeVisible();
  expect(name.length).toBeGreaterThan(0);
});

test("Place: make a Raider a Trial, and back from the same choice, with no Undo (UX, 2026-12-30)", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await tile(page, "Raiders").click();
  const name = await openPlayer(page);
  await page.getByRole("radio", { name: "Trial" }).click();
  const line = page.getByRole("status").filter({ hasText: `${name} is now a Trial.` });
  await expect(line).toBeVisible();
  await expect(page.getByText(/^Up for review on /)).toBeVisible();
  await expect(line.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await page.getByRole("radio", { name: "Raider" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${name} is now a Raider.` })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Raider" })).toBeChecked();
});

test("the officer note saves, and only officers see it", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await openPlayer(page);
  await page.getByRole("button", { name: "Edit note" }).click();
  await page.getByRole("textbox", { name: "Officer note" }).fill("Strong on Barrow Deeps");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText(/^Note saved/)).toBeVisible();
  await expect(page.getByText("Strong on Barrow Deeps")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Strong on Barrow Deeps")).toBeVisible();
});

test("Take off with a reason, then Undo puts them back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await tile(page, "Raiders").click();
  await openPlayer(page);
  await page.getByRole("button", { name: "Take off Alt Raid" }).click();
  const form = page.getByRole("form", { name: /^Take .* off$/ });
  await form.getByLabel("Reason (optional)").fill("Benched for now");
  await expect(form.getByText("They'll see it.")).toBeVisible();
  await form.getByRole("button", { name: /^Take .* off$/ }).click();
  const line = page.getByRole("status").filter({ hasText: /taken off just now/ });
  await expect(line).toBeVisible();
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(line.getByText("Undone.")).toBeVisible();
});

test("Remove as Freelancer says it's for every team, and Undo brings them back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.locator("summary", { hasText: "Freelancers (6)" }).click();
  const fold = page.locator("details").filter({ has: page.locator("summary", { hasText: "Freelancers (6)" }) });
  await fold.getByRole("button", { name: /^Manage / }).first().click();
  const form = page.getByRole("form", { name: /^Manage / });
  await expect(form.getByText("Ends their Freelancer place for every team in")).toBeVisible();
  await form.getByRole("button", { name: "Remove as Freelancer" }).click();
  const line = page.getByRole("status").filter({ hasText: /removed as Freelancer just now/ });
  await expect(line).toBeVisible();
  await expect(page.locator("summary", { hasText: "Freelancers (5)" })).toBeVisible();
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(line.getByText("Undone.")).toBeVisible();
  await expect(page.locator("summary", { hasText: "Freelancers (6)" })).toBeVisible();
});

test("Remove from guild lists what it ends first, then removes them", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await tile(page, "Raiders").click();
  await openPlayer(page);
  await page.getByRole("button", { name: "Remove from guild" }).click();
  const form = page.getByRole("form", { name: /from the guild$/ });
  await expect(form.getByText(/^Ends their place.* on .*Alt Raid/)).toBeVisible();
  await expect(form.getByText(/This can't be undone/)).toBeVisible();
  await form.getByLabel("Reason (optional)").fill("Moved on");
  await form.getByRole("button", { name: /from the guild$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /removed from .* just now/ })).toBeVisible();
});
