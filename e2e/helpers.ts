import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { Seeded } from "../apps/web/src/testing/seed.js";
import type { HookBody } from "../apps/web/src/testing/discordHook.js";
import { FREELANCER, MEMBER, PEOPLE, type Who } from "../apps/web/src/testing/world.js";

export * from "../apps/web/src/testing/world.js";

/** The fake Discord: changes the world as Discord would, and waits until the site has acted on it. */
export async function discord(request: APIRequestContext, baseURL: string, body: HookBody): Promise<Seeded | { ok: true }> {
  const res = await request.post("/test/discord", { data: body, headers: { origin: baseURL } });
  expect(res.status()).toBe(200);
  return res.json();
}

/** Puts the world and the database back as they started; returns the seeded ids. */
export async function reset(request: APIRequestContext, baseURL: string): Promise<Seeded> {
  return (await discord(request, baseURL, { op: "reset" })) as Seeded;
}

/**
 * Opens the fake sign-in from a blank page. Signing in ends the page's old
 * session, so a call the old page still had in flight would answer "ended" and
 * clear the cookie, now and then after the new one was set.
 */
async function testSignIn(page: Page, who: { discordId: string; name: string }, next: string): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`/auth/test-signin?${new URLSearchParams({ discordId: who.discordId, name: who.name, next })}`);
}

/** Signs this page in as someone, through the fake sign-in, landing on `next`. */
export async function signInAs(page: Page, who: Who, next = "/"): Promise<void> {
  await testSignIn(page, PEOPLE[who], next);
}

/** Signs in as the world's seeded Main Raid Raider (MEMBER), who gets in only where the guild lets raiders sign in. */
export async function signInAsMember(page: Page, next = "/"): Promise<void> {
  await testSignIn(page, MEMBER, next);
}

/** Signs in as the world's seeded Freelancer, where the guild lets raiders sign in. */
export async function signInAsFreelancer(page: Page, next = "/"): Promise<void> {
  await testSignIn(page, FREELANCER, next);
}

/**
 * A GET from inside the page, so it carries the page's session cookie as the
 * pages' own calls do. (Playwright's request context won't send the
 * __Host- cookie, which is Secure, over plain http.)
 */
export async function apiGet(page: Page, path: string): Promise<{ status: number; body: unknown }> {
  return page.evaluate(async (p) => {
    const res = await fetch(p, { credentials: "same-origin" });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, body };
  }, path);
}

/** A page's link in the menu: a tab or the side menu, or in More on a phone. */
export async function menuLink(page: Page, name: string | RegExp) {
  const nav = page.getByRole("navigation", { name: "Pages" });
  await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
  const link = nav.getByRole("link", { name });
  if ((await link.count()) === 0) {
    const more = nav.getByRole("button", { name: /^More/ });
    if ((await more.count()) > 0 && (await more.getAttribute("aria-expanded")) !== "true") await more.click();
  }
  return link;
}

/** The waiting requests' list, oldest first. */
export const requestItems = (page: Page) => page.getByRole("navigation", { name: "Waiting requests" }).getByRole("button");

/** On a phone, goes from an open request back to the list (from 1024 px the list is always there). */
export async function backToList(page: Page) {
  const back = page.getByRole("button", { name: "Requests", exact: true });
  if (await back.isVisible()) await back.click();
}

/** Opens a waiting request from the list (on a phone, the only way to it) and gives its card. */
export async function openRequest(page: Page, index = 0) {
  await requestItems(page).nth(index).click();
  return page.getByRole("article");
}

/** A roster tile, by its word ("Trials"), with its count in its name ("5 Trials"). */
export const tile = (page: Page, word: string) => page.getByRole("group", { name: "Show" }).getByRole("button", { name: new RegExp(`^\\d+ ?${word.replace(/s$/, "")}s?$`) });

/** The Roster page showing a team ("Main Raid roster"). */
export const rosterOf = (page: Page, team: string) => page.getByRole("region", { name: `${team} roster`, exact: true });

/** The Roster's panel for a group ("Damage, 27"). */
export const rosterPanel = (page: Page, group: string) => page.getByRole("region", { name: new RegExp(`^${group}, \\d+$`) });

/** The Roster's filters: on the page on a computer, in View and filter on a phone, which this opens. */
export async function openFilters(page: Page) {
  const filter = page.getByRole("button", { name: /^Filter( \d+)?$/ });
  const show = page.getByRole("group", { name: "Show" });
  await expect(filter.or(show).first()).toBeVisible();
  if (!(await show.isVisible())) await filter.click();
  await expect(show).toBeVisible();
}

/** Picks a team on the Roster (in View and filter on a phone), and waits for its roster. */
export async function pickTeam(page: Page, label: string) {
  await openFilters(page);
  await page.getByLabel("Team").selectOption({ label });
  await expect(rosterOf(page, label.replace(/ \(\d+\)$/, ""))).toBeVisible();
}

/** Presses a Roster tile (in View and filter on a phone, which it then closes to show the people). */
export async function pickTile(page: Page, name: string) {
  await openFilters(page);
  await tile(page, name).click();
  const show = page.getByRole("dialog", { name: "View and filter" }).getByRole("button", { name: /^Show / });
  if (await show.isVisible()) await show.click();
}

/** Opens the first player on the roster as shown, and gives their name. */
export async function openPlayer(page: Page, group: "Tanks" | "Healers" | "Damage" = "Damage") {
  const list = rosterPanel(page, group);
  const row = list.locator("[data-quick] > button").first();
  const name = (await row.locator("span.font-semibold").first().textContent())!;
  // A card opens the quick look; its Open page → goes to the player page.
  await row.click();
  const open = page.getByRole("region", { name: "Quick look" }).getByRole("link", { name: "Open page →" });
  // On a phone it's under the cards, inside the drawer's own scroll.
  await open.scrollIntoViewIfNeeded();
  await open.click();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
  return name;
}

/**
 * A started night's boss picker for a raid ("Hyjal Summit 2 (20)"). On a phone each raid is a tab, so its tab is
 * opened first.
 */
export async function bossPicker(page: Page, raid: string) {
  const name = raid.replace(/ \(\d+\)$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page.getByRole("heading", { name: /^Who was (there|in each raid)$/ }).waitFor();
  const tab = page.getByRole("tab", { name: new RegExp(`^${name} \\d+$`) });
  if ((await tab.count()) !== 0) await tab.click();
  return page.getByRole("combobox", { name: `Bosses down in ${raid}` });
}
