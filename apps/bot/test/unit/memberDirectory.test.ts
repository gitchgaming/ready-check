import { beforeEach, describe, expect, it } from "vitest";
import { PermissionFlagsBits, PermissionsBitField, type Client } from "discord.js";
import { markMembersCached, memberDirectory, resetMembersCached, siteDirectory } from "../../src/lib/memberDirectory.js";
import { fakeClient, fakeGuild, fakeMember, fakeRole } from "../../../../test/discord.js";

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

describe("siteDirectory", () => {
  beforeEach(resetMembersCached);
  const officer = fakeMember({ id: "u-officer", name: "Officer", roles: ["officer"] });
  const withReady = (client: ReturnType<typeof fakeClient>, ready: boolean) =>
    Object.assign(client, { isReady: () => ready }) as typeof client;

  it("names servers and roles from the cache", () => {
    const guild = fakeGuild({ id: "server-1", members: [officer], roles: [fakeRole("Officer")] });
    const directory = siteDirectory(withReady(fakeClient({ guilds: [guild] }), true));
    expect(directory.serverName("server-1")).toBe("Test Guild");
    expect(directory.roleName("server-1", "role-officer")).toBe("Officer");
    expect(directory.roleName("server-1", "role-missing")).toBeUndefined();
    expect(directory.serverName("server-2")).toBeUndefined();
  });

  it("reads a server the bot isn't in as warm and empty once logged in, never as starting", () => {
    const directory = siteDirectory(withReady(fakeClient(), true));
    expect(directory.ready("server-9")).toBe(true);
    expect(directory.isMember("server-9", "u-officer")).toBe(false);
  });

  it("is not ready before login, nor for a server it's in until the fetch finishes", () => {
    const guild = fakeGuild({ id: "server-1", members: [officer] });
    expect(siteDirectory(withReady(fakeClient(), false)).ready("server-9")).toBe(false);
    const directory = siteDirectory(withReady(fakeClient({ guilds: [guild] }), true));
    expect(directory.ready("server-1")).toBe(false);
    markMembersCached("server-1");
    expect(directory.ready("server-1")).toBe(true);
  });
});

// Owner feedback, 2026-12-28: setup's warning when a mapped role can't see the officer channel.
describe("siteDirectory.roleCanView", () => {
  const officers = { id: "role-officer" };
  const raiders = { id: "role-raider" };
  const channel = {
    id: "ch-officers",
    // discord.js works out a role's view from its permissions and the channel's overwrites.
    permissionsFor: (role: { id: string }) => new PermissionsBitField(role === officers ? [PermissionFlagsBits.ViewChannel] : []),
  };
  const client = {
    isReady: () => true,
    guilds: {
      cache: new Map([
        ["server-1", { id: "server-1", channels: { cache: new Map([[channel.id, channel]]) }, roles: { cache: new Map([[officers.id, officers], [raiders.id, raiders]]) } }],
      ]),
    },
  } as unknown as Client;

  it("asks Discord's permissions for the role in that channel", () => {
    const directory = siteDirectory(client);
    expect(directory.roleCanView("server-1", "ch-officers", "role-officer")).toBe(true);
    expect(directory.roleCanView("server-1", "ch-officers", "role-raider")).toBe(false);
  });

  it("says no for a channel, role or server it doesn't know", () => {
    const directory = siteDirectory(client);
    expect(directory.roleCanView("server-1", "ch-gone", "role-officer")).toBe(false);
    expect(directory.roleCanView("server-1", "ch-officers", "role-gone")).toBe(false);
    expect(directory.roleCanView("server-9", "ch-officers", "role-officer")).toBe(false);
  });
});
