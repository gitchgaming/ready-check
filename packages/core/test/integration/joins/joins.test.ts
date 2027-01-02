import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { CharacterNameTaken, createCharacter } from "@ready-check/core/characters.js";
import {
  ATTEMPTS_PER_HOUR,
  AlreadyPending,
  GuildGone,
  InvalidJoin,
  NotPending,
  TooManyRequests,
  joinState,
  requestToJoin,
  resetJoinAttempts,
  withdrawRequest,
} from "@ready-check/core/joins.js";
import { cleanReason } from "@ready-check/core/teams.js";
import type { Guild, Person } from "@ready-check/core/generated/prisma/client.js";
import { expectClaimsMatchMemberships, makeGuild, makeGuildMember, makeGuildRole, makePerson, resetForever } from "../../../../../test/forever.js";
import { FakeDirectory } from "../access/directory.js";

// E3: asking to join a guild, and taking it back.

const SERVER = "111111111111111111";
const OTHER_SERVER = "222222222222222222";
const OFFICER_ROLE = "502";

let directory: FakeDirectory;
let guild: Guild;
let officer: Person;
let visitor: Person;
let other: Person;
const as = (person: Person): Actor => ({ kind: "person", person });

async function refusal(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal");
}

const zul = { firstName: "zul", lastName: "KY", wowClass: "ROGUE", main: "Subtlety" };
const ask = (person: Person, over: Record<string, unknown> = {}) =>
  requestToJoin(directory, as(person), { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID", character: zul, ...over });

beforeEach(async () => {
  await resetForever();
  resetJoinAttempts();
  guild = await makeGuild({ serverId: SERVER, name: "Ascend" });
  officer = await makePerson({ discordId: "900000000000000002" });
  visitor = await makePerson({ discordId: "900000000000000005" });
  other = await makePerson({ discordId: "900000000000000006" });
  await makeGuildRole(guild, officer, { roleId: OFFICER_ROLE, level: "OFFICER" });
  await makeGuildMember(guild, officer);
  directory = new FakeDirectory()
    .join(SERVER, officer.discordId, [OFFICER_ROLE])
    .join(SERVER, visitor.discordId)
    .join(SERVER, other.discordId);
});

describe("requestToJoin", () => {
  it("makes a pending row, their first character and its claim, audited without the note", async () => {
    const row = await ask(visitor, { note: "OG Lyra\r\nsecond line", commitment: "WHEN_FREE" });
    expect(row).toMatchObject({ status: "PENDING", commitment: "WHEN_FREE", joinNote: "OG Lyra\nsecond line" });
    const ch = await prisma.character.findFirstOrThrow({ where: { personId: visitor.id } });
    expect(ch).toMatchObject({ firstName: "Zul", lastName: "Ky" });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id, characterId: ch.id } })).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "join.request" } });
    expect(audit.change).toEqual({ after: { status: "PENDING", commitment: "WHEN_FREE", hasNote: true, newCharacter: true } });
    expect(JSON.stringify(audit)).not.toContain("OG Lyra");
    expect(await prisma.auditLog.count({ where: { action: "character.create" } })).toBe(1);
    await expectClaimsMatchMemberships();
  });

  it("brings an existing person's characters, and refuses a new one from them", async () => {
    await createCharacter(directory, as(visitor), { personId: visitor.id, ...zul });
    expect(await refusal(ask(visitor))).toMatchObject({ reason: "character-not-needed" });
    await ask(visitor, { character: undefined });
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id } })).toBe(1);
  });

  it("needs a character from someone with none", async () => {
    expect(await refusal(ask(visitor, { character: undefined }))).toMatchObject({ reason: "character-needed" });
  });

  it("refuses pending people, members, outsiders, a cold cache and the agent", async () => {
    await ask(visitor);
    expect(await refusal(ask(visitor))).toBeInstanceOf(AccessDenied);
    expect(await refusal(ask(officer))).toBeInstanceOf(AccessDenied);
    const outsider = await makePerson({ discordId: "900000000000000007" });
    expect(await refusal(ask(outsider))).toBeInstanceOf(AccessDenied);
    directory.setReady(SERVER, false);
    expect(await refusal(ask(other))).toMatchObject({ rule: "cache-not-ready" });
    directory.setReady(SERVER, true);
    expect(await refusal(requestToJoin(directory, { kind: "agent", officer }, { guildId: guild.id, fromServerId: SERVER, commitment: "EVERY_RAID" }))).toMatchObject({
      rule: "agent-refused",
    });
  });

  it("refuses a forgotten person", async () => {
    await prisma.person.update({ where: { id: other.id }, data: { forgottenAt: new Date() } });
    expect(await refusal(ask(other))).toMatchObject({ rule: "forgotten" });
  });

  it("refuses a guild of another server, and one that's gone", async () => {
    expect(await refusal(ask(visitor, { fromServerId: OTHER_SERVER }))).toMatchObject({ reason: "wrong-server" });
    expect(await refusal(ask(visitor, { guildId: "not-a-uuid" }))).toBeInstanceOf(GuildGone);
  });

  it("refuses bad input, leaving nothing behind", async () => {
    expect(await refusal(ask(visitor, { commitment: "SOMETIMES" }))).toMatchObject({ reason: "commitment" });
    expect(await refusal(ask(visitor, { note: "x".repeat(301) }))).toMatchObject({ reason: "note" });
    expect(await refusal(ask(visitor, { note: "tab\there" }))).toMatchObject({ reason: "note" });
    expect(await refusal(ask(visitor, { note: "evil\u202Eeton" }))).toMatchObject({ reason: "note" });
    expect(await refusal(ask(visitor, { character: { ...zul, lastName: "K1" } }))).toMatchObject({ name: "InvalidCharacterName" });
    expect(await prisma.guildMember.count({ where: { personId: visitor.id } })).toBe(0);
    expect(await prisma.character.count({ where: { personId: visitor.id } })).toBe(0);
  });

  it("refuses a taken name, leaving no row, character or claim", async () => {
    await ask(visitor);
    const err = await refusal(ask(other, { character: { ...zul, firstName: "ZUL" } }));
    expect(err).toBeInstanceOf(CharacterNameTaken);
    expect(await prisma.guildMember.count({ where: { personId: other.id } })).toBe(0);
    expect(await prisma.character.count({ where: { personId: other.id } })).toBe(0);
    await expectClaimsMatchMemberships();
  });

  it("names an existing character when it clashes", async () => {
    await ask(visitor);
    const mine = await createCharacter(directory, as(other), { personId: other.id, ...zul });
    expect(await refusal(ask(other, { character: undefined }))).toMatchObject({ characterId: mine.id });
  });

  it("lets a declined, withdrawn or removed person ask again, resetting the row", async () => {
    await ask(visitor);
    await prisma.guildMember.update({
      where: { guildId_personId: { guildId: guild.id, personId: visitor.id } },
      data: { status: "DECLINED", decidedById: officer.id, decidedAt: new Date(), confirmedAsOfficerAt: new Date() },
    });
    const again = await ask(visitor, { character: undefined, note: "  " });
    expect(again).toMatchObject({ status: "PENDING", decidedById: null, decidedAt: null, joinNote: null });
    expect(again.confirmedAsOfficerAt).not.toBeNull();
    await withdrawRequest(directory, as(visitor), guild.id);
    expect(await ask(visitor, { character: undefined })).toMatchObject({ status: "PENDING" });
    expect(await prisma.guildMember.count({ where: { personId: visitor.id } })).toBe(1);
  });

  it("lets one of two racing requests through", async () => {
    const results = await Promise.allSettled([ask(visitor), ask(visitor, { character: { ...zul, firstName: "Abe" } })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason instanceof AlreadyPending || failed.reason instanceof AccessDenied).toBe(true);
    expect(await prisma.character.count({ where: { personId: visitor.id } })).toBe(1);
  });

  it("gives a name to one of two people racing for it", async () => {
    const results = await Promise.allSettled([ask(visitor), ask(other)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(CharacterNameTaken);
    await expectClaimsMatchMemberships();
  });

  it("allows 5 requests a day per person", async () => {
    await ask(visitor);
    for (let i = 0; i < 4; i++) {
      await withdrawRequest(directory, as(visitor), guild.id);
      await ask(visitor, { character: undefined });
    }
    await withdrawRequest(directory, as(visitor), guild.id);
    expect(await refusal(ask(visitor, { character: undefined }))).toMatchObject({ scope: "person" });
  });

  it("caps pending requests per guild", async () => {
    const people = await Promise.all(
      Array.from({ length: 200 }, (_, i) => makePerson({ discordId: `8000000000000${String(i).padStart(5, "0")}` })),
    );
    await prisma.guildMember.createMany({ data: people.map((p) => ({ guildId: guild.id, personId: p.id, status: "PENDING" as const })) });
    expect(await refusal(ask(visitor))).toMatchObject({ scope: "guild" });
  });

  it("refuses the 21st attempt in an hour before checking the name", async () => {
    await ask(visitor);
    for (let i = 1; i < ATTEMPTS_PER_HOUR; i++) expect(await refusal(ask(other))).toBeInstanceOf(CharacterNameTaken);
    expect(await refusal(ask(other))).toBeInstanceOf(CharacterNameTaken);
    expect(await refusal(ask(other, { character: { ...zul, lastName: "!!" } }))).toMatchObject({ scope: "attempts" });
  });
});

describe("withdrawRequest", () => {
  it("withdraws, frees names, and refuses a second time with no audit row", async () => {
    await ask(visitor);
    await withdrawRequest(directory, as(visitor), guild.id);
    const row = await prisma.guildMember.findFirstOrThrow({ where: { personId: visitor.id } });
    expect(row.status).toBe("WITHDRAWN");
    expect(await prisma.characterNameClaim.count({ where: { guildId: guild.id } })).toBe(0);
    expect(await refusal(withdrawRequest(directory, as(visitor), guild.id))).toBeInstanceOf(NotPending);
    expect(await prisma.auditLog.count({ where: { action: "join.withdraw" } })).toBe(1);
    await expectClaimsMatchMemberships();
  });

  it("works with a cold cache", async () => {
    await ask(visitor);
    directory.setReady(SERVER, false);
    await withdrawRequest(directory, as(visitor), guild.id);
  });
});

describe("joinState", () => {
  it("reads a first-time visitor, a pending person and a member", async () => {
    expect((await joinState(directory, as(visitor), { guildId: guild.id, fromServerId: SERVER })).standing).toBe("VISITOR");
    await ask(visitor);
    const pending = await joinState(directory, as(visitor), { guildId: guild.id, fromServerId: SERVER });
    expect(pending.standing).toBe("PENDING");
    expect(pending.requestedAt).toBeInstanceOf(Date);
    expect((await joinState(directory, as(officer), { guildId: guild.id, fromServerId: SERVER })).standing).toBe("OFFICER");
    expect(await refusal(joinState(directory, as(visitor), { guildId: guild.id, fromServerId: OTHER_SERVER }))).toBeInstanceOf(InvalidJoin);
  });
});

describe("paragraph text", () => {
  it("keeps newlines in a reason too", () => {
    expect(cleanReason("one\r\ntwo")).toBe("one\ntwo");
    expect(() => cleanReason("one\ttwo")).toThrow();
  });
});

it("exports the limit error", () => {
  expect(new TooManyRequests("guild").scope).toBe("guild");
});
