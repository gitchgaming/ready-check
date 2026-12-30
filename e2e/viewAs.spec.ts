// View as (staging only; the MVP canvas's "View as (staging)" page): a guild
// leader picks one of the guild's test people from the account menu, sees the
// site as them under the amber bar, and comes back.
import { expect, test } from "@playwright/test";
import { discord, reset, signInAs } from "./helpers.js";
import { PEOPLE } from "../apps/web/src/testing/world.js";

test("a guild leader views the site as a test Trial, then comes back", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "ghosts" });
  // The guild lets raiders sign in, so the Trial sees the site rather than the closed page.
  await signInAs(page, "leader", `/settings?guild=${guildIds.main}`);
  await page.getByRole("switch", { name: "Let raiders sign in" }).click();
  await expect(page.getByRole("switch", { name: "Let raiders sign in" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: new RegExp(`Account: ${PEOPLE.leader.name}`) }).click();
  await page.getByRole("button", { name: /View as a test person/ }).click();

  const dialog = page.getByRole("dialog", { name: "View as a test person" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "All 3" })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "Officers 1" }).click();
  await expect(dialog.getByRole("button", { name: /^View as / })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "View as Isolde Fennmark" })).toBeVisible();
  await dialog.getByRole("button", { name: "All 3" }).click();
  await dialog.getByRole("searchbox", { name: "Find a test person" }).fill("tav");
  await expect(dialog.getByText("Trial · Main Raid")).toBeVisible();
  if (info.project.name === "desktop") await page.screenshot({ path: "test-results/view-as-picker.png" });
  await dialog.getByRole("button", { name: "View as Tavish Brightwater" }).click();

  const bar = page.getByRole("region", { name: "Viewing as a test person" });
  await expect(bar).toBeVisible();
  await expect(bar.getByText("Trial · Main Raid")).toBeVisible();
  await expect(bar.getByText(info.project.name === "desktop" ? "Tavish Brightwater" : "Brightwater", { exact: true })).toBeVisible();
  // The top bar keeps their own name; the page is the Trial's.
  await expect(page.getByRole("button", { name: new RegExp(`Account: ${PEOPLE.leader.name}`) })).toBeVisible();
  // The page they were on reloads as the Trial; Home greets the Trial.
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Tavish/, level: 2 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  // Seen as them, the leader's own guild settings are refused, as they would be to the Trial.
  expect((await page.evaluate(async (id) => (await fetch(`/api/guilds/${id}/setup`)).status, guildIds.main))).toBe(403);
  if (info.project.name === "desktop") await page.screenshot({ path: "test-results/view-as-bar.png" });

  await bar.getByRole("button", { name: "Back to me" }).click();
  await page.waitForLoadState("load");
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("heading", { name: new RegExp(`^Good (morning|afternoon|evening), ${PEOPLE.leader.name.split(" ")[0]}`), level: 2 })).toBeVisible();
});

test("an officer gets no View as", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "ghosts" });
  await signInAs(page, "officer");
  await page.getByRole("button", { name: new RegExp(`Account: ${PEOPLE.officer.name}`) }).click();
  await expect(page.getByRole("button", { name: /View as a test person/ })).toHaveCount(0);
});
