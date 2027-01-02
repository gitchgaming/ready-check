import { expect, test, type Locator, type Page } from "@playwright/test";
import { discord, reset, signInAs } from "./helpers.js";

// Every menu on the Schedule and Night pages, opened one by one: its items
// are full rows, none over another, cut short or squeezed to a word a line
// (a raid's menu on the Night page was, from 1280 px).

// The tests are checked without the DOM's types, so just what's measured here.
interface Box { top: number; left: number; width: number; height: number }
interface Item { innerText: string; offsetTop: number; offsetHeight: number; scrollHeight: number; clientHeight: number; scrollWidth: number; clientWidth: number; scrollIntoView(o: object): void; getBoundingClientRect(): Box; contains(other: unknown): boolean }
interface MenuBox { clientWidth: number; querySelectorAll(selector: string): Iterable<Item> }
interface View { getComputedStyle(el: unknown): { paddingLeft: string; paddingRight: string }; document: { elementFromPoint(x: number, y: number): unknown } }

/** What's wrong with an open menu's items, in words; empty when each can be read and tapped. */
const faults = (menu: Locator) =>
  menu.evaluate((node) => {
    const el = node as unknown as MenuBox;
    const view = globalThis as unknown as View;
    const pad = view.getComputedStyle(el);
    const found: string[] = [];
    const inner = el.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    let end = -Infinity;
    if (el.clientWidth < 200) found.push(`the menu is ${el.clientWidth} px wide`);
    for (const item of el.querySelectorAll("[role=menuitem]")) {
      const say = (what: string) => found.push(`"${item.innerText}" ${what}`);
      item.scrollIntoView({ block: "nearest" });
      const box = item.getBoundingClientRect();
      if (box.width < inner - 1) say(`is ${box.width} px wide of ${inner}`);
      if (item.scrollHeight > item.clientHeight + 1 || item.scrollWidth > item.clientWidth + 1) say("doesn't fit its row");
      if (item.offsetTop < end) say("overlaps the one above");
      end = item.offsetTop + item.offsetHeight;
      if (box.height > 70) say(`is ${box.height} px tall`);
      const shown = view.document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!shown || !item.contains(shown)) say("is covered or cut off");
    }
    return found;
  });

/** Opens every menu showing, and checks each; returns how many there were. */
async function checkMenus(page: Page, where: string): Promise<number> {
  const buttons = page.locator('main button[aria-haspopup="menu"]:visible');
  await expect(buttons.first()).toBeVisible();
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    const name = `${where}: ${(await button.getAttribute("aria-label")) ?? (await button.innerText())}`;
    await button.click();
    const menu = page.getByRole("menu");
    await expect(menu, name).toBeVisible();
    expect(await faults(menu), name).toEqual([]);
    // Inside the page, so never over the side menu.
    expect((await menu.boundingBox())!.x, name).toBeGreaterThanOrEqual((await page.getByRole("main").boundingBox())!.x);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  return count;
}

test("the account menu closes with Escape or a press elsewhere", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/roster");
  const account = page.getByRole("banner").getByRole("button", { name: /Olivia Officer$/ });
  const link = page.getByRole("link", { name: "Privacy", exact: true });
  await account.click();
  await expect(link).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(link).toHaveCount(0);
  await expect(account).toBeFocused();
  await account.click();
  await expect(link).toBeVisible();
  await page.getByRole("heading", { level: 2 }).first().click();
  await expect(link).toHaveCount(0);
});

test("every menu on the Schedule and Night pages can be read", async ({ page, request, baseURL }) => {
  test.slow();
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const lockout = page.getByRole("region", { name: /^This lockout · / });
  const coming = lockout.getByRole("article").filter({ hasText: "Barrow Deeps 1" });
  // A result moves this one on, so its row has the most in it, and nothing offers the night gone by.
  await lockout.getByRole("link", { name: /^Results for / }).click();
  await page.getByRole("combobox", { name: "Bosses down in Hyjal Summit 2 (20)" }).selectOption("11");
  await expect(page.getByText(/^Not finished · to /)).toBeVisible();
  await page.getByRole("link", { name: "← Schedule" }).click();
  await coming.getByRole("button", { name: "Options for Hyjal Summit 2 (20)" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Move to a new night…", "Close for this lockout"]);
  await page.keyboard.press("Escape");
  await checkMenus(page, "Schedule");

  // A raid's menu on a night still to come has the most in it: from 1280 px in a strip of chips.
  await coming.getByRole("link", { name: /(PM|AM)/ }).click();
  await expect(page.getByRole("region", { name: "Raids this night" })).toBeVisible();
  // A phone folds the raids into one line (layout B).
  const folded = page.getByRole("region", { name: "Raids this night" }).getByRole("button", { expanded: false });
  if (test.info().project.name === "phone") await folded.click();
  await checkMenus(page, "Night to come");
  await page.getByRole("link", { name: "← Schedule" }).click();

  await lockout.getByRole("link", { name: /^Results for / }).click();
  await expect(page.getByRole("region", { name: "Results" })).toBeVisible();
  await checkMenus(page, "Night with results");
  await page.getByRole("link", { name: "← Schedule" }).click();

  await coming.getByRole("button", { name: /^Night options for / }).click();
  await page.getByRole("menuitem", { name: "Cancel night" }).click();
  await expect(lockout.getByRole("article", { name: "No night yet" })).toBeVisible();
  await checkMenus(page, "No night yet");
  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(page.locator("[data-calendar]")).toBeVisible();
  await checkMenus(page, "Calendar");

  await page.getByRole("tab", { name: "Weekly" }).click();
  await checkMenus(page, "Weekly");
});
