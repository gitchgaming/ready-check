import { expect, test } from "@playwright/test";
import { GUILD, reset, signInAs } from "./helpers.js";

// A first check that the testing site runs; QA's tests replace this.
test("the owner signs in and sees the seeded guild", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "owner");
  await expect(page.getByRole("heading", { name: GUILD.main.name })).toBeVisible();
});
