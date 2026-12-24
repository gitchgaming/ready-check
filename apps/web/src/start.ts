import { fileURLToPath } from "node:url";
import { serve, type ServerType } from "@hono/node-server";
import { createSite, type SiteOptions } from "./app.js";
import { ghostsAllowed } from "@ready-check/core/ghosts.js";
import { eventHub } from "./events.js";
import { allowedServerIds, authConfig, sitePort, siteUrl } from "./config.js";
import { discordOAuth } from "./auth/oauth.js";
import type { SiteAuth } from "./auth/routes.js";

/** Vite's output, beside this file's compiled folder (apps/web/dist/public). */
export const BUILT_PAGES_DIR = fileURLToPath(new URL("../dist/public/", import.meta.url));

/** Error details are shown only where NODE_ENV says development or test; anything else fails safe. */
export function showsErrorDetails(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/**
 * A promise that rejects with nobody waiting (a route's unawaited timer, a
 * write to a closed stream) would otherwise stop the whole process, bot
 * included, under Node's default. This logs it instead. Code should still
 * await or catch its promises: this is the last net, not the plan.
 */
export function logUnhandledRejections(log: (reason: unknown) => void = defaultRejectionLog): () => void {
  const handler = (reason: unknown) => log(reason);
  process.on("unhandledRejection", handler);
  return () => process.off("unhandledRejection", handler);
}

function defaultRejectionLog(reason: unknown) {
  console.error("Unhandled promise rejection (the bot and site carry on):", reason);
}

/** Discord sign-in from the environment, or undefined (sign-in off) while it isn't configured. */
export function siteAuthFromEnv(env: NodeJS.ProcessEnv): SiteAuth | undefined {
  const config = authConfig(env);
  if (!config) return undefined;
  return { config, discord: discordOAuth({ clientId: config.clientId, clientSecret: config.clientSecret }) };
}

/** SITE_URL's origin, or undefined when it's unset or malformed (boot logs the latter). */
function siteOriginFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  try {
    return siteUrl(env)?.origin;
  } catch {
    return undefined;
  }
}

/** ALLOWED_SERVER_IDS, or nobody (logged) when it's malformed: the site fails closed. */
export function allowedServerIdsFromEnv(env: NodeJS.ProcessEnv): string[] {
  try {
    return allowedServerIds(env);
  } catch (err) {
    console.error(`Nobody can get into the site: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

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
    const app = createSite({
      staticDir: BUILT_PAGES_DIR,
      showErrorDetails: showsErrorDetails(process.env),
      auth: siteAuthFromEnv(process.env),
      siteOrigin: siteOriginFromEnv(process.env),
      allowedServerIds: allowedServerIdsFromEnv(process.env),
      // Only where ghosts are allowed: staging, with GHOSTS_ENABLED, never a release image.
      stagingViews: ghostsAllowed(process.env),
      ...options,
      // Raised limits are for the browser tests alone (D7): anywhere else they're dropped.
      limits: process.env.NODE_ENV === "test" ? options.limits : undefined,
    });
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
      // Open streams first (they'd keep the server open), then the server.
      close: async () => {
        await eventHub(app)?.closeAll("restarting");
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          if ("closeIdleConnections" in server) server.closeIdleConnections();
        });
      },
    };
  } catch (error) {
    console.error("The site didn't start; the bot carries on without it:", error);
    return null;
  }
}
