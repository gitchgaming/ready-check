import { Link, Outlet, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { Home, Layout, SignInFailed, secondaryClass } from "./App.js";
import { PAGES } from "./pages.js";
import { RosterPage } from "./roster/RosterPage.js";
import { SetupPage } from "./setup/SetupPage.js";
import { text } from "./text.js";

// The pages, on their paths (PAGES, which the server's PAGE_PATHS matches).
// No router devtools: they'd ship in the build.

function NotFound() {
  return (
    <Layout>
      <h2 className="text-xl font-semibold">{text.notFoundTitle}</h2>
      <Link to={PAGES.home} className={secondaryClass}>
        {text.backHome}
      </Link>
    </Layout>
  );
}

const root = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

export type SetupSearch = { guild?: string };

const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: PAGES.home, component: Home }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.setup,
    component: SetupPage,
    // Only a guild id is kept; anything else in the query is dropped.
    validateSearch: (search: Record<string, unknown>): SetupSearch =>
      typeof search.guild === "string" && /^[0-9a-f-]{36}$/i.test(search.guild) ? { guild: search.guild } : {},
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.roster,
    component: RosterPage,
    // The guild whose card was clicked on the home page; anything else shows every guild.
    validateSearch: (search: Record<string, unknown>): SetupSearch =>
      typeof search.guild === "string" && /^[0-9a-f-]{36}$/i.test(search.guild) ? { guild: search.guild } : {},
  }),
  createRoute({ getParentRoute: () => root, path: PAGES.signInFailed, component: SignInFailed }),
]);

export const router = createRouter({ routeTree, defaultNotFoundComponent: NotFound });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
