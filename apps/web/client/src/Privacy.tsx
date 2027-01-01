import type { ReactNode } from "react";
import { Layout, secondaryClass } from "./App.js";
import { PAGES } from "./pages.js";
import { text } from "./text.js";

// The public Privacy and Terms pages (the join post's and /help's Privacy
// link, and every footer). They say only what the code does today; the
// owner approves the words before a release.

type Section = { heading: string; points: readonly string[] };

function Sections({ sections }: { sections: readonly Section[] }) {
  return sections.map((s) => (
    <section key={s.heading} className="flex flex-col gap-2">
      <h3 className="text-base font-semibold">{s.heading}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-zinc-300">
        {s.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </section>
  ));
}

function LegalPage({ title, updated, intro, children, other }: { title: string; updated: string; intro: string; children: ReactNode; other: { href: string; label: string } }) {
  return (
    <Layout>
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="text-sm text-muted">{updated}</p>
      </div>
      <p className="text-zinc-300">{intro}</p>
      {children}
      <div className="flex flex-wrap gap-3">
        <a className={secondaryClass} href="/">
          {text.backHome}
        </a>
        <a className={secondaryClass} href={other.href}>
          {other.label}
        </a>
      </div>
      <p className="text-sm text-muted">{text.landing.notAffiliated}</p>
    </Layout>
  );
}

export function PrivacyPage() {
  const P = text.privacy;
  return (
    <LegalPage title={P.title} updated={P.updated} intro={P.intro} other={{ href: PAGES.terms, label: text.termsLink }}>
      <section aria-labelledby="privacy-glance" className="flex flex-col gap-2 rounded-xl border border-line-strong p-4">
        <h3 id="privacy-glance" className="text-base font-semibold">
          {P.glanceHeading}
        </h3>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-zinc-300">
          {P.glance.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </section>
      <Sections sections={P.sections} />
    </LegalPage>
  );
}

export function TermsPage() {
  const T = text.terms;
  return (
    <LegalPage title={T.title} updated={T.updated} intro={T.intro} other={{ href: PAGES.privacy, label: text.privacyLink }}>
      <Sections sections={T.sections} />
    </LegalPage>
  );
}
