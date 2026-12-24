// A small server-sent events client for tests (D6): opens a stream with
// fetch, parses it as it arrives, and lets a test wait for an event, check
// that none came, or abort. Comments (": ping") are kept apart.

export type SseEvent = { event: string; data: string; json?: unknown };

export type OpenStream = {
  res: Response;
  status: number;
  events: SseEvent[];
  comments: string[];
  /** The `retry:` values the server sent. */
  retries: number[];
  /** Everything received, as text. */
  raw: () => string;
  /** Resolves when the server ends the stream (or it's aborted). */
  ended: Promise<void>;
  isEnded: () => boolean;
  /** Waits for the first event (from `from` on) that matches, or throws after `timeoutMs`. */
  next: (match: (e: SseEvent) => boolean, timeoutMs?: number, from?: number) => Promise<SseEvent>;
  /** The events named `name`. */
  named: (name: string) => SseEvent[];
  abort: () => void;
};

export async function openStream(url: string, headers: Record<string, string> = {}): Promise<OpenStream> {
  const controller = new AbortController();
  const res = await fetch(url, { headers: { accept: "text/event-stream", ...headers }, signal: controller.signal });
  const events: SseEvent[] = [];
  const comments: string[] = [];
  const retries: number[] = [];
  let text = "";
  let ended = false;
  const waiters = new Set<() => void>();
  const wake = () => {
    for (const w of [...waiters]) w();
  };

  let buffer = "";
  const parseBlock = (block: string) => {
    let event = "message";
    const data: string[] = [];
    let sawField = false;
    for (const line of block.split(/\r?\n/)) {
      if (line === "") continue;
      if (line.startsWith(":")) {
        comments.push(line.slice(1).trim());
        continue;
      }
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") (event = value), (sawField = true);
      else if (field === "data") data.push(value), (sawField = true);
      else if (field === "retry") retries.push(Number(value));
    }
    if (!sawField) return;
    const joined = data.join("\n");
    let json: unknown;
    try {
      json = joined ? JSON.parse(joined) : undefined;
    } catch {
      json = undefined;
    }
    events.push({ event, data: joined, json });
  };

  const isSse = !!res.body && (res.headers.get("content-type") ?? "").includes("text/event-stream");
  if (!isSse) text = await res.text().catch(() => "");
  const endedPromise = (async () => {
    if (!isSse || !res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        text += chunk;
        buffer += chunk;
        let cut: number;
        while ((cut = buffer.search(/\r?\n\r?\n/)) !== -1) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
          parseBlock(block);
        }
        wake();
      }
    } catch {
      // aborted
    }
  })().finally(() => {
    ended = true;
    wake();
  });

  const next = (match: (e: SseEvent) => boolean, timeoutMs = 2000, from = 0) =>
    new Promise<SseEvent>((resolve, reject) => {
      const check = () => {
        const found = events.slice(from).find(match);
        if (found) return done(() => resolve(found));
        if (ended) return done(() => reject(new Error(`stream ended without the event; got ${JSON.stringify(events)}`)));
      };
      const timer = setTimeout(() => done(() => reject(new Error(`no matching event in ${timeoutMs} ms; got ${JSON.stringify(events)}`))), timeoutMs);
      const done = (then: () => void) => {
        clearTimeout(timer);
        waiters.delete(check);
        then();
      };
      waiters.add(check);
      check();
    });

  return {
    res,
    status: res.status,
    events,
    comments,
    retries,
    raw: () => text,
    ended: endedPromise,
    isEnded: () => ended,
    next,
    named: (name) => events.filter((e) => e.event === name),
    abort: () => controller.abort(),
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
