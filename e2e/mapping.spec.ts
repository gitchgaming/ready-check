// D7 test 4, in the wizard's Roles step: mapping a role is a tap on its
// chip, with the keyboard alone too, and Undo; a role many people hold says
// so; a change that takes the leader's own access asks first.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { MANY_HOLDERS, ROLE_NAME, reset, signInAs } from "./helpers.js";

test.beforeEach(async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "leader", `/setup?guild=${guildIds.main}&step=roles`);
  await expect(page.getByRole("heading", { level: 1, name: "Who runs the guild?" })).toBeVisible();
});

const officers = (page: Page) => page.getByRole("group", { name: /^Officer roles/ });
const leaders = (page: Page) => page.getByRole("group", { name: /^Guild Leader roles/ });
const chip = (group: Locator, name: string) => group.getByRole("button", { name: new RegExp(`^${name.replace("@", "")}|^@${name.replace("@", "")}`) });

/** Tabs from the top of the page until the control is focused. */
async function tabTo(page: Page, control: Locator) {
  await page.locator("body").focus();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    if (await control.evaluate((el: { matches(selector: string): boolean }) => el.matches(":focus"))) return;
  }
  throw new Error("Tab never reached the control");
}

test("the leader maps a role with the keyboard alone, and unmaps it from the same chip; no Undo (UX, 2026-12-30)", async ({ page }) => {
  const council = chip(officers(page), ROLE_NAME.council);
  await expect(council).toHaveAttribute("aria-pressed", "false");
  await tabTo(page, council);
  await page.keyboard.press("Space");
  await expect(page.getByRole("status").filter({ hasText: `${ROLE_NAME.council} is an Officer role now.` })).toBeAttached();
  await expect(officers(page).getByText("Saved ✓")).toBeVisible();
  await expect(council).toHaveAttribute("aria-pressed", "true");
  // Mapping didn't steal focus: it stays on the chip.
  await expect(council).toBeFocused();

  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(council).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(chip(officers(page), ROLE_NAME.council)).toHaveAttribute("aria-pressed", "false");
});

test("a role many people hold is mapped, and the step says all of them become officers", async ({ page }) => {
  await chip(officers(page), ROLE_NAME.raider).click();
  await expect(page.getByText(`${ROLE_NAME.raider} is an Officer role now.`)).toBeAttached();
  await expect(officers(page).getByRole("alert")).toContainText(`${ROLE_NAME.raider} has ${MANY_HOLDERS} people. All of them will become officers. Is that what you meant?`);
  // Taking it off again from the same chip asks first, since they'd lose access.
  await chip(officers(page), ROLE_NAME.raider).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(officers(page).getByRole("alert")).toHaveCount(0);
  await expect(chip(officers(page), ROLE_NAME.raider)).toHaveAttribute("aria-pressed", "false");
});

test("removing the leader's own role asks first, with Cancel focused, and Cancel keeps it", async ({ page }) => {
  await chip(leaders(page), ROLE_NAME.leader).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("including you");
  await expect(confirm).toContainText("You'll lose access right away and can't undo this.");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  await page.reload();
  await expect(chip(leaders(page), ROLE_NAME.leader)).toHaveAttribute("aria-pressed", "true");
});

test("removing the leader's own role, once confirmed, ends their access", async ({ page }) => {
  await chip(leaders(page), ROLE_NAME.leader).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Who runs the guild?" })).toHaveCount(0, { timeout: 5_000 });
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Who runs the guild?" })).toHaveCount(0);
});

test("@everyone shows but can't be picked, and a bot's own role isn't offered", async ({ page }) => {
  const c = chip(officers(page), ROLE_NAME.everyone);
  await expect(c).toBeDisabled();
  await expect(c).toContainText("everyone has it");
  await expect(chip(officers(page), ROLE_NAME.bot)).toHaveCount(0);
});;
