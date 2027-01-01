// Who's already saved (owner, 2027-01-01): after a night, a raid that killed a
// boss has Who was in under its result. It starts as the lineup, ticked, with
// the subs unticked; an officer ticks a sub who came in and unticks a no-show,
// and someone saved to another copy of the raid is shown locked.
import { expect, test, type Page } from "@playwright/test";
import { apiGet, discord, reset, signInAs } from "./helpers.js";

const send = (page: Page, path: string, method: string, body: unknown) =>
  page.evaluate(
    async ([p, m, b]) => (await fetch(p!, { method: m!, headers: { "Content-Type": "application/json" }, body: b! })).status,
    [path, method, JSON.stringify(body)] as const,
  );

type SheetBody = { raids: { id: string; instance: string; name: string }[]; people: { key: string; name: string }[]; version: number };

test("an officer checks who was in a raid, with a sub and someone saved elsewhere", async ({ page, request, baseURL }) => {
  const { guildIds } = await reset(request, baseURL!);
  await discord(request, baseURL!, { op: "lockoutUnderWay" });
  await signInAs(page, "officer", `/schedule?guild=${guildIds.main}`);
  const { teams } = (await apiGet(page, `/api/guilds/${guildIds.main}/teams`)).body as { teams: { id: string; name: string }[] };
  const teamId = teams.find((t) => t.name === "Main Raid")!.id;
  const { weeks } = (await apiGet(page, `/api/teams/${teamId}/schedule`)).body as { weeks: { nights: { id: string; started: boolean; raids: unknown[] }[] }[] };
  const night = weeks.flatMap((w) => w.nights).find((n) => n.started && n.raids.length === 3)!.id;
  const sheet = (await apiGet(page, `/api/raid-nights/${night}/lineup`)).body as SheetBody;
  const [h1, h2] = sheet.raids.filter((r) => r.instance === "HYJAL");
  const [a, b, c, d, e] = sheet.people;
  // Hyjal 1: A. Hyjal 2: B and C, with D as a sub. E sat out.
  const spots = [
    { raidId: h1!.id, group: 1, slot: 1, key: a!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 1, slot: 1, key: b!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 1, slot: 2, key: c!.key, spec: "MAIN" },
    { raidId: h2!.id, group: 0, slot: 1, key: d!.key, spec: "MAIN" },
  ];
  expect(await send(page, `/api/raid-nights/${night}/lineup`, "PUT", { version: sheet.version, order: sheet.raids.map((r) => r.id), spots })).toBe(200);

  await page.goto(`/night?id=${night}`);
  const results = page.getByRole("region", { name: "Results" });
  await results.getByRole("combobox", { name: "Bosses down in Hyjal Summit 1 (20)" }).selectOption("13");
  await results.getByRole("combobox", { name: "Bosses down in Hyjal Summit 2 (20)" }).selectOption("13");
  // Onyxia has no kill yet, so it has no Who was in.
  await expect(results.getByRole("button", { name: "Who was in Onyxia's Lair (40)" })).toHaveCount(0);
  await results.getByRole("button", { name: "Who was in Hyjal Summit 2 (20)" }).click();

  const dialog = page.getByRole("dialog", { name: "Who was in" });
  const box = (p: { name: string }) => dialog.getByRole("checkbox", { name: new RegExp(`^${p.name}`) });
  await expect(dialog.getByText("2 ticked · raid of 20")).toBeVisible();
  await expect(box(b!)).toBeChecked();
  await expect(box(c!)).toBeChecked();
  await expect(box(d!)).not.toBeChecked();
  await box(d!).check();
  await box(c!).uncheck();
  await expect(dialog.getByText("2 ticked · raid of 20")).toBeVisible();

  // The rest of the team: A is saved to Hyjal 1, so can't be ticked; E can.
  await dialog.getByRole("button", { name: "+ Add someone from the team" }).click();
  await expect(box(a!)).toBeDisabled();
  await expect(dialog.getByText(/Saved to Hyjal Summit 1/)).toBeVisible();
  await box(e!).check();
  await expect(dialog.getByText("3 ticked · raid of 20")).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);

  // Opened again, it holds what was saved, and can go back to the lineup.
  await results.getByRole("button", { name: "Who was in Hyjal Summit 2 (20)" }).click();
  await expect(box(d!)).toBeChecked();
  await expect(box(c!)).not.toBeChecked();
  await expect(box(e!)).toBeChecked();
  await dialog.getByRole("button", { name: "Back to the lineup" }).click();
  await expect(dialog).toHaveCount(0);
  await results.getByRole("button", { name: "Who was in Hyjal Summit 2 (20)" }).click();
  await expect(dialog.getByText("2 ticked · raid of 20")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Back to the lineup" })).toHaveCount(0);
});
