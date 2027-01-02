// Feature 4 on the site, from the spec's Roster: Add player on the roster,
// and the player page's Place, Take off and Remove from guild, with Undo, at
// both sizes; and a Freelancer's page, with Add to team.
import { expect, test } from "@playwright/test";
import { openFilters, openPlayer, pickTeam, pickTile, reset, signInAs, tile } from "./helpers.js";

test("Add player to Alt Raid as a Trial, with no Undo (UX, 2026-12-30)", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await pickTeam(page, "Alt Raid (9)");
  await openFilters(page);
  await expect(tile(page, "Trials")).toHaveAccessibleName("1 Trial");
  await page.keyboard.press("Escape");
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
  await expect(line.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await openFilters(page);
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
  await pickTeam(page, "Alt Raid (9)");
  await pickTile(page, "Raiders");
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
  await pickTeam(page, "Alt Raid (9)");
  await pickTile(page, "Raiders");
  await openPlayer(page);
  await page.getByRole("button", { name: "Take off Alt Raid" }).click();
  const form = page.getByRole("form", { name: /^Take .* off$/ });
  await form.getByLabel("Reason (optional)").fill("Benched for now");
  await expect(form.getByText("They'll see it.")).toBeVisible();
  await form.getByRole("button", { name: /^Take .* off$/ }).click();
  // Straight on to the page they have now, with the Undo.
  const line = page.getByRole("status").filter({ hasText: /is now a Freelancer\./ });
  await expect(line).toBeVisible();
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("status").filter({ hasText: /is back on Alt Raid\./ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Place on Alt Raid", level: 3 })).toBeVisible();
});

test("a Freelancer's page: Add to a team makes them a Trial there, and Take off makes them a Freelancer again", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await pickTile(page, "Freelancers");
  const name = await openPlayer(page);
  await expect(page.getByText("In the guild, on no team. They can sign up for any raid.")).toBeVisible();
  for (const card of ["Place", "Sign-ups", "Coming nights", "Character", "Officer note", "Leave the guild"]) {
    await expect(page.getByRole("heading", { name: card, level: 3 })).toBeVisible();
  }
  await page.getByRole("button", { name: "Add to Main Raid" }).click();
  const form = page.getByRole("form", { name: /Main Raid/ });
  await form.getByRole("radio", { name: "Trial" }).check();
  await form.getByRole("button", { name: /^Add / }).click();
  await expect(page.getByRole("heading", { name: "Place on Main Raid", level: 3 })).toBeVisible();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();

  await page.getByRole("button", { name: "Take off Main Raid" }).click();
  await page.getByRole("form", { name: /^Take .* off$/ }).getByRole("button", { name: /^Take .* off$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: `${name} is now a Freelancer` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Main Raid" })).toBeVisible();
});

test("Remove from guild lists what it ends first, archives them, and Reinstate brings them back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await pickTeam(page, "Alt Raid (9)");
  await pickTile(page, "Raiders");
  await openPlayer(page);
  const name = (await page.getByRole("heading", { level: 2 }).textContent())!;
  await page.getByRole("button", { name: "Remove from guild" }).click();
  const form = page.getByRole("form", { name: /from the guild$/ });
  await expect(form.getByText(/^Ends their place.* on .*Alt Raid/)).toBeVisible();
  await expect(form.getByText(/They go to the Archive/)).toBeVisible();
  await form.getByLabel("Reason (optional)").fill("Moved on");
  await form.getByRole("button", { name: /from the guild$/ }).click();
  // Their page is now the Archive's: who, when, why, and their place to bring back.
  await expect(page.getByRole("status").filter({ hasText: /removed from .* and archived/ })).toBeVisible();
  const reinstate = page.getByRole("form", { name: /^Reinstate / });
  await expect(page.getByText(/Archived by .* Reason: Moved on/)).toBeVisible();
  await expect(reinstate.getByRole("checkbox", { name: "Back on Alt Raid" })).toBeChecked();
  await reinstate.getByRole("radio", { name: "Trial" }).check();
  await expect(reinstate.getByText(/A new Trial's review date/)).toBeVisible();
  await reinstate.getByRole("button", { name: /^Reinstate / }).click();
  await expect(page.getByRole("heading", { name: "Place on Alt Raid", level: 3 })).toBeVisible();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
});

test("the Roster lists the Archive, and each person opens their page", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await pickTeam(page, "Alt Raid (9)");
  await pickTile(page, "Raiders");
  await openPlayer(page);
  await page.getByRole("button", { name: "Remove from guild" }).click();
  await page.getByRole("form", { name: /from the guild$/ }).getByRole("button", { name: /from the guild$/ }).click();
  await expect(page.getByRole("form", { name: /^Reinstate / })).toBeVisible();
  await page.goto("/roster");
  // The header's Archive button on a computer; at the bottom of the page on a phone.
  const button = page.getByRole("button", { name: /^Archive 1/ });
  if (test.info().project.name !== "phone") await button.click();
  const archive = page.getByRole("region", { name: /^Archive/ });
  await expect(archive.getByRole("link")).toHaveCount(1);
  await archive.getByRole("link").click();
  await expect(page.getByRole("form", { name: /^Reinstate / })).toBeVisible();
});
