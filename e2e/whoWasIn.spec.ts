// Who's already saved (owner, 2027-01-01): after a night, each raid's panel
// lists who was in it, starting as the lineup, with the subs under it; an
// officer fills a sub who came in and takes out one who didn't play, and
// someone in another copy of the raid can't be added.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, bossPicker, discord, reset, signInAs } from "./helpers.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

type SheetBody = { raids: { id: string; instance: string; name: string }[]; people: { key: string; name: string }[]; version: number };

test("an officer checks who was in a raid, with a sub and someone saved elsewhere", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as SheetBody;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const [a, b, c, d, e] = sheet.people;
  // Hyjal 1: A. Hyjal 2: B and C, with D as a sub. E sat out.
  const spots = [
    { raidId: h1!.id, group: 1, slot: 1, key: a!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 1, slot: 1, key: b!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 1, slot: 2, key: c!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 0, slot: 1, key: d!.key, spec: "MAIN" },
  ];
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots })).toBe(200);

  await page.goto(`/night?id=${night}`);
  const phone = test.info().project.name === "phone";
  const h2Panel = page.getByRole("region", { name: "Hyjal Summit 2 (20)", exact: true });
  await (await bossPicker(page, "Hyjal Summit 1 (20)")).selectOption("13");
  await (await bossPicker(page, "Hyjal Summit 2 (20)")).selectOption("13");
  // A kill saves who was in: the panel says so, with its count.
  await expect(h2Panel.getByText("2 in · saved")).toBeVisible();
  // The sub who came in after all is Filled; C, who didn't play, is taken out.
  await h2Panel.getByRole("button", { name: `Filled: ${d!.name}` }).click();
  await page.getByRole("menuitem", { name: "Filled into Hyjal Summit 2 (20)" }).click();
  await expect(h2Panel.getByText("3 in · saved")).toBeVisible();
  await h2Panel.getByRole("button", { name: `${c!.name}, Hyjal Summit 2: was there` }).click();
  await page.getByRole("menuitem", { name: "Take out of this raid" }).click();
  await expect(h2Panel.getByText("2 in · saved")).toBeVisible();

  // Someone in the other Hyjal that night can't be added here; E, who sat out, can.
  await h2Panel.getByRole("button", { name: "+ Add someone" }).click();
  const dialog = page.getByRole("dialog", { name: "Add someone to Hyjal Summit 2 (20)" });
  await dialog.getByRole("searchbox").fill(a!.name);
  await expect(dialog.getByText("In Hyjal Summit 1. Move them from there.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: `Add ${a!.name}` })).toHaveCount(0);
  await dialog.getByRole("searchbox").fill(e!.name);
  await dialog.getByRole("button", { name: `Add ${e!.name}` }).click();
  await expect(h2Panel.getByText("3 in · saved")).toBeVisible();
  // Opened again, it holds what was saved.
  await page.reload();
  if (phone) await page.getByRole("tab", { name: /^Hyjal Summit 2 / }).click();
  for (const x of [b!, d!, e!]) await expect(h2Panel.getByRole("button", { name: `${x.name}, Hyjal Summit 2: was there` })).toBeVisible();
  await expect(h2Panel.getByText(c!.name)).toHaveCount(0);
});

test("on a phone, someone saved to one Hyjal can't be added to the other, and the panel says why", async ({ page, request, baseURL }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 1024, "the phone's Bench panel");
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const nights = async () => ((await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: { instance?: string }[] }[] }[] }).weeks.flatMap((w) => w.nights);
  const last = (await nights()).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${last}/lineup`)).body as SheetBody;
  const h1 = sheet.raids.filter((r) => r.instance === "HYJAL")[0]!;
  const a = sheet.people[0]!;
  expect(await send(page, `/api/raid-nights/${last}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots: [{ raidId: h1.id, group: 1, slot: 1, key: a.key, spec: "MAIN" }] })).toBe(200);
  // Five bosses down saves them, and sends Hyjal 1 on to the next raid night; a second Hyjal goes there too.
  expect(await send(page, `/api/dated-raids/${h1.id}/result`, "PUT", { raidNightId: last, bossesDown: 5 })).toBeLessThan(300);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + 2 * 86_400_000));
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "HYJAL" })).toBe(201);
  const next = (await nights()).find((n) => !n.started && n.raids.length >= 3)!.id;
  // Hyjal 1 carries its lineup on from last night; start this one empty, so they're on the Bench.
  const nextSheet = (await apiGet(page, `/api/raid-nights/${next}/lineup`)).body as SheetBody;
  expect(await send(page, `/api/raid-nights/${next}/lineup`, "PUT", { version: nextSheet.version, order: nextSheet.raids.map((r) => r.id), spots: [] })).toBe(200);
  await page.goto(`/lineup?night=${next}`);
  const other = page.getByRole("tab", { name: /^Hyjal [2-9]/ });
  await other.click();
  await page.getByRole("button", { name: /^Open spot 1,/ }).click();
  const first = a.name.split(" ")[0]!;
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(`: ${a.name}$`) }).click();
  const line = page.locator("[data-panel-blocked]");
  await expect(line).toContainText(`${first} is saved to Hyjal Summit 1 this lockout`);
  await expect(line.getByRole("link", { name: "Open Who was in for Hyjal Summit 1" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Hyjal [2-9].*, 0\/20$/ })).toBeVisible();
});

test("on a phone, Details takes out someone saved elsewhere, in a raid with no saves of its own", async ({ page, request, baseURL }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 1024, "the phone's Details");
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const nights = async () => ((await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: unknown[] }[] }[] }).weeks.flatMap((w) => w.nights);
  const last = (await nights()).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${last}/lineup`)).body as SheetBody;
  const h1 = sheet.raids.filter((r) => r.instance === "HYJAL")[0]!;
  const [a, b] = sheet.people;
  expect(await send(page, `/api/raid-nights/${last}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots: [{ raidId: h1.id, group: 1, slot: 1, key: a!.key, spec: "MAIN" }] })).toBe(200);
  // A fresh Hyjal the night after tomorrow, with them placed before their save comes in.
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + 2 * 86_400_000));
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "HYJAL" })).toBe(201);
  const next = (await nights()).find((n) => !n.started && n.raids.length >= 3)!.id;
  const ns = (await apiGet(page, `/api/raid-nights/${next}/lineup`)).body as SheetBody;
  const fresh = ns.raids.filter((r) => r.instance === "HYJAL").at(-1)!;
  expect(await send(page, `/api/raid-nights/${next}/lineup`, "PUT", { version: ns.version, order: ns.raids.map((r) => r.id), spots: [a!, b!].map((p, i) => ({ raidId: fresh.id, group: 1, slot: i + 1, key: p.key, spec: "MAIN" })) })).toBe(200);
  expect(await send(page, `/api/dated-raids/${h1.id}/result`, "PUT", { raidNightId: last, bossesDown: 13 })).toBeLessThan(300);
  await page.goto(`/lineup?night=${next}`);
  await page.getByRole("tab", { name: /^Hyjal/ }).last().click();
  await expect(page.getByRole("tab", { name: /^Hyjal.*, 1\/20$/ })).toBeVisible();
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.locator("[data-details-saved]")).toHaveCount(0);
  const row = page.locator("[data-details-kept-out]");
  await expect(row).toContainText("Saved elsewhere");
  await row.getByRole("button", { name: /^Take out the person saved to another copy of / }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("tab", { name: /^Hyjal.*, 1\/20$/ })).toBeVisible();
  await expect(page.locator("[data-saved-elsewhere]")).toHaveCount(0);
});

test("someone saved elsewhere keeps the red outline when picked", async ({ page, request, baseURL }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1024, "the desktop's plates");
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const nights = async () => ((await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: unknown[] }[] }[] }).weeks.flatMap((w) => w.nights);
  const last = (await nights()).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${last}/lineup`)).body as SheetBody;
  const h1 = sheet.raids.filter((r) => r.instance === "HYJAL")[0]!;
  const [a] = sheet.people;
  expect(await send(page, `/api/raid-nights/${last}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots: [{ raidId: h1.id, group: 1, slot: 1, key: a!.key, spec: "MAIN" }] })).toBe(200);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + 2 * 86_400_000));
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance: "HYJAL" })).toBe(201);
  const next = (await nights()).find((n) => !n.started && n.raids.length >= 3)!.id;
  const ns = (await apiGet(page, `/api/raid-nights/${next}/lineup`)).body as SheetBody;
  const fresh = ns.raids.filter((r) => r.instance === "HYJAL").at(-1)!;
  expect(await send(page, `/api/raid-nights/${next}/lineup`, "PUT", { version: ns.version, order: ns.raids.map((r) => r.id), spots: [{ raidId: fresh.id, group: 1, slot: 1, key: a!.key, spec: "MAIN" }] })).toBe(200);
  expect(await send(page, `/api/dated-raids/${h1.id}/result`, "PUT", { raidNightId: last, bossesDown: 13 })).toBeLessThan(300);
  await page.goto(`/lineup?night=${next}`);
  const plate = page.locator("[data-saved-elsewhere]").first();
  await plate.locator("button").first().click();
  await expect(plate).toHaveClass(/picked/);
  expect(await plate.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).outlineColor)).toBe("rgb(239, 68, 68)");
  // "Saved: Hyjal 1" shortens to "Saved" before the name is ever cut (QA), at any width.
  for (const w of [1024, 1280, 1366, 1440, 2560]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(200);
    const cut = await page.locator("[data-saved-elsewhere] [data-nm] > span:first-child").evaluateAll((els) => (els as unknown as { scrollWidth: number; clientWidth: number; textContent: string | null }[]).filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
    expect(cut, `${w}`).toEqual([]);
  }
});
