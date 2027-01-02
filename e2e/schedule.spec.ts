// The Schedule and Night pages: a weekly raid night from the Weekly tab, an
// Optional night from Add raid's two steps, then a night's page with who's
// coming, an officer's In/Out switch and Edit night. Then a lockout under way:
// results, moving a raid, a cancelled night and closing.
import { expect, test } from "@playwright/test";
import { discord, reset, signInAs, signInAsMember } from "./helpers.js";

const shots = (page: import("@playwright/test").Page, name: string) =>
  process.env.SCHEDULE_SHOTS ? page.screenshot({ path: `/tmp/schedule-${name}-${test.info().project.name}.png`, fullPage: true }) : Promise.resolve();

test("an officer adds a raid night and an Optional one, then opens the night", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}&tab=weekly`);
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
  await expect(page.getByText(/^Mandatory nights count for attendance\. Optional ones never do\. Times are .+ \(.+\)\.$/)).toBeVisible();

  // Weekly: a raid night with its length, then a raid on it.
  await page.getByRole("button", { name: "+ Add a raid night" }).click();
  await page.getByLabel("Day").selectOption({ label: "Wednesday" });
  await page.getByLabel(/^Starts at/).selectOption({ label: "8:00 PM" });
  await page.getByLabel("Lasts").selectOption({ label: "3 hours" });
  await page.getByRole("button", { name: "Add a night" }).click();
  const card = page.getByRole("article", { name: "Every Wednesday" });
  await expect(card).toBeVisible();
  await expect(card.getByText(/8:00–11:00 PM/)).toBeVisible();
  await card.getByRole("button", { name: "Add a raid to every Wednesday" }).click();
  await card.getByRole("button", { name: "Add Onyxia's Lair, 40 players, to every Wednesday" }).click();
  await expect(card.getByRole("listitem").filter({ hasText: "Onyxia's Lair (40)" })).toBeVisible();
  // Edit gives the weekly raid a title.
  await card.getByRole("button", { name: "Options for Onyxia's Lair (40) on every Wednesday" }).click();
  await page.getByRole("menuitem", { name: "Edit title" }).click();
  await card.getByLabel("Title (optional)").fill("Main group");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Main group: Onyxia's Lair")).toBeVisible();
  await shots(page, "weekly");

  // Coming weeks: the dated night, with its range and counts.
  await page.getByRole("tab", { name: "Coming weeks" }).click();
  const night = page.getByRole("article", { name: /^Wednesday/ }).first();
  await expect(night.getByText(/8:00–11:00 PM/)).toBeVisible();
  await expect(night.getByText("40 players · 1 boss")).toBeVisible();

  // Add raid: step 1 starts on Mandatory, so Continue works straight away.
  await page.getByRole("button", { name: "Add raid", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "What kind of raid?" })).toBeVisible();
  await expect(dialog.getByText("Add raid · Step 1 of 2")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /^Mandatory/ })).toBeChecked();
  await dialog.getByRole("radio", { name: /^Optional/ }).check();
  await shots(page, "add-kind");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Raid details" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Barrow Deeps (10)" }).check();
  // A Thursday, away from the Wednesday raid night, and never today (the first option), when 7:00 PM may have gone by.
  const thursday = await dialog.getByLabel("Date").locator("option:not(:first-child)").filter({ hasText: /^Thursday/ }).first().getAttribute("value");
  await dialog.getByLabel("Date").selectOption(thursday!);
  await dialog.getByLabel(/^Starts/).selectOption({ label: "7:00 PM" });
  await dialog.getByLabel("Length").selectOption({ label: "2 hours" });
  await expect(dialog.getByText(/^Ends at 9:00 PM/)).toBeVisible();
  await shots(page, "add-details");
  await expect(dialog.getByText(/^Adds an Optional night on Thursday/)).toBeVisible();
  await dialog.getByRole("button", { name: "Add raid" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Barrow Deeps \(10\) added on/ })).toBeVisible();
  const offNight = page.getByRole("article", { name: /Optional$/ });
  await expect(offNight.getByText(/7:00–9:00 PM/)).toBeVisible();
  await shots(page, "coming");

  // Calendar: a legend, the week's days, and the Optional night among them.
  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(page.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Optional: sign up, never counts")).toBeVisible();
  if (test.info().project.name === "phone") {
    await page.getByRole("radio", { name: /^Thursday, .+Barrow Deeps \(10\), Optional$/ }).first().check();
    await expect(page.getByText("0/10").locator("visible=true").first()).toBeVisible();
  } else {
    await expect(page.getByText("0/10").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Add raid on / }).first()).toBeVisible();
  }
  await shots(page, "calendar");
  await page.getByRole("button", { name: "List" }).click();
  // On a phone the lockouts after the next night are folded.
  const show = page.getByRole("button", { name: /^Show Next lockout/ });
  if ((await night.count()) === 0) await show.click();

  // The raid night's page: one list, by role, with a switch on each row.
  await night.getByRole("link", { name: /^Wednesday/ }).click();
  await expect(page.getByText("Mandatory · in ", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who's coming" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Raids this night" })).toBeVisible();
  const first = page.getByRole("group", { name: /'s attendance$/ }).first();
  await first.getByRole("radio", { name: "Out" }).click();
  await expect(page.getByText(/^\d+\/40$/)).toBeVisible();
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

  // Edit night: one form for its day, time, length and kind.
  await page.getByRole("button", { name: "Edit night" }).click();
  const edit = page.getByRole("dialog", { name: "Edit night" });
  await expect(edit.getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
  await edit.getByLabel(/^Starts/).selectOption({ label: "9:00 PM" });
  await edit.getByRole("radio", { name: "Optional" }).check();
  await shots(page, "edit");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: /9:00 PM–12:00 AM/ })).toBeVisible();
  // Out of its raids' sizes, as on the Schedule page (in the tab on a phone).
  if (test.info().project.name === "phone") await expect(page.getByRole("tab", { name: /^Signed up 0\/\d+$/ })).toBeVisible();
  else {
    await expect(page.getByRole("heading", { name: "Who signed up" })).toBeVisible();
    await expect(page.getByText(/^0\/\d+$/)).toBeVisible();
  }
  // An Optional night: Signed up, then Not signed up, each a box; on a phone they're tabs, opening on Not signed up while nobody has.
  const top = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!.y;
  if (test.info().project.name === "phone") await expect(page.getByRole("tab", { name: /^Not signed up/ })).toHaveAttribute("aria-selected", "true");
  else {
    await expect(page.getByRole("region", { name: "Signed up", exact: true })).toContainText("Nobody has signed up yet.");
    expect(await top(page.getByRole("heading", { name: /^Not signed up/ }))).toBeGreaterThan(await top(page.getByRole("heading", { name: "Signed up", exact: true })));
  }
  const names = page.getByRole("region", { name: /^Not signed up/ }).locator("span.truncate[title].font-semibold");
  for (const width of await names.evaluateAll((all) => all.slice(0, 10).map((el) => (el as unknown as { clientWidth: number }).clientWidth))) expect(width).toBeGreaterThan(60);
  await shots(page, "night-optional");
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

test("a lockout under way: results move raids on, and a cancelled night's raids wait for another", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  const phone = test.info().project.name === "phone";
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const lockout = page.getByRole("region", { name: /^This lockout · / });
  const ended = lockout.getByRole("article").filter({ hasText: "Onyxia's Lair" });
  await expect(ended.getByText("Ended")).toBeVisible();
  await expect(ended.getByText("Not filled in", { exact: true })).toHaveCount(3);

  // Results: each pick saves, and what's left goes to the next night.
  await ended.getByRole("link", { name: /^Results for / }).click();
  const results = page.getByRole("region", { name: "Results" });
  const pick = (raid: string, bosses: string) => results.getByRole("combobox", { name: `Bosses down in ${raid}` }).selectOption(bosses);
  await pick("Onyxia's Lair (40)", "1");
  await pick("Hyjal Summit 1 (20)", "13");
  await expect(results.getByText("Cleared")).toHaveCount(2);
  // Picks made while one saves: only the last counts, whatever order the answers come in.
  for (const bosses of ["1", "5", "9", "12"]) await pick("Hyjal Summit 2 (20)", bosses);
  await expect(results.getByRole("combobox", { name: "Bosses down in Hyjal Summit 2 (20)" })).toHaveValue("12");
  await expect(results.getByText(/^Not finished · to /)).toBeVisible();
  await shots(page, "results");
  // Attendance: only the exceptions, each saved as it's tapped.
  await page.getByRole("button", { name: "Take attendance" }).click();
  const attendance = page.getByRole("dialog", { name: "Attendance" });
  await expect(attendance.getByText("0 no-shows")).toBeVisible();
  const person = attendance.getByRole("group", { name: /^Attendance for / }).last();
  await person.getByRole("radio", { name: "Excused" }).click();
  await expect(attendance.getByText(/ is Excused\. They told an officer late, so it counts like a call-out\.$/)).toBeInViewport();
  await expect(attendance.getByText("1 excused")).toHaveCount(1);
  if (process.env.SCHEDULE_SHOTS) await page.screenshot({ path: `/tmp/schedule-attendance-saved-${test.info().project.name}.png` });
  await attendance.getByRole("button", { name: "Undo" }).click();
  await expect(attendance.getByText("0 excused")).toHaveCount(1);
  await attendance.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Take attendance" }).click();
  if (process.env.SCHEDULE_SHOTS) await page.screenshot({ path: `/tmp/schedule-attendance-${test.info().project.name}.png` });
  await attendance.getByRole("button", { name: "Done" }).click();
  await page.getByRole("link", { name: "← Schedule" }).click();

  // The lockout says where it all is.
  const coming = lockout.getByRole("article").filter({ hasText: "Barrow Deeps 1" });
  const moved = coming.getByRole("listitem").filter({ hasText: "Hyjal Summit 2" });
  await expect(moved.getByText(/^Cont'd from \w{3}Continued from \w+ · 12\/13 bosses$/)).toBeVisible();
  await expect(ended.getByText(/^Moved to /)).toBeVisible();
  // The calendar fills the browser and marks the raid on its new day only; switching back moves nothing.
  const add = page.getByRole("button", { name: "Add raid", exact: true });
  const to = page.getByRole("button", { name: "Calendar" });
  const sizes = phone ? [390, 768] : [1280, 1920, 2560];
  const was = page.viewportSize()!;
  for (const width of sizes) {
    await page.setViewportSize({ width, height: 900 });
    const before = [await add.boundingBox(), await to.boundingBox()];
    await shots(page, `list-${width}`);
    await to.click();
    await expect(page.locator("[data-calendar]")).toBeVisible();
    expect([await add.boundingBox(), await to.boundingBox()]).toEqual(before);
    if (width >= 1280) {
      const box = (await page.locator("[data-calendar]").boundingBox())!;
      expect(box.x + box.width).toBeGreaterThan(width - 60);
      const week = page.locator("[data-calendar] > section").first();
      await expect(week.getByText("Cont'd").filter({ visible: true })).toHaveCount(1);
      // From 1920 px every day is as wide as the next, so the weeks line up.
      const days = await page.locator("[data-calendar] ol > li").filter({ visible: true }).evaluateAll((all) => all.map((d) => Math.round(d.getBoundingClientRect().width)));
      if (width >= 1920) expect(Math.max(...days) - Math.min(...days)).toBeLessThanOrEqual(1);
      await expect(week.getByText(" · 12/13 bosses").filter({ visible: true })).toHaveCount(1);
    }
    expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
    await shots(page, `calendar-${width}`);
    await page.getByRole("button", { name: "List" }).click();
  }
  await page.setViewportSize(was);
  if (phone) await lockout.getByText("This lockout's raids").click();
  await expect(lockout.getByText("2/5 cleared")).toBeVisible();
  await shots(page, "lockout");

  // Closing one takes it off the plan until it's reopened.
  await coming.getByRole("button", { name: "Options for Barrow Deeps 2 (10)" }).click();
  await page.getByRole("menuitem", { name: "Close for this lockout" }).click();
  await expect(coming.getByRole("listitem").filter({ hasText: "Barrow Deeps 2" }).getByText("Closed")).toBeVisible();
  await coming.getByRole("button", { name: "Options for Barrow Deeps 2 (10)" }).click();
  await page.getByRole("menuitem", { name: "Reopen" }).click();
  await expect(coming.getByText("Closed")).toHaveCount(0);

  // Cancelling the night leaves its raids waiting; one moves to a new Optional night.
  await coming.getByRole("button", { name: /^Night options for / }).click();
  await page.getByRole("menuitem", { name: "Cancel night" }).click();
  const waiting = lockout.getByRole("article", { name: "No night yet" });
  await expect(waiting.getByRole("listitem")).toHaveCount(3);
  await waiting.getByRole("button", { name: /^Move .+ to another night$/ }).first().click();
  await expect(page.getByRole("menuitem", { name: /Cancelled$/ })).toHaveAttribute("aria-disabled", "true");
  await shots(page, "no-night");
  await page.getByRole("menuitem", { name: /^\+ New night this lockout/ }).click();
  const form = page.getByRole("dialog", { name: "New night" });
  await expect(form.getByRole("radio", { name: "Optional" })).toBeChecked();
  await shots(page, "new-night");
  await form.getByRole("button", { name: "Add night" }).click();
  const optional = lockout.getByRole("article", { name: /Optional$/ });
  await expect(optional.getByText("Hyjal Summit 2")).toBeVisible();
  await expect(optional.getByText("0/20", { exact: true })).toBeVisible();
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
  await shots(page, "optional");
  // One closed while it waits stays there, to reopen.
  await waiting.getByRole("button", { name: /^Options for / }).first().click();
  await page.getByRole("menuitem", { name: "Close for this lockout" }).click();
  await expect(waiting.getByText("Closed", { exact: true })).toBeVisible();
  await expect(waiting.getByText("1 raid", { exact: true })).toBeVisible();
  await shots(page, "no-night-closed");
  await waiting.getByRole("listitem").filter({ hasText: "Closed" }).getByRole("button", { name: /^Options for / }).click();
  await page.getByRole("menuitem", { name: "Reopen" }).click();
  await expect(waiting.getByText("Closed", { exact: true })).toHaveCount(0);
  await lockout.getByRole("button", { name: "Restore" }).click();
  await expect(waiting).toHaveCount(0);

  // A raider on the team sees the results and no controls.
  await page.evaluate((id) => fetch(`/api/guilds/${id}/raider-sign-in`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: true }) }), guildIds.main);
  await page.context().clearCookies();
  await signInAsMember(page, "/schedule");
  await expect(lockout.getByText("12/13 bosses").locator("visible=true").first()).toBeVisible();
  await expect(lockout.getByRole("button", { name: /^(Options for|Move|Night options)/ })).toHaveCount(0);
  await lockout.getByRole("link", { name: /(PM|AM)/ }).first().click();
  await expect(page.getByRole("region", { name: "Results" }).getByRole("combobox")).toHaveCount(0);

  // Their own card names them in full on a coming night, beside In / Out or above it.
  await page.getByRole("link", { name: "← Schedule" }).click();
  await lockout.getByRole("link", { name: /(PM|AM)/ }).last().click();
  const mine = page.getByText(/ · You$/);
  await expect(mine).toBeVisible();
  const fits = () => mine.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (el as unknown as { clientWidth: number }).clientWidth);
  expect(await fits()).toBe(true);
  await shots(page, "raider-night");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 3 }).filter({ hasText: /(PM|AM)/ }).first()).toBeVisible();
  await shots(page, "raider-home");
  await page.goto("/settings");
  await expect(page.getByText("Only officers can change settings.")).toBeVisible();
});

test("an officer opens a raid's result by pressing the raid", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  const phone = test.info().project.name === "phone";
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const lockout = page.getByRole("region", { name: /^This lockout · / });
  const ended = lockout.getByRole("article").filter({ hasText: "Onyxia's Lair" });
  const link = (raid: string) => new RegExp(`^${raid} \\(\\d+\\), .+, change the result for \\w+, `);
  const hyjal = page.getByRole("combobox", { name: "Bosses down in Hyjal Summit 2 (20)" });
  const back = async () => {
    await page.goBack();
    await expect(ended).toBeVisible();
  };

  // The badge is part of the row: pressing it opens the night at that raid, ready to pick.
  const badge = ended.getByRole("listitem").filter({ hasText: "Hyjal Summit 2" }).getByText("Not filled in", { exact: true });
  // Clear of a phone's tab bar; forced, as the link lies over the badge.
  await badge.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
  await badge.click({ force: true });
  await expect(hyjal).toBeFocused();
  await expect(hyjal).toBeInViewport();
  await shots(page, "result-opened");
  await expect(page).not.toHaveURL(/raid=/);
  await hyjal.selectOption("11");
  await expect(page.getByText(/^Not finished · to /)).toBeVisible();

  // Back is the same page; the lockout's own list opens it too, though the raid is on a later night now.
  await back();
  if (phone) await lockout.getByText("This lockout's raids").click();
  const list = phone ? lockout.getByRole("group").first() : lockout.getByRole("region", { name: "This lockout's raids" });
  await shots(page, "result-links");
  await list.getByRole("link", { name: link("Hyjal Summit 2") }).click();
  await expect(hyjal).toBeFocused();
  await expect(hyjal).toHaveValue("11");
  await back();

  // The count always shows, with where the raid stands beside it; closing it keeps the count.
  const row = (raid: string) => list.getByRole("listitem").filter({ hasText: raid });
  const counted = (raid: string, count: string) => expect(row(raid).getByText(count, { exact: true }).filter({ visible: true })).toBeVisible();
  const [done, blank] = phone ? ["11/13 bosses", "–/13 bosses"] : ["11/13", "–/13"];
  if (phone) await lockout.getByText("This lockout's raids").click();
  await counted("Hyjal Summit 2", done);
  if (phone) await expect(row("Hyjal Summit 2").getByText(/^11\/13 bosses · to \w{3}$/)).toBeVisible();
  await expect(row("Hyjal Summit 2").getByText("Open", { exact: true })).toBeVisible();
  await counted("Hyjal Summit 1", blank);
  await expect(row("Hyjal Summit 1").getByText("Not filled in", { exact: true })).toBeVisible();
  await lockout.getByRole("article").getByRole("button", { name: /^Options for Hyjal Summit 2/ }).first().click();
  await page.getByRole("menuitem", { name: "Close for this lockout" }).click();
  await expect(row("Hyjal Summit 2").getByText("Closed", { exact: true })).toBeVisible();
  await expect(page.getByText("Closed Hyjal Summit 2", { exact: true }).first()).toBeVisible();
  await counted("Hyjal Summit 2", done);
  const card = ended.getByRole("listitem").filter({ hasText: "Hyjal Summit 2" });
  await expect(card.getByText("11/13 bosses")).toBeVisible();
  await expect(card.getByText("Closed", { exact: true })).toBeVisible();
  await shots(page, "result-closed");

  // A raid still to come has no result to open.
  await expect(page.getByRole("link", { name: link("Barrow Deeps 1") })).toHaveCount(0);
  await expect(lockout.getByRole("link", { name: link("Hyjal Summit 2") }).filter({ visible: true })).toHaveCount(2);

  // The calendar's box, and Back keeps the calendar.
  await page.getByRole("button", { name: "Calendar" }).click();
  const calendar = page.locator("[data-calendar]");
  if (phone) await calendar.getByRole("radio", { name: /Onyxia's Lair/ }).first().check({ force: true });
  const box = calendar.getByRole("link", { name: link("Onyxia's Lair") }).filter({ visible: true }).first();
  // Its bar is the Night page's: yellow a few short of 40.
  if (!phone) await expect(calendar.locator("progress").filter({ visible: true }).first()).toHaveClass(/facc15/);
  await shots(page, "result-calendar");
  await box.click();
  await expect(page.getByRole("combobox", { name: "Bosses down in Onyxia's Lair (40)" })).toBeFocused();
  await page.goBack();
  await expect(calendar).toBeVisible();

  // Past: its pills, by keyboard.
  await page.getByRole("tab", { name: "Past" }).click();
  const pill = page.getByRole("tabpanel", { name: "Past" }).getByRole("region").nth(1).getByRole("link", { name: link("Hyjal Summit 1") });
  await pill.focus();
  await shots(page, "result-past");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Bosses down in Hyjal Summit 1 (20)" })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Past" })).toHaveAttribute("aria-selected", "true");

  // A cleared raid's pill keeps its count, and says it's cleared to a screen reader.
  await page.getByRole("tabpanel", { name: "Past" }).getByRole("region").nth(1).getByRole("link", { name: link("Onyxia's Lair") }).click();
  await page.getByRole("combobox", { name: "Bosses down in Onyxia's Lair (40)" }).selectOption("1");
  await expect(page.getByRole("region", { name: "Results" }).getByText("Cleared", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("link", { name: /^Onyxia's Lair \(40\), 1\/1 boss, cleared, change the result for / })).toBeVisible();

  // Back keeps the place on the page.
  const lowest = page.getByRole("tabpanel", { name: "Past" }).getByRole("link", { name: link("Barrow Deeps 2") }).last();
  await lowest.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
  const at = await page.evaluate("scrollY");
  expect(at).toBeGreaterThan(0);
  await lowest.click();
  await expect(page.getByRole("combobox", { name: "Bosses down in Barrow Deeps 2 (10)" })).toBeFocused();
  await page.goBack();
  await expect.poll(() => page.evaluate("scrollY")).toBe(at);

  // A raider's raids are only words.
  await page.evaluate((id) => fetch(`/api/guilds/${id}/raider-sign-in`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: true }) }), guildIds.main);
  await page.context().clearCookies();
  await signInAsMember(page, "/schedule");
  await expect(ended.getByText("11/13 bosses")).toBeVisible();
  await expect(page.getByRole("link", { name: /change the result/ })).toHaveCount(0);
});

test("past lockouts, and moving a raid's usual night", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  await page.getByRole("tab", { name: "Past" }).click();
  const lockouts = page.getByRole("tabpanel", { name: "Past" }).getByRole("region");
  await expect(lockouts).toHaveCount(2);
  const [last, first] = [lockouts.nth(0), lockouts.nth(1)];
  await expect(last.getByText("2 nights · 0/5 cleared")).toBeVisible();
  await expect(last.getByRole("article")).toHaveCount(2);
  await expect(first.getByRole("article")).toHaveCount(0);
  await first.getByRole("button", { name: /^Show nights, / }).click();
  await expect(first.getByRole("article")).toHaveCount(2);
  await first.getByRole("button", { name: /^Hide nights, / }).click();

  // Officers can still fill in a result, and Back returns to Past.
  await last.getByRole("link", { name: /^Results for / }).first().click();
  await page.getByRole("combobox", { name: "Bosses down in Hyjal Summit 1 (20)" }).selectOption("13");
  await expect(page.getByRole("region", { name: "Results" }).getByText("Cleared")).toBeVisible();
  await page.getByRole("link", { name: "← Schedule" }).click();
  await expect(last.getByText("2 nights · 1/5 cleared")).toBeVisible();
  await shots(page, "past");

  // Weekly: with two nights a raid moves in one tap, from the next lockout on.
  await page.getByRole("tab", { name: "Weekly" }).click();
  const cards = page.getByRole("tabpanel", { name: "Weekly" }).getByRole("article");
  await expect(cards.nth(1).getByText("Last before reset")).toBeVisible();
  await shots(page, "weekly-two");
  await cards.nth(0).getByRole("button", { name: /^Move to \w{3}: Onyxia's Lair \(40\)$/ }).click();
  await expect(page.getByText(/^On .+days from the next lockout$/)).toBeVisible();
  await expect(cards.nth(1).getByText("Onyxia's Lair")).toBeVisible();
  // With three, Move lists them, the raid's own marked.
  await page.getByRole("button", { name: "+ Add a raid night" }).click();
  await page.getByLabel(/^Starts at/).selectOption({ label: "6:00 PM" });
  await page.getByRole("button", { name: "Add a night", exact: true }).click();
  await expect(cards).toHaveCount(3);
  await expect(page.getByText("No raids yet. Move one here or add one.")).toBeVisible();
  await page.getByRole("button", { name: /^Move Onyxia's Lair \(40\) from every / }).click();
  await expect(page.getByRole("menuitem", { name: /Here now$/ })).toHaveAttribute("aria-disabled", "true");
  await shots(page, "weekly-move");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Coming weeks" }).click();
  await expect(page.getByRole("region", { name: /^This lockout · / }).getByRole("article").filter({ hasText: "Onyxia's Lair" }).getByText("Ended")).toBeVisible();
});
