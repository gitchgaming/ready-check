// D7 test 3: a change arrives live. One browser per person, so each has its
// own session cookie.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { PEOPLE, ROLE, ROLE_NAME, SERVER, apiGet, discord, reset, signInAs, type Who } from "./helpers.js";

/** A new page in its own context (its own cookies), signed in as someone. */
/** Every context a test opens, closed after it, so no page or stream outlives its test. */
const opened: import("@playwright/test").BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function pageFor(browser: Browser, who: Who, next: string, contextOptions = {}): Promise<Page> {
  const context = await browser.newContext(contextOptions);
  opened.push(context);
  const page = await context.newPage();
  await signInAs(page, who, next);
  return page;
}

/** Fails if the locator matches at any moment within ms. */
async function neverShows(locator: Locator, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    expect(await locator.count()).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const LIVE = 2_000; // the exit criterion: within 2 seconds, with no reload

test("a role the leader maps shows on the officer's home within 2 seconds, with no reload", async ({ browser, request, baseURL, contextOptions }) => {
  const { guildIds } = await reset(request, baseURL!);
  const leader = await pageFor(browser, "leader", `/setup?guild=${guildIds.main}`, contextOptions);
  const officer = await pageFor(browser, "officer", "/", contextOptions);
  const officerRoles = officer.getByRole("region", { name: "Test Guild" }).getByRole("list").nth(1);
  await expect(officerRoles.getByRole("listitem")).toHaveText([ROLE_NAME.officer]);
  // Mark the officer's document: a reload would lose it.
  await officer.evaluate(() => ((globalThis as unknown as { __kept: boolean }).__kept = true));

  const picker = leader.getByRole("combobox", { name: "Add an Officer role" });
  await picker.fill(ROLE_NAME.council);
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(leader.getByText(`Mapped ${ROLE_NAME.council}.`)).toBeVisible();
  const mappedAt = Date.now();

  await expect(officerRoles.getByRole("listitem")).toHaveText([ROLE_NAME.officer, ROLE_NAME.council], { timeout: LIVE });
  expect(Date.now() - mappedAt).toBeLessThan(LIVE);
  await expect(officer.getByText("Updated just now")).toBeVisible();
  expect(await officer.evaluate(() => (globalThis as unknown as { __kept?: boolean }).__kept)).toBe(true);

  // The leader's own change comes back as an echo, which is ignored. The
  // note is brief, so watch for it the whole time rather than at the end.
  await neverShows(leader.getByText("Updated just now"), LIVE);
});

test("the second guild's leader hears nothing of the first guild's change", async ({ browser, request, baseURL, contextOptions }) => {
  const { guildIds } = await reset(request, baseURL!);
  const leader = await pageFor(browser, "leader", `/setup?guild=${guildIds.main}`, contextOptions);
  const other = await pageFor(browser, "secondLeader", "/", contextOptions);
  await expect(other.getByRole("heading", { name: "Second Guild" })).toBeVisible();
  const requests: string[] = [];
  other.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(new URL(r.url()).pathname);
  });
  // The page's own refetch when its stream opens (ready) isn't the leak this
  // looks for: let it settle, then watch from a clean slate.
  await settle(other, requests);

  const picker = leader.getByRole("combobox", { name: "Add an Officer role" });
  await picker.fill(ROLE_NAME.council);
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(leader.getByText(`Mapped ${ROLE_NAME.council}.`)).toBeVisible();

  await neverShows(other.getByText("Updated just now"), LIVE);
  expect(requests.filter((p) => p !== "/api/events")).toEqual([]);
});

test("a Discord role the officer loses closes their page within 2 seconds", async ({ browser, request, baseURL, contextOptions }) => {
  await reset(request, baseURL!);
  const officer = await pageFor(browser, "officer", "/", contextOptions);
  await expect(officer.getByRole("heading", { name: "Test Guild" })).toBeVisible();

  const removedAt = Date.now();
  await discord(request, baseURL!, { op: "removeRole", serverId: SERVER.main, discordId: PEOPLE.officer.discordId, roleId: ROLE.officer });

  // The watcher ends their sessions too, so the page says they were signed out.
  await expect(officer.getByText("You've been signed out. Sign in again to continue.")).toBeVisible({ timeout: LIVE });
  expect(Date.now() - removedAt).toBeLessThan(LIVE);
  await expect(officer.getByRole("heading", { name: "Test Guild" })).toHaveCount(0);
  expect((await apiGet(officer, "/api/home")).status).toBe(401);
  // Signing in again gets them only the closed page.
  await signInAs(officer, "officer", "/");
  await expect(officer.getByRole("heading", { name: "Ready Check isn't open yet" })).toBeVisible();
});

/** Waits until a page has made no API request (other than its stream) for a second, then forgets what it saw. */
async function settle(page: import("@playwright/test").Page, requests: string[]) {
  let seen = -1;
  for (let i = 0; i < 20 && seen !== requests.length; i++) {
    seen = requests.length;
    await page.waitForTimeout(1000);
  }
  requests.length = 0;
}
