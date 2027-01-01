import { Link, Navigate, Outlet, createRootRoute, createRoute, createRouter, useParams } from "@tanstack/react-router";
import { Home, Layout, SignInFailed, secondaryClass } from "./App.js";
import { keepPlace } from "./keepPlace.js";
import { PAGES } from "./pages.js";
import { RequestsPage } from "./requests/RequestsPage.js";
import { RosterPage } from "./roster/RosterPage.js";
import { NightPage } from "./schedule/NightPage.js";
import { LineupPage } from "./lineup/LineupPage.js";
import { SchedulePage } from "./schedule/SchedulePage.js";
import { SetupPage } from "./setup/SetupPage.js";
import { SettingsPage } from "./setup/Settings.js";
import { MePage } from "./me/MePage.js";
import { PlayerPage } from "./roster/PlayerPage.js";
import { PrivacyPage, TermsPage } from "./Privacy.js";
import { GuideArticlePage, GuideHome } from "./guide/GuidePage.js";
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

export const WIZARD_STEPS = ["guild", "roles", "team", "joins", "posts", "nights", "raids", "done"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export type SettingsSearch = { guild?: string };
export type SetupSearch = { guild?: string; step?: WizardStep; team?: string; from?: "settings" };
export type RosterSearch = { guild?: string; team?: string };
export type RequestsSearch = { guild?: string; pick?: string };
export type ScheduleSearch = { guild?: string; team?: string; tab?: "weekly" | "past"; view?: "calendar" };
/** `raid`: whose result to open at, from a raid pressed on the Schedule page. */
/** `who` opens that raid's Who was in (from the lineup sheet's saved line). */
export type NightSearch = { id?: string; raid?: string; who?: 1 };
/** A night's lineup sheet (officers), or with `raid`, that raid's published lineup. */
export type LineupSearch = { night?: string; raid?: string };
export type PlayerSearch = { id?: string; member?: string };
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: PAGES.home, component: Home }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.setup,
    component: SetupPage,
    // A guild id, the wizard's step and its raid steps' team are kept; anything else in the query is dropped.
    validateSearch: (search: Record<string, unknown>): SetupSearch => ({
      ...(isId(search.guild) ? { guild: search.guild } : {}),
      ...((WIZARD_STEPS as readonly unknown[]).includes(search.step) ? { step: search.step as WizardStep } : {}),
      ...(isId(search.team) ? { team: search.team } : {}),
      ...(search.from === "settings" ? { from: "settings" as const } : {}),
    }),
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.roster,
    component: RosterPage,
    // E6.1: the picked guild and team, so a link or a reload opens the same team; anything else is dropped.
    validateSearch: (search: Record<string, unknown>): RosterSearch => ({
      ...(isId(search.guild) ? { guild: search.guild } : {}),
      ...(isId(search.team) ? { team: search.team } : {}),
      ...(search.from === "settings" ? { from: "settings" as const } : {}),
    }),
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.requests,
    component: RequestsPage,
    // E6.3: the picked guild; anything else is dropped.
    validateSearch: (search: Record<string, unknown>): RequestsSearch => ({
      ...(isId(search.guild) ? { guild: search.guild } : {}),
      ...(isId(search.pick) ? { pick: search.pick } : {}),
    }),
  }),
  // A request's own link: the Requests page with it picked.
  createRoute({
    getParentRoute: () => root,
    path: `${PAGES.requests}/$memberId`,
    component: RequestLink,
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.schedule,
    component: SchedulePage,
    // The picked guild and team, the Weekly tab and the calendar view; anything else is dropped.
    validateSearch: (search: Record<string, unknown>): ScheduleSearch => ({
      ...(isId(search.guild) ? { guild: search.guild } : {}),
      ...(isId(search.team) ? { team: search.team } : {}),
      ...(search.tab === "weekly" || search.tab === "past" ? { tab: search.tab as "weekly" | "past" } : {}),
      ...(search.view === "calendar" ? { view: "calendar" as const } : {}),
    }),
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.night,
    component: NightPage,
    validateSearch: (search: Record<string, unknown>): NightSearch => (isId(search.id) ? { id: search.id, ...(isId(search.raid) ? { raid: search.raid, ...(search.who === 1 || search.who === "1" ? { who: 1 as const } : {}) } : {}) } : {}),
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.lineup,
    component: LineupPage,
    validateSearch: (search: Record<string, unknown>): LineupSearch => (isId(search.night) ? { night: search.night, ...(isId(search.raid) ? { raid: search.raid } : {}) } : {}),
  }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.player,
    component: PlayerPage,
    // A place on a team (its TeamMember id), or a Freelancer's membership; anything else is dropped.
    validateSearch: (search: Record<string, unknown>): PlayerSearch => (isId(search.id) ? { id: search.id } : isId(search.member) ? { member: search.member } : {}),
  }),
  createRoute({ getParentRoute: () => root, path: PAGES.me, component: MePage }),
  createRoute({
    getParentRoute: () => root,
    path: PAGES.settings,
    component: SettingsPage,
    validateSearch: (search: Record<string, unknown>): SettingsSearch => (isId(search.guild) ? { guild: search.guild } : {}),
  }),
  createRoute({ getParentRoute: () => root, path: PAGES.signInFailed, component: SignInFailed }),
  createRoute({ getParentRoute: () => root, path: PAGES.privacy, component: PrivacyPage }),
  createRoute({ getParentRoute: () => root, path: PAGES.terms, component: TermsPage }),
  // The user guide: public, no sign-in (its pages are guide/content.ts).
  createRoute({ getParentRoute: () => root, path: PAGES.guide, component: GuideHome }),
  createRoute({ getParentRoute: () => root, path: `${PAGES.guide}/$slug`, component: GuideArticlePage }),
]);

export const router = createRouter({
  routeTree,
  // With keepPlace, Back returns to where the page was, as officers fix several results in a row.
  scrollRestoration: true,
  defaultNotFoundComponent: NotFound,
});
keepPlace(router);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

function RequestLink() {
  const { memberId } = useParams({ strict: false }) as { memberId?: string };
  return <Navigate to={PAGES.requests} search={isId(memberId) ? { pick: memberId } : {}} replace />;
}
