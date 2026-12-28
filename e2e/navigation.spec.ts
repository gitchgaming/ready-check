// Owner feedback, 2026-12-28: the home page links to the roster page, at both sizes,
// and back again.
import { expect, test } from "@playwright/test";
import { GUILD, reset, signInAs } from "./helpers.js";

test("an officer reaches the roster from the home page and comes back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  const card = page.getByRole("region", { name: GUILD.main.name });
  await card.getByRole("link", { name: "View roster" }).click();
  await expect(page).toHaveURL(/\/roster\?guild=/);
  await expect(page.getByRole("heading", { name: "Roster", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Main Raid", level: 3 })).toBeVisible();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Home" }).click();
  await expect(card).toBeVisible();
});
