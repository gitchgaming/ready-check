// The spec's Home, at both sizes: the greeting, Next night, Needs you and
// Your next nights, and the menu to the roster and back.
import { expect, test } from "@playwright/test";
import { GUILD, menuLink, reset, signInAs } from "./helpers.js";

test("an officer's home: greeting, the guild, Needs you with the waiting requests, and the roster and back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening), /, level: 2 })).toBeVisible();
  // Their own rank mark beside the greeting (owner, 2026-12-30: ranks wherever a name shows).
  await expect(page.getByRole("heading", { level: 2 }).getByRole("img", { name: "Officer" })).toBeVisible();
  await expect(page.getByText(new RegExp(`^${GUILD.main.name}`)).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Next night", exact: true, level: 3 })).toBeVisible();
  const needs = page.getByRole("region", { name: "Needs you" }).filter({ visible: true });
  await expect(needs.getByText("6 join requests waiting")).toBeVisible();
  await needs.getByRole("link", { name: "Review" }).click();
  await expect(page.getByText("6 people are waiting, oldest first.")).toBeVisible();
  await (await menuLink(page, "Roster")).click();
  await expect(page.getByRole("heading", { name: "Roster", level: 2 })).toBeVisible();
  await expect(page.getByText("Main Raid", { exact: true }).first()).toBeVisible();
  await (await menuLink(page, "Home")).click();
  await expect(needs).toBeVisible();
});

test("Settings shows each step with Edit, and the Discord posts card", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "leader");
  await (await menuLink(page, "Settings")).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toBeVisible();
  // The world's two teams each have their raid nights' row (QA: only the first team's showed).
  for (const row of ["Guild", "Guild Leader roles", "Officer roles", "Teams", "Join requests", "Raid nights, Alt Raid", "Raid nights, Main Raid"]) {
    await expect(page.getByRole("button", { name: new RegExp(`^(Edit|Add): ${row}$`) })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Discord posts", level: 3 })).toBeVisible();
  await page.getByRole("button", { name: /^(Edit|Add): Guild Leader roles$/ }).click();
  await expect(page).toHaveURL(/step=roles/);
  await page.goBack();
  await page.getByRole("button", { name: /^(Edit|Add): Raid nights, Main Raid$/ }).click();
  await expect(page).toHaveURL(/step=nights/);
  await expect(page).toHaveURL(/team=/);
});
