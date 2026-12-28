// D7 test 6: the seed and the fake Discord's hook. The seed runs through
// core's audited functions as the world's own people; reset puts it all back.
import { expect, test } from "@playwright/test";
import { GUILD, PEOPLE, ROLE, ROLE_NAME, SERVER, apiGet, discord, reset, signInAs } from "./helpers.js";

type HomeGuild = { id: string; name: string; leaderRoles: { id: string }[]; officerRoles: { id: string }[] };
const guildsIn = (body: unknown): HomeGuild[] => {
  const b = body as { guilds?: HomeGuild[] };
  return [...(b.guilds ?? [])].sort((a, b) => a.name.localeCompare(b.name));
};

test("reset twice gives one guild per server and the seed's mappings, every time", async ({ page, request, baseURL }) => {
  const first = await reset(request, baseURL!);
  const second = await reset(request, baseURL!);
  expect(second.guildIds.main).not.toBe(first.guildIds.main); // a fresh seed, not a leftover
  await signInAs(page, "owner");
  const home = await apiGet(page, "/api/home");
  expect(home.status).toBe(200);
  const guilds = guildsIn(home.body);
  expect(guilds.map((g) => g.name)).toEqual([GUILD.second.name, GUILD.main.name].sort((a, b) => a.localeCompare(b)));
  const main = guilds.find((g) => g.name === GUILD.main.name)!;
  expect(main.id).toBe(second.guildIds.main);
  expect(main.leaderRoles.map((r) => r.id)).toEqual([ROLE.leader]);
  expect(main.officerRoles.map((r) => r.id)).toEqual([ROLE.officer]);
  const other = guilds.find((g) => g.name === GUILD.second.name)!;
  expect(other.leaderRoles.map((r) => r.id)).toEqual([ROLE.secondLeader]);
  expect(other.officerRoles).toEqual([]);
});

test("reset undoes a test's changes: mappings, Discord roles and sessions", async ({ browser, page, request, baseURL, contextOptions }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "leader", `/setup?guild=${guildIds.main}`);
  const picker = page.getByRole("combobox", { name: "Add an Officer role" });
  await picker.fill(ROLE_NAME.council);
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(page.getByText(`Mapped ${ROLE_NAME.council}.`)).toBeVisible();
  await discord(request, baseURL!, { op: "removeRole", serverId: SERVER.main, discordId: PEOPLE.officer.discordId, roleId: ROLE.officer });

  await reset(request, baseURL!);
  // The leader's session is gone with the reset.
  expect((await apiGet(page, "/api/home")).status).toBe(401);
  // The officer is an officer again, and Council is unmapped.
  const officer = await (await browser.newContext(contextOptions)).newPage();
  await signInAs(officer, "officer");
  const home = await apiGet(officer, "/api/home");
  expect(home.status).toBe(200);
  const main = guildsIn(home.body).find((g) => g.name === GUILD.main.name)!;
  expect(main.officerRoles.map((r) => r.id)).toEqual([ROLE.officer]);
});

test("setReady false makes a server's people wait, and true lets them in again", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "setReady", serverId: SERVER.main, ready: false });
  await signInAs(page, "officer");
  await expect(page.getByText("Ready Check is starting up. Try again in a minute.")).toBeVisible();
  await discord(request, baseURL!, { op: "setReady", serverId: SERVER.main, ready: true });
  // A page waiting on a cold cache hears the warm-up and opens by itself.
  await expect(page.getByRole("heading", { name: GUILD.main.name })).toBeVisible({ timeout: 2_000 });
});

test("addRole lets a raider in", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "addRole", serverId: SERVER.main, discordId: PEOPLE.raider.discordId, roleId: ROLE.officer });
  await signInAs(page, "raider");
  await expect(page.getByRole("heading", { name: GUILD.main.name })).toBeVisible();
});

test.describe("the hook itself", () => {
  test("refuses a body it doesn't know, and ids outside the world", async ({ request, baseURL }) => {
    for (const data of [
      {},
      { op: "nuke" },
      { op: "reset", extra: 1 },
      { op: "removeRole", serverId: "1", discordId: PEOPLE.officer.discordId, roleId: ROLE.officer },
      { op: "removeRole", serverId: SERVER.main, discordId: "1", roleId: ROLE.officer },
      { op: "setReady", serverId: SERVER.main, ready: "no" },
    ]) {
      const res = await request.post("/test/discord", { data, headers: { origin: baseURL! } });
      expect(res.status(), JSON.stringify(data)).toBe(400);
    }
  });

  test("refuses a request from another origin, like every change", async ({ request }) => {
    const res = await request.post("/test/discord", { data: { op: "reset" }, headers: { origin: "https://evil.example" } });
    expect(res.status()).toBe(403);
  });
});

// E5: reset seeds the realistic pool into the main guild every time, as
// ordinary members, and the roster page shows it.
test("reset gives the main guild the seeded pool every time", async ({ page, request, baseURL }) => {
  for (let run = 0; run < 2; run++) {
    const { guildIds } = await reset(request, baseURL!);
    await signInAs(page, "officer");
    const teams = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { name: string; counts: Record<string, number> }[] };
    expect(Object.fromEntries(teams.teams.map((t) => [t.name, t.counts]))).toEqual({
      // Feature 3: 7 guild Freelancers, less those placed on the team.
      "Main Raid": { raiders: 34, trials: 5, freelancers: 6 },
      "Alt Raid": { raiders: 8, trials: 1, freelancers: 4 },
    });
  }
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/roster?guild=${guildIds.main}`);
  await expect(page.getByRole("heading", { name: "Main Raid" })).toBeVisible();
});
