// E6.1: the roster page and the page menu, at both sizes, against E5's seed.
import { expect, test } from "@playwright/test";
import { apiGet, discord, menuLink, openFilters, reset, rosterOf, rosterPanel, signInAs, tile } from "./helpers.js";

const isPhone = () => test.info().project.name === "phone";
/** Every card on the page as shown. */
const cards = (page: import("@playwright/test").Page) => page.getByRole("region", { name: /^(Tanks|Healers|Damage), \d+$/ }).locator("[data-quick] > button");

test("the menu opens Roster on Main Raid, a team can be picked, and a reload keeps it", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await menu.getByRole("link", { name: "Roster" }).click();
  await expect(menu.getByRole("link", { name: "Roster" })).toHaveAttribute("aria-current", "page");
  await expect(rosterOf(page, "Main Raid")).toBeVisible();
  await expect(page.getByText("Review due").first()).toBeVisible();
  await openFilters(page);
  // Raiders counts only the Raider rank mark, as its Rank panel does (UX's Roster spec).
  await expect(tile(page, "Raiders")).toHaveAccessibleName("34 Raiders");
  await expect(tile(page, "Trials")).toHaveAccessibleName("5 Trials");

  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(page).toHaveURL(/team=/);
  await expect(rosterOf(page, "Alt Raid")).toBeVisible();
  await openFilters(page);
  await expect(tile(page, "Raiders")).toHaveAccessibleName("8 Raiders");
  await expect(tile(page, "Trials")).toHaveAccessibleName("1 Trial");
  await page.reload();
  await expect(rosterOf(page, "Alt Raid")).toBeVisible();
});

test("a place added elsewhere shows by itself, without moving focus", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await openFilters(page);
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(rosterOf(page, "Alt Raid")).toBeVisible();
  await openFilters(page);
  await expect(tile(page, "Raiders")).toHaveAccessibleName("8 Raiders");
  await page.getByLabel("Team").focus();
  await discord(request, baseURL!, { op: "placeOnAltRaid" });
  await expect(tile(page, "Raiders")).toHaveAccessibleName("9 Raiders", { timeout: 4000 });
  await expect(page.getByLabel("Team")).toBeFocused();
});

// Owner, 2026-12-31: a Freelancer is a normal card with their own rank badge, in their role's group.
test("Freelancers are cards like anyone's, with either team, and their tile shows them alone", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await openFilters(page);
  await expect(tile(page, "Freelancers")).toHaveAccessibleName("7 Freelancers");
  await tile(page, "Freelancers").click();
  if (isPhone()) await page.getByRole("button", { name: "Show 7" }).click();
  await expect(cards(page)).toHaveCount(7);
  // A Freelancer's quick look opens their page by their membership.
  await cards(page).first().click();
  await expect(page.getByRole("region", { name: "Quick look" }).getByRole("link", { name: "Open page →" })).toHaveAttribute("href", /\/player\?member=/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await openFilters(page);
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(rosterOf(page, "Alt Raid")).toBeVisible();
  await openFilters(page);
  await expect(tile(page, "Freelancers")).toHaveAccessibleName("7 Freelancers");
});

test("the owner who's no officer has no Roster in the menu, and the page says why", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "owner");
  await expect(await menuLink(page, "Settings")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Roster" })).toHaveCount(0);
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
  await expect(rosterOf(page, "Main Raid")).toBeVisible();
});

test("the roster leads to the requests page when anyone is waiting", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(rosterOf(page, "Main Raid")).toBeVisible();
  // On a phone the waiting line goes: the count is on More, with Requests in it (the owner).
  if (isPhone()) {
    await expect(page.getByText("6 waiting to join")).toHaveCount(0);
    return;
  }
  await expect(page.getByText("6 waiting to join")).toBeVisible();
  await page.getByRole("link", { name: "Review requests" }).click();
  await expect(page.getByText("6 people are waiting, oldest first.")).toBeVisible();
});

// The spec's Roster: the tiles are filters, and pressing the picked one again goes back to Everyone.
test("the tiles filter the panels, search narrows them, and a class goes with a tile", async ({ page, request, baseURL }) => {
  test.skip(isPhone(), "phones filter in View and filter, below");
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(tile(page, "Everyone")).toHaveAttribute("aria-pressed", "true");
  await expect(cards(page)).toHaveCount(46);
  await tile(page, "Trials").click();
  await expect(tile(page, "Trials")).toHaveAttribute("aria-pressed", "true");
  await expect(cards(page)).toHaveCount(5);
  await tile(page, "Trials").click();
  await expect(tile(page, "Everyone")).toHaveAttribute("aria-pressed", "true");
  await expect(cards(page)).toHaveCount(46);
  await page.getByLabel("Find someone by name").fill("zzzz");
  await expect(page.getByText("No one matches.")).toBeVisible();
  // The count is read out as the search changes (Engineering).
  await expect(page.getByRole("status").filter({ hasText: / shown$/ })).toHaveText("0 of 46 shown");
  // No Manage buttons: each card is one link to the player page.
  await page.getByLabel("Find someone by name").fill("");
  await expect(page.getByRole("button", { name: /^Manage / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add player" })).toBeVisible();
  // Class pills: one class at a time, together with the tiles; a panel with nobody goes.
  const classes = page.getByRole("group", { name: "Class" });
  await expect(classes.getByRole("button", { name: "All classes 46" })).toHaveAttribute("aria-pressed", "true");
  await classes.getByRole("button", { name: /^Priest \d+$/ }).click();
  const priests = Number((await classes.getByRole("button", { name: /^Priest \d+$/ }).textContent())!.replace(/\D/g, ""));
  await expect(cards(page)).toHaveCount(priests);
  await tile(page, "Healers").click();
  await expect(rosterPanel(page, "Tanks")).toHaveCount(0);
  await expect(rosterPanel(page, "Healers")).toBeVisible();
  await classes.getByRole("button", { name: "All classes 46" }).click();
  await expect(cards(page)).toHaveCount(13);
});

test("on a phone, View and filter picks a rank or role and a class, and the line above says what's on", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(), "computers have the tiles on the page");
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(page.getByText("Main Raid · by role")).toBeVisible();
  await openFilters(page);
  const drawer = page.getByRole("dialog", { name: "View and filter" });
  await expect(drawer.getByRole("button", { name: "Show all 46" })).toBeVisible();
  await tile(page, "Healers").click();
  await drawer.getByRole("button", { name: /^Druid \d+$/ }).click();
  const shown = await drawer.getByRole("button", { name: /^Show \d+$/ }).textContent();
  const n = Number(shown!.replace(/\D/g, ""));
  // Pressing a picked one again clears it; Clear empties the picks and stays open.
  await tile(page, "Healers").click();
  await expect(drawer.getByRole("button", { name: /^Show / })).not.toHaveText(shown!);
  await tile(page, "Healers").click();
  await drawer.getByRole("button", { name: `Show ${n}` }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("button", { name: "Filter 2" })).toBeFocused();
  await expect(page.getByText("Healers · Druids")).toBeVisible();
  await expect(page.getByText(`${n} of 46`, { exact: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(n);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(cards(page)).toHaveCount(46);
  // QA: the line goes with the filters, so focus goes to Filter rather than the page.
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeFocused();
  // Group by lives in the drawer too, and the line under the title follows it.
  await openFilters(page);
  await drawer.getByRole("button", { name: "Rank" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Main Raid · by rank")).toBeVisible();
  await expect(page.getByRole("region", { name: /^Raiders, \d+$/ })).toBeVisible();
});

// Engineering: Show N and the line count what shows, search included; a change of team keeps the sheet and its picks.
test("on a phone, Show N and the filter line count the search too, and a change of team keeps the sheet open", async ({ page, request, baseURL }) => {
  test.skip(!isPhone(), "the sheet is a phone's");
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(rosterOf(page, "Main Raid")).toBeVisible();
  await page.getByLabel("Find someone by name").fill("gr");
  await openFilters(page);
  const drawer = page.getByRole("dialog", { name: "View and filter" });
  await tile(page, "Damage").click();
  const n = await cards(page).count();
  await expect(drawer.getByRole("button", { name: `Show ${n}`, exact: true })).toBeVisible();
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(rosterOf(page, "Alt Raid")).toBeAttached();
  await expect(drawer).toBeVisible();
  await expect(tile(page, "Damage")).toHaveAttribute("aria-pressed", "true");
  await drawer.getByRole("button", { name: /^Show / }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("button", { name: "Filter 1" })).toBeFocused();
  await expect(page.getByText(new RegExp(`^${await cards(page).count()} of \\d+$`))).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: / shown$/ })).toHaveText(new RegExp(`^${await cards(page).count()} of \\d+ shown$`));
});

test("cards stay 280 to 340 px wide at any width, with no sideways scroll", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/roster?guild=${guildIds.main}`);
  await expect(cards(page).first()).toBeVisible();
  for (const width of [390, 768, 1280, 1440, 1920, 2560, 3440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(async () => {
      const widths = await cards(page).evaluateAll((all) => all.map((a) => (a as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect().width));
      for (const w of widths) {
        expect(w, `a card at ${width} px`).toBeLessThanOrEqual(width < 440 ? width : 341);
        if (width >= 440) expect(w, `a card at ${width} px`).toBeGreaterThanOrEqual(279);
      }
    }).toPass({ timeout: 5000 });
  }
});

test("by Rank, Trials go by review date, soonest first, and those with none last", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.evaluate(() => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rc-roster-group", "rank"));
  await page.reload();
  const trials = page.getByRole("region", { name: /^Trials, \d+$/ });
  await expect(trials).toBeVisible();
  const chips = await trials.getByText(/^Review (due|\w{3} \d+)$/).allTextContents();
  expect(chips.length).toBeGreaterThan(1);
  const due = chips.filter((c) => c === "Review due").length;
  expect(chips.slice(0, due).every((c) => c === "Review due")).toBe(true);
  // A Trial with no review date comes last (UX): the world's Yara Thornbloom had hers cleared.
  await expect(trials.locator("[data-quick] > button").last()).toContainText("Yara Thornbloom");
  await expect(trials.locator("[data-quick] > button").first()).not.toContainText("Yara Thornbloom");
});
