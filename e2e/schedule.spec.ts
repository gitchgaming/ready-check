// The Schedule and Night pages: a weekly raid night from the Weekly tab, an
// off-night raid from Add raid's two steps, then a night's page with who's
// coming, an officer's In/Out switch and Change day or time.
import { expect, test } from "@playwright/test";
import { reset, signInAs } from "./helpers.js";

const shots = (page: import("@playwright/test").Page, name: string) =>
  process.env.SCHEDULE_SHOTS ? page.screenshot({ path: `/tmp/schedule-${name}-${test.info().project.name}.png`, fullPage: true }) : Promise.resolve();

test("an officer adds a raid night and an off-night raid, then opens the night", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}&tab=weekly`);
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
  await expect(page.getByText(/^Raid nights count for attendance\. Off-night raids are opt-in and never do\. Times are .+ \(.+\)\.$/)).toBeVisible();

  // Weekly: a raid night with its length, then a raid on it.
  await page.getByRole("button", { name: "+ Add a raid night" }).click();
  await page.getByLabel("Day").selectOption({ label: "Wednesday" });
  await page.getByLabel(/^Starts at/).selectOption({ label: "8:00 PM" });
  await page.getByLabel("Lasts").selectOption({ label: "3 hours" });
  await page.getByRole("button", { name: "Add a night" }).click();
  const card = page.getByRole("article", { name: "Every Wednesday" });
  await expect(card).toBeVisible();
  await expect(card.getByText(/8:00–11:00 PM/)).toBeVisible();
  await card.getByRole("button", { name: "+ Add a raid to every Wednesday" }).click();
  await card.getByRole("button", { name: "Add Onyxia's Lair, 40 players, to every Wednesday" }).click();
  await expect(card.getByRole("listitem").filter({ hasText: "Onyxia's Lair (40)" })).toBeVisible();
  // Edit gives the weekly raid a title.
  await card.getByRole("button", { name: "Edit Onyxia's Lair (40) on every Wednesday" }).click();
  await card.getByLabel("Title (optional)").fill("Main group");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Main group: Onyxia's Lair")).toBeVisible();
  await shots(page, "weekly");

  // Coming weeks: the dated night, with its range and counts.
  await page.getByRole("tab", { name: "Coming weeks" }).click();
  const night = page.getByRole("article", { name: /^Wednesday/ }).first();
  await expect(night.getByText(/8:00–11:00 PM/)).toBeVisible();
  await expect(night.getByText("40 players")).toBeVisible();

  // Add raid: step 1 starts on Mandatory, so Continue works straight away.
  await page.getByRole("button", { name: "Add raid", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "What kind of raid?" })).toBeVisible();
  await expect(dialog.getByText("Add raid · Step 1 of 2")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /^Mandatory/ })).toBeChecked();
  await dialog.getByRole("radio", { name: /^Off-night/ }).check();
  await shots(page, "add-kind");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Off-night raid details" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Barrow Deeps (10)" }).check();
  // A Thursday, away from the Wednesday raid night.
  const thursday = await dialog.getByLabel("Date").locator("option").filter({ hasText: /^Thursday/ }).first().getAttribute("value");
  await dialog.getByLabel("Date").selectOption(thursday!);
  await dialog.getByLabel(/^Starts/).selectOption({ label: "7:00 PM" });
  await dialog.getByLabel("Length").selectOption({ label: "2 hours" });
  await expect(dialog.getByText(/^Ends at 9:00 PM/)).toBeVisible();
  await shots(page, "add-details");
  await dialog.getByRole("button", { name: "Add off-night raid" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Barrow Deeps \(10\) added on/ })).toBeVisible();
  const offNight = page.getByRole("article", { name: /Off-night raid · opt-in$/ });
  await expect(offNight.getByText(/7:00–9:00 PM/)).toBeVisible();
  await shots(page, "coming");

  // Calendar: a legend, the week's days, and the off-night raid among them.
  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(page.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Off-night raid: opt-in, never counts")).toBeVisible();
  if (test.info().project.name === "phone") {
    await page.getByRole("radio", { name: /^Thursday, .+Barrow Deeps \(10\), Off-night raid · opt-in$/ }).first().check();
    await expect(page.getByText("0 signed up").locator("visible=true").first()).toBeVisible();
  } else {
    await expect(page.getByText("0 signed up").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Add raid on / }).first()).toBeVisible();
  }
  await shots(page, "calendar");
  await page.getByRole("button", { name: "List" }).click();

  // The raid night's page: one list, by role, with a switch on each row.
  await night.getByRole("link", { name: /^Wednesday/ }).click();
  await expect(page.getByText("Night · ", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who's coming" })).toBeVisible();
  await expect(page.getByText("Everyone is in unless they call out.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Raids this night" })).toBeVisible();
  const first = page.getByRole("group", { name: /'s attendance$/ }).first();
  await first.getByRole("radio", { name: "Out" }).click();
  await expect(page.getByText(/ in · 1 called out$/)).toBeVisible();
  // Option B: they stay in their role, dimmed, with the heading's count; Called out lists them
  // with no switches, and a name there goes back to their row.
  await expect(page.locator("section[data-role]").getByText(/ in · 1 out$/)).toHaveCount(1);
  const out = page.getByRole("region", { name: /^Called out/ });
  await expect(out.getByRole("group")).toHaveCount(0);
  await expect(out.getByText("Press In to bring someone back.", { exact: false })).toHaveCount(0);
  await out.getByRole("button").first().click();
  await expect(page.locator("li.ring-2")).toHaveCount(1);
  await expect(page.locator("li.ring-2").getByRole("radio", { name: "Out" })).toBeChecked();
  await shots(page, "night-ring");
  await expect(page.locator("li.ring-2")).toHaveCount(0, { timeout: 4000 });
  if (test.info().project.name === "phone") {
    // A folded role: the first tap unfolds it, then scrolls to the row and focuses its switch (engineer).
    const role = page.locator("section[data-role]").filter({ has: page.getByRole("radio", { name: "Out", checked: true }) });
    await role.getByRole("button", { expanded: true }).click();
    await expect(role.getByRole("radio")).toHaveCount(0);
    await out.getByRole("button").first().click();
    await expect(page.locator("li.ring-2").getByRole("radio", { name: "Out" })).toBeFocused();
    // A second tap on the same name rings it again.
    await expect(page.locator("li.ring-2")).toHaveCount(0, { timeout: 4000 });
    await out.getByRole("button").first().click();
    await expect(page.locator("li.ring-2")).toHaveCount(1);
  }
  // The name filter narrows every list; one that matches nobody says so.
  const find = page.getByRole("searchbox", { name: "Find someone by name" });
  await find.fill("zzzz");
  await expect(page.getByText(/^0 of \d+ match$/)).toBeVisible();
  await expect(page.getByRole("group", { name: /'s attendance$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(find).toHaveValue("");
  await shots(page, "night");

  // Change day or time: this week only, nobody messaged.
  await page.getByRole("button", { name: "Change day or time" }).click();
  const change = page.getByRole("dialog", { name: "Change day or time" });
  await expect(change.getByText("Nothing has changed yet. Pick a new day, time or length.")).toBeVisible();
  await expect(change.getByRole("button", { name: "Save change" })).toHaveAttribute("aria-disabled", "true");
  await change.getByLabel(/^Starts/).selectOption({ label: "9:00 PM" });
  await expect(change.getByText("Call-outs carry over. Raiders who can make the new day can switch to I'm in.")).toBeVisible();
  await expect(change.getByText(/^Becomes .+ · 9:00 PM–12:00 AM/)).toBeVisible();
  await shots(page, "change");
  await change.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Night moved" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /9:00 PM–12:00 AM/ })).toBeVisible();
});

test("a week too busy for the grid shows every week as day tiles", async ({ page, request, baseURL }) => {
  test.skip(test.info().project.name === "phone", "phones always show day tiles");
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
  // Through the page's own fetch, so the session cookie and origin go with it.
  const call = (method: string, path: string, body?: unknown) =>
    page.evaluate(
      async ([m, p, b]) => {
        const res = await fetch(p as string, { method: m as string, headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
        return res.json() as Promise<Record<string, unknown>>;
      },
      [method, path, body] as const,
    );
  const teams = (await call("GET", `/api/guilds/${guildIds.main}/teams`)) as { teams: { id: string; name: string }[] };
  const team = teams.teams.find((t) => t.name === "Main Raid") ?? teams.teams[0]!;
  // Two raid nights fit the grid.
  const add = async (weekday: number) => {
    const { night } = (await call("POST", `/api/teams/${team.id}/nights`, { weekday, hour: 20, minute: 0 })) as { night: { id: string } };
    await call("POST", `/api/nights/${night.id}/raids`, { instance: "BARROW" });
  };
  for (const day of [1, 3]) await add(day);
  await page.reload();
  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(page.locator("[data-calendar]")).toHaveAttribute("data-calendar", "columns");
  // Six raid days in a week can't each have 150 px: every week becomes tiles.
  for (const day of [2, 4, 5, 6]) await add(day);
  await page.reload();
  await expect(page.locator("[data-calendar]")).toHaveAttribute("data-calendar", "tiles");
  const tiles = page.getByRole("group", { name: /, by day$/ });
  expect(await tiles.count()).toBeGreaterThan(1);
  await expect(tiles.first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add raid on / })).toHaveCount(0);
});
