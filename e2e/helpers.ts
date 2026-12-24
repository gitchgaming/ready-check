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
