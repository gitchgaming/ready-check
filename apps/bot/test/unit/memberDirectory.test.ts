import { describe, expect, it } from "vitest";
import { memberDirectory } from "../../src/lib/memberDirectory.js";
import { fakeClient, fakeGuild, fakeMember } from "../../../../test/discord.js";

describe("memberDirectory", () => {
  const officer = fakeMember({ id: "u-officer", name: "Officer", roles: ["officer"] });
  const raider = fakeMember({ id: "u-raider", name: "Raider" });

  it("answers from the member cache", () => {
    const guild = fakeGuild({ id: "server-1", ownerId: "u-owner", members: [officer, raider] });
    const directory = memberDirectory(fakeClient({ guilds: [guild] }));
    expect(directory.ready("server-1")).toBe(true);
    expect(directory.isMember("server-1", "u-raider")).toBe(true);
    expect(directory.isMember("server-1", "u-stranger")).toBe(false);
    expect(directory.roles("server-1", "u-officer")).toEqual(["role-officer"]);
    expect(directory.roles("server-1", "u-stranger")).toEqual([]);
    expect(directory.ownerId("server-1")).toBe("u-owner");
  });

  it("is not ready while the cache is partial, or for a server the bot isn't in", () => {
    const guild = fakeGuild({ id: "server-1", members: [raider], memberCount: 2 });
    const directory = memberDirectory(fakeClient({ guilds: [guild] }));
    expect(directory.ready("server-1")).toBe(false);
    expect(directory.ready("server-2")).toBe(false);
    expect(directory.isMember("server-2", "u-raider")).toBe(false);
    expect(directory.ownerId("server-2")).toBeUndefined();
  });
});
