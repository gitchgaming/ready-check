// Raiders on the website (Security's a–e, UX's Settings card): each guild
// chooses whether its raiders sign in. Off, a raider sees the closed page;
// a leader turns it on in Settings and they're in; off again, they're out.
import { expect, test, type Browser } from "@playwright/test";
import { apiGet, reset, signInAs, signInAsMember } from "./helpers.js";
import { MEMBER } from "../apps/web/src/testing/world.js";

async function memberPage(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { page, close: () => context.close() };
}

test("a leader lets raiders sign in from Settings, and turning it off signs them out", async ({ page, browser, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  const member = await memberPage(browser);
  try {
    await signInAsMember(member.page);
    await expect(member.page.getByRole("heading", { name: "The website isn't open to raiders yet" })).toBeVisible();

    await signInAs(page, "leader", `/settings?guild=${guildIds.main}`);
    const card = page.getByRole("region", { name: "Raiders on the website" });
    const toggle = card.getByRole("switch", { name: "Let raiders sign in" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(card.getByText("Only leaders and officers can sign in. Raiders use Discord.")).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(card.getByText("Raiders can sign in to see the schedule, call out and update their character.")).toBeVisible();

    await member.page.goto("/");
    await expect(member.page.getByRole("heading", { name: /^Good (morning|afternoon|evening), /, level: 2 })).toBeVisible();
    await expect(member.page.getByRole("heading", { level: 2 }).getByRole("img", { name: "Raider" })).toBeVisible();
    await member.page.goto("/me");
    await expect(member.page.getByText(`${MEMBER.character.firstName} ${MEMBER.character.lastName}`).first()).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect.poll(async () => (await apiGet(member.page, "/api/home")).status).toBe(401);
  } finally {
    await member.close();
  }
});

test("an officer may change it too", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/settings?guild=${guildIds.main}`);
  const card = page.getByRole("region", { name: "Raiders on the website" });
  await expect(card.getByRole("switch", { name: "Let raiders sign in" })).toBeEnabled();
});
