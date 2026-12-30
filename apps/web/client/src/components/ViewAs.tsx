import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getJson, sendApi, type Viewing } from "../session.js";
import { text } from "../text.js";
import { classText } from "./classColors.js";
import { RankGlyph, RankMark, type Rank } from "./RankBadge.js";

// View as (staging only; the MVP canvas's "View as (staging)" page): the
// account menu's entry, the picker and the amber bar. Every check is the
// server's; these only draw what it answers.

const V = text.viewAs;
type Candidate = Omit<Viewing, "guildName">;
type PickerData = { guild: { id: string; name: string }; people: Candidate[] };

const RANKED: Partial<Record<Viewing["rank"], Rank>> = { OFFICER: "OFFICER", RAIDER: "RAIDER", TRIAL: "TRIAL" };

/** After a change the whole page reloads, so nothing drawn as the last person stays. */
const reload = () => window.location.reload();

function Eye() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** The account menu's first item, for leaders on staging. */
export function ViewAsMenuItem({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex min-h-11 items-center gap-2 rounded-[10px] px-2 text-left font-medium text-zinc-100 hover:bg-zinc-900">
      <Eye />
      <span className="grow">{V.menuItem}</span>
      <span className="rounded bg-[#fbbf24] px-1.5 text-[10px] leading-4 font-bold tracking-wide text-[#1c1407]">{V.staging}</span>
    </button>
  );
}

/** The solid amber bar above the top bar on every page while viewing as someone. */
export function ViewAsBar({ viewing, onSomeoneElse }: { viewing: Viewing; onSomeoneElse: () => void }) {
  const [busy, setBusy] = useState(false);
  const back = async () => {
    setBusy(true);
    await sendApi("DELETE", "/api/view-as");
    reload();
  };
  const rank = RANKED[viewing.rank];
  const sub = V.sub(V.rank[viewing.rank], viewing.team);
  const last = viewing.name.split(" ").at(-1) ?? viewing.name;
  return (
    <section aria-label={V.barLabel} className="sticky top-0 z-30 flex h-12 items-center gap-2.5 bg-[#fbbf24] px-4 text-[#1c1407] lg:px-8">
      <Eye />
      <p className="flex min-w-0 grow flex-col leading-tight sm:flex-row sm:items-center sm:gap-2">
        <span className="truncate">
          {`${V.bar} `}
          <strong className="hidden sm:inline">{viewing.name}</strong>
          <strong className="sm:hidden">{last}</strong>
        </span>
        {rank && (
          <span className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#1c1407] text-[#fbbf24] sm:inline-flex" aria-hidden="true">
            <RankGlyph rank={rank} size={14} />
          </span>
        )}
        <span className="truncate text-xs sm:text-sm">{sub}</span>
        <span className="hidden truncate text-sm opacity-75 xl:inline">{V.note}</span>
      </p>
      {rank && (
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#1c1407] text-[#fbbf24] sm:hidden" aria-hidden="true">
          <RankGlyph rank={rank} size={14} />
        </span>
      )}
      <button type="button" onClick={onSomeoneElse} className="hidden min-h-9 shrink-0 rounded-lg border border-[#1c1407] px-3 text-sm font-semibold sm:inline-flex sm:items-center">
        {V.someoneElse}
      </button>
      <button type="button" disabled={busy} onClick={() => void back()} className="inline-flex min-h-9 shrink-0 items-center rounded-lg bg-[#1c1407] px-3 text-sm font-semibold text-[#fbbf24] disabled:opacity-70">
        {V.backToMe}
      </button>
    </section>
  );
}

type Filter = "all" | "OFFICER" | "RAIDER" | "TRIAL";

/** The picker: a 520 px dialog, a bottom sheet on phones. */
export function ViewAsPicker({ onClose }: { onClose: () => void }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ["view-as"],
    queryFn: async () => {
      const res = await getJson("/api/view-as");
      if (!res || !res.ok) return undefined;
      return (await res.json()) as PickerData;
    },
  });
  useEffect(() => {
    search.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  const data = list.data;
  const people = data?.people ?? [];
  const count = (f: Filter) => (f === "all" ? people.length : people.filter((p) => p.rank === f).length);
  const shown = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    return people.filter((p) => (filter === "all" || p.rank === filter) && (!needle || p.name.toLocaleLowerCase().includes(needle)));
  }, [people, q, filter]);
  const pick = async (personId: string) => {
    if (!data) return;
    setBusy(true);
    setProblem(undefined);
    const sent = await sendApi("POST", "/api/view-as", { guildId: data.guild.id, personId });
    if (sent.status === "ok") return reload();
    setBusy(false);
    setProblem(V.failed);
  };
  const officer = async (p: Candidate) => {
    if (!data) return;
    setBusy(true);
    const sent = await sendApi("PUT", "/api/view-as/officer", { guildId: data.guild.id, personId: p.personId, on: p.rank !== "OFFICER" });
    setBusy(false);
    if (sent.status === "ok") await list.refetch();
    else setProblem(V.failed);
  };
  const chips: { f: Filter; label: string; rank?: Rank }[] = [
    { f: "all", label: V.all },
    { f: "OFFICER", label: V.officers, rank: "OFFICER" },
    { f: "RAIDER", label: V.raiders, rank: "RAIDER" },
    { f: "TRIAL", label: V.trials, rank: "TRIAL" },
  ];
  let body;
  if (list.isPending) body = <p className="px-5 py-4 text-sm text-muted" role="status">{V.loading}</p>;
  else if (!data) body = <p className="px-5 py-4 text-sm text-amber-200" role="alert">{V.failed}</p>;
  else if (people.length === 0) body = <p className="px-5 py-4 text-sm text-muted">{V.none}</p>;
  else if (shown.length === 0) body = <p className="px-5 py-4 text-sm text-muted" role="status">{V.noMatch}</p>;
  else
    body = (
      <ul className="flex flex-col divide-y divide-line overflow-y-auto">
        {shown.map((p) => {
          const rank = RANKED[p.rank];
          return (
            <li key={p.personId} className="flex min-h-13 items-center gap-3 px-5 py-1.5">
              <span className="flex min-w-0 grow flex-col">
                <span className="flex min-w-0 items-center">
                  <span className={`truncate font-medium ${classText(p.wowClass)}`}>{p.name}</span>
                  {rank && <RankMark rank={rank} />}
                </span>
                <span className="truncate text-[13px] text-muted">{V.sub(V.rank[p.rank], p.team)}</span>
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void officer(p)}
                aria-pressed={p.rank === "OFFICER"}
                aria-label={V.officerName(p.name)}
                title={V.officerTip}
                className={`me-2 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${
                  p.rank === "OFFICER" ? "border-[#475569] bg-[#1e2530] text-[#cbd5e1]" : "border-line text-muted"
                }`}
              >
                <span className={p.rank === "OFFICER" ? "text-[#cbd5e1]" : "text-zinc-500"}>
                  <RankGlyph rank="OFFICER" size={12} />
                </span>
                {V.officerChip}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void pick(p.personId)}
                aria-label={V.viewAsName(p.name)}
                className="min-h-11 shrink-0 rounded-lg border border-line px-3 text-sm font-semibold hover:bg-zinc-900"
              >
                {V.viewAs}
              </button>
            </li>
          );
        })}
      </ul>
    );
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 sm:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl border border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-w-[520px] sm:rounded-2xl"
      >
        <div className="flex flex-col gap-3 border-b border-line px-5 pt-5 pb-4">
          <div className="flex items-start gap-3">
            <h2 id={`${id}-t`} className="grow text-lg font-semibold">
              {V.title}
            </h2>
            <button type="button" onClick={onClose} className="-mt-2 -mr-2 min-h-11 min-w-11 rounded-lg text-xl text-muted hover:bg-zinc-900" aria-label={V.close}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className="text-sm text-zinc-300">{V.intro(data?.guild.name ?? "")}</p>
          <input
            ref={search}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={V.find}
            aria-label={V.find}
            className="min-h-11 rounded-lg border border-line bg-ground px-3"
          />
          <div role="group" aria-label={V.filters} className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <button
                key={c.f}
                type="button"
                aria-pressed={filter === c.f}
                onClick={() => setFilter(c.f)}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm ${filter === c.f ? "border-accent bg-accent-soft text-white" : "border-line text-zinc-300"}`}
              >
                {c.rank && <RankGlyph rank={c.rank} size={14} />}
                {c.label} <span className="text-muted">{count(c.f)}</span>
              </button>
            ))}
          </div>
          {problem && <p className="text-sm text-amber-200" role="alert">{problem}</p>}
        </div>
        {body}
      </div>
    </div>
  );
}
