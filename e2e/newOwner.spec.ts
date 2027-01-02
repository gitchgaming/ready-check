// A server owner's first visit, from an empty database, following only the
// links a new owner would click: Home leads into the setup wizard, Create
// guild carries on to Roles, and every later way back into setup (Home, the
// menu's Settings, /setup itself) continues the wizard or opens Settings,
// never an old one-page setup.
import { expect, test, type Page } from "@playwright/test";
import { PEOPLE, ROLE, SERVER, discord, menuLink, signInAs } from "./helpers.js";

const stepHeading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });

test("a new owner goes from Home through the wizard, and comes back to where they stopped", async ({ page, request, baseURL }) => {
  await discord(request, baseURL!, { op: "empty" });
  await signInAs(page, "owner", "/");

  // Signing in with setup unfinished goes straight on with it, not to an empty Home (owner, 2026-12-30).
  await expect(page).toHaveURL(/\/setup\?.*step=guild/);
  // Home opened from the site itself stays put: before any guild, one Start setup card and no banner (UX).
  await page.getByRole("link", { name: "Save and exit" }).click();
  await expect(page.getByRole("heading", { name: "Set up Ready Check" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Continue setup/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Start setup" }).click();
  await expect(page).toHaveURL(/\/setup\?.*step=guild/);
  await expect(page.getByText(/^Step 1 of 8\b/).filter({ visible: true })).toBeVisible();
  await expect(stepHeading(page, "Name your guild")).toBeVisible();
  await expect(page.getByText(/See every setting on one page/)).toHaveCount(0);

  await page.getByLabel("Server").selectOption({ label: "Main Server" });
  await page.getByLabel(/^Guild name/).fill("New Guild");
  await page.getByRole("button", { name: "Create guild" }).click();

  // Straight on to Roles, in the wizard.
  await expect(stepHeading(page, "Who runs the guild?")).toBeVisible();
  await expect(page.getByText(/^Step 2 of 8\b/).filter({ visible: true })).toBeVisible();
  await expect(page).toHaveURL(/step=roles/);
  // Only Guild is checked: the one team that comes with the guild doesn't check Team off before it's reached (owner, 2026-12-30).
  if (test.info().project.name === "desktop") {
    const steps = page.getByRole("navigation", { name: "Setup steps" });
    await expect(steps.getByText("1 (done)")).toBeAttached();
    await expect(steps.getByText(/\(done\)/)).toHaveCount(1);
  }

  // Save and exit, then back in from Home: setup carries on at Roles.
  await page.getByRole("link", { name: "Save and exit" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/^(Guild setup isn't finished\. Next: Roles\.|Setup isn't finished\.)$/).filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Setup isn't finished. Carry on where you left off.")).toHaveCount(0);
  await page.getByRole("link", { name: "Continue setup: Roles" }).click();
  await expect(stepHeading(page, "Who runs the guild?")).toBeVisible();
  await expect(page).toHaveURL(/step=roles/);
  await page.goto("/setup");
  await expect(stepHeading(page, "Who runs the guild?")).toBeVisible();
});

test("Settings is the summary, and each Edit opens that one step and returns", async ({ page, request, baseURL }) => {
  const { guildIds } = (await discord(request, baseURL!, { op: "reset" })) as { guildIds: { main: string } };
  await signInAs(page, "leader", "/");
  await (await menuLink(page, "Settings")).click();
  await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: /^(Edit|Add): Join requests$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/setup\\?.*guild=${guildIds.main}`));
  await expect(stepHeading(page, "Where should join requests go?")).toBeVisible();
  await expect(page.getByText(/Step \d of 8/)).toHaveCount(0);
  // Join requests save each pick at once, so the step has one Done and no Cancel (QA, 2026-12-30).
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();

  // A set-up guild's /setup opens the wizard too, at its summary or first unfinished step.
  await page.goto(`/setup?guild=${guildIds.main}`);
  await expect(page).toHaveURL(/step=/);
  await expect(page.getByText(/Step \d of 8/).filter({ visible: true })).toBeVisible();
});

test("Roles' Save and continue stops on Team, even with its form (QA, 2026-12-30)", async ({ page, request, baseURL }) => {
  await discord(request, baseURL!, { op: "empty" });
  await discord(request, baseURL!, { op: "switchesOff" });
  await discord(request, baseURL!, { op: "addRole", serverId: SERVER.main, discordId: PEOPLE.owner.discordId, roleId: ROLE.leader });
  await signInAs(page, "owner", "/setup?step=guild");
  await page.getByLabel("Server").selectOption({ label: "Main Server" });
  await page.getByLabel(/^Guild name/).fill("Yikes");
  await page.getByRole("button", { name: "Create guild" }).click();
  await expect(page).toHaveURL(/step=roles/);
  const leaders = page.getByRole("group", { name: /^Guild Leader roles/ });
  await leaders.getByRole("button", { name: /^Guild Master/ }).click();
  await expect(leaders.getByRole("button", { name: /^Guild Master/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Save and continue" }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/step=team/);
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/step=team/);
  await expect(stepHeading(page, "Name your team")).toBeVisible();
});

test("leaving on an optional step comes back to it, from the banner, Settings or /setup (owner, 2026-12-30)", async ({ page, request, baseURL }) => {
  await discord(request, baseURL!, { op: "empty" });
  await discord(request, baseURL!, { op: "switchesOff" });
  await discord(request, baseURL!, { op: "addRole", serverId: SERVER.main, discordId: PEOPLE.owner.discordId, roleId: ROLE.leader });
  await signInAs(page, "owner", "/setup?step=guild");
  await page.getByLabel("Server").selectOption({ label: "Main Server" });
  await page.getByLabel(/^Guild name/).fill("Yikes");
  await page.getByRole("button", { name: "Create guild" }).click();
  await expect(page).toHaveURL(/step=roles/);
  const leaders = page.getByRole("group", { name: /^Guild Leader roles/ });
  await leaders.getByRole("button", { name: /^Guild Master/ }).click();
  await expect(leaders.getByRole("button", { name: /^Guild Master/ })).toHaveAttribute("aria-pressed", "true");
  const next = () => page.getByRole("button", { name: "Save and continue" }).filter({ visible: true }).click();
  await next();
  await expect(page).toHaveURL(/step=team/);
  // Left empty, the team is Main Raid.
  await expect(page.getByLabel("Team name")).toHaveAttribute("placeholder", "Main Raid");
  await next();
  await expect(page).toHaveURL(/step=joins/);
  // One dropdown, officers' own channels first (owner, 2026-12-30).
  const officerChannel = page.getByRole("combobox", { name: "Officer channel" });
  await officerChannel.click();
  await expect(page.getByRole("group", { name: "Only officers can see" }).getByRole("option").first()).toHaveText(/^#officers/);
  await officerChannel.fill("offi");
  await page.getByRole("option", { name: /^#officers/ }).click();
  await expect(officerChannel).toHaveAttribute("placeholder", /^#officers/);
  await next();
  await expect(page).toHaveURL(/step=posts/);
  // Close the tab: a fresh page carries on at Discord posts, and the banner names it until Done.
  await page.goto("/");
  await page.getByRole("link", { name: "Continue setup: Discord posts" }).click();
  await expect(page).toHaveURL(/step=posts/);
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Continue setup: Discord posts" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Setup wizard" })).toHaveCount(0);
  await page.goto("/setup");
  await expect(page).toHaveURL(/step=posts/);
  // Reaching Done ends it: no banner, and Settings' button opens Done.
  const recorded = page.waitForResponse((r) => r.url().includes("/setup-step") && r.ok());
  await page.goto("/setup?step=done");
  await expect(page.getByRole("heading", { name: /is ready$/ })).toBeVisible();
  await recorded;
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: /^Continue setup/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Setup wizard" }).click();
  await expect(page.getByRole("heading", { name: /is ready$/ })).toBeVisible();
});
