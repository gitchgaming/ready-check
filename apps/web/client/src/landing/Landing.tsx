import { BetaTag, BrandCheck, buttonClass } from "../App.js";
import { PAGES } from "../pages.js";
import { currentPath, signInHref } from "../session.js";
import { text } from "../text.js";

// The front page for a visitor who isn't signed in (the owner's pick,
// option A on the MVP canvas): what Ready Check does, and Sign in with
// Discord. Signed in, "/" stays Home; every other page keeps the small
// sign-in card, so a raider from a Discord link isn't sent through this.

const ICONS = {
  discord: "M5 7c2-1.5 4-2 7-2s5 .5 7 2l1 9c-1.5 1.5-3.5 2.5-5.5 3l-1-2c-1 .3-2 .3-3 0l-1 2c-2-.5-4-1.5-5.5-3zM9 12.5h.01M15 12.5h.01",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  roles: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z",
  roster: "M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 010 6M18 15c2 .5 3 2 3 5",
  check: "M5 12l5 5 9-10",
  lineup: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
} as const;
const CARD_ICONS = [ICONS.discord, ICONS.calendar, ICONS.roles, ICONS.roster, ICONS.check];

function LineIcon({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={d} />
    </svg>
  );
}

/** "How it works" until the user guide exists: a greyed-out, disabled button, not a link. */
function HowItWorksSoon({ className }: { className: string }) {
  return (
    <button type="button" disabled className={`cursor-not-allowed ${className}`}>
      {text.landing.howItWorks}
      <span className="sr-only"> {text.landing.comingSoon}</span>
    </button>
  );
}

function Card({ icon, title, body }: { icon: string; title: string; body: string }) {
  return (
    <li className="flex flex-col gap-2.5 rounded-[14px] border border-line bg-surface p-[22px]">
      <span className="grid h-10 w-10 place-items-center rounded-[10px] bg-indigo-950 text-indigo-300">
        <LineIcon d={icon} />
      </span>
      <h3 className="text-[17px] font-semibold text-zinc-100">{title}</h3>
      <p className="text-muted">{body}</p>
    </li>
  );
}

/** The feature still being built: faded, with "Under construction" tape across its top. */
function BuildingCard() {
  const { title, body, tape, label } = text.landing.building;
  return (
    <li className="relative flex flex-col gap-2.5 rounded-[14px] border border-dashed border-line bg-surface p-[22px] pt-16" aria-label={label}>
      <div className="absolute inset-x-[-10px] top-3 -rotate-[1.5deg]" aria-hidden="true">
        <div className="construction-tape flex h-8 items-center overflow-hidden bg-indigo-900 whitespace-nowrap shadow-[0_3px_8px_rgba(0,0,0,0.35)]">
          <span className="pl-1.5 text-[11px] font-extrabold tracking-[0.14em] text-indigo-200 uppercase">{Array(8).fill(tape).join(" · ")}</span>
        </div>
      </div>
      <span className="grid h-10 w-10 place-items-center rounded-[10px] bg-indigo-950 text-indigo-300 opacity-55">
        <LineIcon d={ICONS.lineup} />
      </span>
      <h3 className="text-[17px] font-semibold text-zinc-400">{title}</h3>
      <p className="text-faded">{body}</p>
    </li>
  );
}

export function Landing({ ended }: { ended: boolean }) {
  const signIn = signInHref(currentPath());
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <nav aria-label={text.landing.navLabel} className="mx-auto flex h-[68px] max-w-[1120px] items-center gap-4 px-5 sm:gap-7">
          <span className="flex items-center gap-2.5">
            <BrandCheck size={30} />
            <span className="text-[17px] font-bold whitespace-nowrap">{text.appName}</span>
            <BetaTag />
          </span>
          <span className="grow" />
          <a href="#features" className="hidden min-h-11 items-center text-zinc-300 hover:text-white sm:inline-flex">
            {text.landing.features}
          </a>
          <HowItWorksSoon className="hidden min-h-11 items-center text-zinc-500 sm:inline-flex" />
          <a href={signIn} className="inline-flex min-h-11 items-center rounded-[10px] border border-line-strong px-4 text-sm font-semibold hover:bg-zinc-800">
            {text.landing.signIn}
          </a>
        </nav>
      </header>

      <main className="grow">
        <section className="mx-auto flex max-w-[1120px] flex-col items-center gap-[22px] px-5 pt-12 pb-10 text-center sm:pt-24 sm:pb-[72px]">
          {ended && (
            <p className="rounded-[10px] border border-line bg-surface px-4 py-2 text-zinc-300" role="status">
              {text.ended}
            </p>
          )}
          <span className="sm:hidden">
            <BrandCheck size={88} />
          </span>
          <span className="hidden sm:block">
            <BrandCheck size={112} />
          </span>
          <h1 className="max-w-[760px] text-4xl leading-[1.08] font-extrabold tracking-[-0.02em] sm:text-[60px]">{text.landing.headline}</h1>
          <p className="max-w-[600px] text-[17px] text-muted sm:text-[19px]">{text.landing.lead}</p>
          <div className="flex flex-col items-stretch gap-3 self-stretch sm:flex-row sm:items-center sm:self-auto">
            <a href={signIn} className={`${buttonClass} px-[22px] text-base`}>
              <LineIcon d={ICONS.discord} size={20} />
              {text.signIn}
            </a>
            <HowItWorksSoon className="inline-flex min-h-12 items-center justify-center rounded-[10px] border border-line px-5 text-base font-semibold text-zinc-500" />
          </div>
          <p className="text-[13px] text-muted">{text.onlyName}</p>
        </section>

        <section id="features" aria-labelledby="features-title" className="mx-auto max-w-[1120px] scroll-mt-6 px-5 pt-4 pb-12 sm:pt-6 sm:pb-[88px]">
          <h2 id="features-title" className="mb-6 text-center text-[26px] font-bold sm:text-[32px]">
            {text.landing.featuresTitle}
          </h2>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {text.landing.cards.map((card, i) => (
              <Card key={card.title} icon={CARD_ICONS[i]!} title={card.title} body={card.body} />
            ))}
            <BuildingCard />
          </ul>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1120px] flex-col items-start gap-2.5 px-5 pt-6 pb-8 text-sm text-muted sm:flex-row sm:items-center sm:gap-6 sm:py-7">
          <span className="font-semibold text-zinc-200">{text.appName}</span>
          <nav aria-label={text.landing.footerLinks} className="flex flex-wrap items-center gap-x-6">
            <a href={PAGES.privacy} className="inline-flex min-h-11 items-center underline hover:text-zinc-200">
              {text.privacyLink}
            </a>
            <a href={PAGES.terms} className="inline-flex min-h-11 min-w-11 items-center justify-center underline hover:text-zinc-200">
              {text.termsLink}
            </a>
            <HowItWorksSoon className="inline-flex min-h-11 items-center text-zinc-500" />
          </nav>
          <span className="flex flex-col gap-1 sm:ml-auto sm:text-right">
            <span>{text.landing.notAffiliated}</span>
            <span>{text.copyright}</span>
          </span>
        </div>
      </footer>
    </div>
  );
}

