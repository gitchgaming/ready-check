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
  const spots = [
    ...p.slice(0, 14).map((x, i) => ({ raidId: ony.id, group: 1 + Math.floor(i / 5), slot: (i % 5) + 1, key: x.key, spec: "MAIN" })),
    ...p.slice(14, 20).map((x, i) => ({ raidId: h1!.id, group: 1 + Math.floor(i / 5), slot: (i % 5) + 1, key: x.key, spec: "MAIN" })),
    ...p.slice(20, 25).map((x, i) => ({ raidId: h2!.id, group: 1, slot: i + 1, key: x.key, spec: "MAIN" })),
    { raidId: h1!.id, group: 0, slot: 1, key: p[25]!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 0, slot: 1, key: p[26]!.key, spec: "MAIN" },
  ];
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) })).toBe(200);
  const data = (await apiGet(page, `/api/raid-nights/${night}`)).body as NightBody;
  const place = (name: string) => data.people.find((x) => x.name === name)!.teamMemberId!;
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  return { night, sheet, ony, h1: h1!, h2: h2!, p, place };
}

test("an officer marks, moves and fills people on a night that has started", async ({ page, request, baseURL }) => {
  const { night, h1, p, place } = await bigNight(page, baseURL!, request);
  // One no-show in Onyxia's Lair, one excused, and someone who called out.
  expect(await send(page, `/api/raid-nights/${night}/marks/${place(p[2]!.name)}`, "PUT", { mark: "NO_SHOW" })).toBe(200);
  expect(await send(page, `/api/raid-nights/${night}/marks/${place(p[3]!.name)}`, "PUT", { mark: "EXCUSED" })).toBe(200);
  expect(await send(page, `/api/raid-nights/${night}/people/${place(p[30]!.name)}`, "PUT", { out: true })).toBe(200);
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

  // Move someone from Onyxia's Lair to Hyjal Summit 1: focus follows them.
  await onyx.getByRole("button", { name: `${p[0]!.name}, Onyxia's Lair: was there` }).click();
  await page.getByRole("menuitem", { name: "Move to Hyjal Summit 1 (20)" }).click();
  if (phone) await page.getByRole("tab", { name: /^Hyjal Summit 1/ }).click();
  const hyjal = page.getByRole("region", { name: "Hyjal Summit 1 (20)" });
  await expect(hyjal.getByRole("button", { name: `${p[0]!.name}, Hyjal Summit 1: was there` })).toBeVisible();
  if (!phone) await expect(hyjal.getByRole("button", { name: `${p[0]!.name}, Hyjal Summit 1: was there` })).toBeFocused();
  await expect(onyx.getByText(p[0]!.name)).toHaveCount(0);

  // Filled: the sub who played after all.
  await hyjal.getByRole("button", { name: `Filled: put ${p[25]!.name} in a raid` }).click();
  await page.getByRole("menuitem", { name: "Filled into Hyjal Summit 1 (20)" }).click();
  await expect(hyjal.getByRole("button", { name: `${p[25]!.name}, Hyjal Summit 1: was there` })).toBeVisible();

  // + Add someone: the called-out person comes back in; someone in the other Hyjal can't be added here.
  await hyjal.getByRole("button", { name: "+ Add someone" }).click();
  const dialog = page.getByRole("dialog", { name: "Add someone to Hyjal Summit 1 (20)" });
  await expect(dialog.getByText("In Hyjal Summit 2. Move them from there.").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: `Add ${p[20]!.name}` })).toHaveCount(0);
  await dialog.getByRole("searchbox").fill(p[30]!.name);
  await expect(dialog.getByText("Called out. Adding them marks them there.")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `/tmp/started-add-${test.info().project.name}.png` });
  await dialog.getByRole("button", { name: `Add ${p[30]!.name}` }).click();
  await expect(hyjal.getByRole("button", { name: `${p[30]!.name}, Hyjal Summit 1: was there` })).toBeVisible();
  await expect(page.getByText("1 called out", { exact: true })).toHaveCount(0);

  // Take out of the raid: they're in Not in a raid, and were still there.
  await hyjal.getByRole("button", { name: `${p[30]!.name}, Hyjal Summit 1: was there` }).click();
  await page.getByRole("menuitem", { name: "Take out of this raid" }).click();
  if (phone) await page.getByRole("tab", { name: /^No raid/ }).click();
  await expect(page.getByRole("region", { name: "Not in a raid" }).getByText(p[30]!.name)).toBeVisible();
  void h1;
});

test("a raider sees who was in each raid and their own record, with no buttons", async ({ page, request, baseURL }) => {
  const { night } = await bigNight(page, baseURL!, request);
  await page.context().clearCookies();
  await signInAsMember(page, `/night?id=${night}`);
  await expect(page.getByRole("heading", { name: "Who was in each raid" })).toBeVisible();
  await expect(page.getByRole("button", { name: /: was there$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Add someone" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^Bosses down in/ })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `/tmp/started-raider-${test.info().project.name}.png`, fullPage: true });
});
