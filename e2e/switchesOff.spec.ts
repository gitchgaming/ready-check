// The plan's switches, all off over a world that already has alts and two
// teams (as staging has): nothing breaks, and the pages show no main to
// choose and no Add a team. Freelancers have no switch.
import { expect, test } from "@playwright/test";
import { apiGet, discord, openRequest, reset, signInAs, tile } from "./helpers.js";

test.beforeEach(async ({ request, baseURL }) => {
  await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "switchesOff" });
});

test("the roster shows the Freelancers, and setup offers no second team", async ({ page }) => {
  await signInAs(page, "officer", "/roster");
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
  await expect(tile(page, "Trials")).toHaveAccessibleName("5 Trials");
  await expect(tile(page, "Freelancers")).toHaveAccessibleName("7 Freelancers");
  // The three switches only; raiders on the site stays as the browser tests run it (on).
  const session = await apiGet(page, "/api/session");
  expect((session.body as { features: unknown }).features).toEqual({ multipleGuilds: false, multipleTeams: false, alts: false, raidersOnSite: true });

  await page.goto("/setup?step=team");
  await expect(page.getByRole("textbox", { name: /^Team name/ })).toHaveValue(/Raid$/);
  await expect(page.getByRole("button", { name: "Add team" })).toHaveCount(0);
});

test("Approve offers Raider and Trial only, and approving as a Trial works", async ({ page }) => {
  await signInAs(page, "officer", "/requests");
  const card = await openRequest(page);
  const place = card.getByRole("group", { name: "Place" });
  await expect(place.getByRole("radio")).toHaveCount(3);
  await place.getByRole("radio", { name: "Trial" }).check();
  // With several teams off, only the guild's first team shows, so there's no team to choose.
  await expect(card.getByRole("group", { name: "Team" })).toHaveCount(0);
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

test("no page mentions alts, and auto-approve says who still waits", async ({ page }) => {
  await signInAs(page, "officer", "/roster");
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/, alt of /)).toHaveCount(0);

  await signInAs(page, "leader", "/setup?step=joins");
  await expect(page.getByText(/^Off: an officer approves or declines each request\.|^On: anyone/)).toBeVisible();
  await expect(page.getByText(/Freelancer/)).toHaveCount(0);
});

test("the guide, signed out, doesn't mention several teams or alts (QA)", async ({ page }) => {
  await page.goto("/guide/roster");
  await expect(page.getByText(/^Roster shows your team: /)).toBeVisible();
  await expect(page.getByText(/one team at a time/)).toHaveCount(0);
  await page.goto("/guide/raid-nights");
  await expect(page.getByRole("heading", { name: "Clock changes and timezones" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "More than one team" })).toHaveCount(0);
  await page.goto("/guide/words-we-use");
  await expect(page.getByText("The character someone raids on a team.", { exact: true })).toBeVisible();
  await expect(page.getByText(/Others are alts/)).toHaveCount(0);
});
