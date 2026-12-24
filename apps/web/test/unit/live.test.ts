import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectLive as startLive } from "../../client/src/live.js";

// D6's page side: live.ts opens one EventSource on /api/events and passes
// what changed to the page (which invalidates its queries). A change names
// guilds; all:true passes on as all; ready and a reconnect refetch
// everything (not counted as others' changes); any closed reason closes the source
// itself (so replaced tabs never fight); it reconnects on its own after a
// random 0 to 5 s, except after signed_out, not_allowed or replaced.

type Listener = (e: { data?: string }) => void;

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = 0;
  closed = false;
  onopen: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessage: ((e: unknown) => void) | null = null;
  private listeners = new Map<string, Set<Listener>>();
  constructor(
    readonly url: string,
    readonly init?: { withCredentials?: boolean },
  ) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  // Test helpers.
  fire(type: string, data?: unknown) {
    const event = data === undefined ? {} : { data: typeof data === "string" ? data : JSON.stringify(data) };
    if (type === "open") {
      this.readyState = 1;
      this.onopen?.(event);
    }
    if (type === "error") this.onerror?.(event);
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  drop() {
    this.readyState = 2;
    this.fire("error");
  }
}

type Change = { guildIds: string[] } | { all: true };
let invalidated: { change: Change; fromOthers: boolean }[];
let closedWith: string[];
let live: { stop: () => void };
const current = () => FakeEventSource.instances.at(-1)!;

function begin(random = () => 0.5) {
  live = startLive({
    EventSource: FakeEventSource as never,
    invalidate: (change: Change, fromOthers: boolean) => invalidated.push({ change, fromOthers }),
    onClosed: (reason) => closedWith.push(reason),
    random,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.instances = [];
  invalidated = [];
  closedWith = [];
});

afterEach(() => {
  live?.stop();
  vi.useRealTimers();
});

const refetchedAll = () => invalidated.some((i) => "all" in i.change && i.change.all === true && !i.fromOthers);

describe("startLive", () => {
  it("opens one EventSource on /api/events", () => {
    begin();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(current().url).toBe("/api/events");
  });

  it("refetches everything on ready", () => {
    begin();
    current().fire("open");
    current().fire("ready", "");
    expect(refetchedAll()).toBe(true);
  });

  it("passes on a change's guilds, as others' change", () => {
    begin();
    current().fire("open");
    current().fire("ready", "");
    invalidated.length = 0;
    current().fire("change", { guildIds: ["g1", "g2"] });
    expect(invalidated).toEqual([{ change: { guildIds: ["g1", "g2"] }, fromOthers: true }]);
  });

  it("passes on all:true", () => {
    begin();
    current().fire("open");
    current().fire("ready", "");
    invalidated.length = 0;
    current().fire("change", { all: true });
    expect(invalidated).toEqual([{ change: { all: true }, fromOthers: true }]);
  });

  it("ignores a message it can't read, without throwing", () => {
    begin();
    current().fire("open");
    current().fire("ready", "");
    invalidated.length = 0;
    expect(() => current().fire("change", "{not json")).not.toThrow();
    expect(() => current().fire("change", { guildIds: "g1" })).not.toThrow();
    expect(invalidated).toEqual([]);
  });

  it.each(["signed_out", "not_allowed", "replaced"])("on closed %s, closes the source itself and never reopens", (reason) => {
    begin();
    current().fire("open");
    current().fire("closed", { reason });
    expect(current().closed).toBe(true);
    if (reason !== "replaced") expect(closedWith).toEqual([reason]);
    current().drop(); // the browser would now try to reconnect
    vi.advanceTimersByTime(120_000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it("on closed restarting, reconnects after the random delay", () => {
    begin(() => 0.4);
    current().fire("open");
    current().fire("closed", { reason: "restarting" });
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
    vi.advanceTimersByTime(1999);
    expect(FakeEventSource.instances).toHaveLength(1);
    vi.advanceTimersByTime(2);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("after the stream drops, reconnects within 5 seconds and refetches everything once it's back", () => {
    begin(() => 0.999);
    current().fire("open");
    invalidated.length = 0;
    current().drop();
    vi.advanceTimersByTime(5000);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
    current().fire("open");
    current().fire("ready", "");
    expect(refetchedAll()).toBe(true);
  });

  it("after each drop of a working stream, reconnects within 5 seconds", () => {
    const delays = [0, 0.25, 0.999];
    let i = 0;
    begin(() => delays[i++ % delays.length]!);
    for (let n = 1; n <= 3; n++) {
      current().fire("open");
      current().fire("ready", "");
      current().drop();
      vi.advanceTimersByTime(5000);
      expect(FakeEventSource.instances).toHaveLength(n + 1);
    }
  });

  it("backs off, at most a minute plus jitter, while reconnects keep failing", () => {
    begin(() => 0.999);
    for (let n = 1; n <= 6; n++) {
      current().drop();
      vi.advanceTimersByTime(65_000);
      expect(FakeEventSource.instances).toHaveLength(n + 1);
    }
  });

  it("keeps a single source: a second drop while waiting doesn't open two", () => {
    begin(() => 0.5);
    current().drop();
    current().fire("error");
    vi.advanceTimersByTime(10_000);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("stop() closes the source and cancels any reconnect", () => {
    begin(() => 0.5);
    current().drop();
    live.stop();
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
  });
});
