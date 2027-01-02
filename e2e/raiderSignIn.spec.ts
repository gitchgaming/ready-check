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

test("a raider sees themselves in their role section on a night, marked You, and stays there once out", async ({ page, browser, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "leader", `/schedule?guild=${guildIds.main}`);
  const call = (method: string, path: string, body?: unknown) =>
    page.evaluate(
      async ([m, p, b]) => {
        const res = await fetch(p as string, { method: m as string, headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
        return res.json() as Promise<Record<string, unknown>>;
      },
      [method, path, body] as const,
    );
  await call("PUT", `/api/guilds/${guildIds.main}/raider-sign-in`, { on: true });
  const teams = (await call("GET", `/api/guilds/${guildIds.main}/teams`)) as { teams: { id: string; name: string }[] };
  const team = teams.teams.find((t) => t.name === "Main Raid")!;
  const { night } = (await call("POST", `/api/teams/${team.id}/nights`, { weekday: 3, hour: 20, minute: 0 })) as { night: { id: string } };
  await call("POST", `/api/nights/${night.id}/raids`, { instance: "BARROW" });

  const member = await browser.newContext().then(async (ctx) => ({ ctx, page: await ctx.newPage() }));
  try {
    await signInAsMember(member.page, "/schedule");
    await member.page.getByRole("article", { name: /^Wednesday/ }).first().getByRole("link", { name: /^Wednesday/ }).click();
    const name = `${MEMBER.character.firstName} ${MEMBER.character.lastName}`;
    // A raid night is measured against 40 whatever its raids: the team's 39 are one short, in yellow.
    await expect(member.page.getByText("1 short of 40.")).toBeVisible();
    const sections = member.page.locator("section[data-role]");
    const mine = sections.filter({ hasText: name });
    await expect(mine).toHaveCount(1);
    await expect(mine.getByText("You", { exact: true })).toBeVisible();
    // The search finds them too.
    await member.page.getByRole("searchbox").fill(MEMBER.character.lastName);
    await expect(mine.getByText("You", { exact: true })).toBeVisible();
    await member.page.getByRole("searchbox").fill("");
    // Called out with their own card's switch (option B): they stay in their role section,
    // which counts them out, and show in Called out too. No toast.
    await member.page.getByRole("group", { name: "Your attendance" }).getByRole("radio", { name: "Out" }).click();
    const out = member.page.getByRole("region", { name: /^Called out/ });
    // One line of first names (layout B), each naming them in full for a screen reader.
    await expect(out.getByRole("button", { name: `${name}: show their row` })).toBeVisible();
    await expect(mine).toHaveCount(1);
    await expect(mine.getByText(/ in · 1 out$/)).toBeVisible();
    await expect(mine.getByText("Out", { exact: true })).toBeVisible();
    await expect(member.page.getByText("Saved")).toHaveCount(0);
    await expect(member.page.getByText("2 short of 40.")).toBeVisible();
    await member.page.screenshot({ path: `test-results/night-short-${test.info().project.name}.png` });
  } finally {
    await member.ctx.close();
  }
});
