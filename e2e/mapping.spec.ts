// D7 test 4: mapping a role on the setup page, with the keyboard alone, and
// the two asks-first confirms.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { MANY_HOLDERS, ROLE_NAME, reset, signInAs } from "./helpers.js";

let setupPath = "";
test.beforeEach(async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  setupPath = `/setup?guild=${guildIds.main}`;
  await signInAs(page, "leader", setupPath);
  await expect(page.getByRole("heading", { name: "Guild setup" })).toBeVisible();
});

const officerList = (page: Page) =>
  page.getByRole("heading", { name: "4. Officer roles" }).locator("xpath=following::ul[1]").getByRole("listitem");

/** Tabs from the top of the page until the control is focused. */
async function tabTo(page: Page, control: Locator) {
  await page.locator("body").focus();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    if (await control.evaluate((el: { matches(selector: string): boolean }) => el.matches(":focus"))) return;
  }
  throw new Error("Tab never reached the control");
}

test("the leader maps a role with the keyboard alone, then Undo takes it away", async ({ page }) => {
  await tabTo(page, page.getByRole("combobox", { name: "Add an Officer role" }));
  await page.keyboard.type("Coun");
  await expect(page.getByRole("option", { name: new RegExp(ROLE_NAME.council) })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");

  const toast = page.getByRole("status").filter({ hasText: `Mapped ${ROLE_NAME.council}.` });
  await expect(toast).toBeVisible();
  await expect(officerList(page)).toContainText([ROLE_NAME.officer, ROLE_NAME.council]);
  // Mapping didn't steal focus: it stays in the picker.
  await expect(page.getByRole("combobox", { name: "Add an Officer role" })).toBeFocused();

  await tabTo(page, page.getByRole("button", { name: "Undo" }));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Undone.")).toBeVisible();
  await expect(officerList(page)).toHaveCount(1);
  await expect(officerList(page)).toContainText([ROLE_NAME.officer]);
  await page.reload();
  await expect(officerList(page)).toHaveCount(1);
});

test("a role many people hold asks first, with Cancel focused, and Cancel maps nothing", async ({ page }) => {
  const picker = page.getByRole("combobox", { name: "Add an Officer role" });
  await picker.focus();
  await page.keyboard.type("Raid");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");

  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(`${ROLE_NAME.raider} has ${MANY_HOLDERS} people. All of them will become officers. Is that what you meant?`);
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  await expect(officerList(page)).toHaveCount(1);
  await page.reload();
  await expect(officerList(page)).toHaveCount(1);
});

test("a role many people hold is mapped once the leader says Map it", async ({ page }) => {
  const picker = page.getByRole("combobox", { name: "Add an Officer role" });
  await picker.fill("Raid");
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: "Map it" }).click();
  await expect(page.getByText(`Mapped ${ROLE_NAME.raider}.`)).toBeVisible();
  await expect(officerList(page)).toContainText([ROLE_NAME.officer, ROLE_NAME.raider]);
});

test("removing the leader's own role asks first, with Cancel focused, and Cancel keeps it", async ({ page }) => {
  const own = page.getByRole("listitem").filter({ hasText: ROLE_NAME.leader });
  await own.getByRole("button", { name: "Remove" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("including you");
  await expect(confirm).toContainText("You'll lose access right away and can't undo this.");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: ROLE_NAME.leader })).toBeVisible();
});

test("removing the leader's own role, once confirmed, ends their access", async ({ page }) => {
  const own = page.getByRole("listitem").filter({ hasText: ROLE_NAME.leader });
  await own.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("heading", { name: "Guild setup" })).toHaveCount(0, { timeout: 5_000 });
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Guild setup" })).toHaveCount(0);
});

test("@everyone and the bot's role can't be picked", async ({ page }) => {
  const picker = page.getByRole("combobox", { name: "Add an Officer role" });
  for (const [name, reason] of [
    [ROLE_NAME.bot, "Managed by a bot or integration"],
    [ROLE_NAME.everyone, "everyone has it"],
  ] as const) {
    await picker.fill(name.replace("@", ""));
    const option = page.getByRole("option", { name: new RegExp(name) });
    await expect(option).toHaveAttribute("aria-disabled", "true");
    await expect(option).toContainText(reason);
    await option.click({ force: true });
    await picker.press("Enter");
    await expect(page.getByText(`Mapped ${name}.`)).toHaveCount(0);
    await picker.press("Escape");
  }
  await expect(officerList(page)).toHaveCount(1);
});
