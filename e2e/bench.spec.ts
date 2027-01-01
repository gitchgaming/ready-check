// The bench (a Mandatory night's signed-up Freelancers) and Bring in on the
// Night page, at both sizes, and what the Freelancer and a Raider see.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs, signInAsMember } from "./helpers.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

/** A Mandatory night in three days with three Freelancers signed up, as the officer signed in on this page. */
async function nightWithBench(page: Page, guildId: string, kind: "MANDATORY" | "OFF_NIGHT" = "MANDATORY"): Promise<string> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind, date, hour: 20, minute: 0, lengthMinutes: 180, instance: "ONY" })).toBe(201);
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string }[] }[] };
  const night = weeks.flatMap((w) => w.nights)[0]!.id;
  const { roster } = (await apiGet(page, `/api/teams/${teamId}/roster`)).body as { roster: { memberId: string | null }[] };
  for (const f of roster.filter((r) => r.memberId).slice(0, 3)) expect(await send(page, `/api/raid-nights/${night}/members/${f.memberId}`, "PUT", { signedUp: true })).toBe(200);
  return night;
}

test("Bring in moves a Freelancer from the bench into their role, and Bench sends them back", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main)}`);
  const bring = page.getByRole("button", { name: /^Bring in / });
  await expect(bring).toHaveCount(3);
  await expect(page.getByText("+3 on the bench").filter({ visible: true }).first()).toBeVisible();
  const name = (await bring.first().getAttribute("aria-label"))!.replace("Bring in ", "");
  await bring.first().click();
  await expect(bring).toHaveCount(2);
  await expect(page.getByText("+2 on the bench").filter({ visible: true }).first()).toBeVisible();
  // They sit in their role with everyone, and keep the bench's dashed outline (the owner's choice).
  const row = page.getByRole("listitem").filter({ hasText: name }).filter({ visible: true }).first();
  await expect(row).toBeVisible();
  await expect(row).toHaveCSS("border-top-style", "dashed");
  await page.reload();
  await expect(bring).toHaveCount(2);
  // They have one button, Bench, instead of In / Out.
  await expect(page.getByRole("group", { name: `${name}'s attendance` })).toHaveCount(0);
  await page.getByRole("button", { name: `Put ${name} back on the bench` }).click();
  await expect(bring).toHaveCount(3);
});

test("the bench goes away with its last person, Bench brings it back, and it stays gone on a reload", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main)}`);
  const bring = page.getByRole("button", { name: /^Bring in / });
  const title = page.getByRole("heading", { name: /^Bench/ });
  await expect(title.first()).toBeVisible();
  for (const left of [2, 1]) {
    await bring.first().click();
    await expect(bring).toHaveCount(left);
  }
  // By keyboard, focus follows them: Enter again undoes it.
  const name = (await bring.first().getAttribute("aria-label"))!.replace("Bring in ", "");
  await bring.first().press("Enter");
  await expect(title).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Put ${name} back on the bench` })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title.first()).toBeVisible();
  await expect(page.getByRole("button", { name: `Bring in ${name}` })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("42/40").first()).toBeVisible();
  await expect(title).toHaveCount(0);
});

test("on an Optional night, a Freelancer has one Remove button, with Undo", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main, "OFF_NIGHT")}`);
  const remove = page.getByRole("button", { name: /^Remove .+'s sign-up$/ });
  await expect(remove).toHaveCount(3);
  const name = (await remove.first().getAttribute("aria-label"))!.slice("Remove ".length, -"'s sign-up".length);
  await expect(page.getByRole("group", { name: `${name}'s sign-up` })).toHaveCount(0);
  await remove.first().click();
  await expect(remove).toHaveCount(2);
  await expect(page.getByText(`Removed ${name}'s sign-up.`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(remove).toHaveCount(3);
  // By keyboard, focus lands on Undo, then on their button once they're back.
  await remove.first().press("Enter");
  await expect(remove).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(remove).toHaveCount(3);
  await expect(page.getByRole("button", { name: `Remove ${name}'s sign-up` })).toBeFocused();
});

test("an Undo that's refused says why", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const night = await nightWithBench(page, guildIds.main, "OFF_NIGHT");
  await page.goto(`/night?id=${night}`);
  await page.getByRole("button", { name: /^Remove .+'s sign-up$/ }).first().click();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  expect(await send(page, `/api/raid-nights/${night}/cancel`, "POST", {})).toBe(200);
  await undo.click();
  await expect(page.getByText("That night is cancelled.")).toBeVisible();
});

test("no name on the night is cut short, whatever the width", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main)}`);
  const names = page.getByRole("main").getByText("Grumbark Mossmane", { exact: true }).filter({ visible: true });
  await expect(names.first()).toBeVisible();
  for (const width of [390, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(names.first()).toBeVisible();
    expect(await names.evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).length)).toBe(0);
  }
});

test("a Raider sees the bench, with nothing to press on it", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "leader");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const night = await nightWithBench(page, guildIds.main);
  await signInAsMember(page, `/night?id=${night}`);
  await expect(page.getByText("+3 on the bench").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Bring in / })).toHaveCount(0);
});
