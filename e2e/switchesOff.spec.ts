// The plan's switches, all four off over a world that already has
// Freelancers, alts and two teams (as staging has): nothing breaks, and the
// pages show no Freelancer, no main to choose and no Add a team.
import { expect, test } from "@playwright/test";
import { apiGet, discord, openRequest, reset, signInAs, tile } from "./helpers.js";

test.beforeEach(async ({ request, baseURL }) => {
  await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "switchesOff" });
});

test("the roster shows no Freelancers, and setup offers no second team", async ({ page }) => {
  await signInAs(page, "officer", "/roster");
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
  await expect(tile(page, "Trials")).toHaveAccessibleName("5 Trials");
  await expect(page.getByText(/Freelancer/)).toHaveCount(0);
  // The four switches only; raiders on the site stays as the browser tests run it (on).
  const session = await apiGet(page, "/api/session");
  expect((session.body as { features: unknown }).features).toEqual({ freelancers: false, multipleGuilds: false, multipleTeams: false, alts: false, raidersOnSite: true });

  await page.goto("/setup?step=team");
  await expect(page.getByRole("textbox", { name: /^Team name/ })).toHaveValue(/Raid$/);
  await expect(page.getByRole("button", { name: "Add team" })).toHaveCount(0);
});

test("Approve offers Raider and Trial only, and approving as a Trial works", async ({ page }) => {
  await signInAs(page, "officer", "/requests");
  const card = await openRequest(page);
  const place = card.getByRole("group", { name: "Place" });
  await expect(place.getByRole("radio")).toHaveCount(2);
  await expect(place.getByRole("radio", { name: "Freelancer" })).toHaveCount(0);
  await place.getByRole("radio", { name: "Trial" }).check();
  // With several teams off, only the guild's first team shows, so there's no team to choose.
  await expect(card.getByRole("radio", { name: "Pick now" })).toHaveCount(0);
  await expect(card.getByRole("group", { name: "Teams" })).toHaveCount(0);
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(page.getByText(/approved/i).first()).toBeVisible();
});

test("Add player takes their oldest free character, with no main to choose", async ({ page }) => {
  await signInAs(page, "officer", "/roster");
  await page.getByRole("button", { name: "Add player" }).click();
  const form = page.getByRole("form", { name: "Add a player to Main Raid" });
  await form.getByRole("combobox", { name: "Who" }).click();
  await form.getByRole("option", { disabled: false }).first().click();
  await expect(form.getByText(/^Main: /)).toBeVisible();
  await expect(form.getByRole("group", { name: "Main" })).toHaveCount(0);
  await expect(form.getByRole("switch")).toHaveCount(0);
});

test("no page mentions Freelancers or alts: requests, the roster and auto-approve", async ({ page }) => {
  await signInAs(page, "officer", "/requests");
  await expect(await openRequest(page)).toBeVisible();
  await expect(page.getByText(/Wants to join as|Freelancer/)).toHaveCount(0);

  await page.goto("/roster");
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/, alt of /)).toHaveCount(0);

  await signInAs(page, "leader", "/setup?step=joins");
  await expect(page.getByText(/^Off: an officer approves or declines each request\.|^On: anyone/)).toBeVisible();
  await expect(page.getByText(/Freelancer/)).toHaveCount(0);
});
