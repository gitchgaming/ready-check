// A night that has started (UX's started-night spec; the owner, 2027-01-01
// and 2027-01-02): one panel per raid with who was in it, each person's mark
// on one button, subs with Filled, and the night's other boxes. Raiders see
// the same, with no buttons.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, discord, reset, signInAs, signInAsMember } from "./helpers.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

type SheetBody = { raids: { id: string; instance: string; name: string }[]; people: { key: string; name: string }[]; version: number };
type NightBody = { people: { teamMemberId: string | null; memberId: string | null; name: string | null; type: string }[] };
const SHOTS = process.env.STARTED_SHOTS;

/** Last night's three raids (Onyxia's Lair and two Hyjal Summits), with a lineup: most in Onyxia, a few in each Hyjal, a sub in each. */
async function bigNight(page: Page, baseURL: string, request: Parameters<typeof reset>[0]) {
  const { guildIds } = await reset(request, baseURL);
  await discord(request, baseURL, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as SheetBody;
  const ony = sheet.raids.find((r) => r.instance === "ONY")!;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const p = sheet.people;
  // Most of the team in Onyxia's Lair, and each of them in one Hyjal too; a sub in each Hyjal.
  const n = Math.min(38, p.length - 12);
  const half = Math.ceil(n / 2);
  const spot = (raidId: string, i: number, x: { key: string }) => ({ raidId, group: 1 + Math.floor(i / 5), slot: (i % 5) + 1, key: x.key, spec: "MAIN" });
  const spots = [
    ...p.slice(0, n).map((x, i) => spot(ony.id, i, x)),
    ...p.slice(0, half).map((x, i) => spot(h1!.id, i, x)),
    ...p.slice(half, n).map((x, i) => spot(h2!.id, i, x)),
    { raidId: h1!.id, group: 0, slot: 1, key: p[n]!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 0, slot: 1, key: p[n + 1]!.key, spec: "MAIN" },
  ];
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
  const data = (await apiGet(page, `/api/raid-nights/${night}`)).body as NightBody;
  const place = (name: string) => data.people.find((x) => x.name === name)!.teamMemberId!;
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  return { night, sheet, ony, h1: h1!, h2: h2!, p, place, n, half };
}

test("an officer marks, moves and fills people on a night that has started", async ({ page, request, baseURL }) => {
  const { night, p, place, n } = await bigNight(page, baseURL!, request);
  const out = p[n + 3]!;
  // One no-show in Onyxia's Lair, one excused, and someone who called out.
  expect(await send(page, `/api/raid-nights/${night}/marks/${place(p[2]!.name)}`, "PUT", { mark: "NO_SHOW" })).toBe(200);
  expect(await send(page, `/api/raid-nights/${night}/marks/${place(p[3]!.name)}`, "PUT", { mark: "EXCUSED" })).toBe(200);
  expect(await send(page, `/api/raid-nights/${night}/people/${place(out.name)}`, "PUT", { out: true })).toBe(200);
  await page.goto(`/night?id=${night}`);

  const phone = test.info().project.name === "phone";
  // No Take attendance or Edit night once it has started.
  await expect(page.getByRole("button", { name: "Take attendance" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit night" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Who was there" })).toBeVisible();
  await expect(page.getByText("1 no-show", { exact: true })).toBeVisible();
  await expect(page.getByText("1 excused", { exact: true })).toBeVisible();
  await expect(page.getByText("1 called out", { exact: true })).toBeVisible();

  const onyx = page.getByRole("region", { name: "Onyxia's Lair (40)" });
  await expect(onyx.getByRole("button", { name: `${p[2]!.name}, Onyxia's Lair: no-show` })).toBeVisible();
  await expect(onyx.getByRole("button", { name: `${p[3]!.name}, Onyxia's Lair: excused` })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `/tmp/started-${test.info().project.name}.png`, fullPage: true });
  if (SHOTS && !phone)
    for (const width of [1440, 2559]) {
      await page.setViewportSize({ width, height: width === 1440 ? 800 : 1277 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `/tmp/started-${width}.png`, fullPage: true });
    }
  if (SHOTS && !phone) await page.setViewportSize({ width: 1280, height: 800 });

  // Back to Was there, from the menu.
  await onyx.getByRole("button", { name: `${p[2]!.name}, Onyxia's Lair: no-show` }).click();
  if (SHOTS) await page.screenshot({ path: `/tmp/started-menu-${test.info().project.name}.png` });
  await page.getByRole("menuitemradio", { name: "Was there" }).click();
  await expect(onyx.getByRole("button", { name: `${p[2]!.name}, Onyxia's Lair: was there` })).toBeVisible();
  await expect(page.getByText("0 no-shows")).toHaveCount(0);

  // Move someone from Hyjal Summit 1 to Hyjal Summit 2: focus follows them.
  if (phone) await page.getByRole("tab", { name: /^Hyjal Summit 1/ }).click();
  const hyjal = page.getByRole("region", { name: "Hyjal Summit 1 (20)" });
  const hyjal2 = page.getByRole("region", { name: "Hyjal Summit 2 (20)" });
  await hyjal.getByRole("button", { name: `${p[0]!.name}, Hyjal Summit 1: was there` }).click();
  await page.getByRole("menuitem", { name: "Move to Hyjal Summit 2 (20)" }).click();
  await expect(page.getByText(`Moved ${p[0]!.name} to Hyjal Summit 2 (20).`)).toBeVisible();
  // On a phone the new tab isn't open, so focus goes to the next person where they were.
  if (phone) await expect(hyjal.getByRole("button", { name: /, Hyjal Summit 1: was there$/ }).first()).toBeFocused();
  else await expect(hyjal2.getByRole("button", { name: `${p[0]!.name}, Hyjal Summit 2: was there` })).toBeFocused();
  await expect(hyjal.getByText(p[0]!.name)).toHaveCount(0);
  if (phone) {
    // Taken out from the middle of the list: focus stays on the person who was after them (UX).
    const there = hyjal.getByRole("button", { name: /, Hyjal Summit 1: was there$/ });
    const labels = await there.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
    await there.nth(2).click();
    await page.getByRole("menuitem", { name: "Take out of this raid" }).click();
    await expect(hyjal.getByRole("button", { name: labels[2]! })).toHaveCount(0);
    await expect(hyjal.getByRole("button", { name: labels[3]! })).toBeFocused();
  }

  // Filled: the sub who played after all.
  await hyjal.getByRole("button", { name: `Filled: ${p[n]!.name}` }).click();
  await page.getByRole("menuitem", { name: "Filled into Hyjal Summit 1 (20)" }).click();
  await expect(hyjal.getByRole("button", { name: `${p[n]!.name}, Hyjal Summit 1: was there` })).toBeVisible();

  // + Add someone: the called-out person comes back in; someone in the other Hyjal can't be added here.
  await hyjal.getByRole("button", { name: "+ Add someone" }).click();
  const dialog = page.getByRole("dialog", { name: "Add someone to Hyjal Summit 1 (20)" });
  await expect(dialog.getByText("In Hyjal Summit 2. Move them from there.").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: `Add ${p[n - 1]!.name}` })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `/tmp/started-add-empty-${test.info().project.name}.png` });
  // Esc closes it with focus back on + Add someone (QA), and it opens again.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(hyjal.getByRole("button", { name: "+ Add someone" })).toBeFocused();
  await hyjal.getByRole("button", { name: "+ Add someone" }).click();
  await dialog.getByRole("searchbox").fill(out.name);
  await expect(dialog.getByText("Called out. Adding them marks them there.")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `/tmp/started-add-${test.info().project.name}.png` });
  await dialog.getByRole("button", { name: `Add ${out.name}` }).click();
  await expect(hyjal.getByRole("button", { name: `${out.name}, Hyjal Summit 1: was there` })).toBeVisible();
  await expect(page.getByText("1 called out", { exact: true })).toHaveCount(0);

  // Take out of the raid: they're in Not in a raid, and were still there.
  await hyjal.getByRole("button", { name: `${out.name}, Hyjal Summit 1: was there` }).click();
  await page.getByRole("menuitem", { name: "Take out of this raid" }).click();
  if (phone) await page.getByRole("tab", { name: /^No raid/ }).click();
  await expect(page.getByRole("region", { name: "Not in a raid" }).getByText(out.name)).toBeVisible();
  if (SHOTS && phone) {
    await page.screenshot({ path: `/tmp/started-noraid-phone.png`, fullPage: true });
    await page.getByRole("button", { name: "View" }).click();
    await page.screenshot({ path: `/tmp/started-view-phone.png` });
    await page.getByRole("button", { name: "View" }).click();
  }
  if (phone) {
    // View ▾ closes on Esc and on a tap outside (QA).
    const view = page.getByRole("button", { name: "View" });
    await view.click();
    await expect(view).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(view).toHaveAttribute("aria-expanded", "false");
    await expect(view).toBeFocused();
    await view.click();
    await page.mouse.click(4, 400);
    await expect(view).toHaveAttribute("aria-expanded", "false");
  }
  // Role and Class: everyone who came, with their marks.
  if (!phone) {
    if (SHOTS) await page.setViewportSize({ width: 1440, height: 900 });
    for (const g of ["Role", "Class"]) {
      await page.getByRole("button", { name: g, exact: true }).click();
      if (SHOTS) await page.screenshot({ path: `/tmp/started-${g.toLowerCase()}-1440.png`, fullPage: true });
    }
    await page.getByRole("button", { name: "Raid", exact: true }).click();
  }
});

test("a raider sees who was in each raid, everyone's marks and their own record, with no buttons", async ({ page, request, baseURL }) => {
  const { night, p, place } = await bigNight(page, baseURL!, request);
  // Someone else's no-show and excused, and the raider themselves marked a no-show.
  expect(await send(page, `/api/raid-nights/${night}/marks/${place(p[2]!.name)}`, "PUT", { mark: "NO_SHOW" })).toBe(200);
  expect(await send(page, `/api/raid-nights/${night}/marks/${place(p[3]!.name)}`, "PUT", { mark: "EXCUSED" })).toBe(200);
  await page.context().clearCookies();
  await signInAsMember(page, `/night?id=${night}`);
  const mine = ((await apiGet(page, `/api/raid-nights/${night}`)).body as { people: { teamMemberId: string | null; me: boolean }[] }).people.find((x) => x.me)!;
  await page.context().clearCookies();
  await signInAs(page, "officer", `/night?id=${night}`);
  expect(await send(page, `/api/raid-nights/${night}/marks/${mine.teamMemberId}`, "PUT", { mark: "NO_SHOW" })).toBe(200);
  await page.context().clearCookies();
  await signInAsMember(page, `/night?id=${night}`);
  await expect(page.getByRole("heading", { name: "Who was in each raid" })).toBeVisible();
  await expect(page.getByText("You're marked as a no-show for this night. If that's wrong, tell an officer.")).toBeVisible();
  await expect(page.getByRole("button", { name: /: was there$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Add someone" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^Bosses down in/ })).toHaveCount(0);
  // Marks are the guild's to see: in words, with no button.
  await expect(page.getByText("No-show", { exact: true }).first()).toBeVisible();
  // No lineup box once the night has started: their own record says it.
  await expect(page.getByRole("group", { name: "Your lineup" })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `/tmp/started-raider-${test.info().project.name}.png`, fullPage: true });
});

test("an Optional night: a no-show, an excused, a sub, and Signed up, no spot", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "optionalUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; kind: string; started: boolean }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((x) => x.started && x.kind === "OFF_NIGHT")!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as SheetBody;
  const barrow = sheet.raids[0]!;
  // The seed published nine of them and a sub the day before; the last two signed up with no spot.
  const who = (await apiGet(page, `/api/raid-nights/${night}/who`)).body as { raids: { in: string[] }[]; people: Record<string, { teamMemberId: string | null; name: string | null }> };
  const inLineup = who.raids[0]!.in.map((k) => who.people[k]!);
  // It ran: three bosses down.
  expect(await send(page, `/api/dated-raids/${barrow.id}/result`, "PUT", { raidNightId: night, bossesDown: 3 })).toBeLessThan(300);
  expect(await send(page, `/api/raid-nights/${night}/marks/${inLineup[0]!.teamMemberId}`, "PUT", { mark: "NO_SHOW" })).toBe(200);
  expect(await send(page, `/api/raid-nights/${night}/marks/${inLineup[1]!.teamMemberId}`, "PUT", { mark: "EXCUSED" })).toBe(200);
  await page.goto(`/night?id=${night}`);
  const panel = page.getByRole("region", { name: "Barrow Deeps 1 (10)", exact: true });
  await expect(panel.getByRole("button", { name: `${inLineup[0]!.name}, Barrow Deeps 1: no-show` })).toBeVisible();
  await expect(page.getByRole("region", { name: "Signed up, no spot" })).toBeVisible().catch(async () => {
    await page.getByRole("tab", { name: /^No raid/ }).click();
    await expect(page.getByRole("region", { name: "Signed up, no spot" })).toBeVisible();
  });
  await expect(page.getByText("Doesn't count for attendance")).toBeVisible();
  if (SHOTS) {
    if (test.info().project.name !== "phone") await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: `/tmp/started-optional-${test.info().project.name}.png`, fullPage: true });
  }
});
