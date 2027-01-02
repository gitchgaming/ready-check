// Draws one of the bot's messages (as discord.capture.ts saved it) in
// Discord's dark look, for the guide's screenshots: the bot's name and icon,
// its Components V2 container, text with Discord's markdown, timestamps in
// the test world's timezone, application emojis from assets/emojis/, buttons
// and dropdowns. A picture of the real message, not a mock-up of one.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ZONE = "America/Chicago";

export type Captured = { payload: Payload; user?: string; command?: string; ephemeral?: boolean };
type Embed = { color?: number; author?: { name: string }; title?: string; description?: string; fields?: { name: string; value: string; inline?: boolean }[]; footer?: { text: string }; timestamp?: string };
type Payload = { content?: string; components?: Component[]; embeds?: Embed[] };
type Emoji = { name?: string; id?: string };
type Component = {
  type: number;
  content?: string;
  components?: Component[];
  accessory?: Component;
  accent_color?: number;
  divider?: boolean;
  spacing?: number;
  label?: string;
  style?: number;
  emoji?: Emoji;
  url?: string;
  disabled?: boolean;
  placeholder?: string;
  options?: { label: string; default?: boolean; emoji?: Emoji }[];
  media?: { url: string };
};

const dataUri = (path: string, type: string) => `data:${type};base64,${readFileSync(path).toString("base64")}`;
const emojiFile = (name: string) => `${ROOT}assets/emojis/${name}.png`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CHANNELS: Record<string, string> = { "700000000000000704": "raid-schedule", "700000000000000705": "join-here", "700000000000000701": "officers" };

function emojiHtml(emoji: Emoji | undefined, big = false): string {
  if (!emoji?.name) return "";
  if (existsSync(emojiFile(emoji.name))) return `<img class="emoji${big ? " big" : ""}" src="${dataUri(emojiFile(emoji.name), "image/png")}" alt="">`;
  return `<span class="uemoji">${esc(emoji.name)}</span>`;
}

function timestamp(seconds: number, style: string, now: Date): string {
  const when = new Date(seconds * 1000);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...o }).format(when);
  switch (style) {
    case "t":
      return f({ hour: "numeric", minute: "2-digit" });
    case "d":
      return f({ month: "2-digit", day: "2-digit", year: "numeric" });
    case "D":
      return f({ month: "long", day: "numeric", year: "numeric" });
    case "R": {
      const diff = (when.getTime() - now.getTime()) / 1000;
      const rtf = new Intl.RelativeTimeFormat("en", { numeric: "always" });
      const abs = Math.abs(diff);
      if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
      if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
      if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
      return rtf.format(Math.round(diff / (86400 * 30)), "month");
    }
    default:
      return `${f({ weekday: "long", month: "long", day: "numeric", year: "numeric" })} at ${f({ hour: "numeric", minute: "2-digit" })}`;
  }
}

/** One line of Discord markdown, inline marks only. */
function inline(line: string, now: Date, names: Record<string, string>): string {
  const tokens: string[] = [];
  const keep = (html: string) => `\u0000${tokens.push(html) - 1}\u0000`;
  let s = line
    .replace(/<t:(\d+):?([tTdDfFR])?>/g, (_m, secs: string, style = "f") => keep(`<span class="ts">${esc(timestamp(Number(secs), style, now))}</span>`))
    .replace(/<a?:(\w+):(\d+)>/g, (_m, name: string) => keep(emojiHtml({ name })))
    .replace(/<#(\d+)>/g, (_m, id: string) => keep(`<span class="mention">#${esc(CHANNELS[id] ?? "channel")}</span>`))
    .replace(/<@!?(\d+)>/g, (_m, id: string) => keep(`<span class="mention">@${esc(names[id] ?? "someone")}</span>`))
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, (_m, words: string) => keep(`<span class="link">${esc(words.replace(/\\(.)/g, "$1"))}</span>`))
    .replace(/`([^`]+)`/g, (_m, code: string) => keep(`<code>${esc(code)}</code>`));
  s = esc(s.replace(/\\([\\*_`~|[\]()#>-])/g, (_m, c: string) => keep(esc(c))));
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>").replace(/__(.+?)__/g, "<u>$1</u>");
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => tokens[Number(i)]!);
}

function markdown(text: string, now: Date, names: Record<string, string>): string {
  const out: string[] = [];
  let quote: string[] = [];
  const flush = () => {
    if (quote.length) out.push(`<blockquote>${quote.join("<br>")}</blockquote>`);
    quote = [];
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("> ") || line === ">") {
      quote.push(inline(line.slice(2), now, names));
      continue;
    }
    flush();
    if (line.startsWith("-# ")) out.push(`<div class="sub">${inline(line.slice(3), now, names)}</div>`);
    else if (line.startsWith("### ")) out.push(`<div class="h3">${inline(line.slice(4), now, names)}</div>`);
    else if (line.startsWith("## ")) out.push(`<div class="h2">${inline(line.slice(3), now, names)}</div>`);
    else if (line.startsWith("# ")) out.push(`<div class="h1">${inline(line.slice(2), now, names)}</div>`);
    else out.push(`<div class="line">${line ? inline(line, now, names) : "&nbsp;"}</div>`);
  }
  flush();
  return out.join("");
}

const STYLE_CLASS: Record<number, string> = { 1: "primary", 2: "secondary", 3: "success", 4: "danger", 5: "secondary" };
const LINK_ICON = `<svg class="ext" viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M15 2a1 1 0 1 0 0 2h3.6l-7.3 7.3a1 1 0 1 0 1.4 1.4L20 5.4V9a1 1 0 1 0 2 0V3a1 1 0 0 0-1-1h-6Z"/><path fill="currentColor" d="M5 5a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6a1 1 0 1 0-2 0v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h6a1 1 0 1 0 0-2H5Z"/></svg>`;

function button(c: Component): string {
  return `<span class="btn ${STYLE_CLASS[c.style ?? 2]}${c.disabled ? " disabled" : ""}">${emojiHtml(c.emoji)}${c.label ? `<span>${esc(c.label)}</span>` : ""}${c.style === 5 ? LINK_ICON : ""}</span>`;
}

function select(c: Component): string {
  const picked = (c.options ?? []).filter((o) => o.default);
  const words = picked.length ? picked.map((o) => `${emojiHtml(o.emoji)}${esc(o.label)}`).join(", ") : `<span class="placeholder">${esc(c.placeholder ?? "Make a selection")}</span>`;
  return `<div class="select"><span class="sel-text">${words}</span><svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M5.3 9.3a1 1 0 0 1 1.4 0L12 14.6l5.3-5.3a1 1 0 1 1 1.4 1.4l-6 6a1 1 0 0 1-1.4 0l-6-6a1 1 0 0 1 0-1.4Z"/></svg></div>`;
}

function component(c: Component, now: Date, names: Record<string, string>): string {
  switch (c.type) {
    case 1:
      return `<div class="row">${(c.components ?? []).map((x) => (x.type === 3 ? select(x) : button(x))).join("")}</div>`;
    case 2:
      return button(c);
    case 3:
      return select(c);
    case 9:
      return `<div class="section"><div class="section-text">${(c.components ?? []).map((x) => component(x, now, names)).join("")}</div><div class="accessory">${c.accessory ? component(c.accessory, now, names) : ""}</div></div>`;
    case 10:
      return `<div class="text">${markdown(c.content ?? "", now, names)}</div>`;
    case 14:
      return `<div class="sep${c.divider === false ? " blank" : ""}${c.spacing === 2 ? " large" : ""}"></div>`;
    case 17: {
      const colour = c.accent_color === undefined ? "" : ` style="--accent:#${c.accent_color.toString(16).padStart(6, "0")}"`;
      return `<div class="container${c.accent_color === undefined ? "" : " accented"}"${colour}>${(c.components ?? []).map((x) => component(x, now, names)).join("")}</div>`;
    }
    default:
      return "";
  }
}

/** A classic embed (the lineup posts): colour bar, author, title, text, inline fields, footer. */
function embed(e: Embed, now: Date, names: Record<string, string>): string {
  const colour = `#${(e.color ?? 0x1e1f22).toString(16).padStart(6, "0")}`;
  const when = e.timestamp ? ` • ${esc(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(new Date(e.timestamp)))}` : "";
  const fields = (e.fields ?? []).map((f) => `<div class="field${f.inline ? "" : " wide"}"><div class="fname">${inline(f.name, now, names)}</div><div class="fvalue">${markdown(f.value, now, names)}</div></div>`).join("");
  return `<div class="embed" style="border-left-color:${colour}">${e.author ? `<div class="eauthor">${esc(e.author.name)}</div>` : ""}${e.title ? `<div class="etitle">${inline(e.title, now, names)}</div>` : ""}${e.description ? `<div class="edesc">${markdown(e.description, now, names)}</div>` : ""}${fields ? `<div class="fields">${fields}</div>` : ""}${e.footer || when ? `<div class="efoot">${esc(e.footer?.text ?? "")}${when}</div>` : ""}</div>`;
}

/** The whole page: one message, 640 px wide (380 for the phone shot), on Discord's dark chat background. */
export function discordHtml(message: Captured, now: Date, names: Record<string, string> = {}, width = 640): string {
  const font = dataUri(`${ROOT}node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`, "font/woff2");
  const icon = dataUri(`${ROOT}branding/ready-check-icon-1024.png`, "image/png");
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(now);
  const body = [message.payload.content ? `<div class="text">${markdown(message.payload.content, now, names)}</div>` : "", ...(message.payload.embeds ?? []).map((e) => embed(e, now, names)), ...(message.payload.components ?? []).map((c) => component(c, now, names))].join("");
  const used = message.command ? `<div class="reply"><span class="curve"></span><span class="who">${esc(message.user ?? "")}</span> used <span class="cmd">/${esc(message.command)}</span></div>` : "";
  const only = message.ephemeral
    ? `<div class="only"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12 5C5.6 5 2 12 2 12s3.6 7 10 7 10-7 10-7-3.6-7-10-7Zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Z"/></svg>Only you can see this · <span class="link">Dismiss message</span></div>`
    : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family: "Inter"; src: url(${font}) format("woff2"); font-weight: 100 900; }
* { box-sizing: border-box; }
body { margin: 0; background: #313338; font: 15px/1.375 "Inter", sans-serif; color: #dbdee1; -webkit-font-smoothing: antialiased; }
#message { width: ${width}px; padding: 14px 20px 14px 16px; }
.reply { display: flex; align-items: center; gap: 4px; margin: 0 0 4px 20px; font-size: 13px; color: #b5bac1; }
.reply .curve { width: 30px; height: 10px; border: 2px solid #4e5058; border-right: 0; border-bottom: 0; border-top-left-radius: 6px; margin-top: 8px; margin-right: 4px; }
.reply .who { color: #f2f3f5; font-weight: 500; } .reply .cmd { color: #00a8fc; }
.wrap { display: flex; gap: 16px; }
.avatar { width: 40px; height: 40px; border-radius: 50%; flex: none; }
.main { min-width: 0; flex: 1; }
.head { display: flex; align-items: center; gap: 6px; margin-bottom: 2px; }
.name { font-weight: 600; color: #f2f3f5; }
.app { background: #5865f2; color: #fff; font-size: 10px; font-weight: 700; border-radius: 3px; padding: 1px 4px; display: inline-flex; gap: 2px; align-items: center; }
.time { color: #949ba4; font-size: 12px; margin-left: 2px; }
.text { margin: 2px 0; } .line { min-height: 20px; } .sub { font-size: 13px; color: #949ba4; }
.h1 { font-size: 24px; font-weight: 700; margin: 6px 0 2px; color: #f2f3f5; } .h2 { font-size: 20px; font-weight: 700; margin: 6px 0 2px; color: #f2f3f5; } .h3 { font-size: 16px; font-weight: 700; margin: 4px 0 2px; color: #f2f3f5; }
strong { font-weight: 700; color: #f2f3f5; } .sub strong { color: #b5bac1; }
code { background: #2b2d31; border: 1px solid #1e1f22; border-radius: 4px; padding: 0 3px; font-size: 13px; font-family: ui-monospace, monospace; }
blockquote { margin: 2px 0; padding-left: 12px; border-left: 4px solid #4e5058; }
.ts { background: rgba(78,80,88,.48); border-radius: 3px; padding: 0 2px; }
.mention { background: rgba(88,101,242,.3); color: #c9cdfb; border-radius: 3px; padding: 0 2px; font-weight: 500; }
.link { color: #00a8fc; }
.emoji { width: 20px; height: 20px; vertical-align: -5px; object-fit: contain; margin: 0 1px; }
.uemoji { font-family: "Noto Color Emoji", "Apple Color Emoji", sans-serif; }
.container { background: #2b2d31; border: 1px solid #3f4147; border-radius: 8px; padding: 14px 16px; margin: 4px 0; max-width: 600px; }
.container.accented { border-left: 4px solid var(--accent); }
.container > .text:first-child { margin-top: 0; }
.sep { height: 1px; background: #3f4147; margin: 10px 0; } .sep.blank { background: transparent; margin: 4px 0; } .sep.large { margin: 16px 0; }
.row { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 4px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; min-width: 60px; padding: 2px 16px; border-radius: 8px; font-size: 14px; font-weight: 500; color: #fff; white-space: nowrap; }
.btn.primary { background: #5865f2; } .btn.secondary { background: #4e5058; } .btn.success { background: #00863a; } .btn.danger { background: #d22d39; } .btn.disabled { opacity: .5; }
.btn .emoji { margin: 0; } .ext { margin-left: 2px; }
.select { display: flex; align-items: center; justify-content: space-between; width: 100%; max-width: 560px; height: 40px; padding: 0 8px 0 12px; background: #1e1f22; border: 1px solid #1e1f22; border-radius: 8px; color: #dbdee1; }
.placeholder { color: #949ba4; }
.section { display: flex; gap: 16px; align-items: center; margin: 4px 0; } .section-text { flex: 1; min-width: 0; } .accessory { flex: none; }
.embed { background: #2b2d31; border-left: 4px solid; border-radius: 4px; padding: 10px 16px 14px 12px; margin: 4px 0; max-width: 520px; }
.eauthor { font-size: 13px; font-weight: 600; color: #f2f3f5; margin-top: 4px; } .etitle { font-size: 16px; font-weight: 700; color: #f2f3f5; margin-top: 6px; } .edesc { font-size: 14px; margin-top: 6px; }
.fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 12px; margin-top: 8px; } .field.wide { grid-column: 1 / -1; } .fname { font-size: 14px; font-weight: 600; color: #f2f3f5; margin-bottom: 2px; } .fvalue { font-size: 14px; }
.efoot { font-size: 12px; color: #b5bac1; margin-top: 10px; }
.only { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #949ba4; margin-top: 6px; }
</style></head><body><div id="message">${used}<div class="wrap"><img class="avatar" src="${icon}" alt=""><div class="main"><div class="head"><span class="name">Ready Check</span><span class="app">APP</span><span class="time">Today at ${esc(clock)}</span></div>${body}${only}</div></div></div></body></html>`;
}
