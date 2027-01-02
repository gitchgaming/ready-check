// D7 test 5: every page, in every state, at both sizes: no serious or
// critical axe violations, tap targets of at least 44 px, and visible focus
// on every control Tab reaches.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PAGES } from "../apps/web/client/src/pages.js";
import { PEOPLE, ROLE_NAME, SERVER, apiGet, discord, requestItems, reset, signInAs, type Who } from "./helpers.js";

/** A Mandatory night in three days with Onyxia, two Hyjals and a Barrow, made as the officer on this page; its sheet's raids, people and id. */
async function lineupNight(page: Page, guildId: string) {
  const send = (path: string, method: string, body: unknown) =>
    page.evaluate(async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status, [path, method, JSON.stringify(body)] as const);
  const { teams } = (await apiGet(page, `/api/guilds/${guildId}/teams`)).body as { teams: { id: string }[] };
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (const instance of ["ONY", "HYJAL", "HYJAL", "BARROW"]) await send(`/api/teams/${teams[0]!.id}/raids`, "POST", { kind: "MANDATORY", date, hour: 20, minute: 0, lengthMinutes: 180, instance });
  const { weeks } = (await apiGet(page, `/api/teams/${teams[0]!.id}/schedule`)).body as { weeks: { nights: { id: string; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.raids.length === 4)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as { raids: { id: string; instance: string }[]; people: { key: string }[] };
  return { night, sheet, send };
}

type State = {
  name: string;
  who?: Who;
  path: string;
  /** The heading or text that shows the state has loaded. */
  ready: string;
  before?: (ctx: { request: import("@playwright/test").APIRequestContext; baseURL: string }) => Promise<void>;
  after?: (page: Page) => Promise<void>;
  /** Checks 44 px tap targets only on touch (pointer: coarse), as UX asked; a mouse gets WCAG 2.2 AA's 24 px. */
  smallTargetsFine?: boolean;
  /** Fakes the network before the page loads (busy, unreachable). */
  route?: (page: Page) => Promise<void>;
};

const states = (guild: string): State[] => [
  { name: "front page, signed out", path: "/", ready: "Sign in with Discord" },
  { name: "setup, signed out", path: "/setup", ready: "Sign in with Discord" },
  { name: "sign-in failed", path: "/signin-failed?reason=cancelled", ready: "Sign-in didn't finish" },
  { name: "sign-in failed, unknown reason", path: "/signin-failed", ready: "Sign-in didn't finish" },
  { name: "not found", path: "/no-such-page", ready: "There's no page here" },
  { name: "privacy, signed out", path: "/privacy", ready: "Ready Check keeps a guild's raid roster, sign-ups and attendance for its officers. This is what it keeps about you, who sees it and for how long." },
  { name: "terms, signed out", path: "/terms", ready: "By using Ready Check, the Discord bot or this website, you agree to these terms." },
  { name: "user guide, signed out", path: "/guide", ready: "How can we help?" },
  { name: "user guide page, signed out", path: "/guide/join-requests", ready: "Approve or decline people who asked to join." },
  { name: "officer home", who: "officer", path: "/", ready: "Needs you" },
  { name: "owner home", who: "owner", path: "/", ready: "Test Guild" },
  { name: "leader setup", who: "leader", path: `/setup?guild=${guild}`, ready: "Officer channel" },
  { name: "leader wizard, guild", who: "leader", path: `/setup?guild=${guild}&step=guild`, ready: "Name your guild" },
  { name: "owner setup, no guild picked", who: "owner", path: "/setup", ready: "Name your guild" },
  { name: "leader wizard, team", who: "leader", path: `/setup?guild=${guild}&step=team`, ready: "Name your team" },
  { name: "leader wizard, join requests", who: "leader", path: `/setup?guild=${guild}&step=joins`, ready: "Officer channel" },
  { name: "leader wizard, raid nights", who: "leader", path: `/setup?guild=${guild}&step=nights`, ready: "Add a night" },
  { name: "leader wizard, roles", who: "leader", path: `/setup?guild=${guild}&step=roles`, ready: "Who runs the guild?" },
  { name: "leader wizard, Discord posts", who: "leader", path: `/setup?guild=${guild}&step=posts`, ready: "Join post" },
  { name: "leader wizard, raids", who: "leader", path: `/setup?guild=${guild}&step=raids`, ready: "What do you run each night?" },
  { name: "leader wizard, done", who: "leader", path: `/setup?guild=${guild}&step=done`, ready: "Guild Leader roles" },
  // E6.1: the roster page, on the seed's full Main Raid and its Trials.
  { name: "roster, signed out", path: "/roster", ready: "Sign in with Discord" },
  {
    name: "officer roster, Main Raid",
    who: "officer",
    path: "/roster",
    ready: "Add player",
    // With a mouse, Group by's switch keeps the night page's 36 px (UX); on touch it's 44.
    smallTargetsFine: true,
  },
  // The spec's player page (a gone place, without an id), My character and Settings.
  { name: "officer player, gone", who: "officer", path: "/player", ready: "That player isn't on this roster any more." },
  { name: "officer my character", who: "officer", path: "/me", ready: "Your nights" },
  { name: "leader settings", who: "leader", path: "/settings", ready: "Discord posts" },
  { name: "owner roster, officers only", who: "owner", path: "/roster", ready: "Rosters are for officers for now." },
  // E6.3: the requests page, its queue and both panels.
  { name: "officer schedule", who: "officer", path: "/schedule", ready: "Add raid" },
  { name: "officer night, gone", who: "officer", path: "/night", ready: "That night isn't there any more." },
  { name: "officer schedule, calendar", who: "officer", path: "/schedule?view=calendar", ready: "Optional: sign up; only a no-show from the lineup counts" },
  { name: "officer schedule, weekly", who: "officer", path: "/schedule?tab=weekly", ready: "+ Add a raid night" },
  { name: "requests, signed out", path: "/requests", ready: "Sign in with Discord" },
  { name: "officer requests", who: "officer", path: "/requests", ready: "6 people are waiting, oldest first." },
  { name: "owner requests, officers only", who: "owner", path: "/requests", ready: "Only officers and guild leaders can decide join requests." },
  {
    name: "officer requests, approve open",
    who: "officer",
    path: "/requests",
    ready: "6 people are waiting, oldest first.",
    after: async (page) => {
      await requestItems(page).first().click();
      await expect(page.getByRole("group", { name: /^Approve / })).toBeVisible();
    },
  },
  {
    name: "officer requests, decline open",
    who: "officer",
    path: "/requests",
    ready: "6 people are waiting, oldest first.",
    after: async (page) => {
      await requestItems(page).first().click();
      await page.getByRole("button", { name: /^Decline / }).first().click();
      await expect(page.getByRole("group", { name: /^Decline / })).toBeVisible();
    },
  },
  {
    name: "leader setup, confirm open",
    who: "leader",
    path: `/setup?guild=${guild}&step=roles`,
    ready: "Who runs the guild?",
    after: async (page) => {
      await page.getByRole("group", { name: /^Guild Leader roles/ }).getByRole("button", { name: new RegExp(`^${ROLE_NAME.leader}`) }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
    },
  },
  {
    name: "leader setup, Saved showing",
    who: "leader",
    path: `/setup?guild=${guild}&step=roles`,
    ready: "Who runs the guild?",
    after: async (page) => {
      await page.getByRole("group", { name: /^Officer roles/ }).getByRole("button", { name: new RegExp(`^${ROLE_NAME.council}`) }).click();
      // No toast and no Undo (UX, 2026-12-30): "Saved ✓" by the heading, the words for screen readers.
      await expect(page.getByRole("status").filter({ hasText: `${ROLE_NAME.council} is an Officer role now.` })).toBeAttached();
      await expect(page.getByRole("group", { name: /^Officer roles/ }).getByText("Saved ✓")).toBeVisible();
    },
  },
  {
    // QA: rows of people who called out stay in their role, and must keep AA contrast.
    name: "officer night, three called out",
    who: "officer",
    path: "/schedule?tab=weekly",
    ready: "+ Add a raid night",
    // UX: 44 px on touch; with a mouse the switches (44×36, 42×36 at 1280–1439 px), the raid ⋯ (32 px)
    // and search (40 px) keep their sizes, above WCAG 2.2 AA's 24 px.
    smallTargetsFine: true,
    after: async (page) => {
      const call = (method: string, path: string, body?: unknown) =>
        page.evaluate(
          async ([m, p, b]) => {
            const res = await fetch(p as string, { method: m as string, headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
            return res.json() as Promise<Record<string, unknown>>;
          },
          [method, path, body] as const,
        );
      const teams = (await call("GET", `/api/guilds/${guild}/teams`)) as { teams: { id: string; name: string }[] };
      const team = teams.teams.find((t) => t.name === "Main Raid")!;
      const { night } = (await call("POST", `/api/teams/${team.id}/nights`, { weekday: 3, hour: 20, minute: 0 })) as { night: { id: string } };
      // One of each size, so axe checks every tile colour.
      for (const instance of ["ONY", "HYJAL", "BARROW"]) await call("POST", `/api/nights/${night.id}/raids`, { instance });
      await page.goto("/schedule");
      await page.getByRole("article", { name: /^Wednesday/ }).first().getByRole("link", { name: /^Wednesday/ }).click();
      await expect(page.getByRole("heading", { name: "Who's coming" })).toBeVisible();
      for (let i = 0; i < 3; i++) {
        await page.locator("section[data-role]").getByRole("group", { name: /'s attendance$/ }).filter({ has: page.getByRole("radio", { name: "In", checked: true }) }).first().getByRole("radio", { name: "Out" }).click();
        // The count, as the names may not fit beside it at 1280 px ("Show 2" then opens them).
        await expect(page.getByRole("heading", { name: `Called out ${i + 1}`, exact: true })).toBeVisible();
      }
    },
  },
  {
    name: "officer schedule, lockout under way",
    who: "officer",
    path: `/schedule?guild=${guild}`,
    ready: "This lockout's raids",
    smallTargetsFine: true,
    before: async ({ request, baseURL }) => void (await discord(request, baseURL, { op: "lockoutUnderWay" })),
  },
  {
    name: "officer schedule, past",
    who: "officer",
    path: `/schedule?guild=${guild}&tab=past`,
    ready: "2 nights · 0/5 cleared",
    smallTargetsFine: true,
    before: async ({ request, baseURL }) => void (await discord(request, baseURL, { op: "lockoutUnderWay" })),
  },
  {
    name: "officer schedule, weekly raids",
    who: "officer",
    path: `/schedule?guild=${guild}&tab=weekly`,
    ready: "Last before reset",
    smallTargetsFine: true,
    before: async ({ request, baseURL }) => void (await discord(request, baseURL, { op: "lockoutUnderWay" })),
  },
  {
    name: "officer night, results",
    who: "officer",
    path: `/schedule?guild=${guild}`,
    ready: "This lockout's raids",
    smallTargetsFine: true,
    before: async ({ request, baseURL }) => void (await discord(request, baseURL, { op: "lockoutUnderWay" })),
    after: async (page) => {
      await page.getByRole("link", { name: /^Results for / }).click();
      await page.getByRole("combobox", { name: "Bosses down in Hyjal Summit 2 (20)" }).selectOption("12");
      await expect(page.getByText(/^Not finished · to /)).toBeVisible();
    },
  },
  { name: "closed, home", who: "raider", path: "/", ready: "Join your guild first" },
  { name: "closed, setup", who: "raider", path: "/setup", ready: "Join your guild first" },
  {
    name: "starting",
    who: "leader",
    path: "/",
    ready: "Ready Check is starting up. Try again in a minute.",
    before: async ({ request, baseURL }) => {
      await discord(request, baseURL, { op: "setReady", serverId: SERVER.main, ready: false });
      await discord(request, baseURL, { op: "setReady", serverId: SERVER.second, ready: false });
    },
  },
  {
    name: "busy",
    path: "/",
    ready: "Ready Check is busy. Try again in 30 seconds.",
    route: async (page) => {
      await page.route("**/api/session", (r) => r.fulfill({ status: 429, headers: { "Retry-After": "30" }, body: '{"error":"rate_limited"}' }));
    },
  },
  {
    name: "unreachable",
    path: "/",
    ready: "Couldn't reach Ready Check. Check your connection and reload.",
    route: async (page) => {
      await page.route("**/api/session", (r) => r.abort());
    },
  },
  {
    name: "live updates paused",
    who: "officer",
    path: "/",
    ready: "Needs you",
    // The stream can never connect, so after 10 s the paused bar shows.
    route: async (page) => {
      await page.route("**/api/events", (r) => r.abort());
    },
    after: async (page) => {
      await expect(page.getByText("Live updates paused. Reconnecting…")).toBeVisible({ timeout: 20_000 });
    },
  },
  // The lineup builder: no night, a part-filled sheet with someone picked and buffs shown, and the read-only raid.
  { name: "officer lineup, gone", who: "officer", path: "/lineup", ready: "That night isn't there any more." },
  {
    name: "officer lineup, sheet",
    who: "officer",
    path: "/lineup",
    ready: "That night isn't there any more.",
    smallTargetsFine: true,
    after: async (page) => {
      const { night, sheet, send } = await lineupNight(page, guild);
      const ony = sheet.raids.find((r) => r.instance === "ONY")!;
      const spots = sheet.people.slice(0, 12).map((p, i) => ({ raidId: ony.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
      await send(`/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publish: false });
      await page.goto(`/lineup?night=${night}`);
      await expect(page.getByText("Draft saved", { exact: true }).first()).toBeVisible();
      const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
      if (desktop) {
        await page.getByRole("region", { name: /^Bench for/ }).getByRole("button", { pressed: false }).first().click();
        await page.getByRole("button", { name: "Show buffs" }).click();
        // Class colors on, so the spec's contrast on the brightest tints is checked too.
        await page.getByRole("button", { name: "Class colors" }).click();
      } else await page.getByRole("button", { name: /^Select / }).first().click();
    },
  },
  {
    name: "officer lineup, read-only",
    who: "officer",
    path: "/lineup",
    ready: "That night isn't there any more.",
    smallTargetsFine: true,
    after: async (page) => {
      const { night, sheet, send } = await lineupNight(page, guild);
      const ony = sheet.raids.find((r) => r.instance === "ONY")!;
      const spots = sheet.people.slice(0, 38).map((p, i) => ({ raidId: ony.id, group: Math.floor(i / 5) + 1, slot: (i % 5) + 1, key: p.key, spec: "MAIN" }));
      await send(`/api/raid-nights/${night}/lineup`, "PUT", { version: 0, order: sheet.raids.map((r) => r.id), spots, publishRaids: sheet.raids.map((r) => r.id) });
      await page.goto(`/lineup?night=${night}&raid=${ony.id}`);
      await expect(page.getByText(/^Published /)).toBeVisible();
    },
  },
  {
    name: "signed out by a change",
    who: "officer",
    path: "/",
    ready: "Needs you",
    after: async (page) => {
      await discord(page.context().request, new URL(page.url()).origin, {
        op: "removeMember",
        serverId: SERVER.main,
        discordId: PEOPLE.officer.discordId,
      });
      await expect(page.getByText("You've been signed out. Sign in again to continue.")).toBeVisible();
    },
  },
];

test("every page has a state here", () => {
  const covered = new Set(states("g").map((s) => new URL(s.path, "http://x").pathname));
  for (const path of Object.values(PAGES)) expect(covered, path).toContain(path);
});

/**
 * The few DOM types the in-page checks use. The tests type-check without the
 * DOM library (it would leak into the bot's code), so the browser globals
 * are read through globalThis.
 */
type El = {
  getBoundingClientRect(): { width: number; height: number };
  tagName: string;
  textContent: string | null;
  id: string;
  outerHTML: string;
  getAttribute(name: string): string | null;
  closest(selector: string): unknown;
  matches(selector: string): boolean;
};
type Dom = {
  document: { querySelectorAll(selector: string): Iterable<El>; activeElement: El | null; body: El };
  getComputedStyle(el: El, part?: string): { visibility: string; display: string; outlineStyle: string; outlineWidth: string; boxShadow: string; content: string; position: string; width: string; height: string };
};

/** Controls a finger taps: links, buttons, inputs, options. Inline links inside running text are WCAG 2.5.8's exception. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { document, getComputedStyle } = globalThis as unknown as Dom;
    const out: string[] = [];
    const els = document.querySelectorAll("a[href], button, input, select, textarea, [role=option], [role=combobox], [tabindex]:not([tabindex='-1'])");
    for (const el of els) {
      // A radio or checkbox is drawn at its usual size; its label row is what's tapped, so that's what's measured.
      const box = el.tagName === "INPUT" && /^(radio|checkbox)$/.test(el.getAttribute("type") ?? "") ? ((el.closest("label") as El | null) ?? el) : el;
      const own = box.getBoundingClientRect();
      if (own.width === 0 && own.height === 0) continue;
      // A link that covers its row is tapped on its `::after`, so that's measured.
      const cover = getComputedStyle(el, "::after");
      const r = el.tagName === "A" && cover.content !== "none" && cover.position === "absolute" ? { width: parseFloat(cover.width), height: parseFloat(cover.height) } : own;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (el.tagName === "A" && el.closest("p") && style.display === "inline") continue;
      // The phone's group tabs are 44 px high and only as wide as their number, edge to edge, so a tap never lands on the wrong group (UX, 2027-01-01).
      if (el.getAttribute("data-group-tab") !== null && r.height >= 44 && r.width >= 24) continue;
      if (r.height < 44 || r.width < 44) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
}

/** Tabs through the page; returns every focused control that shows no focus ring. */
async function invisibleFocus(page: Page): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  await page.locator("body").focus();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const { document, getComputedStyle } = globalThis as unknown as Dom;
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      // A link that covers its row draws its ring on `::after`, round the whole row.
      const after = getComputedStyle(el, "::after");
      const ring = [getComputedStyle(el), ...(after.content === "none" ? [] : [after])].some(
        (s) => (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== "none"),
      );
      const key = el.id || el.outerHTML.slice(0, 120);
      return { key, ring, label: `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40)}"`, visible: el.matches(":focus-visible") };
    });
    if (!info) break;
    if (seen.has(info.key)) break;
    seen.add(info.key);
    if (!info.ring || !info.visible) out.push(info.label);
  }
  return out;
}

const STATE_NAMES = states("g").map((s) => s.name);
for (const name of STATE_NAMES) {
  test(`accessible: ${name}`, async ({ page, request, baseURL }) => {
    const { guildIds } = await reset(request, baseURL!);
    const state = states(guildIds.main).find((s) => s.name === name)!;
    await state.before?.({ request, baseURL: baseURL! });
    await state.route?.(page);
    if (state.who) await signInAs(page, state.who, state.path);
    else await page.goto(state.path);
    await expect(page.getByText(state.ready, { exact: true }).first()).toBeVisible();
    await state.after?.(page);

    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    const serious = results.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect.soft(serious, "axe").toEqual([]);

    const coarse = await page.evaluate(() => (globalThis as unknown as { matchMedia(q: string): { matches: boolean } }).matchMedia("(pointer: coarse)").matches);
    if (!state.smallTargetsFine || coarse) expect.soft(await smallTargets(page), "tap targets under 44 px").toEqual([]);
    // Nothing scrolls sideways, and no page ever shows the API's raw answer.
    const { scrollWidth, innerWidth, text } = await page.evaluate(() => {
      const g = globalThis as unknown as { document: { documentElement: { scrollWidth: number }; body: { innerText: string } }; innerWidth: number };
      return { scrollWidth: g.document.documentElement.scrollWidth, innerWidth: g.innerWidth, text: g.document.body.innerText };
    });
    expect.soft(scrollWidth, "scrolls sideways").toBeLessThanOrEqual(innerWidth);
    expect.soft(text, "raw JSON on the page").not.toContain('{"error');
    // Focus is checked on the page as it loaded (tabbing closes open pickers).
    if (!state.after) expect.soft(await invisibleFocus(page), "focus not visible").toEqual([]);
  });
}
