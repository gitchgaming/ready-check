import { Layout, secondaryClass } from "./App.js";
import { text } from "./text.js";

// The public privacy page (the join post's and /help's Privacy link). It
// says only what the code does today; the owner approves the words before
// a release.

const P = text.privacy;

export function PrivacyPage() {
  const sections = P.sections.map((s) => (
    <section key={s.heading} className="flex flex-col gap-2">
      <h3 className="text-base font-semibold">{s.heading}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-zinc-300">
        {s.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </section>
  ));
  return (
    <Layout>
      <h2 className="text-xl font-semibold">{P.title}</h2>
      <p className="text-zinc-300">{P.intro}</p>
      {sections}
      <a className={secondaryClass} href="/">
        {text.backHome}
      </a>
    </Layout>
  );
}
