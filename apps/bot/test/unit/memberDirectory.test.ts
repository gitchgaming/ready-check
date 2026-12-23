import { beforeEach, describe, expect, it } from "vitest";
import { markMembersCached, memberDirectory, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { fakeClient, fakeGuild, fakeMember } from "../../../../test/discord.js";

describe("memberDirectory", () => {
  beforeEach(resetMembersCached);
  const officer = fakeMember({ id: "u-officer", name: "Officer", roles: ["officer"] });
  const raider = fakeMember({ id: "u-raider", name: "Raider" });

  it("answers from the member cache", () => {
    const guild = fakeGuild({ id: "server-1", ownerId: "u-owner", members: [officer, raider] });
    const directory = memberDirectory(fakeClient({ guilds: [guild] }));
    markMembersCached("server-1");
    expect(directory.ready("server-1")).toBe(true);
    expect(directory.isMember("server-1", "u-raider")).toBe(true);
    expect(directory.isMember("server-1", "u-stranger")).toBe(false);
    expect(directory.roles("server-1", "u-officer")).toEqual(["role-officer"]);
    expect(directory.roles("server-1", "u-stranger")).toEqual([]);
    expect(directory.ownerId("server-1")).toBe("u-owner");
  });

  it("is not ready until the startup fetch finishes, or for a server the bot isn't in", () => {
    const guild = fakeGuild({ id: "server-1", members: [raider], memberCount: 2 });
    const directory = memberDirectory(fakeClient({ guilds: [guild] }));
    expect(directory.ready("server-1")).toBe(false);
    markMembersCached("server-1");
    // Ready once fetched, even if Discord's member count never matches the cache.
    expect(directory.ready("server-1")).toBe(true);
    markMembersCached("server-2");
    expect(directory.ready("server-2")).toBe(false);
    expect(directory.isMember("server-2", "u-raider")).toBe(false);
    expect(directory.ownerId("server-2")).toBeUndefined();
  });
});
