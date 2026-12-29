// Pick now or Decide later (approve-team-checkboxes-contract.md), at both sizes.
import { expect, test } from "@playwright/test";
import { discord, reset, signInAs } from "./helpers.js";

const cards = (page: import("@playwright/test").Page) => page.getByRole("article");

test("a Freelancer approved with Decide later shows in the roster's fold; Pick their teams puts them on that team", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  await card.getByRole("radio", { name: "Decide later" }).check();
  await expect(card.getByRole("group", { name: "Teams" }).getByRole("checkbox")).toHaveCount(0);
  await expect(card.getByText("Welcome in the guild now. They can't sign up for a team until an officer picks their teams.")).toBeVisible();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await expect(page.getByText(`${name} approved as Freelancer. Teams to be decided. We'll let them know.`)).toBeVisible();
  expect(sent[0]).toMatchObject({ type: "FREE_LANCER", teams: "later" });

  // The home warning says what to do.
  await page.goto("/");
  await expect(page.getByText("1 Freelancer has no team to sign up for yet.")).toBeVisible();
  await page.getByRole("link", { name: "Pick their teams on the Roster page." }).click();

  const fold = page.getByRole("region", { name: "Freelancers with no team yet (1)" });
  await expect(fold).toBeVisible();
  await fold.getByRole("button", { name: /^Pick their teams: / }).click();
  const panel = page.getByRole("group", { name: /^Pick their teams: / });
  const boxes = panel.getByRole("checkbox");
  for (const box of await boxes.all()) await expect(box).toBeChecked();
  await panel.getByRole("checkbox", { name: "Alt Raid" }).uncheck();
  await expect(panel.getByText("Can sign up for Main Raid only.")).toBeVisible();
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/can now sign up for Main Raid only\.$/)).toBeVisible();
  await expect(page.getByRole("region", { name: /Freelancers with no team yet/ })).toHaveCount(0);
  // On Main Raid's roster, in the Freelancers fold.
  await expect(page.locator("summary", { hasText: "Freelancers (7)" })).toBeVisible();
});

test("Pick their teams: an unchecked team removed while it's open never saves as any team", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  await card.getByRole("radio", { name: "Decide later" }).check();
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(page.getByText(/Teams to be decided/)).toBeVisible();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Roster" }).click();
  await page.getByRole("button", { name: /^Pick their teams: / }).click();
  const panel = page.getByRole("group", { name: /^Pick their teams: / });
  await panel.getByRole("checkbox", { name: "Alt Raid" }).uncheck();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/teams")) sent.push(r.postDataJSON());
  });
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await expect(panel.getByText("The guild's teams changed, so the picks were reset.")).toBeVisible();
  expect(sent).toEqual([]);
});

test("Pick now with no team: Approve is aria-disabled, says why, sends nothing and moves focus to the teams", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  await card.getByRole("radio", { name: "Pick now" }).check();
  const submit = card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / });
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(submit).toHaveAccessibleDescription("Pick a team, or choose Decide later.");
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  // aria-disabled keeps it focusable and pressable; pressing it sends nothing and moves to the teams.
  await submit.focus();
  await page.keyboard.press("Enter");
  await expect(card.getByRole("group", { name: "Teams" }).getByRole("radio", { name: "Alt Raid" })).toBeFocused();
  expect(sent).toEqual([]);
});

test("until the officer chooses, switching place moves to that place's start", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  // A Raider request with two teams starts on Trial, Decide later; Freelancer starts on Pick now with every team.
  await expect(card.getByRole("radio", { name: "Decide later" })).toBeChecked();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  await expect(card.getByRole("radio", { name: "Pick now" })).toBeChecked();
  for (const box of await card.getByRole("group", { name: "Teams" }).getByRole("checkbox").all()) await expect(box).toBeChecked();
});
