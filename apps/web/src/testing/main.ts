// TESTS AND PLAYWRIGHT ONLY: the site alone with the fake sign-in, run from
// source with `npx tsx --conditions=source apps/web/src/testing/main.ts`.
import "dotenv/config";
import { logUnhandledRejections, startSite } from "../start.js";
import { fakeSignInRoutes } from "./fakeSignIn.js";

logUnhandledRejections();
const site = await startSite({ routes: (app) => fakeSignInRoutes(app) });
if (site) console.log(`Test site (fake sign-in on) listening on port ${site.port}`);
else process.exit(1);
