import { Link, useParams } from "@tanstack/react-router";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { BetaTag, BrandCheck, secondaryClass } from "../App.js";
import { Dialog } from "../components/Dialog.js";
import { text } from "../text.js";
import { useQuery } from "@tanstack/react-query";
import { fetchSession, siteFeatures } from "../session.js";
import { bodyOf, GUIDE_ARTICLES, type Article, type Block, type GuideRole, type GuideSwitches } from "./content.js";
import { SHOTS } from "./shots.js";

// The user guide (the design canvas's guide boards): a public front page,
// role first (option A), and one page per task with a sidebar, a Discord |
// Website switch where a task has both, screenshots, On this page, Previous
// and Next. Nobody needs to sign in. Every word is text.guide's.

const G = text.guide;
const ROLES: GuideRole[] = ["raider", "freelancer", "officer", "leader"];
const ROLE_KEY = "rc-guide-role";
const DOOR_KEY = "rc-guide-door";
type Door = "discord" | "site";

/** A choice kept in this browser (the role and the door), so each page opens the way they left it. */
function useStored<T extends string>(key: string, allowed: readonly T[]): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored && (allowed as readonly string[]).includes(stored) ? (stored as T) : null;
    } catch {
      return null;
    }
  });
  const set = (next: T | null) => {
    setValue(next);
    try {
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
    } catch {
      // Private browsing: the choice lasts for this page only.
    }
  };
  return [value, set];
}

const sectionOf = (slug: string) => G.sections.find((s) => s.articles.some((a) => a.slug === slug));
const articleFor = (slug: string) => GUIDE_ARTICLES.find((a) => a.slug === slug);
const guidePath = (slug: string) => `/guide/${slug}`;

// ------------------------------------------------------------------ inline marks

/** **bold**, `code` and [words](target) in a guide string. */
function Inline({ text: words }: { text: string }) {
  const parts: ReactNode[] = [];
  const pattern = /\*\*(.+?)\*\*|`(.+?)`|\[(.+?)\]\((.+?)\)/g;
  let last = 0;
  for (const m of words.matchAll(pattern)) {
    if (m.index > last) parts.push(words.slice(last, m.index));
    const key = m.index;
    if (m[1] !== undefined) parts.push(<strong key={key} className="font-semibold text-zinc-50">{m[1]}</strong>);
    else if (m[2] !== undefined) parts.push(<code key={key} className="rounded-md border border-line bg-zinc-900 px-1.5 py-px font-mono text-[0.9em] text-indigo-200">{m[2]}</code>);
    else parts.push(<GuideLink key={key} target={m[4]!}>{m[3]}</GuideLink>);
    last = m.index + m[0].length;
  }
  if (last < words.length) parts.push(words.slice(last));
  return <>{parts}</>;
}

function GuideLink({ target, children }: { target: string; children: ReactNode }) {
  const className = "font-medium text-indigo-300 underline decoration-indigo-400/50 underline-offset-2 hover:text-indigo-200";
  if (target.startsWith("/")) return <a href={target} className={className}>{children}</a>;
  const [slug, hash] = target.split("#");
  return (
    <Link to="/guide/$slug" params={{ slug: slug! }} hash={hash} className={className}>
      {children}
    </Link>
  );
}

/** Every word of a page, for search. */
function wordsOf(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case "steps":
        case "list":
          return b.items.join(" ");
        case "table":
          return [...b.head, ...b.rows.flat()].join(" ");
        case "doors":
          return `${wordsOf(b.discord)} ${wordsOf(b.site)}`;
        case "shot":
          return b.caption;
        default:
          return b.text;
      }
    })
    .join(" ")
    .replace(/[*`[\]]/g, "");
}

// ------------------------------------------------------------------ search

/**
 * The deployment's switches, from the session's answer (signed out too), so the
 * guide never mentions several teams or alts where they're off. Off until it answers.
 */
function useGuideSwitches(): GuideSwitches {
  const got = useQuery({
    queryKey: ["guide", "switches"],
    queryFn: async () => {
      await fetchSession();
      const f = siteFeatures();
      return { multipleTeams: f.multipleTeams, alts: f.alts };
    },
    staleTime: Infinity,
  });
  return got.data ?? { multipleTeams: false, alts: false };
}

const indexes = new Map<string, { article: Article; title: string; all: string }[]>();
function indexFor(f: GuideSwitches) {
  const key = `${f.multipleTeams}/${f.alts}`;
  let index = indexes.get(key);
  if (!index) {
    index = GUIDE_ARTICLES.map((a) => ({ article: a, title: a.title.toLowerCase(), all: `${a.title} ${a.summary} ${wordsOf(bodyOf(a, f))}`.toLowerCase() }));
    indexes.set(key, index);
  }
  return index;
}

function search(query: string, f: GuideSwitches): Article[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return indexFor(f).filter((e) => words.every((w) => e.all.includes(w)))
    .map((e) => ({ e, score: words.filter((w) => e.title.includes(w)).length }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ e }) => e.article);
}

/** The search box, with its results below it; "/" jumps to it from anywhere on the page. */
function Search({ large = false, onPick }: { large?: boolean; onPick?: () => void }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const switches = useGuideSwitches();
  const results = useMemo(() => search(query, switches), [query, switches]);
  useEffect(() => {
    if (!large) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key !== "/" || target?.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [large]);
  return (
    <div className="relative w-full" role="search">
      <label className="relative block">
        <span className="sr-only">{G.search}</span>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
          placeholder={G.search}
          aria-describedby={query ? resultsId : undefined}
          className={`w-full rounded-[10px] border border-line-strong bg-surface pr-10 pl-10 text-zinc-100 placeholder:text-faded focus:border-indigo-400 ${large ? "min-h-13 text-base" : "min-h-11 text-sm"}`}
        />
        {large && <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-line-strong px-1.5 text-xs text-muted sm:block">{G.searchKey}</kbd>}
      </label>
      {query && (
        <div className={`z-30 mt-2 flex flex-col gap-1 rounded-[12px] border border-line bg-surface p-2 ${large ? "" : "sm:absolute sm:inset-x-0 sm:top-full sm:shadow-xl sm:shadow-black/50"}`}>
          <p id={resultsId} className="px-2 py-1 text-sm text-muted" role="status">
            {G.results(results.length)}
          </p>
          {results.length > 0 && (
            <ul aria-label={G.resultsLabel} className="flex flex-col">
              {results.map((a) => (
                <li key={a.slug}>
                  <Link
                    to="/guide/$slug"
                    params={{ slug: a.slug }}
                    onClick={() => {
                      setQuery("");
                      onPick?.();
                    }}
                    className="flex min-h-11 flex-col justify-center rounded-lg px-2 py-1.5 hover:bg-zinc-800"
                  >
                    <span className="font-medium text-zinc-100">{a.title}</span>
                    <span className="text-sm text-muted">{a.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ frame

function GuideFrame({ children, onMenu }: { children: ReactNode; onMenu?: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-ground/95 px-5 backdrop-blur lg:h-16 lg:px-8">
        <Link to="/guide" className="flex min-h-11 shrink-0 items-center gap-2.5">
          <BrandCheck />
          <span className="text-lg font-bold whitespace-nowrap">{text.appName}</span>
          <BetaTag />
          <span className="hidden border-l border-line-strong pl-2.5 text-muted sm:inline">{G.title}</span>
        </Link>
        <span className="grow" />
        {onMenu && (
          <div className="hidden w-80 md:block">
            <Search />
          </div>
        )}
        <a href="/" className="hidden min-h-11 items-center rounded-[10px] border border-line-strong px-4 text-sm font-semibold whitespace-nowrap hover:bg-zinc-800 sm:inline-flex">
          {G.openApp}
        </a>
        {onMenu && (
          <button type="button" onClick={onMenu} className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-line-strong px-3 text-sm font-semibold lg:hidden">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            {G.menuButton}
          </button>
        )}
      </header>
      {children}
      <footer className="border-t border-line px-5 py-6 text-sm text-muted lg:px-8">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-5 gap-y-2">
          <a href="/" className="inline-flex min-h-11 min-w-11 items-center hover:text-zinc-100">
            {text.appName}
          </a>
          <a href="/privacy" className="inline-flex min-h-11 min-w-11 items-center hover:text-zinc-100">
            {text.privacyLink}
          </a>
          <a href="/terms" className="inline-flex min-h-11 min-w-11 items-center hover:text-zinc-100">
            {text.termsLink}
          </a>
          <span className="sm:ml-auto">{text.landing.notAffiliated}</span>
        </div>
      </footer>
    </div>
  );
}

/** Who a page is for, as small pills. */
function RolePills({ roles }: { roles: GuideRole[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={G.rolesLabel}>
      {roles.map((r) => (
        <li key={r} className="rounded-full border border-line-strong px-2.5 py-0.5 text-xs font-medium text-zinc-300">
          {G.roleShort[r]}
        </li>
      ))}
    </ul>
  );
}

function RolePicker({ role, setRole, compact = false }: { role: GuideRole | null; setRole: (r: GuideRole | null) => void; compact?: boolean }) {
  const id = useId();
  return (
    <label htmlFor={id} className={`flex flex-col gap-1.5 ${compact ? "" : "text-sm"}`}>
      <span className="text-xs font-semibold tracking-[0.06em] text-muted uppercase">{G.iAm}</span>
      <select
        id={id}
        value={role ?? ""}
        onChange={(e) => setRole((e.target.value || null) as GuideRole | null)}
        className="min-h-11 w-full rounded-[10px] border border-line-strong bg-surface px-3 text-zinc-100"
      >
        <option value="">{G.everyone}</option>
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {G.roles[r]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The sections and their pages; those for their role are marked. */
function Contents({ current, role, onPick }: { current?: string; role: GuideRole | null; onPick?: () => void }) {
  return (
    <nav aria-label={G.sectionsLabel} className="flex flex-col gap-5">
      {G.sections.map((s) => (
        <div key={s.id} className="flex flex-col gap-1">
          <h2 className="px-3 text-xs font-semibold tracking-[0.06em] text-muted uppercase">{s.title}</h2>
          <ul className="flex flex-col">
            {s.articles.map((a) => {
              const here = a.slug === current;
              const yours = role !== null && a.roles.includes(role);
              return (
                <li key={a.slug}>
                  <Link
                    to="/guide/$slug"
                    params={{ slug: a.slug }}
                    onClick={onPick}
                    aria-current={here ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${here ? "bg-accent-soft font-semibold text-indigo-100" : role && !yours ? "text-muted hover:bg-zinc-800 hover:text-zinc-100" : "text-zinc-200 hover:bg-zinc-800"}`}
                  >
                    <span className="grow">{a.title}</span>
                    {yours && (
                      <span className="size-1.5 shrink-0 rounded-full bg-indigo-400" aria-hidden="true" />
                    )}
                    {yours && <span className="sr-only">{G.yours}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

// ------------------------------------------------------------------ front page

export function GuideHome() {
  const [role, setRole] = useStored<GuideRole>(ROLE_KEY, ROLES);
  useEffect(() => {
    document.title = `${G.title} · ${text.appName}`;
  }, []);
  // Each role's own section: Raiders and Trials, Freelancers, Officers, Guild leaders.
  const yours = role ? G.sections[ROLES.indexOf(role) + 1]!.articles : [];
  return (
    <GuideFrame>
      <main className="grow">
        <section className="border-b border-line bg-gradient-to-b from-indigo-950/40 to-transparent">
          <div className="mx-auto flex max-w-[760px] flex-col items-center gap-4 px-5 pt-12 pb-10 text-center sm:pt-20 sm:pb-14">
            <p className="text-sm font-semibold tracking-[0.08em] text-indigo-300 uppercase">{G.title}</p>
            <h1 className="text-[34px] leading-tight font-bold sm:text-[46px]">{G.heroTitle}</h1>
            <p className="max-w-[560px] text-lg text-zinc-300">{G.heroLead}</p>
            <div className="mt-2 w-full max-w-[560px] text-left">
              <Search large />
            </div>
            {/* A phone's top bar has no room for it (UX). */}
            <a href="/" className="inline-flex min-h-11 w-full max-w-[560px] items-center justify-center rounded-[10px] border border-line-strong px-4 text-sm font-semibold hover:bg-zinc-800 sm:hidden">
              {G.openApp}
            </a>
          </div>
        </section>

        <div className="mx-auto flex max-w-[1120px] flex-col gap-12 px-5 py-10 sm:py-14">
          <section aria-labelledby="guide-roles" className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 id="guide-roles" className="text-2xl font-bold">
                {G.pickRole}
              </h2>
              <p className="text-zinc-300">{G.pickRoleLead}</p>
            </div>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {ROLES.map((r) => (
                <li key={r}>
                  <button
                    type="button"
                    aria-pressed={role === r}
                    onClick={() => setRole(role === r ? null : r)}
                    className={`flex h-full min-h-28 w-full flex-col items-start gap-1.5 rounded-[14px] border p-5 text-left ${role === r ? "border-indigo-400 bg-accent-soft" : "border-line bg-surface hover:border-line-strong"}`}
                  >
                    <span className="flex w-full items-center gap-2 text-lg font-semibold">
                      <span className="grow">{G.roles[r]}</span>
                      {role === r && (
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-indigo-300">
                          <path d="m5 12 5 5 9-10" />
                        </svg>
                      )}
                    </span>
                    <span className="text-sm text-zinc-300">{G.roleBlurbs[r]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {role && (
            <section aria-labelledby="guide-yours" className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <p className="text-sm font-semibold text-indigo-300">{G.forRole[role]}</p>
                <h2 id="guide-yours" className="text-2xl font-bold">
                  {G.forYou}
                </h2>
              </div>
              <ArticleCards articles={yours} />
            </section>
          )}

          <section aria-labelledby="guide-start" className="flex flex-col gap-4">
            <h2 id="guide-start" className="text-2xl font-bold">
              {G.sections[0]!.title}
            </h2>
            <ArticleCards articles={G.sections[0]!.articles} />
          </section>

          <section aria-labelledby="guide-all" className="flex flex-col gap-4">
            <h2 id="guide-all" className="text-2xl font-bold">
              {G.allTopics}
            </h2>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {G.sections.slice(1).map((s) => (
                <li key={s.id} className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-5">
                  <div className="flex flex-col gap-1">
                    <h3 className="text-lg font-semibold">{s.title}</h3>
                    <p className="text-sm text-muted">{s.blurb}</p>
                  </div>
                  <ul className="flex flex-col">
                    {s.articles.map((a) => (
                      <li key={a.slug}>
                        <Link to="/guide/$slug" params={{ slug: a.slug }} className="flex min-h-11 items-center text-[15px] text-indigo-300 hover:text-indigo-200 hover:underline">
                          {a.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
    </GuideFrame>
  );
}

function ArticleCards({ articles }: { articles: Article[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {articles.map((a) => (
        <li key={a.slug}>
          <Link to="/guide/$slug" params={{ slug: a.slug }} className="flex h-full flex-col gap-1.5 rounded-[14px] border border-line bg-surface p-5 hover:border-indigo-400/70">
            <span className="font-semibold text-zinc-50">{a.title}</span>
            <span className="text-sm text-zinc-300">{a.summary}</span>
            <span className="mt-auto pt-1 text-xs text-muted">{G.minutes(a.minutes)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ a page

export function GuideArticlePage() {
  const { slug } = useParams({ strict: false }) as { slug?: string };
  const article = slug ? articleFor(slug) : undefined;
  const [role, setRole] = useStored<GuideRole>(ROLE_KEY, ROLES);
  const [door, setDoor] = useStored<Door>(DOOR_KEY, ["discord", "site"]);
  const [menuOpen, setMenuOpen] = useState(false);
  const switches = useGuideSwitches();
  useEffect(() => {
    document.title = `${article?.title ?? G.title} · ${text.appName} ${G.crumb}`;
  }, [article]);

  if (!article) {
    return (
      <GuideFrame>
        <main className="mx-auto flex w-full max-w-[640px] grow flex-col items-start gap-4 px-5 py-16">
          <h1 className="text-2xl font-bold">{G.notFound}</h1>
          <Link to="/guide" className={secondaryClass}>
            {G.backToGuide}
          </Link>
        </main>
      </GuideFrame>
    );
  }

  const section = sectionOf(article.slug)!;
  const sequence = role && article.roles.includes(role) ? GUIDE_ARTICLES.filter((a) => a.roles.includes(role)) : GUIDE_ARTICLES;
  const at = sequence.indexOf(article);
  const previous = at > 0 ? sequence[at - 1] : undefined;
  const next = at < sequence.length - 1 ? sequence[at + 1] : undefined;
  const body = bodyOf(article, switches);
  const headings = headingsOf(body);
  const related = (article.related ?? []).map(articleFor).filter((a): a is Article => !!a);

  return (
    <GuideFrame onMenu={() => setMenuOpen(true)}>
      <div className="mx-auto flex w-full max-w-[1240px] grow">
        <aside className="hidden w-64 shrink-0 border-r border-line lg:block">
          <div className="sticky top-16 flex max-h-[calc(100dvh-4rem)] flex-col gap-5 overflow-y-auto p-4">
            <RolePicker role={role} setRole={setRole} />
            <Contents current={article.slug} role={role} />
          </div>
        </aside>

        <main className="flex min-w-0 grow justify-center px-5 py-8 lg:px-10 lg:py-10">
          <article className="flex w-full max-w-[720px] flex-col gap-5" key={article.slug}>
            <div className="md:hidden">
              <Search />
            </div>
            <nav aria-label={G.crumb} className="text-sm text-muted">
              <ol className="flex flex-wrap items-center gap-1.5">
                <li>
                  <Link to="/guide" className="inline-flex min-h-11 min-w-11 items-center hover:text-zinc-100">
                    {G.crumb}
                  </Link>
                </li>
                <li aria-hidden="true">›</li>
                <li>{section.title}</li>
              </ol>
            </nav>
            <header className="flex flex-col gap-3">
              <h1 className="text-[30px] leading-tight font-bold sm:text-[36px]">{article.title}</h1>
              <p className="text-lg text-zinc-300">{article.summary}</p>
              <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
                <RolePills roles={article.roles} />
                <span aria-hidden="true">·</span>
                <span>{G.minutes(article.minutes)}</span>
              </div>
            </header>
            <Blocks blocks={body} door={door ?? "discord"} setDoor={setDoor} />

            {related.length > 0 && (
              <section aria-labelledby="guide-related" className="mt-4 flex flex-col gap-3 border-t border-line pt-6">
                <h2 id="guide-related" className="text-lg font-semibold">
                  {G.related}
                </h2>
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {related.map((a) => (
                    <li key={a.slug}>
                      <Link to="/guide/$slug" params={{ slug: a.slug }} className="flex h-full flex-col gap-0.5 rounded-[12px] border border-line bg-surface px-4 py-3 hover:border-indigo-400/70">
                        <span className="font-medium text-zinc-100">{a.title}</span>
                        <span className="text-sm text-muted">{a.summary}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <nav aria-label={`${G.previous} · ${G.next}`} className="mt-2 grid grid-cols-2 gap-3 border-t border-line pt-6">
              {previous ? (
                <Link to="/guide/$slug" params={{ slug: previous.slug }} className="flex flex-col gap-0.5 rounded-[12px] border border-line px-4 py-3 hover:border-line-strong">
                  <span className="text-xs text-muted">{`← ${G.previous}`}</span>
                  <span className="font-medium">{previous.title}</span>
                </Link>
              ) : (
                <span />
              )}
              {next && (
                <Link to="/guide/$slug" params={{ slug: next.slug }} className="col-start-2 flex flex-col items-end gap-0.5 rounded-[12px] border border-line px-4 py-3 text-right hover:border-line-strong">
                  <span className="text-xs text-muted">{`${G.next} →`}</span>
                  <span className="font-medium">{next.title}</span>
                </Link>
              )}
            </nav>
          </article>
        </main>

        {headings.length > 1 && (
          <aside className="hidden w-56 shrink-0 xl:block">
            <nav aria-labelledby="guide-toc" className="sticky top-16 flex flex-col gap-2 p-4 pt-10">
              <h2 id="guide-toc" className="text-xs font-semibold tracking-[0.06em] text-muted uppercase">
                {G.onThisPage}
              </h2>
              <ul className="flex flex-col gap-1 border-l border-line">
                {headings.map((hd) => (
                  <li key={hd.id}>
                    <a href={`#${hd.id}`} className="-ml-px flex min-h-11 items-center border-l border-transparent pl-3 text-sm text-muted hover:border-indigo-400 hover:text-zinc-100">
                      {hd.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
        )}
      </div>

      {menuOpen && (
        <Dialog title={G.menu} onClose={() => setMenuOpen(false)}>
          <a href="/" className="mb-2 inline-flex min-h-11 items-center justify-center rounded-[10px] border border-line-strong px-4 text-sm font-semibold hover:bg-zinc-800">
            {G.openApp}
          </a>
          <RolePicker role={role} setRole={setRole} compact />
          <Contents current={article.slug} role={role} onPick={() => setMenuOpen(false)} />
        </Dialog>
      )}
    </GuideFrame>
  );
}

function headingsOf(blocks: Block[]): { id: string; text: string }[] {
  return blocks.flatMap((b) => (b.kind === "h" ? [{ id: b.id, text: b.text }] : []));
}

// ------------------------------------------------------------------ blocks

function Blocks({ blocks, door, setDoor }: { blocks: Block[]; door: Door; setDoor: (d: Door) => void }) {
  return (
    <>
      {blocks.map((b, i) => (
        <Fragment key={i}>
          <BlockView block={b} door={door} setDoor={setDoor} />
        </Fragment>
      ))}
    </>
  );
}

const CALLOUTS = {
  tip: { label: G.callout.tip, className: "border-indigo-500/50 bg-indigo-950/40", mark: "text-indigo-300" },
  officer: { label: G.callout.officer, className: "border-zinc-600 bg-zinc-900", mark: "text-zinc-300" },
  warn: { label: G.callout.warn, className: "border-amber-600/60 bg-warning-ground", mark: "text-amber-300" },
} as const;

function BlockView({ block: b, door, setDoor }: { block: Block; door: Door; setDoor: (d: Door) => void }) {
  switch (b.kind) {
    case "p":
      return (
        <p className="leading-relaxed text-zinc-300">
          <Inline text={b.text} />
        </p>
      );
    case "h":
      return (
        <h2 id={b.id} className="mt-3 scroll-mt-24 text-xl font-semibold">
          {b.text}
        </h2>
      );
    case "steps":
      return (
        <ol className="flex flex-col gap-3">
          {b.items.map((item, i) => (
            <li key={i} className="flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-indigo-200" aria-hidden="true">
                {i + 1}
              </span>
              <span className="pt-0.5 leading-relaxed text-zinc-300">
                <Inline text={item} />
              </span>
            </li>
          ))}
        </ol>
      );
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-2 pl-5 leading-relaxed text-zinc-300 marker:text-zinc-500">
          {b.items.map((item, i) => (
            <li key={i}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      );
    case "tip":
    case "officer":
    case "warn": {
      const c = CALLOUTS[b.kind];
      return (
        <aside className={`flex flex-col gap-1 rounded-[12px] border px-4 py-3 ${c.className}`}>
          <p className={`text-xs font-semibold tracking-[0.06em] uppercase ${c.mark}`}>{c.label}</p>
          <p className="leading-relaxed text-zinc-200">
            <Inline text={b.text} />
          </p>
        </aside>
      );
    }
    case "shot":
      return <Shot name={b.name} caption={b.caption} />;
    case "table":
      return (
        <div className="overflow-x-auto rounded-[12px] border border-line">
          <table className="w-full border-collapse text-left text-[15px]">
            <thead className="bg-surface text-xs tracking-[0.04em] text-muted uppercase">
              <tr>
                {b.head.map((cell) => (
                  <th key={cell} scope="col" className="px-4 py-2.5 font-semibold">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, i) => (
                <tr key={i} className="border-t border-line align-top">
                  {row.map((cell, j) => (
                    <td key={j} className="px-4 py-2.5 leading-relaxed text-zinc-300">
                      <Inline text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "doors":
      return <Doors discord={b.discord} site={b.site} door={door} setDoor={setDoor} />;
  }
}

/** Discord | Website, where a task can be done in both; the choice is kept for every page. */
function Doors({ discord, site, door, setDoor }: { discord: Block[]; site: Block[]; door: Door; setDoor: (d: Door) => void }) {
  const label = useId();
  return (
    <section className="flex flex-col gap-4 rounded-[14px] border border-line bg-surface/50 p-4 sm:p-5" aria-labelledby={label}>
      <div className="flex flex-wrap items-center gap-3">
        <span id={label} className="text-sm font-semibold text-muted">
          {G.door.label}
        </span>
        <div className="inline-flex rounded-[10px] border border-line-strong p-1" role="group" aria-labelledby={label}>
          {(["discord", "site"] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={door === d}
              onClick={() => setDoor(d)}
              className={`min-h-11 rounded-[7px] px-4 text-sm font-semibold ${door === d ? "bg-accent text-white" : "text-zinc-300 hover:bg-zinc-800"}`}
            >
              {G.door[d]}
            </button>
          ))}
        </div>
      </div>
      <Blocks blocks={door === "discord" ? discord : site} door={door} setDoor={setDoor} />
    </section>
  );
}

/** A screenshot: the website's at phone size below 640 px, or a placeholder until it's taken. */
function Shot({ name, caption }: { name: string; caption: string }) {
  const found = SHOTS[name];
  return (
    <figure className="flex flex-col gap-2">
      {found ? (
        <picture className={`block overflow-hidden rounded-[12px] border border-line ${name.startsWith("discord-") ? "bg-[#313338]" : "bg-zinc-950"}`}>
          {found.phone && <source media="(max-width: 639px)" srcSet={`/guide/shots/${name}-phone.webp`} width={found.phone.w} height={found.phone.h} />}
          <img src={`/guide/shots/${name}-desktop.webp`} width={found.w} height={found.h} alt={caption} loading="lazy" decoding="async" className="mx-auto block h-auto max-w-full" />
        </picture>
      ) : (
        <div className="grid min-h-40 place-items-center rounded-[12px] border border-dashed border-line-strong bg-surface text-sm text-muted">{G.shotSoon}</div>
      )}
      <figcaption className="text-sm text-muted">{caption}</figcaption>
    </figure>
  );
}

