// D7 tests 1 and 2: signing in from a link lands on that page, and the
// allowlist refuses everyone it doesn't name, on the page and in the API.
import { expect, test } from "@playwright/test";
import { GUILD, SERVER_NAME, apiGet, reset, signInAs } from "./helpers.js";

test.beforeEach(async ({ request, baseURL }) => {
  await reset(request, baseURL!);
});

test("signing in from a link to a guild's setup lands on that guild's setup", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  const target = `/setup?guild=${guildIds.main}`;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(target);
  const signIn = page.getByRole("link", { name: "Sign in with Discord" });
  await expect(signIn).toBeVisible();
  // The real link carries the page as `next`; only the last hop is faked.
  const href = new URL((await signIn.getAttribute("href"))!, baseURL);
  expect(href.pathname).toBe("/auth/signin");
  expect(href.searchParams.get("next")).toBe(target);

  await signInAs(page, "leader", href.searchParams.get("next")!);
  // The wizard carries on where that guild's setup stopped, with the step added to the link.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/step=/);
  const landed = new URL(page.url());
  expect(landed.pathname).toBe("/setup");
  expect(landed.searchParams.get("guild")).toBe(guildIds.main);
  expect(landed.searchParams.get("step")).toBeTruthy();
  await expect(page.getByText(new RegExp(`^${GUILD.main.name} · `))).toBeAttached();
  await expect(page.getByText(SERVER_NAME.main, { exact: true })).toBeAttached();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("signing in from the second guild's link shows that guild, not the first", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "owner", `/setup?guild=${guildIds.second}`);
  await expect(page.getByText(new RegExp(`^${GUILD.second.name} · `))).toBeAttached();
  await expect(page.getByText(new RegExp(`^${GUILD.main.name}`))).toHaveCount(0);
});

test("a next that leaves the site lands on the front page instead", async ({ page, baseURL }) => {
  await signInAs(page, "leader", "//evil.example/setup");
  expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  expect(new URL(page.url()).pathname).toBe("/");
});

test.describe("off the allowlist", () => {
  for (const path of ["/", "/setup"]) {
    test(`a raider sees the closed page on ${path}`, async ({ page }) => {
      await signInAs(page, "raider", path);
      await expect(page.getByRole("heading", { name: "Ready Check isn't open yet" })).toBeVisible();
      await expect(page.getByText("Officer? Ask your guild leader to map the Officer role.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Guild setup" })).toHaveCount(0);
      await expect(page.getByText(GUILD.main.name)).toHaveCount(0);
    });
  }

  test("the API refuses a raider with not_allowed, and tells nothing more", async ({ page, request, baseURL }) => {
    const { guildIds } = await reset(request, baseURL!);
    await signInAs(page, "raider");
    for (const path of ["/api/home", "/api/setup", `/api/guilds/${guildIds.main}/setup`]) {
      const res = await apiGet(page, path);
      expect(res.status, path).toBe(403);
      const body = res.body as { error?: string };
      expect(body.error, path).toBe("not_allowed");
      expect(JSON.stringify(body)).not.toContain(GUILD.main.name);
    }
  });

  test("sign out from the closed page signs out", async ({ page }) => {
    await signInAs(page, "raider");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Sign in with Discord" })).toBeVisible();
    expect((await apiGet(page, "/api/home")).status).toBe(401);
  });
});
