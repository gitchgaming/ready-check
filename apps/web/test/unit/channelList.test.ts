// A wizard step's channel dropdown (owner feedback, 2026-12-30; UX's
// design): channels grouped by who can see them, from Discord's
// permissions, never the name; join requests start with officers' own
// channels, the posts with everyone's; the bot's no-go channels last.
import { describe, expect, it } from "vitest";
import { groupedChannels } from "../../client/src/setup/channelList.js";
import type { SetupChannel } from "../../client/src/session.js";

const ch = (name: string, extra: Partial<SetupChannel> = {}): SetupChannel => ({ id: name, name, missing: [], everyoneCanView: true, category: null, ...extra });
const all = [
  ch("general"),
  ch("officer-chat", { everyoneCanView: false, officerOnly: true }),
  ch("raids"),
  ch("secret", { everyoneCanView: false, officerOnly: true, missing: ["send"] }),
  ch("admins", { everyoneCanView: false }),
  ch("alerts", { everyoneCanView: false, officerOnly: true }),
  { ...ch("gone"), name: null },
];
const shown = (kind: Parameters<typeof groupedChannels>[1]) => groupedChannels(all, kind).map((g) => `${g.group}:${g.channel.name}`);

describe("groupedChannels", () => {
  it("starts join requests with the channels only officers can see, in Discord's order", () => {
    expect(shown("officer")).toEqual(["officers:officer-chat", "officers:alerts", "hidden:admins", "everyone:general", "everyone:raids", "cantPost:secret"]);
  });

  it("starts the posts with the channels everyone can see", () => {
    for (const kind of ["schedule", "join"] as const)
      expect(shown(kind)).toEqual(["everyone:general", "everyone:raids", "hidden:admins", "officers:officer-chat", "officers:alerts", "cantPost:secret"]);
  });

  it("goes by permissions, never the name, and leaves out a channel that's gone", () => {
    expect(groupedChannels([ch("officers"), { ...ch("x"), name: null }], "officer").map((g) => g.group)).toEqual(["everyone"]);
  });
});
