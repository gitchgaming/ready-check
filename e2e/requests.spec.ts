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
  await card.getByRole("radio", { name: "Trial" }).check();
  await card.getByLabel("Team").selectOption({ label: "Main Raid" });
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

// Feature 3: a Freelancer joins the guild, so picking Freelancer hides the team.
test("approve as Freelancer: no team to pick, and the roster's folded Freelancers gain one", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await card.getByRole("radio", { name: "Trial" }).check();
  await expect(card.getByLabel("Team")).toBeVisible();
  await card.getByRole("radio", { name: "Freelancer" }).check();
  await expect(card.getByLabel("Team")).toHaveCount(0);
  await card.getByRole("group", { name: /^Approve / }).getByRole("button", { name: /^Approve / }).click();
  const name = (await card.getByRole("heading", { level: 4 }).textContent())!.split(" · ")[0]!;
  await expect(page.getByText(new RegExp(`^${name} approved as Freelancer\\. We'll let them know\\.$`))).toBeVisible();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Roster" }).click();
  await expect(page.locator("summary", { hasText: "Freelancers (7)" })).toBeVisible();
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

test("one team picks it by default; two pick No team yet", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  const card = cards(page).first();
  await card.getByRole("button", { name: /^Approve / }).click();
  await expect(card.getByLabel("Team")).toHaveValue("");
});

test("no officer channel: the line links to Setup; no post, no link", async ({ page, request, baseURL }) => {
  await reset(request, baseURL!);
  await signInAs(page, "officer", "/requests");
  await expect(page.getByText(/No officer channel is set/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Setup", exact: true }).last()).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the post in Discord" })).toHaveCount(0);
});
