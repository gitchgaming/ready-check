// The user guide's website screenshots, on the browser tests' world (the
// Test Guild, its Main Raid and its seeded pool): each test is one shot,
// taken at desktop and phone size. Run with `npm run guide:shots`.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { CHANNEL, apiGet, discord, openPlayer, reset, signInAs, signInAsMember, tile, pickTeam, pickTile, rosterPanel } from "../helpers.js";
import { fillLineup } from "./fillLineup.js";
import { saveShot } from "./save.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 640;

/** The page as it is now: animations done, the caret hidden, the live "Updated" note gone. */
async function take(page: Page, info: TestInfo, name: string, options: { fullPage?: boolean; maxHeight?: number } = {}) {
  await page.waitForTimeout(700);
  await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined));
  const size = page.viewportSize()!;
  const height = options.fullPage ? Math.min(await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { scrollHeight: number } } }).document.documentElement.scrollHeight), options.maxHeight ?? 1600) : size.height;
  const png = await page.screenshot({ animations: "disabled", caret: "hide", clip: { x: 0, y: 0, width: size.width, height }, fullPage: !!options.fullPage });
  await saveShot(page.context(), png, name, info.project.name as "desktop" | "phone");
}

async function teamOf(page: Page, guildId: string, name = "Main Raid"): Promise<string> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string; name: string }[] };
  return teams.find((t) => t.name === name)!.id;
}

type Night = { id: string; startsAt: string; raids: unknown[] };
async function nights(page: Page, teamId: string): Promise<Night[]> {
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: Night[] }[] };
  return weeks.flatMap((w) => w.nights);
}

/**
 * The world as a guild that finished setup would have it: the officer channel,
 * the Ask to join post and Main Raid's schedule post chosen (so no page warns
 * about them), and raiders let in. Leaves the leader signed in.
 */
async function world(page: Page, request: Parameters<typeof reset>[0], baseURL: string) {
  const seeded = await reset(request, baseURL);
  await signInAs(page, "leader");
  const main = seeded.guildIds.main;
  expect(await send(page, `/api/guilds/${main}/settings`, "PUT", { alertsChannelId: CHANNEL.officers })).toBe(200);
  expect(await send(page, `/api/guilds/${main}/join-post`, "PUT", { channelId: CHANNEL.joinHere })).toBe(200);
  expect(await send(page, `/api/teams/${await teamOf(page, main)}/schedule-post`, "PUT", { channelId: CHANNEL.raidSchedule })).toBe(200);
  expect(await send(page, `/api/guilds/${main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  return seeded;
}

/** Main Raid with last night over and another to come (the hook's lockoutUnderWay), as the officer. */
async function lockout(page: Page, request: Parameters<typeof reset>[0], baseURL: string) {
  const seeded = await world(page, request, baseURL);
  await discord(request, baseURL, { op: "lockoutUnderWay" });
  await signInAs(page, "officer");
  const teamId = await teamOf(page, seeded.guildIds.main);
  const all = await nights(page, teamId);
  const now = Date.now();
  const past = all.filter((n) => Date.parse(n.startsAt) < now).at(-1)!;
  const coming = all.find((n) => Date.parse(n.startsAt) > now)!;
  return { ...seeded, teamId, past, coming };
}

/** A night in three days with Onyxia's Lair, and some Freelancers signed up. */
async function extraNight(page: Page, teamId: string, kind: "MANDATORY" | "OFF_NIGHT", signedUp: number): Promise<string> {
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind, date, hour: 20, minute: 0, lengthMinutes: 180, instance: "ONY" })).toBe(201);
  const night = (await nights(page, teamId)).at(-1)!.id;
  const { roster } = (await apiGet(page, `/api/teams/${teamId}/roster`)).body as { roster: { memberId: string | null }[] };
  for (const f of roster.filter((r) => r.memberId).slice(0, signedUp)) expect(await send(page, `/api/raid-nights/${night}/members/${f.memberId}`, "PUT", { signedUp: true })).toBe(200);
  return night;
}

test("site-home", async ({ page, request, baseURL }, info) => {
  await lockout(page, request, baseURL!);
  await page.goto("/");
  await expect(page.getByText("Needs you").first()).toBeVisible();
  await take(page, info, "site-home");
});

test("site-requests", async ({ page, request, baseURL }, info) => {
  await world(page, request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const first = page.getByRole("navigation", { name: "Waiting requests" }).getByRole("button").first();
  await first.click();
  await expect(page.getByRole("button", { name: /^Approve / })).toBeVisible();
  await take(page, info, "site-requests");
});

test("site-roster", async ({ page, request, baseURL }, info) => {
  await world(page, request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await expect(rosterPanel(page, "Damage")).toBeVisible();
  await take(page, info, "site-roster");
});

test("site-roster-add", async ({ page, request, baseURL }, info) => {
  await world(page, request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await page.getByRole("button", { name: "Add player" }).first().click();
  const form = page.getByRole("form", { name: /^Add a player to / });
  await form.getByRole("combobox", { name: "Who" }).click();
  await form.getByRole("option", { disabled: false }).first().click();
  await form.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await take(page, info, "site-roster-add");
});

test("site-player", async ({ page, request, baseURL }, info) => {
  await lockout(page, request, baseURL!);
  await page.goto("/roster");
  await openPlayer(page);
  await expect(page.getByRole("button", { name: "Take off" })).toBeVisible();
  await take(page, info, "site-player");
});

test("site-archive", async ({ page, request, baseURL }, info) => {
  await world(page, request, baseURL!);
  await signInAs(page, "officer", "/roster");
  await pickTeam(page, "Alt Raid (9)");
  await pickTile(page, "Raiders");
  await openPlayer(page);
  await page.getByRole("button", { name: "Remove from guild" }).click();
  await page.getByRole("form", { name: /from the guild$/ }).getByRole("button", { name: /from the guild$/ }).click();
  await expect(page.getByRole("form", { name: /^Reinstate / })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("form", { name: /^Reinstate / })).toBeVisible();
  await take(page, info, "site-archive");
});

test("site-schedule", async ({ page, request, baseURL }, info) => {
  await lockout(page, request, baseURL!);
  await page.goto("/schedule");
  await expect(page.getByText("This lockout's raids").first()).toBeVisible();
  await take(page, info, "site-schedule");
});

test("site-schedule-calendar", async ({ page, request, baseURL }, info) => {
  await lockout(page, request, baseURL!);
  await page.goto("/schedule?view=calendar");
  await take(page, info, "site-schedule-calendar");
});

test("site-schedule-weekly", async ({ page, request, baseURL }, info) => {
  await lockout(page, request, baseURL!);
  await page.goto("/schedule?tab=weekly");
  await expect(page.getByText(/^Every /).first()).toBeVisible();
  await take(page, info, "site-schedule-weekly");
});

test("site-add-raid", async ({ page, request, baseURL }, info) => {
  await lockout(page, request, baseURL!);
  await page.goto("/schedule");
  await page.getByRole("button", { name: "Add raid", exact: true }).first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Add raid · Step 2 of 2")).toBeVisible();
  await take(page, info, "site-add-raid");
});

test("site-night-mine", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  const teamId = await teamOf(page, guildIds.main);
  const coming = (await nights(page, teamId)).find((n) => Date.parse(n.startsAt) > Date.now())!;
  await signInAsMember(page, `/night?id=${coming.id}`);
  await expect(page.getByText("You're in").first()).toBeVisible();
  await take(page, info, "site-night-mine");
});

test("site-night-optional", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  await signInAs(page, "officer");
  const night = await extraNight(page, await teamOf(page, guildIds.main), "OFF_NIGHT", 6);
  await page.goto(`/night?id=${night}`);
  await expect(page.getByRole("button", { name: /^(Sign up|Remove) / }).first()).toBeVisible();
  await take(page, info, "site-night-optional");
});

test("site-night-bench", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  await signInAs(page, "officer");
  const night = await extraNight(page, await teamOf(page, guildIds.main), "MANDATORY", 3);
  await page.goto(`/night?id=${night}`);
  const bench = page.getByRole("heading", { name: /^Bench/ }).first();
  await expect(bench).toBeVisible();
  await bench.evaluate((e) => e.scrollIntoView({ block: "start" }));
  await page.evaluate(() => (globalThis as unknown as { scrollBy(x: number, y: number): void }).scrollBy(0, -90));
  await take(page, info, "site-night-bench");
});

test("site-take-attendance", async ({ page, request, baseURL }, info) => {
  const { night, h1 } = await savedNight(page, request, baseURL!);
  await page.goto(`/night?id=${night}`);
  await page.getByRole("heading", { name: "Who was there" }).waitFor();
  const tab = page.getByRole("tab", { name: new RegExp(`^${h1.name} \\d+$`) });
  if ((await tab.count()) !== 0) await tab.click();
  await page.getByRole("button", { name: /: was there$/ }).nth(1).click();
  await expect(page.getByRole("menuitemradio", { name: /^No-show/ })).toBeVisible();
  await take(page, info, "site-take-attendance");
});

test("site-results", async ({ page, request, baseURL }, info) => {
  const { night } = await savedNight(page, request, baseURL!);
  await page.goto(`/night?id=${night}`);
  await expect(page.getByRole("heading", { name: "Who was there" })).toBeVisible();
  await take(page, info, "site-results");
});

test("site-me", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAsMember(page, "/me");
  await expect(page.getByRole("button", { name: "Change specs" }).first()).toBeVisible();
  await take(page, info, "site-me");
});

test("site-settings", async ({ page, request, baseURL }, info) => {
  await world(page, request, baseURL!);
  await signInAs(page, "leader", "/settings");
  const posts = page.getByRole("heading", { name: "Discord posts" }).first();
  await expect(posts).toBeVisible();
  if (!phone(page)) {
    await posts.evaluate((e) => e.scrollIntoView({ block: "start" }));
    await page.evaluate(() => (globalThis as unknown as { scrollBy(x: number, y: number): void }).scrollBy(0, -90));
  }
  await take(page, info, "site-settings");
});

test("site-wizard-roles", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  await signInAs(page, "leader", `/setup?guild=${guildIds.main}&step=roles`);
  await expect(page.getByText("Guild Leader").first()).toBeVisible();
  await take(page, info, "site-wizard-roles");
});

/** A night in three days with Onyxia's Lair, two Hyjal Summits and Barrow Deeps; Hyjal 1 filled, published and locked in, Hyjal 2 half done. */
async function lineupNight(page: Page, teamId: string): Promise<{ night: string; published: string }> {
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (const instance of ["HYJAL", "HYJAL", "BARROW"]) expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance })).toBe(201);
  const night = (await nights(page, teamId)).find((n) => n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { version: number; raids: { id: string; size: number; instance: string }[]; cards: { raidIds: string[] }[]; people: { key: string; role: string; state: string }[] };
  const hyjal = sheet.raids.filter((r) => r.instance === "HYJAL");
  const spots = fillLineup(hyjal, sheet.people, (r, i) => (i === 0 ? r.size : 12));
  const body = { version: sheet.version, order: sheet.cards.flatMap((c) => c.raidIds), spots, publishRaids: [hyjal[0]!.id], finalOn: [hyjal[0]!.id] };
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", body)).toBe(200);
  return { night, published: hyjal[0]!.id };
}

test("site-lineup", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, await teamOf(page, guildIds.main));
  await page.goto(`/lineup?night=${night}`);
  await expect(page.locator("[data-locked-in]").first()).toBeVisible();
  await take(page, info, "site-lineup");
});
// A phone's sheet at either size: tapping an open spot opens the Bench.
test("site-lineup-phone", async ({ page, request, baseURL }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { guildIds } = await world(page, request, baseURL!);
  await signInAs(page, "officer");
  const { night } = await lineupNight(page, await teamOf(page, guildIds.main));
  await page.goto(`/lineup?night=${night}`);
  await page.getByRole("tab", { name: /^Hyjal 2/ }).click();
  await page.getByRole("button", { name: "Group 3", exact: true }).click();
  await page.getByRole("button", { name: /^Open spot|^Add to group/ }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await take(page, info, "site-lineup-phone");
});

test("site-lineup-view", async ({ page, request, baseURL }, info) => {
  const { guildIds } = await world(page, request, baseURL!);
  const { night, published } = await lineupNight(page, await teamOf(page, guildIds.main));
  await signInAsMember(page, `/lineup?night=${night}&raid=${published}`);
  await expect(page.getByText(/Hyjal Summit/).first()).toBeVisible();
  await take(page, info, "site-lineup-view");
});

type WhoList = { people: { key: string; in: boolean }[] };
type PastSheet = { version: number; raids: { id: string; size: number; instance: string; name: string }[]; cards: { raidIds: string[] }[]; people: { key: string; name: string; role: string; state: string }[] };

/** Last night's two Hyjals filled (Hyjal 2 with two subs) and Hyjal 1's bosses filled in, as the officer. */
async function savedNight(page: Page, request: Parameters<typeof reset>[0], baseURL: string) {
  const { past, teamId } = await lockout(page, request, baseURL);
  const night = (await nights(page, teamId)).filter((n) => Date.parse(n.startsAt) < Date.now() && n.raids.length === 3).at(-1)?.id ?? past.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as PastSheet;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const spots = fillLineup([h1!, h2!], sheet.people, (r, i) => (i === 0 ? r.size : 15));
  const used = new Set(spots.map((s) => s.key));
  sheet.people.filter((p) => p.state === "IN" && !used.has(p.key)).slice(0, 2).forEach((p, n) => spots.push({ raidId: h2!.id, group: 0, slot: n + 1, key: p.key, spec: "MAIN" }));
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.cards.flatMap((c) => c.raidIds), spots })).toBe(200);
  expect(await send(page, `/api/dated-raids/${h1!.id}/result`, "PUT", { raidNightId: night, bossesDown: 13 })).toBeLessThan(300);
  const inH2 = spots.filter((s) => s.raidId === h2!.id && s.group > 0).map((s) => s.key);
  return { night, h1: h1!, h2: h2!, inH2 };
}

test("site-who-was-in", async ({ page, request, baseURL }, info) => {
  const { night, h2 } = await savedNight(page, request, baseURL!);
  expect(await send(page, `/api/dated-raids/${h2.id}/result`, "PUT", { raidNightId: night, bossesDown: 9 })).toBeLessThan(300);
  await page.goto(`/night?id=${night}`);
  const tab = page.getByRole("tab", { name: new RegExp(`^${h2.name} \\d+$`) });
  await page.getByRole("heading", { name: "Who was there" }).waitFor();
  if ((await tab.count()) !== 0) await tab.click();
  await page.getByRole("region", { name: `${h2.name} (20)`, exact: true }).getByRole("button", { name: "+ Add someone" }).click();
  await expect(page.getByRole("dialog", { name: `Add someone to ${h2.name} (20)` })).toBeVisible();
  await take(page, info, "site-who-was-in");
});

// Two of Hyjal 2's people were in Hyjal 1 too, says Who was in: they're marked and don't count.
test("site-lineup-saved", async ({ page, request, baseURL }, info) => {
  const { night, h1, inH2 } = await savedNight(page, request, baseURL!);
  const who = (await apiGet(page, `/api/dated-raids/${h1.id}/who?night=${night}`)).body as WhoList;
  // Sheet keys are memberships, as Who was in's are.
  const keys = [...who.people.filter((p) => p.in).map((p) => p.key), ...inH2.slice(0, 2)];
  expect(await send(page, `/api/dated-raids/${h1.id}/who`, "PUT", { raidNightId: night, keys })).toBe(200);
  await page.goto(`/lineup?night=${night}`);
  if (info.project.name === "phone") await page.getByRole("tab", { name: /^Hyjal 2/ }).click();
  else await page.getByRole("button", { name: /^Hyjal Summit · 2 raids/ }).click();
  const mark = page.getByText(/^Saved: Hyjal/).first();
  await expect(mark).toBeVisible();
  if (info.project.name !== "phone") await page.getByRole("button", { name: /^Take out the 2 people/ }).first().evaluate((e) => e.scrollIntoView({ block: "start" }));
  await take(page, info, "site-lineup-saved");
});
