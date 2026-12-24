import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { Seeded } from "../apps/web/src/testing/seed.js";
import type { HookBody } from "../apps/web/src/testing/discordHook.js";
import { PEOPLE, type Who } from "../apps/web/src/testing/world.js";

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

/** Signs this page in as someone, through the fake sign-in, landing on `next`. */
export async function signInAs(page: Page, who: Who, next = "/"): Promise<void> {
  const p = PEOPLE[who];
  const params = new URLSearchParams({ discordId: p.discordId, name: p.name, next });
  await page.goto(`/auth/test-signin?${params}`);
}
