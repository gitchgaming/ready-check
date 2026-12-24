// The site on its own, without the bot or Discord: for Playwright and CI's
// boot check (phase 0c). In production the bot's process starts the site
// instead (apps/bot/src/index.ts).
import "dotenv/config";
import { siteUrl } from "./config.js";
import { logUnhandledRejections, startSite } from "./start.js";

logUnhandledRejections();

siteUrl(); // stop on a malformed SITE_URL rather than serve with it
const site = await startSite();
if (site) console.log(`Site listening on port ${site.port}`);
else process.exit(1);
