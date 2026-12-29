import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, type Command } from "../../src/commands/index.js";
import { RETIRED_VIEW_REPLY, routeInteraction } from "../../src/interactions/router.js";
import { fakeAutocomplete, fakeButton, fakeChatInput, fakeSelect, raider } from "../../../../test/discord.js";
import { onlyReply, world } from "../../../../test/world.js";

afterEach(() => vi.restoreAllMocks());

const ERROR_TEXT = "Something went wrong handling that.";

function throwingCommand(name = "boom"): Command {
  return {
    data: { name, toJSON: () => ({}) },
    execute: async () => {
      throw new Error("kaboom");
    },
    autocomplete: async () => {
      throw new Error("kaboom");
    },
  };
}

const quietErrors = () => vi.spyOn(console, "error").mockImplementation(() => {});

function setup() {
  const w = world({ members: [raider("Alice", [], "u-alice")] });
  return { ...w, base: { guild: w.guild, userId: "u-alice" } };
}

const echo = (name: string): Command => ({
  data: { name, toJSON: () => ({}) },
  execute: async (i) => {
    await i.reply({ content: `ran ${name}`, flags: 64 });
  },
  autocomplete: async (i) => {
    await i.respond([{ name: "choice", value: "1" }]);
  },
});

describe("routeInteraction: commands", () => {
  it("registers /site, /join, /roster, /attendance, /schedule, /timezone, /profile and /howitworks; /raidlead went to the site", () => {
    expect(commands.map((c) => c.data.name)).toEqual(["site", "join", "roster", "attendance", "schedule", "timezone", "profile", "howitworks"]);
  });

  it("sends a slash command and its autocomplete to the command", async () => {
    const { client, guild } = setup();
    const map = new Map([["echo", echo("echo")]]);
    const run = fakeChatInput({ commandName: "echo", guild });
    await routeInteraction(run, client, map);
    expect(onlyReply(run)).toBe("ran echo");

    const ac = fakeAutocomplete({ commandName: "echo", guild, focused: "x" });
    await routeInteraction(ac, client, map);
    expect(ac.responses).toEqual([[{ name: "choice", value: "1" }]]);
  });

  it("ignores unknown commands, and autocomplete for commands without it", async () => {
    const { client, guild } = setup();
    const run = fakeChatInput({ commandName: "callout", guild });
    await routeInteraction(run, client);
    expect(run.replies).toHaveLength(0);

    const executeOnly: Command = { data: { name: "plain", toJSON: () => ({}) }, execute: async () => {} };
    const ac = fakeAutocomplete({ commandName: "plain", guild, focused: "x" });
    await routeInteraction(ac, client, new Map([["plain", executeOnly]]));
    expect(ac.responses).toHaveLength(0);
  });
});

describe("routeInteraction: components from retired views", () => {
  // The old views' customIds, as their posts and open private views still carry them.
  const OLD_BUTTONS = [
    "attendance:btn:team-1:raid-1",
    "attendance:in:team-1:raid-1:t",
    "attendance:undo:team-1:raid-1:out:s",
    "attendance:ros:team-1:raid-1",
    "mynav:later:team-1:0",
    "teamdelete:confirm:team-1",
    "raidlead:cancel:raid-1:1",
    "raidlead:att:raid-1:u-bob:out",
    // /raidlead's own, retired with it: the requests list, its Approve, and an officer's call-out Undo.
    "rc-reqlist:next:00000000-0000-4000-8000-000000000001:0",
    "rc-req:approve:00000000-0000-4000-8000-000000000001:1767000000000:list:0",
    "rc-att:of:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002:out",
    "something:else",
  ];
  const OLD_SELECTS = ["attendance:pub:team-1", "attendance:help:team-1", "attendance:cal:team-1:0"];

  it.each(OLD_BUTTONS)("answers the button %s privately that the view was retired", async (customId) => {
    const { client, base } = setup();
    const click = fakeButton(customId, base);
    await routeInteraction(click, client);
    expect(onlyReply(click)).toBe(RETIRED_VIEW_REPLY);
    expect(click.updates).toHaveLength(0);
  });

  it.each(OLD_SELECTS)("answers the select %s privately that the view was retired", async (customId) => {
    const { client, base } = setup();
    const pick = fakeSelect(customId, ["more"], base);
    await routeInteraction(pick, client);
    expect(onlyReply(pick)).toBe(RETIRED_VIEW_REPLY);
  });

  it("gives the generic error if the retired reply fails, without rejecting", async () => {
    const { client, base } = setup();
    quietErrors();
    const click = fakeButton("attendance:btn:team-1:raid-1", base);
    const reply = vi.spyOn(click, "reply").mockRejectedValueOnce(new Error("Unknown interaction"));
    await expect(routeInteraction(click, client)).resolves.toBeUndefined();
    expect(reply).toHaveBeenLastCalledWith({ content: ERROR_TEXT, flags: 64 });
  });
});

describe("routeInteraction: errors", () => {
  it("replies privately with an error when a command throws", async () => {
    const { client, guild } = setup();
    const errors = quietErrors();
    const run = fakeChatInput({ commandName: "boom", guild });
    await routeInteraction(run, client, new Map([["boom", throwingCommand()]]));
    expect(onlyReply(run)).toBe(ERROR_TEXT);
    expect(errors).toHaveBeenCalledWith("Error handling interaction:", expect.any(Error));
  });

  it("doesn't reply again when the handler already replied or deferred", async () => {
    const { client, guild } = setup();
    quietErrors();
    const repliedFirst: Command = {
      data: { name: "late", toJSON: () => ({}) },
      execute: async (i) => {
        await i.reply({ content: "partial" });
        throw new Error("after reply");
      },
    };
    const replied = fakeChatInput({ commandName: "late", guild });
    const replySpy = vi.spyOn(replied, "reply");
    await routeInteraction(replied, client, new Map([["late", repliedFirst]]));
    expect(replySpy).toHaveBeenCalledTimes(1);
    expect(replied.replies).toEqual([{ content: "partial" }]);

    const deferred = fakeChatInput({ commandName: "boom", guild });
    (deferred as unknown as { deferred: boolean }).deferred = true;
    const deferSpy = vi.spyOn(deferred, "reply");
    await routeInteraction(deferred, client, new Map([["boom", throwingCommand()]]));
    expect(deferSpy).not.toHaveBeenCalled();
  });

  it("swallows errors from autocomplete, which can't be replied to", async () => {
    const { client, guild } = setup();
    const errors = quietErrors();
    const ac = fakeAutocomplete({ commandName: "boom", guild, focused: "x" });
    const replySpy = vi.spyOn(ac as unknown as { reply: () => Promise<void> }, "reply");
    await expect(routeInteraction(ac, client, new Map([["boom", throwingCommand()]]))).resolves.toBeUndefined();
    expect(replySpy).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalled();
  });

  it("doesn't reject when the error reply itself fails", async () => {
    const { client, guild } = setup();
    quietErrors();
    const run = fakeChatInput({ commandName: "boom", guild });
    vi.spyOn(run, "reply").mockRejectedValue(new Error("Unknown interaction"));
    await expect(routeInteraction(run, client, new Map([["boom", throwingCommand()]]))).resolves.toBeUndefined();
  });
});
