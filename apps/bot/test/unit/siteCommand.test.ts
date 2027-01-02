import { MessageFlags } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commandList } from "../../src/commands/index.js";
import * as site from "../../src/commands/site.js";
import { fakeChatInput, fakeClient, fakeGuild } from "../../../../test/discord.js";

// D5: /site replies privately with a link to the website's front page, which
// checks access itself. Without SITE_URL it says the website isn't set up.

afterEach(() => {
  vi.unstubAllEnvs();
});

async function run(siteUrl: string | undefined) {
  if (siteUrl === undefined) vi.stubEnv("SITE_URL", "");
  else vi.stubEnv("SITE_URL", siteUrl);
  const interaction = fakeChatInput({ commandName: "site", guild: fakeGuild({ id: "111111111111111111" }) });
  await site.execute(interaction, fakeClient());
  expect(interaction.replies).toHaveLength(1);
  return interaction.replies[0] as { content?: string; flags?: number; ephemeral?: boolean; allowedMentions?: unknown };
}

const isPrivate = (reply: { flags?: number; ephemeral?: boolean }) =>
  reply.ephemeral === true || ((reply.flags ?? 0) & MessageFlags.Ephemeral) !== 0;

describe("the wording", () => {
  it("is product's", () => {
    expect(site.SITE_TEXT.what).toBe("Ready Check's website has the full schedule, every lineup and the roster. Officers manage the guild there.");
    expect(site.SITE_UNAVAILABLE).toBe("The website isn't set up here yet.");
  });
});

describe("/site", () => {
  it("is registered everywhere, not only on staging, with no options", () => {
    expect(commandList({}).map((c) => c.data.name)).toContain("site");
    const json = site.data.toJSON() as { name: string; options?: unknown[] };
    expect(json.name).toBe("site");
    expect(json.options ?? []).toEqual([]);
  });

  it("replies privately with the front page's link, pinging nobody", async () => {
    const reply = await run("https://ready.example");
    expect(isPrivate(reply)).toBe(true);
    expect(reply.allowedMentions).toEqual({ parse: [] });
    const json = JSON.stringify((reply as { components?: { toJSON(): unknown }[] }).components?.map((c) => c.toJSON()));
    expect(json).toContain('"url":"https://ready.example/"');
    expect(json).toContain(site.SITE_TEXT.open);
  });

  it.each([
    ["unset", undefined],
    ["blank", "   "],
    ["not a URL", "ready check"],
    ["not https", "javascript:alert(1)"],
    ["more than an origin", "https://ready.example/some/path?x=1"],
  ])("says the website isn't set up, without throwing, when SITE_URL is %s", async (_what, value) => {
    const reply = await run(value);
    expect(reply.content).toBe(site.SITE_UNAVAILABLE);
    expect(isPrivate(reply)).toBe(true);
    expect(reply.allowedMentions).toEqual({ parse: [] });
  });

  it("works in a DM too, since the page checks access itself", async () => {
    vi.stubEnv("SITE_URL", "https://ready.example");
    const interaction = fakeChatInput({ commandName: "site", guild: null });
    await site.execute(interaction, fakeClient());
    expect(JSON.stringify((interaction.replies[0] as { components: { toJSON(): unknown }[] }).components.map((c) => c.toJSON()))).toContain("https://ready.example");
  });
});
