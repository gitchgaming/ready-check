// The guide's Discord screenshots: each message discord.capture.ts saved from
// the bot's own code, drawn in Discord's look (discordLook.ts) and captured.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import { discordHtml, type Captured } from "./discordLook.js";
import { saveShot } from "./save.js";

const saved = JSON.parse(readFileSync(fileURLToPath(new URL("./discord-messages.json", import.meta.url)), "utf8")) as {
  capturedAt: string;
  names: Record<string, string>;
  messages: Record<string, Captured>;
};

for (const [name, message] of Object.entries(saved.messages)) {
  test(name, async ({ page }, info) => {
    const variant = info.project.name as "desktop" | "phone";
    const width = variant === "phone" ? 380 : 640;
    await page.setViewportSize({ width, height: 400 });
    await page.setContent(discordHtml(message, new Date(saved.capturedAt), saved.names, width));
    await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined));
    const png = await page.locator("#message").screenshot({ animations: "disabled" });
    await saveShot(page.context(), png, name, variant);
  });
}
