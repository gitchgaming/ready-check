import { fileURLToPath } from "node:url";
import { serve, type ServerType } from "@hono/node-server";
import { createSite, type SiteOptions } from "./app.js";
import { sitePort } from "./config.js";

/** Vite's output, beside this file's compiled folder (apps/web/dist/public). */
export const BUILT_PAGES_DIR = fileURLToPath(new URL("../dist/public/", import.meta.url));

export type RunningSite = { port: number; close: () => Promise<void> };

/**
 * Starts the site on its port. It shares the bot's process, so a failure here
 * (the port taken, a bad PORT) only logs and resolves to null: the bot keeps
 * running without its site. A request that throws is answered with a 500 by
 * the app itself (createSite's onError) and never reaches the process.
 */
export async function startSite(
  options: SiteOptions & { port?: number; hostname?: string } = {},
): Promise<RunningSite | null> {
  try {
    const port = options.port ?? sitePort();
    const app = createSite({ staticDir: BUILT_PAGES_DIR, production: process.env.NODE_ENV === "production", ...options });
    const server = await new Promise<ServerType>((resolve, reject) => {
      const s = serve({ fetch: app.fetch, port, hostname: options.hostname ?? "0.0.0.0" }, () => resolve(s));
      s.once("error", reject);
    });
    // After listening, a server error (a broken socket) only logs.
    server.on("error", (error) => console.error("Site server error:", error));
    const address = server.address();
    const boundPort = typeof address === "object" && address ? address.port : port;
    return {
      port: boundPort,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  } catch (error) {
    console.error("The site didn't start; the bot carries on without it:", error);
    return null;
  }
}
