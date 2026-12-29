// E6.3: the requests page, at both sizes, against E5's seed (6 waiting).
import { expect, test } from "@playwright/test";
import { discord, reset, signInAs } from "./helpers.js";

const cards = (page: import("@playwright/test").Page) => page.getByRole("article");

test("the menu shows Requests with its count, and opens the queue oldest first", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  const menu = page.getByRole("navigation", { name: "Pages" });
  await menu.getByRole("link", { name: "Requests (6)" }).click();
  await expect(page.getByRole("heading", { name: "6 waiting to join", level: 3 })).toBeVisible();
  await expect(cards(page)).toHaveCount(6);
  await expect(cards(page).first().getByText(/^Asked /)).toBeVisible();
});

test("the owner, who isn't an officer, has no Requests in the menu", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "owner");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: /^Requests/ })).toHaveCount(0);
  await page.goto("/requests");
  await expect(page.getByText("Only officers and guild leaders can decide join requests.")).toBeVisible();
});

test("approve onto Main Raid as a Trial: the line takes focus, and the roster gains a Trial", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  await card.getByRole("radio", { name: "Pick now" }).check();
  await card.getByRole("group", { name: "Teams" }).getByRole("radio", { name: "Main Raid" }).check();
  await expect(card.getByText("Joins Main Raid as a Trial.")).toBeVisible();
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  const line = page.getByText(new RegExp(`^${name} approved as Trial on Main Raid, review .+\\. We'll let them know\\.$`));
  await expect(line).toBeVisible();
  await expect(line).toBeFocused();
  await expect(page.getByRole("heading", { name: "5 waiting to join", level: 3 })).toBeVisible();
  await expect(line).toBeVisible();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Roster" }).click();
  await expect(page.getByRole("heading", { name: "Trials (6)" })).toBeVisible();
});

// Option B: a Freelancer starts with every team selected; unselecting one limits them.
test("approve as Freelancer for any team: every team starts selected, and the folded Freelancers gain one", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  const teams = card.getByRole("group", { name: "Teams" });
  for (const box of await teams.getByRole("checkbox").all()) await expect(box).toBeChecked();
  await expect(card.getByText("Can sign up for any team, including teams added later.")).toBeVisible();
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await expect(page.getByText(new RegExp(`^${name} approved as Freelancer for any team\\. We'll let them know\\.$`))).toBeVisible();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Roster" }).click();
  await expect(page.locator("summary", { hasText: "Freelancers (7)" })).toBeVisible();
});

test("approve as Freelancer for one team, by keyboard: Space unselects, the last one stays", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  const teams = card.getByRole("group", { name: "Teams" });
  const boxes = await teams.getByRole("checkbox").all();
  expect(boxes.length).toBeGreaterThan(1);
  const keep = (await boxes.at(-1)!.evaluate((el) => el.closest("label")!.textContent!.replace("✓", "").trim()))!;
  for (const box of boxes.slice(0, -1)) {
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).not.toBeChecked();
  }
  await expect(card.getByText(`Can sign up for ${keep} only.`)).toBeVisible();
  await expect(card.getByText("At least one team stays selected.")).toBeVisible();
  // The last one stays selected.
  await boxes.at(-1)!.focus();
  await page.keyboard.press("Space");
  await expect(boxes.at(-1)!).toBeChecked();
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await expect(page.getByText(`${name} approved as Freelancer for ${keep} only. We'll let them know.`)).toBeVisible();
});

// Review blocker: a limit must never become "any team" because an unchecked team was removed meanwhile.
test("teams changing while the panel is open reset the picks and send nothing", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  const teams = card.getByRole("group", { name: "Teams" });
  await teams.getByRole("checkbox", { name: "Alt Raid" }).uncheck();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await expect(card.getByText("The guild's teams changed, so the picks were reset.")).toBeVisible();
  await expect(teams.getByRole("checkbox", { name: "Alt Raid" })).toHaveCount(0);
  expect(sent).toEqual([]);
  // Picking again and approving sends what is picked now.
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(page.getByText(new RegExp(`^${name} approved as Freelancer for any team\\. We'll let them know\\.$`))).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ type: "FREE_LANCER", teams: "all" });
});

// QA: a Trial's picked team removed meanwhile must not quietly become Team to be decided.
test("a Trial's picked team removed while the panel is open resets the picks with the notice", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  await card.getByRole("radio", { name: "Pick now" }).check();
  const teams = card.getByRole("group", { name: "Teams" });
  await teams.getByRole("radio", { name: "Alt Raid" }).check();
  await expect(card.getByText("Joins Alt Raid as a Trial.")).toBeVisible();
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await expect(card.getByText("The guild's teams changed, so the picks were reset.")).toBeVisible();
  await expect(teams.getByRole("radio", { name: "Alt Raid" })).toHaveCount(0);
});

// UX: the three Place boxes stay on one row on a 360px phone.
test("the Place boxes fit one row at 360px", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  const place = card.getByRole("group", { name: "Place" });
  for (const which of ["Raider", "Trial", "Freelancer"]) {
    await place.getByRole("radio", { name: which }).check();
    const tops = await place.locator("label").evaluateAll((ls) => ls.map((l) => Math.round(l.getBoundingClientRect().top)));
    expect(new Set(tops).size, `${which} selected: ${tops}`).toBe(1);
  }
});

test("decline with a reason and Straight away; the count drops", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).nth(1);
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await card.getByRole("button", { name: /^Decline / }).click();
  await card.getByLabel("Reason").fill("Our raid nights don't suit you, sorry");
  await expect(card.getByText(/37 of 200/)).toBeVisible();
  await card.getByRole("radio", { name: "Straight away" }).check();
  await card.getByRole("group", { name: /^Decline / }).getByRole("button", { name: /^Decline / }).click();
  await expect(page.getByText(`${name} declined. They can ask again straight away. We'll let them know.`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "5 waiting to join", level: 3 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Requests (5)" })).toBeVisible({ timeout: 4000 });
});

test("radios are drawn at their usual size, and tapping the row's words picks one", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Decline / }).click();
  const radio = card.getByRole("radio", { name: "Straight away" });
  const box = (await radio.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(24);
  expect(box.height).toBeLessThanOrEqual(24);
  const row = (await card.locator("label", { has: page.getByRole("radio", { name: "Straight away" }) }).boundingBox())!;
  expect(row.height).toBeGreaterThanOrEqual(44);
  await card.getByText("Straight away", { exact: true }).click();
  await expect(radio).toBeChecked();
});

test("one panel at a time, Esc closes it and gives focus back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  const approve = card.getByRole("button", { name: /^Approve / }).first();
  await approve.click();
  await expect(card.getByRole("group", { name: /^Approve / })).toBeVisible();
  await card.getByRole("button", { name: /^Decline / }).first().click();
  await expect(card.getByRole("group", { name: /^Approve / })).toHaveCount(0);
  await card.getByLabel("Reason").fill("Typed before an update");
  await page.keyboard.press("Escape");
  await expect(card.getByRole("group", { name: /^Decline / })).toHaveCount(0);
  await expect(card.getByRole("button", { name: /^Decline / })).toBeFocused();
});

test("decided elsewhere: an open panel keeps what's typed and says who; a closed card goes", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const first = cards(page).first();
  await first.getByRole("button", { name: /^Decline / }).click();
  await first.getByLabel("Reason").fill("Still here");
  await discord(request, baseURL!, { op: "declineOldest" });
  await expect(page.getByRole("heading", { name: "5 waiting to join", level: 3 })).toBeVisible({ timeout: 4000 });
  await expect(first.getByLabel("Reason")).toHaveValue("Still here");
  await first.getByRole("group", { name: /^Decline / }).getByRole("button", { name: /^Decline / }).click();
  await expect(first.getByText("Lara Leader already declined them.")).toBeVisible();
  await first.getByRole("button", { name: "Close" }).click();
  await expect(cards(page)).toHaveCount(5);

  // With no panel open, the next one decided elsewhere just goes.
  await discord(request, baseURL!, { op: "declineOldest" });
  await expect(cards(page)).toHaveCount(4, { timeout: 4000 });
});

test("asked again while a panel is open: submitting says it was replaced, and decides nothing", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const first = cards(page).first();
  await first.getByRole("button", { name: /^Approve / }).click();
  await discord(request, baseURL!, { op: "reaskOldest" });
  // The new request goes to the end of the queue; the held card stays first, as it was.
  await expect(cards(page)).toHaveCount(6);
  await first.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(first.getByText("That request was replaced by a newer one.")).toBeVisible();
  await first.getByRole("button", { name: "Close" }).click();
  // Still waiting, now as their new request.
  await expect(page.getByRole("heading", { name: "6 waiting to join", level: 3 })).toBeVisible();
  await expect(cards(page)).toHaveCount(6);
});

test("request times name the time zone", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  // The world's guild is in America/Chicago.
  await expect(cards(page).first().locator("time")).toHaveText(/\bC[SD]T$/);
});

test("with two teams a Trial starts on Decide later, and the line says what that means", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await expect(card.getByRole("group", { name: "Teams" }).getByRole("radio", { name: "Decide later" })).toBeChecked();
  await expect(card.getByRole("group", { name: "Teams" }).getByRole("radio", { name: "Main Raid" })).toHaveCount(0);
  await expect(card.getByText("Welcome in the guild now. The officers pick a team soon.")).toBeVisible();
});

test("no officer channel: the line links to Setup; no post, no link", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  await expect(page.getByText(/No officer channel is set/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Setup", exact: true }).last()).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the post in Discord" })).toHaveCount(0);
});
