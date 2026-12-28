import { EventEmitter } from "node:events";
import { GatewayIntentBits } from "discord.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { onChange, type ChangeEvent } from "@ready-check/core/changes.js";
import { BOT_INTENTS } from "../../src/lib/intents.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { SERVER_CHANGE_EVENTS as SERVER_EVENTS, announceServerChanges } from "../../src/lib/serverChanges.js";
import { FakeDirectory } from "../../../../packages/core/test/integration/access/directory.js";

// D6: Discord changes the site shows (who holds a role, role names, who's in
// a server, its name and owner) reach open pages as one kind of event,
// { kind: "server", serverId }, with no member or role id. Only for listed
// servers, only once the server's cache is warm. A server's cache warming
// announces too, so a page opened during a cold start moves on.

const S1 = "111111111111111111";
const S2 = "222222222222222222";

let client: EventEmitter;
let directory: FakeDirectory;
let seen: ChangeEvent[];
let offs: (() => void)[];

beforeEach(() => {
  client = new EventEmitter();
  directory = new FakeDirectory();
  directory.server(S1);
  directory.server(S2);
  seen = [];
  offs = [onChange((e) => seen.push(e))];
});

afterEach(() => {
  for (const off of offs) off();
  resetMembersCached();
});

const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};
function watch(allowedServerIds: readonly string[] = [S1]) {
  offs.push(announceServerChanges(client as never, { allowedServerIds, isWarm: (serverId: string) => directory.ready(serverId) }));
}

const member = (serverId: string, roles: string[], nick: string | null = null, id = "900000000000000001") => ({
  id,
  displayName: nick ?? "Olivia",
  nickname: nick,
  user: { id, bot: false },
  guild: { id: serverId },
  roles: { cache: new Map(roles.map((r) => [r, { id: r }])) },
});
const role = (serverId: string, id = "500000000000000501", name = "Officer") => ({ id, name, guild: { id: serverId } });
const channel = (serverId: string, id = "700000000000000701") => ({ id, name: "officers", guild: { id: serverId } });
const guild = (id: string, ownerId = "900000000000000009", name = "Main") => ({ id, ownerId, name });

const EMITS: [string, (serverId: string) => unknown[]][] = [
  ["guildMemberAdd", (s) => [member(s, [])]],
  ["guildMemberRemove", (s) => [member(s, ["500000000000000501"])]],
  ["guildMemberUpdate (roles)", (s) => [member(s, ["500000000000000501"]), member(s, [])]],
  ["guildMemberUpdate (nickname)", (s) => [member(s, [], "Liv"), member(s, [], "Olivia")]],
  ["roleCreate", (s) => [role(s)]],
  ["roleUpdate", (s) => [role(s, "500000000000000501", "Officer"), role(s, "500000000000000501", "Officers")]],
  ["roleDelete", (s) => [role(s)]],
  ["guildUpdate (name)", (s) => [guild(s, "900000000000000009", "Main"), guild(s, "900000000000000009", "Main Server")]],
  ["guildUpdate (owner)", (s) => [guild(s, "900000000000000009"), guild(s, "900000000000000008")]],
  ["guildDelete", (s) => [guild(s)]],
  ["channelCreate", (s) => [channel(s)]],
  ["channelUpdate", (s) => [channel(s), channel(s)]],
  ["channelDelete", (s) => [channel(s)]],
];
const eventName = (label: string) => label.split(" ")[0]!;

describe("announceServerChanges", () => {
  it.each(EMITS)("announces a server event for %s in a listed, warm server", async (label, args) => {
    watch();
    client.emit(eventName(label), ...args(S1));
    await flush();
    expect(seen).toEqual([{ kind: "server", serverId: S1 }]);
  });

  it.each(EMITS)("announces nothing for %s in an unlisted server", async (label, args) => {
    watch([S1]);
    client.emit(eventName(label), ...args(S2));
    await flush();
    expect(seen).toEqual([]);
  });

  it.each(EMITS.filter(([label]) => label !== "guildDelete"))("announces nothing for %s while the cache is cold", async (label, args) => {
    directory.setReady(S1, false);
    watch();
    client.emit(eventName(label), ...args(S1));
    await flush();
    expect(seen).toEqual([]);
  });

  it("announces nothing for a member update that changes neither roles nor name", async () => {
    watch();
    client.emit("guildMemberUpdate", member(S1, ["500000000000000501"], "Liv"), member(S1, ["500000000000000501"], "Liv"));
    await flush();
    expect(seen).toEqual([]);
  });

  it("never carries a member or role id, or a name", async () => {
    watch();
    for (const [label, args] of EMITS) client.emit(eventName(label), ...args(S1));
    await flush();
    const said = JSON.stringify(seen);
    expect(said).not.toContain("900000000000000001");
    expect(said).not.toContain("500000000000000501");
    expect(said).not.toContain("700000000000000701");
    expect(said).not.toContain("Olivia");
    expect(said).not.toContain("Officer");
    for (const e of seen) expect(Object.keys(e).sort()).toEqual(["kind", "serverId"]);
  });

  it("stops when stopped", async () => {
    watch();
    offs.pop()!();
    client.emit("roleDelete", role(S1));
    await flush();
    expect(seen).toEqual([]);
  });

  it("only listens for events the bot asks Discord for", () => {
    const intentFor: Record<string, GatewayIntentBits> = {
      guildMemberAdd: GatewayIntentBits.GuildMembers,
      guildMemberRemove: GatewayIntentBits.GuildMembers,
      guildMemberUpdate: GatewayIntentBits.GuildMembers,
      roleCreate: GatewayIntentBits.Guilds,
      roleUpdate: GatewayIntentBits.Guilds,
      roleDelete: GatewayIntentBits.Guilds,
      guildUpdate: GatewayIntentBits.Guilds,
      guildDelete: GatewayIntentBits.Guilds,
      channelCreate: GatewayIntentBits.Guilds,
      channelUpdate: GatewayIntentBits.Guilds,
      channelDelete: GatewayIntentBits.Guilds,
    };
    for (const event of SERVER_EVENTS) {
      expect(intentFor[event], event).toBeDefined();
      expect(BOT_INTENTS).toContain(intentFor[event]);
    }
    expect([...SERVER_EVENTS].sort()).toEqual(Object.keys(intentFor).sort());
  });
});

describe("a server's cache warming", () => {
  it("announces a server event, so a page waiting on 'starting' moves on", async () => {
    markMembersCached(S1);
    await flush();
    expect(seen).toContainEqual({ kind: "server", serverId: S1 });
  });
});
