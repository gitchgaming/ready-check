// Saves one of the guide's screenshots: Playwright's PNG, turned into WebP by
// a blank page's canvas (no new dependency, and far smaller in the repository),
// into apps/web/client/public/guide/shots/, then rewrites the guide's shots.ts
// from sizes.json so each image has its size before it loads.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BrowserContext } from "@playwright/test";
import { matchingLines, readNames } from "../../tools/name-guard/name-guard.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const SHOT_DIR = `${ROOT}apps/web/client/public/guide/shots/`;
const SIZES = `${ROOT}e2e/guide/sizes.json`;
const MANIFEST = `${ROOT}apps/web/client/src/guide/shots.ts`;
const SCALE = 2;

type Size = { w: number; h: number };
type Entry = Size & { phone?: Size };

function readSizes(): Record<string, Entry> {
  try {
    return JSON.parse(readFileSync(SIZES, "utf8")) as Record<string, Entry>;
  } catch {
    return {};
  }
}

/** `variant` is "desktop" or "phone" for the website's shots, or none for a Discord one. */
export async function saveShot(context: BrowserContext, png: Buffer, name: string, variant?: "desktop" | "phone"): Promise<void> {
  const blank = await context.newPage();
  try {
    // The owner's-name check reads every file as text, so an image's bytes can
    // spell a short name by chance: then it's encoded again a little smaller.
    const guard = readNames();
    let result: { webp: string; w: number; h: number } | undefined;
    for (let quality = 0.85; quality > 0.7; quality -= 0.01) {
      result = await blank.evaluate(
        async ([data, q]) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          canvas.getContext("2d")!.drawImage(image, 0, 0);
          const url = canvas.toDataURL("image/webp", q);
          return { webp: url.slice(url.indexOf(",") + 1), w: image.naturalWidth, h: image.naturalHeight };
        },
        [png.toString("base64"), quality] as const,
      );
      if (!("names" in guard) || matchingLines(Buffer.from(result.webp, "base64").toString("utf8"), guard.names).length === 0) break;
    }
    mkdirSync(SHOT_DIR, { recursive: true });
    writeFileSync(`${SHOT_DIR}${name}${variant ? `-${variant}` : ""}.webp`, Buffer.from(result!.webp, "base64"));
    const size = { w: Math.round(result!.w / SCALE), h: Math.round(result!.h / SCALE) };
    const sizes = readSizes();
    const entry: Entry = sizes[name] ?? { ...size };
    if (variant === "phone") entry.phone = size;
    else Object.assign(entry, size);
    sizes[name] = entry;
    const sorted = Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(SIZES, `${JSON.stringify(sorted, null, 2)}\n`);
    writeFileSync(
      MANIFEST,
      [
        "// Written by `npm run guide:shots` (e2e/guide/): the screenshots the guide has,",
        "// with their sizes in CSS pixels so pages don't jump as they load. A name with",
        "// `phone` has a phone-sized shot too. Don't edit by hand.",
        "",
        `export const SHOTS: Record<string, { w: number; h: number; phone?: { w: number; h: number } }> = ${JSON.stringify(sorted, null, 2)};`,
        "",
      ].join("\n"),
    );
  } finally {
    await blank.close();
  }
}
