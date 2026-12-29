// QA: a team removed just before Approve is
// pressed, before any live update reaches the page.
import { expect, test } from "@playwright/test";
import { discord, reset, signInAs } from "./helpers.js";

const cards = (page: import("@playwright/test").Page) => page.getByRole("article");

test("QA: a team removed just before Approve, with no live update yet: nothing is sent, the picks reset", async ({ page, request, baseURL }) => {
  // No stream, so only the submit's own check can notice.
  await page.route("**/api/events", (r) => r.abort());
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  const teams = card.getByRole("group", { name: "Teams" });
  await teams.getByRole("checkbox", { name: "Alt Raid" }).uncheck();
  await expect(card.getByText("Can sign up for Main Raid only.")).toBeVisible();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await expect(teams.getByRole("checkbox", { name: "Alt Raid" })).toHaveCount(1);
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(card.getByText("The guild's teams changed, so the picks were reset.")).toBeVisible();
  await expect(teams.getByRole("checkbox", { name: "Alt Raid" })).toHaveCount(0);
  expect(sent).toEqual([]);
});

test("QA: a Trial's team removed just before Approve: not approved with Team to be decided", async ({ page, request, baseURL }) => {
  await page.route("**/api/events", (r) => r.abort());
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  await card.getByRole("radio", { name: "Pick now" }).check();
  await card.getByRole("group", { name: "Teams" }).getByRole("radio", { name: "Alt Raid" }).check();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(card.getByText("The guild's teams changed, so the picks were reset.")).toBeVisible();
  expect(sent).toEqual([]);
});
