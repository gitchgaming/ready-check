// E6.1: the roster page and the page menu, at both sizes, against E5's seed.
import { expect, test } from "@playwright/test";
import { apiGet, discord, menuLink, reset, signInAs, tile } from "./helpers.js";

test("the menu opens Roster on Main Raid, a team can be picked, and a reload keeps it", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await menu.getByRole("link", { name: "Roster" }).click();
  await expect(menu.getByRole("link", { name: "Roster" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
  await expect(tile(page, "Raiders")).toHaveAccessibleName("34 Raiders");
  await expect(tile(page, "Trials")).toHaveAccessibleName("5 Trials");
  await expect(page.getByText("Review due").first()).toBeVisible();

  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
  await expect(page).toHaveURL(/team=/);
  await expect(tile(page, "Raiders")).toHaveAccessibleName("8 Raiders");
  await expect(tile(page, "Trials")).toHaveAccessibleName("1 Trial");
  await page.reload();
  await expect(page.getByText("Alt Raid", { exact: true }).first()).toBeVisible();
});

test("a place added elsewhere shows by itself, without moving focus", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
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
  await expect(tile(page, "Freelancers")).toHaveAccessibleName("7 Freelancers");
  await tile(page, "Freelancers").click();
  const cards = page.getByRole("list", { name: /^(Tanks|Healers|Damage) · / }).getByRole("link");
  await expect(cards).toHaveCount(7);
  for (const card of await cards.all()) await expect(card).toHaveAttribute("href", /\/player\?member=/);
  await page.getByLabel("Team").selectOption({ label: "Alt Raid (9)" });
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
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
});

test("the roster leads to the requests page when anyone is waiting", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(page.getByText("6 waiting to join")).toBeVisible();
  await page.getByRole("link", { name: "Review requests" }).click();
  await expect(page.getByText("6 people are waiting, oldest first.")).toBeVisible();
});

// The spec's Roster: the tiles are filters, and pressing the picked one again goes back to Everyone.
test("the tiles filter the list, search narrows it, and the header says what it shows", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(tile(page, "Everyone")).toHaveAttribute("aria-pressed", "true");
  await tile(page, "Trials").click();
  await expect(tile(page, "Trials")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Trials on Main Raid 5" })).toBeVisible();
  await tile(page, "Trials").click();
  await expect(tile(page, "Everyone")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Everyone 46" })).toBeVisible();
  await page.getByLabel("Search by name").fill("zzzz");
  await expect(page.getByText("No one matches.")).toBeVisible();
  // No Manage buttons: each row is one link to the player page.
  await page.getByLabel("Search by name").fill("");
  await expect(page.getByRole("button", { name: /^Manage / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add player" })).toBeVisible();
  // Class chips: one class at a time, together with the tiles.
  const classes = page.getByRole("group", { name: "Class" });
  await expect(classes.getByRole("button", { name: "All classes 46" })).toHaveAttribute("aria-pressed", "true");
  await classes.getByRole("button", { name: /^Priest \d+$/ }).click();
  await expect(page.getByRole("heading", { name: /^Priests \d+$/ })).toBeVisible();
  await tile(page, "Healers").click();
  await expect(page.getByRole("heading", { name: /^Healers, Priests \d+$/ })).toBeVisible();
  await classes.getByRole("button", { name: "All classes 46" }).click();
  await expect(page.getByRole("heading", { name: /^Healers \d+$/ })).toBeVisible();
});

test("a wider browser gets more columns of players, filling the row", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/roster?guild=${guildIds.main}`);
  const list = page.getByRole("list", { name: /^Damage/ });
  await expect(list).toBeVisible();
  for (const [width, columns] of [[390, 1], [768, 2], [1280, 2], [1440, 2], [1920, 3], [2560, 5], [3440, 8]] as const) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = async () => Promise.all((await list.getByRole("listitem").all()).slice(0, columns + 1).map((li) => li.boundingBox()));
    // That many share the first row, and the next is under the first.
    await expect.poll(async () => new Set((await boxes()).slice(0, columns).map((b) => b!.y)).size, { message: `one row at ${width} px` }).toBe(1);
    const all = await boxes();
    expect(all[columns]!.y, `${columns} columns at ${width} px`).toBeGreaterThan(all[0]!.y);
    const row = (await list.boundingBox())!;
    const last = all[columns - 1]!;
    expect(row.x + row.width - (last.x + last.width), `no empty space at the right at ${width} px`).toBeLessThan(2);
  }
});
