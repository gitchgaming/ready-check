import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { resetJoinAttempts } from "@ready-check/core/joins.js";
import type { Guild } from "@ready-check/core/generated/prisma/client.js";
import { commandList } from "../../src/commands/index.js";
import * as join from "../../src/commands/join.js";
import { routeInteraction } from "../../src/interactions/router.js";
import { actingAs, stopActing } from "../../src/lib/actingAs.js";
import { markMembersCached, resetMembersCached } from "../../src/lib/memberDirectory.js";
import { personFor } from "../../src/lib/people.js";
import { MessageFlags } from "discord.js";
import {
  fakeButton,
  fakeChannel,
  fakeChatInput,
  fakeClient,
  fakeGuild,
  fakeMember,
  fakeModalSubmit,
  fakeRole,
  fakeSelect,
  flattenComponents,
  payloadText,
  type FakeChannel,
  type FakeGuild,
} from "../../../../test/discord.js";
import { makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../test/forever.js";

// /ghosts be on staging: an officer who's already in the guild acts as a
// ghost visitor, asks to join through the real /join screens, and is
// themselves again after /ghosts be-me. /ghosts ask fills the queue.

const STAGING = { GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" };
const SERVER = "300000000000000001";
const OFFICER = "310000000000000002";
const MEMBER = "310000000000000003";
const OWNER = "310000000000000009";
const OFFICER_ROLE = fakeRole("Officers", "320000000000000001");

let server: FakeGuild;
let channel: FakeChannel;
let client: ReturnType<typeof fakeClient>;
let guild: Guild;
const staging = new Map(commandList(STAGING).map((c) => [c.data.name, c]));

function withContext<T extends object>(interaction: T, userId: string): T {
  return Object.assign(interaction, { client, channelId: channel.id, member: server.members.cache.get(userId) ?? null });
}
const route = (i: any) => routeInteraction(i, i.client, staging);
const last = (i: { replies: any[]; updates: any[] }) => i.updates.at(-1) ?? i.replies.at(-1);
const parts = (payload: any): any[] =>
  flattenComponents(payload).flatMap((c) => (c.component ? [c, ...parts({ components: [c.component] })] : [c]));
const idOf = (payload: any, prefix: string) =>
  parts(payload).find((c) => typeof c.custom_id === "string" && c.custom_id.startsWith(join.PREFIX + prefix))?.custom_id as string | undefined;
const text = (i: { replies: any[]; updates: any[] }) => {
  const p = last(i);
  return p.content ?? payloadText(p);
};

async function slash(commandName: string, userId: string, subcommand?: string, options: Record<string, unknown> = {}) {
  const i = withContext(fakeChatInput({ commandName, subcommand, guild: server as any, userId, channel: channel as any, options }), userId);
  await route(i);
  return i;
}
const base = (userId: string) => ({ userId, guild: server as any, channel: channel as any });
const press = async (id: string, userId: string) => {
  const i = withContext(fakeButton(id, base(userId)), userId);
  await route(i);
  return i;
};
const choose = async (id: string, value: string, userId: string) => {
  const i = withContext(fakeSelect(id, [value], base(userId)), userId);
  await route(i);
  return i;
};

beforeEach(async () => {
  for (const [k, v] of Object.entries(STAGING)) vi.stubEnv(k, v);
  await resetForever();
  resetJoinAttempts();
  join.resetJoinNotes();
  resetMembersCached();
  stopActing(OFFICER);
  const owner = await makePerson({ discordId: OWNER, displayName: "Owner" });
  guild = await makeGuild({ serverId: SERVER, name: "Forever" });
  await makeGuildRole(guild, owner, { roleId: OFFICER_ROLE.id, level: "OFFICER" });
  await makeGuildMember(guild, await makePerson({ discordId: OFFICER, displayName: "Kael" }));
  await makeGuildMember(guild, await makePerson({ discordId: MEMBER, displayName: "Mem" }));
  server = fakeGuild({
    id: SERVER,
    ownerId: OWNER,
    roles: [OFFICER_ROLE],
    members: [
      fakeMember({ id: OFFICER, name: "Kael", roles: [OFFICER_ROLE] }),
      fakeMember({ id: MEMBER, name: "Mem" }),
      fakeMember({ id: OWNER, name: "Owner" }),
    ],
  });
  channel = fakeChannel();
  client = fakeClient({ guilds: [server as any], channels: [channel] });
  markMembersCached(SERVER);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/ghosts be", () => {
  it("lets an officer who's already in the guild ask to join as a ghost visitor, then be themselves again", async () => {
    expect(text(await slash("join", OFFICER))).toContain("You're already in Forever.");

    const be = await slash("ghosts", OFFICER, "be");
    expect(be.replies[0].content).toContain("new ghost visitor");
    const ghostId = actingAs(OFFICER)!;
    expect(ghostId).toBeDefined();

    // The real /join screens, as the ghost, each saying who they are.
    let view = last(await slash("join", OFFICER));
    expect(payloadText(view)).not.toContain("already in");
    expect(payloadText(view)).toContain("👻 Acting as Ghost visitor · `/ghosts be-me` to be yourself");
    view = last(await choose(idOf(view, "cls")!, String(join.CLASSES.indexOf("ROGUE" as any)), OFFICER));
    view = last(await choose(idOf(view, "main")!, "0", OFFICER));
    const form = (await press(idOf(view, "next")!, OFFICER)).modals[0];
    const formId = (form.toJSON?.() ?? form).custom_id as string;
    const sent = withContext(fakeModalSubmit(formId, { first: "Ghosty", last: "Visitor", note: "" }, base(OFFICER)), OFFICER);
    await route(sent);

    const pending = await prisma.guildMember.findFirstOrThrow({ where: { guildId: guild.id, status: "PENDING" } });
    expect(pending.personId).toBe(ghostId);
    const waiting = text(await slash("join", OFFICER));
    expect(waiting).toContain("waiting for an officer");
    // Named after their character now.
    expect(waiting).toContain("👻 Acting as Ghosty Visitor");

    // An update of their own private reply carries it; /ghosts's replies don't.
    const pendingView = last(await slash("join", OFFICER));
    const withdraw = withContext(fakeButton(idOf(pendingView, "withdraw")!, base(OFFICER)), OFFICER);
    Object.assign(withdraw, { message: { flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 } });
    await route(withdraw);
    expect(payloadText(last(withdraw))).toContain("👻 Acting as Ghosty Visitor");
    expect((await slash("ghosts", OFFICER, "list")).replies[0].content).not.toContain("Acting as");

    // /ghosts still knows who they really are.
    expect((await slash("ghosts", OFFICER, "be-me")).replies[0].content).toBe("You're yourself again.");
    expect(actingAs(OFFICER)).toBeUndefined();
    const back = text(await slash("join", OFFICER));
    expect(back).toContain("You're already in Forever.");
    expect(back).not.toContain("Acting as");
  });

  it("is refused to someone who isn't an officer, who stays themselves", async () => {
    const be = await slash("ghosts", MEMBER, "be");
    expect(be.replies[0].content).toContain("can't do that here");
    expect(actingAs(MEMBER)).toBeUndefined();
  });

  it("never applies outside staging, and a ghost that's gone puts them back", async () => {
    await slash("ghosts", OFFICER, "be");
    const ghostId = actingAs(OFFICER)!;
    const user = { id: OFFICER, username: "kael" };
    expect((await personFor(user)).id).toBe(ghostId);

    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    expect((await personFor(user)).discordId).toBe(OFFICER);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging");

    await prisma.person.update({ where: { id: ghostId }, data: { forgottenAt: new Date() } });
    expect((await personFor(user)).discordId).toBe(OFFICER);
    expect(actingAs(OFFICER)).toBeUndefined();
  });
});

describe("/ghosts ask", () => {
  it("has ghosts ask to join, so the officer has requests waiting", async () => {
    const i = await slash("ghosts", OFFICER, "ask", { count: 3 });
    expect(i.replies[0].content).toBe("👻 3 ghosts asked to join **Forever**. Their requests are waiting for an officer.");
    expect(await prisma.guildMember.count({ where: { guildId: guild.id, status: "PENDING", person: { isTest: true } } })).toBe(3);
  });
});
