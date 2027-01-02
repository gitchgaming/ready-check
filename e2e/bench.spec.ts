// The bench (a Mandatory night's signed-up Freelancers) and Bring in on the
// Night page, at both sizes, and what the Freelancer and a Raider see.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, reset, signInAs, signInAsFreelancer, signInAsMember } from "./helpers.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

/** A night, in three days with three Freelancers signed up unless asked, as the officer signed in on this page. */
async function nightWithBench(page: Page, guildId: string, kind: "MANDATORY" | "OFF_NIGHT" = "MANDATORY", signedUp = 3, inDays = 3): Promise<string> {
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const teamId = teams[0]!.id;
  const date = new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10);
  expect(await send(page, `/api/teams/${teamId}/raids`, "POST", { kind, date, hour: 20, minute: 0, lengthMinutes: 180, instance: "ONY" })).toBe(201);
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string }[] }[] };
  const night = weeks.flatMap((w) => w.nights).at(-1)!.id;
  const { roster } = (await apiGet(page, `/api/teams/${teamId}/roster`)).body as { roster: { memberId: string | null }[] };
  for (const f of roster.filter((r) => r.memberId).slice(0, signedUp)) expect(await send(page, `/api/raid-nights/${night}/members/${f.memberId}`, "PUT", { signedUp: true })).toBe(200);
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
  await expect(page.getByText(`Brought in ${name}`, { exact: true })).toBeVisible();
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
  await expect(page.getByText(`${name} is on the bench`, { exact: true })).toBeVisible();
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

test("on an Optional night, everyone has one button: Sign up moves them to their role, and Remove back", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main, "OFF_NIGHT")}`);
  await expect(page.getByRole("button", { name: /^Remove .+'s sign-up$/ })).toHaveCount(3);
  const phone = test.info().project.name === "phone";
  // Two boxes, Signed up then Not signed up (tabs on a phone, opening on Signed up as people have).
  const tab = (name: RegExp) => page.getByRole("tab", { name });
  if (phone) {
    await expect(tab(/^Signed up/)).toHaveAttribute("aria-selected", "true");
    await tab(/^Not signed up/).click();
  } else await expect(page.getByRole("region", { name: "Signed up", exact: true })).toBeVisible();
  // Freelancers come last in their role in Not signed up, dashed there; the count includes them.
  const notIn = page.getByRole("region", { name: /^Not signed up/ });
  const rows = notIn.getByRole("listitem");
  await expect(notIn.getByRole("heading").first()).toContainText(String(await rows.count()));
  for (const role of await notIn.locator("section[data-role]").all()) {
    const dashed = await role.getByRole("listitem").evaluateAll((all) => all.map((el) => (el as unknown as { className: string }).className.includes("border-dashed")));
    expect(dashed.indexOf(true) === -1 || dashed.slice(dashed.indexOf(true)).every(Boolean)).toBe(true);
  }
  const first = notIn.locator("li").filter({ has: page.getByRole("button") }).first();
  await expect(first).toHaveCSS("border-top-style", "solid");
  const dashedRow = rows.filter({ has: page.getByRole("button", { name: /^Sign up / }) }).and(page.locator("li[class*='dashed']")).first();
  const freelancer = (await dashedRow.getByRole("button").getAttribute("aria-label"))!.slice("Sign up ".length);
  // By keyboard, focus follows them both ways (on a phone they leave the tab), and there's no Undo: the other list puts it right.
  for (const name of ["Grumbark Mossmane", freelancer]) {
    const add = page.getByRole("button", { name: `Sign up ${name}`, exact: true });
    const remove = page.getByRole("button", { name: `Remove ${name}'s sign-up`, exact: true });
    await add.press("Enter");
    await expect(add).toHaveCount(0);
    await expect(page.getByText(`Signed up ${name}`, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    if (phone) await tab(/^Signed up/).click();
    else await expect(remove).toBeFocused();
    if (name === freelancer) await expect(page.getByRole("listitem").filter({ has: remove })).toHaveCSS("border-top-style", "dashed");
    await remove.press("Enter");
    await expect(remove).toHaveCount(0);
    await expect(page.getByText(`Removed ${name}'s sign-up`, { exact: true })).toBeVisible();
    if (phone) await tab(/^Not signed up/).click();
    else await expect(add).toBeFocused();
  }
});
// Engineering: the tab is chosen once as the night loads, so signing people up one after another keeps the officer's place.
test("on a phone, an Optional night with nobody signed up stays on Not signed up while an officer signs several up", async ({ page, request, baseURL }) => {
  test.skip(test.info().project.name !== "phone", "the tabs are a phone's");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main, "OFF_NIGHT")}`);
  const tab = (name: RegExp) => page.getByRole("tab", { name });
  const removes = page.getByRole("button", { name: /^Remove .+'s sign-up$/ });
  await expect(removes).toHaveCount(3);
  for (let left = 3; left > 0; left--) {
    const name = (await removes.first().getAttribute("aria-label"))!.replace(/^Remove (.+)'s sign-up$/, "$1");
    await removes.first().click();
    await expect(page.getByText(`Removed ${name}'s sign-up`, { exact: true })).toBeVisible();
    await expect(removes).toHaveCount(left - 1);
  }
  await page.reload();
  await expect(tab(/^Not signed up/)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toBeVisible();
  const add = page.getByRole("tabpanel").getByRole("button", { name: /^Sign up / });
  for (let i = 0; i < 2; i++) {
    const name = (await add.first().getAttribute("aria-label"))!.slice("Sign up ".length);
    await add.first().click();
    await expect(page.getByText(`Signed up ${name}`, { exact: true })).toBeVisible();
    await expect(tab(/^Not signed up/)).toHaveAttribute("aria-selected", "true");
  }
  await expect(removes).toHaveCount(0);
});

test("an Undo that's refused says why", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main)}`);
  await page.getByRole("button", { name: /^Night options for / }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Cancel night" }).click();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  // Another night takes its time meanwhile, so it can't come back.
  await nightWithBench(page, guildIds.main);
  await undo.click();
  await expect(page.getByRole("alert")).toContainText("There's already a night");
});

test("a refusal goes away once the next change works", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await page.goto(`/night?id=${await nightWithBench(page, guildIds.main)}`);
  const bring = page.getByRole("button", { name: /^Bring in / });
  await page.route("**/api/raid-nights/*/members/*", (route) => route.fulfill({ status: 409, json: { error: "refused", code: "started" } }), { times: 1 });
  await bring.first().click();
  await expect(page.getByRole("alert")).toBeVisible();
  await bring.first().click();
  await expect(bring).toHaveCount(2);
  await expect(page.getByRole("alert")).toHaveCount(0);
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

/** The few page types the measuring below needs; the tests are type-checked without the browser's. */
type Box = { left: number; right: number; top: number; bottom: number; width: number };
type El = { textContent: string | null; querySelector(s: string): El | null; contains(e: El): boolean; getBoundingClientRect(): Box };
type PageDom = {
  document: {
    documentElement: { scrollWidth: number };
    querySelectorAll(s: string): Iterable<El>;
    createRange(): { selectNodeContents(e: El): void; getClientRects(): Iterable<Box>; getBoundingClientRect(): Box };
  };
  innerWidth: number;
};

/** How far each person's button is from the end of their name, in pixels, on the widest row shown. */
const widestGap = (page: Page, rows: string) =>
  page.evaluate((selector) => {
    const { document } = globalThis as unknown as PageDom;
    const gaps: { who: string; gap: number }[] = [];
    for (const row of document.querySelectorAll(selector)) {
      const control = row.querySelector("fieldset, button");
      const name = row.querySelector(".font-semibold, .font-medium");
      if (!control || !name || control.contains(name)) continue;
      const words = document.createRange();
      words.selectNodeContents(name);
      const at = control.getBoundingClientRect();
      const end = Math.max(...[...words.getClientRects()].map((r) => r.right));
      // A control under the name, filling a phone's card, is as close as can be.
      if (at.width === 0 || at.top >= words.getBoundingClientRect().bottom) continue;
      gaps.push({ who: name.textContent ?? "", gap: Math.round(at.left - end) });
    }
    return { rows: gaps.length, ...gaps.sort((a, b) => b.gap - a.gap)[0] };
  }, rows);

/** The role lists, Not signed up and the bench. */
const PEOPLE_ROWS = "[id^='night-row-'], [aria-labelledby='out-title'] li, section[aria-label^='Bench'] li";
/** A card's 340 px less its badge, its button and a short name. */
const NEAR = 200;

for (const kind of ["MANDATORY", "OFF_NIGHT"] as const)
  test(`a person's button stays close to their name at any width (${kind})`, async ({ page, request, baseURL }) => {
    const { guildIds } = await reset(request, baseURL!);
    await signInAs(page, "officer");
    await page.goto(`/night?id=${await nightWithBench(page, guildIds.main, kind)}`);
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
    for (const width of [390, 439, 440, 768, 1023, 1024, 1280, 1920, 2560, 3440]) {
      await page.setViewportSize({ width, height: 900 });
      // An Optional night on a phone shows one box at a time: measure Not signed up, the longer one.
      if (kind === "OFF_NIGHT" && width < 1024) await page.getByRole("tab", { name: /^Not signed up/ }).click();
      await expect.poll(async () => (await widestGap(page, PEOPLE_ROWS)).rows).toBeGreaterThan(20);
      // Rows turn from a phone's list into cards in an update just after the resize, so measure until it's in.
      await expect(async () => {
        const widest = await widestGap(page, PEOPLE_ROWS);
        expect(widest.gap, `${widest.who} at ${width} px`).toBeLessThanOrEqual(NEAR);
      }).toPass({ timeout: 5000 });
      expect(await page.evaluate(() => (globalThis as unknown as PageDom).document.documentElement.scrollWidth <= (globalThis as unknown as PageDom).innerWidth), `no sideways scroll at ${width} px`).toBe(true);
    }
  });

type TextNode = { textContent: string };
type PageText = {
  document: {
    querySelector(s: string): unknown;
    createTreeWalker(root: unknown, show: number): { nextNode(): TextNode | null };
    createRange(): { setStart(n: TextNode, at: number): void; setEnd(n: TextNode, at: number): void; getClientRects(): Iterable<Box> };
  };
};
/** Words on the page that wrap in the middle: a name may only wrap between its words. */
const splitWords = (page: Page, words: string[]) =>
  page.evaluate((wanted) => {
    const { document } = globalThis as unknown as PageText;
    const bad: string[] = [];
    const walk = document.createTreeWalker(document.querySelector("main"), 4);
    for (let node = walk.nextNode(); node; node = walk.nextNode())
      for (const word of wanted) {
        const at = node.textContent.indexOf(word);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + word.length);
        if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) bad.push(word);
      }
    return bad;
  }, words);

test("a long name never breaks inside a word, whatever the width", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  const [mandatory, optional] = [await nightWithBench(page, guildIds.main), await nightWithBench(page, guildIds.main, "OFF_NIGHT", 3, 4)];
  // Twelve letters is the most a name may have; the second is the widest those can be.
  for (const [first, last] of [["Mwwyndomwrah", "Wolfsbrwmmer"], ["Wwwwwwwwwwww", "Mmmmmmmmmmmm"]] as const) {
    await page.unroute("**/api/raid-nights/*");
    await page.route("**/api/raid-nights/*", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/"name":"[^"]+ [^"]+"(?=,"wowClass")/g, `"name":"${first} ${last}"`) });
    });
    for (const night of [mandatory, optional]) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/night?id=${night}`);
      await expect(page.locator("[id^='night-row-']").or(page.getByRole("region", { name: /^Not signed up/ }).getByRole("listitem")).first()).toContainText(first);
      for (const width of [320, 360, 390, 430, 440, 768, 1024, 1280, 1440, 1920, 2560, 3440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(async () => expect(await splitWords(page, [first, last]), `${first} at ${width} px`).toEqual([])).toPass({ timeout: 5000 });
      }
    }
  }
});

test("your own card never breaks your name inside a word: where it doesn't fit, Cancel sign-up goes under it", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "leader");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const night = await nightWithBench(page, guildIds.main, "OFF_NIGHT", 0, 4);
  const [first, last] = ["Wwwwwwwwwwww", "Mmmmmmmmmmmm"];
  await page.route("**/api/raid-nights/*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/"name":"[^"]+ [^"]+"(?=,"wowClass")/g, `"name":"${first} ${last}"`) });
  });
  await signInAsMember(page, `/night?id=${night}`);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cancel sign-up", exact: true })).toBeVisible();
  for (const width of [320, 360, 390, 430, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(async () => expect(await splitWords(page, [first, last]), `at ${width} px`).toEqual([])).toPass({ timeout: 5000 });
  }
  // A live update may still be fetching through the route as the test ends.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a long name never breaks inside a word on the Roster, beside a Trial's review date either", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  const [first, last] = ["Mwwyndomwrah", "Wolfsbrwmmer"];
  await page.route("**/api/teams/*/roster", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/"firstName":"[^"]+"/g, `"firstName":"${first}"`).replace(/"lastName":"[^"]+"/g, `"lastName":"${last}"`);
    await route.fulfill({ response, body });
  });
  await page.goto("/roster");
  await expect(page.getByRole("main").getByText(`${first} ${last}`).filter({ visible: true }).first()).toBeVisible();
  for (const width of [320, 390, 768, 1280, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(async () => expect(await splitWords(page, [first, last]), `at ${width} px`).toEqual([])).toPass({ timeout: 5000 });
  }
  // A live update may still be fetching through the route as the test ends.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("your own sign-up is one button: Sign up, then Cancel sign-up, and focus stays on it", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "leader");
  expect(await send(page, `/api/guilds/${guildIds.main}/raider-sign-in`, "PUT", { on: true })).toBe(200);
  const optional = await nightWithBench(page, guildIds.main, "OFF_NIGHT", 0);
  const mandatory = await nightWithBench(page, guildIds.main, "MANDATORY", 0, 4);
  const up = page.getByRole("button", { name: "Sign up", exact: true });
  const cancel = page.getByRole("button", { name: "Cancel sign-up" });
  const there = async (night: string, before: string, after: string) => {
    await expect(page).toHaveURL(new RegExp(night));
    const main = page.getByRole("main");
    await expect(main.getByText(before, { exact: true })).toBeVisible();
    await expect(main.getByRole("radio")).toHaveCount(0);
    await up.press("Enter");
    await expect(main.getByText(after, { exact: true })).toBeVisible();
    await expect(up).toHaveCount(0);
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(main.getByText(before, { exact: true })).toBeVisible();
    await expect(up).toBeFocused();
  };
  await signInAsMember(page, `/night?id=${optional}`);
  await there(optional, "You're not signed up", "You're signed up");
  await signInAsFreelancer(page, `/night?id=${optional}`);
  await there(optional, "You're not signed up", "You're signed up");
  // A Mandatory night puts a Freelancer on the bench, where their card is a new one.
  await page.goto(`/night?id=${mandatory}`);
  await there(mandatory, "You're not signed up", "You're signed up, on the bench");
});

test("a Freelancer's player page signs them up with one button, with the state beside it", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer");
  await nightWithBench(page, guildIds.main, "OFF_NIGHT", 0);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string }[] };
  const { roster } = (await apiGet(page, `/api/teams/${teams[0]!.id}/roster`)).body as { roster: { memberId: string | null }[] };
  await page.goto(`/player?member=${roster.find((r) => r.memberId)!.memberId}`);
  const nights = page.getByRole("region", { name: "Coming nights" });
  await expect(nights.getByText("Not signed up", { exact: true })).toBeVisible();
  await nights.getByRole("button", { name: /^Sign up .+ for / }).click();
  await expect(nights.getByText("Signed up", { exact: true })).toBeVisible();
  await nights.getByRole("button", { name: /^Remove .+'s sign-up for / }).click();
  await expect(nights.getByText("Not signed up", { exact: true })).toBeVisible();
});
