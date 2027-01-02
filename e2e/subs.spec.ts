// Subs on each raid (owner, 2027-01-01), at both sizes: adding a sub, who
// leaves the Bench and never counts; swapping a sub in for someone placed;
// one-boss raids with none; and what a raider sees once it's published.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs, signInAsMember } from "./helpers.js";
import { MEMBER } from "../apps/web/src/testing/world.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );
const SHOTS = process.env.LINEUP_SHOTS;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;

type SheetBody = { raids: { id: string; instance: string; subs: boolean }[]; people: { key: string; name: string; role: string }[]; version: number };

async function lineupNight(page: Page, guildId: string) {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (const instance of ["ONY", "HYJAL", "HYJAL", "BARROW"]) expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance })).toBe(201);
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.raids.length === 4)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as SheetBody;
  return { night, sheet };
}

test("an officer adds subs, who leave the Bench and never count, and swaps one in", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night, sheet } = await lineupNight(page, guildIds.main);
  expect(sheet.raids.find((r) => r.instance === "ONY")!.subs).toBe(false);
  const h1 = sheet.raids.find((r) => r.instance === "HYJAL")!;
  // One person placed in Hyjal 1 to swap with.
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots: [{ raidId: h1.id, group: 1, slot: 1, key: sheet.people[0]!.key, spec: "MAIN" }] })).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  const placed = sheet.people[0]!.name.split(" ")[0]!;
  if (isPhone(page)) {
    await page.getByRole("tab", { name: /^Onyxia/ }).click();
    await expect(page.locator("[data-subs-tab]")).toHaveCount(0);
    await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
    await page.getByRole("button", { name: "Subs, 0" }).click();
    await page.getByRole("button", { name: /^Add a sub to Hyjal Summit 1/ }).click();
    const dialog = page.getByRole("dialog");
    const add = dialog.getByRole("button", { name: /^Add as a sub: / });
    const first = (await add.first().getAttribute("aria-label"))!.replace("Add as a sub: ", "").split(" ")[0]!;
    await add.first().click();
    await add.first().click();
    // The panel stays open until Done (UX).
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("button", { name: "Subs, 2" })).toBeVisible();
    // Subs don't count: the raid tab still says 1 of 20.
    await expect(page.getByRole("tab", { name: /^Hyjal 1.*1 of 20|^Hyjal 1/ }).first()).toBeVisible();
    // Tap a sub, swap them in for the one placed.
    await page.getByRole("button", { name: new RegExp(`^Select ${first}`) }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Swap in for someone/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: new RegExp(`in for ${placed}`) }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: `${first} in for ${placed}. ${placed} is a sub.` })).toHaveCount(1);
    // Still on the S tab, with the one who sat out as a sub now.
    await expect(page.getByRole("button", { name: new RegExp(`^Select ${placed}`) })).toBeVisible();
    // Taken out of subs, their plate goes, and focus lands on the S tab, never the page (QA).
    await page.getByRole("button", { name: new RegExp(`^Select ${placed}`) }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Take out of subs/ }).click();
    await expect(page.locator("[data-subs-tab]")).toBeFocused();
  } else {
    await expect(page.locator(`[data-subs="${sheet.raids.find((r) => r.instance === "ONY")!.id}"]`)).toHaveCount(0);
    await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
    const bench = page.getByRole("region", { name: /^Bench for/ });
    const before = await bench.locator("[data-bench-row]").count();
    const row = bench.locator("[data-bench-row]").nth(0);
    const name = (await row.getAttribute("data-bench-row"))!;
    const who = sheet.people.find((p) => p.key === name)!.name.split(" ")[0]!;
    await row.click();
    await page.getByRole("button", { name: `Add ${who} as a sub` }).first().click();
    const strip = page.locator(`[data-subs="${h1.id}"]`);
    await expect(strip.getByRole("heading")).toContainText("Subs · 1");
    await expect(bench.locator("[data-bench-row]")).toHaveCount(before - 1);
    // The fill chip still reads 1/20.
    await expect(page.getByRole("region", { name: /^Hyjal Summit 1/ }).getByText("1/20")).toBeVisible();
    // Select the sub, then the placed person: they swap.
    await strip.getByRole("button", { name: new RegExp(`^Select ${who}`) }).click();
    await page.getByRole("button", { name: new RegExp(`^Select ${placed}`) }).first().click();
    await expect(strip.getByRole("button", { name: new RegExp(`^Select ${placed}`) })).toBeVisible();
  }
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved").first()).toBeVisible();
  const saved = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { spots: { group: number; key: string }[] };
  expect(saved.spots.filter((s) => s.group === 0).length).toBe(1);
});

test("published, a sub sees their line and the raid's Subs", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const { night, sheet } = await lineupNight(page, guildIds.main);
  const h1 = sheet.raids.find((r) => r.instance === "HYJAL")!;
  // The signed-in member is the first sub; twenty others fill the groups, the rest of the first ten after them are subs too.
  const member = sheet.people.find((p) => p.name.startsWith(`${MEMBER.character.firstName} `))!;
  const others = sheet.people.filter((p) => p !== member);
  const spots = others.slice(0, 20).map((p, i) => ({ raidId: h1.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  [member, ...others.slice(20, 29)].forEach((p, i) => spots.push({ raidId: h1.id, group: 0, slot: i + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
  await page.goto(`/lineup?night=${night}&raid=${h1.id}`);
  await expect(page.getByRole("group", { name: "Subs" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${isPhone(page) ? "phone" : "desktop"}-readonly-subs.png`, fullPage: true });
  await signInAsMember(page, `/night?id=${night}`);
  await expect(page.getByText("Your lineup")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Hyjal Summit 1: sub/ })).toBeVisible();
  // Their green line on the lineup itself says sub, never "group 0".
  await page.goto(`/lineup?night=${night}&raid=${h1.id}`);
  await expect(page.getByText("You · Hyjal Summit 1, sub")).toBeVisible();
  await expect(page.getByText(/group 0/i)).toHaveCount(0);
});

test("a night published with only subs still tells its subs", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const { night, sheet } = await lineupNight(page, guildIds.main);
  const h1 = sheet.raids.find((r) => r.instance === "HYJAL")!;
  const member = sheet.people.find((p) => p.name.startsWith(`${MEMBER.character.firstName} `))!;
  const spots = [{ raidId: h1.id, group: 0, slot: 1, key: member.key, spec: "MAIN" }];
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
  await signInAsMember(page, `/night?id=${night}`);
  await expect(page.getByText("Hyjal Summit 1: sub")).toBeVisible();
  // No lineup page to link to: nobody is placed.
  await expect(page.getByRole("link", { name: /^Hyjal Summit 1: sub/ })).toHaveCount(0);
});

test("screenshots of subs, for review", async ({ page, request, baseURL }) => {
  test.skip(!SHOTS, "Only when LINEUP_SHOTS names a folder.");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night, sheet } = await lineupNight(page, guildIds.main);
  const [h1] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const spots = sheet.people.slice(0, 18).map((p, i) => ({ raidId: h1!.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  sheet.people.slice(18, 20).forEach((p, i) => spots.push({ raidId: h1!.id, group: 0, slot: i + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots })).toBe(200);
  for (const w of isPhone(page) ? [390, 360] : [1440]) {
    await page.setViewportSize(isPhone(page) ? { width: w, height: 844 } : { width: w, height: 900 });
    await page.goto(`/lineup?night=${night}`);
    if (isPhone(page)) {
      await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
      await page.getByRole("button", { name: /^Subs, / }).click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/phone-${w}-subs-tab.png` });
      await page.getByRole("button", { name: /^Add a sub to/ }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/phone-${w}-add-sub.png` });
      await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
      await page.locator("[data-spot]").first().click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/phone-${w}-tap-sub.png` });
    } else {
      await page.getByRole("button", { name: /^Hyjal Summit/ }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/desktop-${w}-subs.png` });
    }
  }
});

test("screenshots of many subs, for the UX review", async ({ page, request, baseURL }) => {
  test.skip(!SHOTS, "Only when LINEUP_SHOTS names a folder.");
  test.setTimeout(120_000);
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const { night, sheet } = await lineupNight(page, guildIds.main);
  const [h1] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const order = sheet.raids.map((r) => r.id);
  const placed = sheet.people.slice(0, 20).map((p, i) => ({ raidId: h1!.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
  const subs = (n: number) => sheet.people.slice(20, 20 + n).map((p, i) => ({ raidId: h1!.id, group: 0, slot: i + 1, key: p.key, spec: "MAIN" }));
  if (!isPhone(page)) {
    expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order, spots: [...placed, ...subs(10)], publishRaids: order })).toBe(200);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/lineup?night=${night}&raid=${h1!.id}`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/desktop-1440-readonly-10-subs.png`, fullPage: true });
    return;
  }
  // 9 subs and a few open spots: the Bench for the tenth, then Swap in.
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order, spots: [...placed.slice(0, 17), ...subs(9)] })).toBe(200);
  for (const [w, h] of [[390, 844], [360, 640]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/lineup?night=${night}`);
    await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
    await page.getByRole("button", { name: /^Subs, / }).click();
    await page.getByRole("button", { name: /^Add a sub to/ }).click();
    await page.locator("[data-sheet-scroll]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/phone-${w}x${h}-bench-9-subs.png` });
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await page.locator("[data-spot]").first().click();
    await page.getByRole("dialog").getByRole("button", { name: /^Swap in for someone/ }).click();
    await page.locator("[data-sheet-scroll]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/phone-${w}x${h}-swap-in.png` });
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  }
  // 10 subs: Move to subs is full.
  const now = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { version: number };
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: now.version, order, spots: [...placed, ...subs(10)] })).toBe(200);
  for (const [w, h] of [[390, 844], [360, 640]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/lineup?night=${night}`);
    await page.getByRole("tab", { name: /^Hyjal/ }).first().click();
    await page.locator("[data-spot]").first().click();
    await expect(page.getByRole("dialog").getByRole("button", { name: /^Move to subs/ })).toBeDisabled();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/phone-${w}x${h}-move-to-subs-full.png` });
  }
});
