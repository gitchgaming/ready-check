// E6.3: the requests page, at both sizes, against E5's seed (6 waiting).
import { expect, test } from "@playwright/test";
import { backToList, discord, reset, signInAs, openRequest, requestItems, menuLink, tile, openFilters } from "./helpers.js";


test("the menu shows Requests with its count, and opens the queue oldest first", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer");
  await (await menuLink(page, "Requests (6)")).click();
  await expect(page.getByText("6 people are waiting, oldest first.")).toBeVisible();
  await expect(requestItems(page)).toHaveCount(6);
  await expect((await openRequest(page)).getByText(/^asked /)).toBeVisible();
});

test("the owner, who isn't an officer, has no Requests in the menu", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "owner");
  await menuLink(page, "Settings");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: /^Requests/ })).toHaveCount(0);
  await page.goto("/requests");
  await expect(page.getByText("Only officers and guild leaders can decide join requests.")).toBeVisible();
});

test("approve onto Main Raid as a Trial: the line takes focus, and the roster gains a Trial", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = (await openRequest(page));
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  await card.getByRole("group", { name: "Team" }).getByRole("radio", { name: "Main Raid" }).check();
  await expect(card.getByText(/^Joins Main Raid as a Trial, up for review on /)).toBeVisible();
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  const line = page.getByText(new RegExp(`^${name} approved as Trial on Main Raid, review .+\\. We'll let them know\\.$`));
  await expect(line).toBeVisible();
  await expect(line).toBeFocused();
  await expect(page.getByText("5 people are waiting, oldest first.")).toBeVisible();
  // The list's own count follows at once (hidden behind the open request on a phone).
  await expect(page.getByText("Waiting · 5", { exact: true })).toHaveCount(1);
  await expect(line).toBeVisible();
  await (await menuLink(page, "Roster")).click();
  await openFilters(page);
  await expect(tile(page, "Trials")).toHaveAccessibleName("6 Trials");
});

// A Freelancer is in the guild with no team, so there's nothing to pick.
test("approve as Freelancer: no team to pick, and the Roster gains one", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = await openRequest(page);
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  await expect(card.getByRole("group", { name: "Team" })).toHaveCount(0);
  await expect(card.getByText("In the guild, on no team. They can sign up for any raid.")).toBeVisible();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await expect(page.getByText(`${name} approved as Freelancer. We'll let them know.`)).toBeVisible();
  expect(sent[0]).toMatchObject({ type: "FREE_LANCER", teamId: null });
  await (await menuLink(page, "Roster")).click();
  await openFilters(page);
  await expect(tile(page, "Freelancers")).toHaveAccessibleName("8 Freelancers");
});

test("a Trial with no team picked: Approve says why, sends nothing and moves focus to the teams", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = await openRequest(page);
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  const submit = card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / });
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(submit).toHaveAccessibleDescription("Pick a team.");
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  // aria-disabled keeps it focusable and pressable; pressing it sends nothing and moves to the teams.
  await submit.focus();
  await page.keyboard.press("Enter");
  await expect(card.getByRole("group", { name: "Team" }).getByRole("radio", { name: "Alt Raid" })).toBeFocused();
  expect(sent).toEqual([]);
});

test("a Trial's team removed just before Approve, with no live update yet: nothing is sent, the pick resets", async ({ page, request, baseURL }) => {
  // No stream, so only the submit's own check can notice.
  await page.route("**/api/events", (r) => r.abort());
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = await openRequest(page);
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  await card.getByRole("group", { name: "Team" }).getByRole("radio", { name: "Alt Raid" }).check();
  const sent: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/approve")) sent.push(r.postDataJSON());
  });
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(card.getByText("The guild's teams changed, so the pick was reset.")).toBeVisible();
  expect(sent).toEqual([]);
});

// QA: a Trial's picked team removed meanwhile is never swapped for another without saying so.
test("a Trial's picked team removed while the panel is open resets the pick with the notice", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = (await openRequest(page));
  await card.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Trial" }).check();
  const teams = card.getByRole("group", { name: "Team" });
  await teams.getByRole("radio", { name: "Alt Raid" }).check();
  await expect(card.getByText(/^Joins Alt Raid as a Trial, up for review on /)).toBeVisible();
  await discord(request, baseURL!, { op: "removeAltRaid" });
  await expect(card.getByText("The guild's teams changed, so the pick was reset.")).toBeVisible();
  await expect(teams.getByRole("radio", { name: "Alt Raid" })).toHaveCount(0);
});

// UX: the three Place boxes stay on one row on a 360px phone.
test("the Place boxes fit one row at 360px", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = (await openRequest(page));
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
  const card = (await openRequest(page, 1));
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await card.getByRole("button", { name: /^Decline / }).click();
  await card.getByLabel("Reason").fill("Our raid nights don't suit you, sorry");
  await expect(card.getByText(/37 of 200/)).toBeVisible();
  await card.getByRole("radio", { name: "Straight away" }).check();
  await card.getByRole("group", { name: /^Decline / }).getByRole("button", { name: /^Decline / }).click();
  await expect(page.getByText(`${name} declined. They can ask again straight away. We'll let them know.`)).toBeVisible();
  await expect(page.getByText("5 people are waiting, oldest first.")).toBeVisible();
  await expect(await menuLink(page, "Requests (5)")).toBeVisible({ timeout: 4000 });
});

test("radios are drawn at their usual size, and tapping the row's words picks one", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = (await openRequest(page));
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

test("the Place chips show straight away; Decline swaps in its panel, and Esc brings them back", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = (await openRequest(page));
  await expect(card.getByRole("group", { name: /^Approve / })).toBeVisible();
  await expect(card.getByRole("radio", { name: "Trial" })).toBeChecked();
  await card.getByRole("button", { name: /^Decline / }).first().click();
  await expect(card.getByRole("group", { name: /^Approve / })).toHaveCount(0);
  await card.getByLabel("Reason").fill("Typed before an update");
  await page.keyboard.press("Escape");
  await expect(card.getByRole("group", { name: /^Decline / })).toHaveCount(0);
  await expect(card.getByRole("group", { name: /^Approve / })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Decline / })).toBeFocused();
});

test("decided elsewhere: an open panel keeps what's typed and says who; a closed card goes", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const first = (await openRequest(page));
  await first.getByRole("button", { name: /^Decline / }).click();
  await first.getByLabel("Reason").fill("Still here");
  await discord(request, baseURL!, { op: "declineOldest" });
  await expect(page.getByText("5 people are waiting, oldest first.")).toBeVisible({ timeout: 4000 });
  await expect(first.getByLabel("Reason")).toHaveValue("Still here");
  await first.getByRole("group", { name: /^Decline / }).getByRole("button", { name: /^Decline / }).click();
  await expect(first.getByText("Lara Leader already declined them.")).toBeVisible();
  await first.getByRole("button", { name: "Close" }).click();
  await backToList(page);
  await expect(requestItems(page)).toHaveCount(5);

  // With no panel open, the next one decided elsewhere just goes.
  await discord(request, baseURL!, { op: "declineOldest" });
  await backToList(page);
  await expect(requestItems(page)).toHaveCount(4, { timeout: 4000 });
});

test("asked again while a panel is open: submitting says it was replaced, and decides nothing", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const first = (await openRequest(page));
  await first.getByRole("group", { name: "Place" }).getByRole("radio", { name: "Freelancer" }).check();
  await discord(request, baseURL!, { op: "reaskOldest" });
  // The new request goes to the end of the queue; the held card stays open, as it was.
  await first.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  await expect(first.getByText("That request was replaced by a newer one.")).toBeVisible();
  await first.getByRole("button", { name: "Close" }).click();
  // Still waiting, now as their new request.
  await expect(page.getByText("6 people are waiting, oldest first.")).toBeVisible();
  await backToList(page);
  await expect(requestItems(page)).toHaveCount(6);
});

test("request times name the time zone", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  // The world's guild is in America/Chicago.
  await expect((await openRequest(page)).locator("time")).toHaveAttribute("title", /\bC[SD]T$/);
});

test("no officer channel: the line links to Setup; no post, no link", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  await expect(page.getByText(/No officer channel is set/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings", exact: true }).last()).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the post in Discord" })).toHaveCount(0);
});
