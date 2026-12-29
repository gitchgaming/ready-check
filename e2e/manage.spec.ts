// Feature 4, slice 1 on the site: Add, Take off, Remove as Freelancer and Undo, at both sizes.
import { expect, test } from "@playwright/test";
import { reset, signInAs } from "./helpers.js";

test("Add someone to Alt Raid as a Trial, then Undo", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(page.getByText("8 Raiders · 1 Trial · 4 guild Freelancers")).toBeVisible();
  await page.getByRole("button", { name: "Add someone" }).click();
  const form = page.getByRole("form", { name: "Add someone to Alt Raid" });
  const who = form.getByRole("combobox", { name: "Who" });
  await who.click();
  // Who can be picked comes first; those whose only character is a main elsewhere are listed after, greyed out.
  await form.getByRole("option", { disabled: false }).first().click();
  await form.getByRole("radio", { name: "Trial" }).check();
  await form.getByRole("button", { name: /^Add / }).click();
  const line = page.getByRole("status").filter({ hasText: /added to Alt Raid as a Trial just now/ });
  await expect(line).toBeVisible();
  await expect(page.getByText("8 Raiders · 2 Trials · ")).toBeVisible();
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(line.getByText("Undone.")).toBeVisible();
  await expect(page.getByText("8 Raiders · 1 Trial · ")).toBeVisible();
});

test("Take off with a reason from Manage, then Undo puts them back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  const raiders = page.getByRole("list", { name: "Raiders (8)" });
  await raiders.getByRole("button", { name: /^Manage / }).first().click();
  const form = page.getByRole("form", { name: /^Manage / });
  await form.getByLabel("Reason (optional)").fill("Benched for now");
  await expect(form.getByText("They'll see it.")).toBeVisible();
  await form.getByRole("button", { name: /^Take .* off$/ }).click();
  const line = page.getByRole("status").filter({ hasText: /taken off just now/ });
  await expect(line).toBeVisible();
  await expect(page.getByText("7 Raiders · 1 Trial · ")).toBeVisible();
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(line.getByText("Undone.")).toBeVisible();
  await expect(page.getByText("8 Raiders · 1 Trial · ")).toBeVisible();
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

test("Make a Raider a Trial from Manage, then Undo", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  const raiders = page.getByRole("list", { name: "Raiders (8)" });
  await raiders.getByRole("button", { name: /^Manage / }).first().click();
  await page.getByRole("button", { name: /^Make .* a Trial$/ }).click();
  const line = page.getByRole("status").filter({ hasText: /is now a Trial just now/ });
  await expect(line).toBeVisible();
  await expect(page.getByText("7 Raiders · 2 Trials · ")).toBeVisible();
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(line.getByText("Undone.")).toBeVisible();
  await expect(page.getByText("8 Raiders · 1 Trial · ")).toBeVisible();
});

test("Remove from guild lists what it ends first, then removes them", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  const raiders = page.getByRole("list", { name: "Raiders (8)" });
  await raiders.getByRole("button", { name: /^Manage / }).first().click();
  await page.getByRole("button", { name: "Remove from guild" }).click();
  const form = page.getByRole("form", { name: /from the guild$/ });
  await expect(form.getByText(/^Ends their place.* on .*Alt Raid/)).toBeVisible();
  await expect(form.getByText(/This can't be undone/)).toBeVisible();
  await form.getByLabel("Reason (optional)").fill("Moved on");
  await form.getByRole("button", { name: /from the guild$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /removed from .* just now/ })).toBeVisible();
  await expect(page.getByText("7 Raiders · 1 Trial · ")).toBeVisible();
});
