// TESTS AND PLAYWRIGHT ONLY: the site alone with the fake sign-in, a fake
// Discord (world.ts) and its hook, run from source with
// `npx tsx --conditions=source apps/web/src/testing/main.ts`. It reads PORT
// and DATABASE_URL, listens on 127.0.0.1 only, and seeds the database.
import "dotenv/config";
import { refuseUnlessTestDatabase } from "./guard.js";
import { BUILT_PAGES_DIR, logUnhandledRejections, startSite } from "../start.js";
import { fakeSignInRoutes } from "./fakeSignIn.js";
import { discordHookRoutes } from "./discordHook.js";
import { resetAndSeed } from "./seed.js";
import { ALLOWED_SERVER_IDS, World } from "./world.js";

/** Every browser test comes from 127.0.0.1, so the limits are raised here, and only here. */
const ROOMY = { limit: 100_000, windowMs: 60_000 };

// Before anything else: this empties its database.
refuseUnlessTestDatabase();
logUnhandledRejections();
const world = new World();
const directory = world.directory();
await resetAndSeed(directory);
const site = await startSite({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 4100),
  staticDir: BUILT_PAGES_DIR,
  directory,
  allowedServerIds: ALLOWED_SERVER_IDS,
  // E2's staging-only roster, so the browser tests can open it.
  stagingViews: true,
  // Without SITE_URL, a change must come from the request's own origin.
  siteOrigin: undefined,
  limits: { api: ROOMY, signIn: ROOMY, callbacks: ROOMY, streamOpens: ROOMY },
  // A short throttle so a test's second change isn't held back; the real 2 s
  // throttle is Vitest's to check (liveEvents.test.ts).
  events: { throttleMs: 100 },
  routes: (app) => {
    fakeSignInRoutes(app);
    discordHookRoutes(app, world);
  },
});
if (site) console.log(`Test site (fake sign-in and fake Discord) listening on 127.0.0.1:${site.port}`);
else process.exit(1);
