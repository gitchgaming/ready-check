import { ButtonStyle, DiscordAPIError, MessageFlags } from "discord.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandList } from "../../src/commands/index.js";
import * as trial from "../../src/commands/trial.js";
import { RETIRED_VIEW_REPLY, routeInteraction } from "../../src/interactions/router.js";
import {
  fakeButton,
  fakeChannel,
  fakeChatInput,
  fakeClient,
  fakeModalSubmit,
  fakeSelect,
  flattenComponents,
  payloadText,
  type FakeChannel,
} from "../../../../test/discord.js";

// /trial: staging's try-out of the phase 1 join screens and the officers'
// post, until E3 builds /join. These check what Discord allows (a form holds
// at most 5 items, labels and titles at most 45 characters, a row at most 5
// buttons), the flow from step 1 to the officers' decision and the DM, and
// that it exists only where ghosts are allowed.

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const RAIDER = "100000000000000001";
const OFFICER = "100000000000000002";

let channel: FakeChannel;
let dms: { to: string; content: string }[];
let dmsClosed: boolean;

function client() {
  const c = fakeClient({ channels: [channel] }) as any;
  c.users = {
    fetch: async (id: string) => ({
      id,
      send: async (payload: { content: string }) => {
        if (dmsClosed) throw new DiscordAPIError({ code: 50007, message: "Cannot send messages to this user" }, 50007, 403, "POST", "/dm", {});
        dms.push({ to: id, content: payload.content });
      },
    }),
  };
  return c;
}

/** Gives a fake interaction the fields trial reads that the harness leaves out. */
function withContext<T extends object>(interaction: T, userId: string, c = client()): T {
  return Object.assign(interaction, {
    client: c,
    channelId: channel.id,
    member: { displayName: userId === OFFICER ? "Kael" : "Ronan", joinedTimestamp: Date.parse("2026-12-01T00:00:00Z"), roles: [] },
  });
}

const route = (interaction: any) => routeInteraction(interaction, interaction.client);

async function start(userId = RAIDER) {
  const i = withContext(fakeChatInput({ commandName: "trial", subcommand: "join", userId, channel: channel as any }), userId);
  await trial.execute(i);
  return i;
}

async function pickMain(spec: string, userId = RAIDER) {
  const i = withContext(fakeSelect(`${trial.PREFIX}main`, [spec], { userId }), userId);
  await route(i);
  return i;
}

async function submitName(values: Record<string, string>, userId = RAIDER) {
  const i = withContext(fakeModalSubmit(`${trial.PREFIX}form`, { first: "", last: "", note: "", ...values }, { userId }), userId);
  await route(i);
  return i;
}

beforeEach(() => {
  process.env.GHOSTS_ENABLED = "1";
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging";
  trial.resetTrial();
  channel = fakeChannel();
  dms = [];
  dmsClosed = false;
});

afterEach(() => {
  delete process.env.GHOSTS_ENABLED;
  delete process.env.RAILWAY_ENVIRONMENT_NAME;
});

describe("where it exists", () => {
  it("is registered only where ghosts are allowed, so never in production", () => {
    expect(commandList(STAGING).map((c) => c.data.name)).toContain("trial");
    expect(commandList({}).map((c) => c.data.name)).not.toContain("trial");
    expect(commandList({ GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "production" }).map((c) => c.data.name)).not.toContain("trial");
  });

  it("answers its buttons with the retired reply where ghosts aren't allowed", async () => {
    delete process.env.GHOSTS_ENABLED;
    const click = withContext(fakeButton(`${trial.PREFIX}next`, { userId: RAIDER }), RAIDER);
    await route(click);
    expect(click.replies[0].content).toBe(RETIRED_VIEW_REPLY);
  });
});

describe("what Discord allows", () => {
  const draft = { ...trial.newDraft("SHAMAN"), main: "Restoration", first: "Ronan", last: "Ashvale", note: "Hi" };
  const request = { id: "r1", userId: RAIDER, draft, joinedAt: null, sentAt: Date.now() };
  const forms = [trial.nameForm(draft), trial.approveForm(request), trial.declineForm(request)].map((f) => f.toJSON() as any);

  it.each(forms.map((f) => [f.custom_id, f]))("form %s has at most 5 items and short labels", (_id, form) => {
    expect(form.components.length).toBeGreaterThanOrEqual(1);
    expect(form.components.length).toBeLessThanOrEqual(5);
    expect(form.title.length).toBeLessThanOrEqual(45);
    for (const c of form.components) {
      if (c.label !== undefined) expect(c.label.length).toBeLessThanOrEqual(45);
      if (c.description !== undefined) expect(c.description.length).toBeLessThanOrEqual(100);
    }
  });

  it("step 1 keeps rows to 5 buttons and custom ids under 100 characters", () => {
    for (const cls of Object.keys(trial.CLASS_LABELS)) {
      const parts = flattenComponents(trial.stepOne(trial.newDraft(cls as any)));
      for (const row of parts.filter((p) => p.type === 1)) expect(row.components.length).toBeLessThanOrEqual(5);
      for (const p of parts) if (p.custom_id) expect(p.custom_id.length).toBeLessThanOrEqual(100);
    }
  });

  it("the name form fills back in what they typed", () => {
    const form = trial.nameForm(draft).toJSON() as any;
    const values = form.components.filter((c: any) => c.component).map((c: any) => c.component.value);
    expect(values).toEqual(["Ronan", "Ashvale", "Hi"]);
  });
});

describe("step 1", () => {
  it("prefills the class from a class role", () => {
    expect(trial.classFromRoles(["Raider", "Shamans"])).toBe("SHAMAN");
    expect(trial.classFromRoles(["Mage", "Priest"])).toBeUndefined();
    expect(trial.classFromRoles(["Raider"])).toBeUndefined();
  });

  it("replies privately, and picking a class resets the specs to that class's", async () => {
    const i = await start();
    expect(i.replies[0].flags & MessageFlags.Ephemeral).toBeTruthy();
    const pick = withContext(fakeButton(`${trial.PREFIX}class:PRIEST`, { userId: RAIDER }), RAIDER);
    await route(pick);
    const text = payloadText(pick.updates[0]);
    const selects = flattenComponents(pick.updates[0]).filter((c) => c.type === 3);
    expect(selects[0].options.map((o: any) => o.value)).toEqual(["Discipline", "Holy", "Shadow"]);
    expect(text).not.toContain("Picked from your");
  });

  it("an off-spec can't be the main spec", async () => {
    await start();
    await route(withContext(fakeSelect(`${trial.PREFIX}off`, ["Arms"], { userId: RAIDER }), RAIDER));
    const off = withContext(fakeSelect(`${trial.PREFIX}main`, ["Fury"], { userId: RAIDER }), RAIDER);
    await route(off);
    const selects = flattenComponents(off.updates[0]).filter((c) => c.type === 3);
    expect(selects[1].options.map((o: any) => o.value)).not.toContain("Fury");
  });

  it("has no main spec until one is picked, and Next stays off until then", async () => {
    const i = await start();
    const parts = flattenComponents(i.replies[0]);
    expect(parts.find((c) => c.custom_id === `${trial.PREFIX}main`).options.some((o: any) => o.default)).toBe(false);
    expect(parts.find((c) => c.custom_id === `${trial.PREFIX}next`).disabled).toBe(true);
    const picked = await pickMain("Arms");
    expect(flattenComponents(picked.updates[0]).find((c) => c.custom_id === `${trial.PREFIX}next`).disabled).toBe(false);
  });

  it("Next opens the name form at once", async () => {
    await start();
    await pickMain("Arms");
    const next = withContext(fakeButton(`${trial.PREFIX}next`, { userId: RAIDER }), RAIDER);
    await route(next);
    expect(next.modals[0].custom_id).toBe(`${trial.PREFIX}form`);
  });
});

describe("the name form", () => {
  it.each([
    [{ first: "Ronan Ash", last: "Vale" }, "First name: one word only"],
    [{ first: "Ronan", last: "Ash1" }, "Last name: letters only"],
    [{ first: "R", last: "Ashvale" }, "First name: 2 to 12 letters"],
  ])("refuses %j with what broke, and Try again", async (values, problem) => {
    await start();
    await pickMain("Arms");
    const i = await submitName(values);
    expect(payloadText(i.updates[0])).toContain(problem);
    expect(flattenComponents(i.updates[0]).some((c) => c.label === "Try again")).toBe(true);
    expect(channel.sent).toHaveLength(0);
  });

  it("says so when the officers' post can't go out, and keeps what they typed", async () => {
    const i = withContext(
      fakeChatInput({ commandName: "trial", subcommand: "join", userId: RAIDER, options: { "officers-channel": "999" } }),
      RAIDER,
    );
    await trial.execute(i);
    await pickMain("Arms");
    const sent = await submitName({ first: "Ronan", last: "Ashvale" });
    expect(payloadText(sent.updates[0])).toContain("couldn't be posted for the officers");
    expect(payloadText((await start()).replies[0])).toContain("step 1 of 2");
  });

  it("answers a trial button it doesn't know", async () => {
    await start();
    const odd = withContext(fakeButton(`${trial.PREFIX}nonsense`, { userId: RAIDER }), RAIDER);
    await route(odd);
    expect(odd.replies).toHaveLength(1);
  });

  it("answers a trial form submitted where ghosts aren't allowed", async () => {
    delete process.env.GHOSTS_ENABLED;
    const late = withContext(fakeModalSubmit(`${trial.PREFIX}form`, { first: "Ronan", last: "Ashvale", note: "" }, { userId: RAIDER }), RAIDER);
    await route(late);
    expect(late.replies[0].content).toBe(RETIRED_VIEW_REPLY);
  });

  it("reports both boxes' problems at once", async () => {
    await start();
    await pickMain("Arms");
    const text = payloadText((await submitName({ first: "R", last: "Ash1" })).updates[0]);
    expect(text).toContain("First name: 2 to 12 letters.");
    expect(text).toContain("Last name: letters only");
  });

  it("sends the request: Request sent privately, and the officers' post in the channel without pinging", async () => {
    await start();
    await pickMain("Arms");
    const i = await submitName({ first: "ronan", last: "ASHVALE", note: "Friend of Kael" });
    expect(payloadText(i.updates[0])).toContain("## Request sent\n");
    expect(payloadText(i.updates[0])).toContain("Ronan Ashvale");
    const post = channel.sent[0]!.payloads[0] as any;
    expect(post.allowedMentions).toEqual({ parse: [] });
    expect(payloadText(post)).toContain(`<@${RAIDER}>`);
    expect(payloadText(post)).toContain("Note: “Friend of Kael”");
    const buttons = flattenComponents(post).filter((c) => c.style !== undefined);
    expect(buttons.map((c) => [c.label, c.style])).toEqual([
      ["Approve", ButtonStyle.Success],
      ["Decline", ButtonStyle.Secondary],
    ]);
  });

  it("while it's pending, /trial join shows the request, and Withdraw closes it and updates the post", async () => {
    await start();
    await pickMain("Arms");
    await submitName({ first: "Ronan", last: "Ashvale" });
    const again = await start();
    const text = payloadText(again.replies[0]);
    expect(text).toContain("## Your request to Test Guild");
    expect(text).toContain("**Pending** · sent <t:");
    const id = flattenComponents(again.replies[0]).find((c) => c.label === "Withdraw request").custom_id.split(":")[2];
    const out = withContext(fakeButton(`${trial.PREFIX}withdraw:${id}`, { userId: RAIDER }), RAIDER);
    await route(out);
    expect(payloadText(out.updates[0])).toContain("Request withdrawn.");
    const post = channel.sent[0]!;
    expect(payloadText(post.payloads.at(-1) as any)).toContain("Withdrawn by them.");
    expect(payloadText((await start()).replies[0])).toContain("step 1 of 2");
  });
});

describe("the officers' post", () => {
  async function requested(commit?: "free") {
    await start();
    if (commit) await route(withContext(fakeButton(`${trial.PREFIX}commit:free`, { userId: RAIDER }), RAIDER));
    await pickMain("Arms");
    await submitName({ first: "Ronan", last: "Ashvale" });
    const post = channel.sent[0]!.payloads[0] as any;
    const approve = flattenComponents(post).find((c) => c.label === "Approve");
    return approve.custom_id.split(":")[2] as string;
  }

  it("Approve preselects Trial for every raid and Freelancer for fill in", async () => {
    for (const [commit, picked] of [[undefined, "TRIAL"], ["free", "FREELANCER"]] as const) {
      trial.resetTrial();
      channel = fakeChannel();
      const id = await requested(commit);
      const press = withContext(fakeButton(`${trial.PREFIX}approve:${id}`, { userId: OFFICER }), OFFICER);
      await route(press);
      const type = press.modals[0].components[0].component.options.find((o: any) => o.default);
      expect(type.value).toBe(picked);
    }
  });

  it("approving edits the post, removes its buttons and DMs them; a second officer hears it's decided", async () => {
    const id = await requested();
    const done = withContext(fakeModalSubmit(`${trial.PREFIX}approved:${id}`, { type: "TRIAL", team: "0" }, { userId: OFFICER }), OFFICER);
    await route(done);
    const text = payloadText(done.updates[0]);
    expect(text).toContain("Approved by Kael · Trial on Main Raid");
    expect(text).toContain("They were sent a DM.");
    expect(flattenComponents(done.updates[0]).some((c) => c.label === "Approve")).toBe(false);
    expect(dms).toEqual([{ to: RAIDER, content: expect.stringContaining("is a Trial on Main Raid") }]);

    const late = withContext(fakeButton(`${trial.PREFIX}approve:${id}`, { userId: OFFICER }), OFFICER);
    await route(late);
    expect(late.replies[0].content).toBe("Already decided by Kael.");
  });

  it("approving with no team says an officer will add them", async () => {
    const id = await requested();
    await route(withContext(fakeModalSubmit(`${trial.PREFIX}approved:${id}`, { type: "TRIAL", team: "none" }, { userId: OFFICER }), OFFICER));
    expect(dms[0]!.content).toBe(`You're approved in ${trial.GUILD_NAME}. An officer will add you to a team.`);
  });

  it("declining sends the reason; with DMs closed the post says so and their next /trial shows it", async () => {
    const id = await requested();
    dmsClosed = true;
    const done = withContext(fakeModalSubmit(`${trial.PREFIX}declined:${id}`, { reason: "Full on healers" }, { userId: OFFICER }), OFFICER);
    await route(done);
    expect(payloadText(done.updates[0])).toContain("Declined by Kael · reason sent");
    expect(payloadText(done.updates[0])).toContain("Their DMs are closed");
    const next = await start();
    const notice = flattenComponents(next.replies[0]).find((c) => typeof c.content === "string").content;
    expect(notice).toContain("We couldn't DM you");
    expect(notice).toContain("From the officers: “Full on healers”");
  });
});
