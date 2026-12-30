// A wizard step's channel cards on a server with many channels (owner
// feedback, 2026-12-30; UX's pattern): the picks, a few likely ones the bot
// can post in, and a search; a tap never moves a card.
import { describe, expect, it } from "vitest";
import { CHANNELS_ALL, CHANNELS_FOUND, CHANNELS_LIKELY, shownChannels } from "../../client/src/setup/channelList.js";
import type { SetupChannel } from "../../client/src/session.js";

const ch = (name: string, extra: Partial<SetupChannel> = {}): SetupChannel => ({ id: name, name, missing: [], everyoneCanView: true, category: null, ...extra });
const filler = (n: number) => Array.from({ length: n }, (_, i) => ch(`chat-${i + 1}`));
const names = (list: SetupChannel[]) => list.map((c) => c.name);
const base = { query: "", canChange: true };

describe("shownChannels", () => {
  it("puts officers' own channels first for join requests, by permissions not name, and only where the bot can post (owner, 2026-12-30)", () => {
    const small = [ch("general"), ch("raids"), ch("officer-alerts", { everyoneCanView: false, officerOnly: true }), ch("secret", { everyoneCanView: false, officerOnly: true, missing: ["send"] })];
    expect(names(shownChannels(small, "officer", base).channels)).toEqual(["officer-alerts", "general", "raids", "secret"]);
    // The schedule post and the join post keep Discord's order.
    expect(names(shownChannels(small, "join", base).channels)).toEqual(["general", "raids", "officer-alerts", "secret"]);
    const big = [...filler(20), ch("staff-room"), ch("leads", { everyoneCanView: false, officerOnly: true })];
    expect(names(shownChannels(big, "officer", base).channels)).toEqual(["leads", "staff-room"]);
    // The saved pick still comes first.
    expect(names(shownChannels(small, "officer", { ...base, firstId: "raids" }).channels)).toEqual(["raids", "officer-alerts", "general", "secret"]);
  });

  it("shows every channel on a small server, the saved pick first", () => {
    const all = filler(CHANNELS_ALL);
    const shown = shownChannels(all, "officer", { ...base, firstId: "chat-3" });
    expect(shown.searchable).toBe(false);
    expect(names(shown.channels)).toEqual(["chat-3", "chat-1", "chat-2", "chat-4", "chat-5", "chat-6", "chat-7"]);
  });

  it("from 8 on: the saved pick, then likely ones the bot can post in, by kind", () => {
    const all = [...filler(80), ch("officers"), ch("raid-schedule"), ch("raid-signups", { missing: ["send"] }), ch("join-here"), ch("welcome"), ch("old-pick")];
    const schedule = shownChannels(all, "schedule", { ...base, firstId: "old-pick", currentId: "old-pick" });
    expect(names(schedule.channels)).toEqual(["old-pick", "raid-schedule"]);
    expect(schedule.hidden).toBe(all.length - 2);
    expect(names(shownChannels(all, "join", base).channels)).toEqual(["join-here", "welcome"]);
    expect(names(shownChannels(all, "officer", base).channels)).toEqual(["officers"]);
  });

  it("caps the likely ones", () => {
    const all = [...filler(20), ...Array.from({ length: 9 }, (_, i) => ch(`raid-${i}`))];
    expect(shownChannels(all, "schedule", base).channels).toHaveLength(CHANNELS_LIKELY);
  });

  it("keeps a picked card where it was, and keeps a pick from a search after it's cleared", () => {
    const all = [...filler(30), ch("raid-a"), ch("raid-b")];
    expect(names(shownChannels(all, "schedule", { ...base, currentId: "raid-b" }).channels)).toEqual(["raid-a", "raid-b"]);
    expect(names(shownChannels(all, "schedule", { ...base, currentId: "chat-9" }).channels)).toEqual(["chat-9", "raid-a", "raid-b"]);
  });

  it("searches names, with or without #, and caps the results", () => {
    const all = filler(60);
    const found = shownChannels(all, "officer", { ...base, query: " #CHAT-1" });
    expect(found.channels).toHaveLength(Math.min(CHANNELS_FOUND, 11));
    expect(found.channels.every((c) => c.name!.startsWith("chat-1"))).toBe(true);
    expect(shownChannels(all, "officer", { ...base, query: "chat" }).hidden).toBe(60 - CHANNELS_FOUND);
    expect(shownChannels(all, "officer", { ...base, query: "zzz" }).channels).toEqual([]);
  });

  it("shows only the picks, with no search, to someone who can't change them", () => {
    const all = [...filler(30), ch("officers")];
    expect(shownChannels(all, "officer", { query: "", canChange: false, firstId: "chat-2", currentId: "chat-2" })).toMatchObject({ searchable: false, channels: [{ name: "chat-2" }] });
  });
});
