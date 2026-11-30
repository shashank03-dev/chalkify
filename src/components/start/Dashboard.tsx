"use client";
// The signed-in home (/start), laid out like Despo's: a quiet sidebar (the mark, the one main action, the sections,
// who is signed in) and the work on the right. Talks first, each opening its board; recordings beside them. A new
// talk starts from "New talk" (/start/new), and a setup left half-done in this tab can be picked up again.
import { Play, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import type { RecordingRow, TalkRow } from "@/components/account/AccountPage";
import { Logo } from "@/components/site/Logo";
import { siteFonts } from "@/components/site/fonts";
import { BOWL_KEY } from "@/setup/bowl";
import { en } from "@/i18n/en";

const t = en.home, k = en.account.talkKinds;
type Section = "talks" | "recordings";

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const noop = () => () => {};
/** The setup draft in this tab, as stored (a string keeps the snapshot stable); null on the server. */
const readDraft = () => { try { return window.sessionStorage.getItem(BOWL_KEY); } catch { return null; } };

/** How much a draft holds; null when there is no draft worth offering back. */
function draftSize(raw: string | null): number | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw) as { pieces?: unknown[] };
    return Array.isArray(b.pieces) && b.pieces.length ? b.pieces.length : null;
  } catch { return null; }
}

export interface DashboardProps {
  user: { name: string; email: string; image: string | null };
  talks: TalkRow[];
  recordings: RecordingRow[];
}

export function Dashboard({ user, talks: initialTalks, recordings }: DashboardProps) {
  const router = useRouter();
  const [section, setSection] = useState<Section>("talks");
  const [talks, setTalks] = useState(initialTalks);
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const draft = draftSize(useSyncExternalStore(noop, readDraft, () => null));
  const recorded = new Set(recordings.map((r) => r.talk));
  const titleOf = (id: string) => talks.find((x) => x.id === id)?.title || k.board;

  const newTalk = () => {
    try { window.sessionStorage.removeItem(BOWL_KEY); } catch { /* setup starts fresh anyway when storage is blocked */ }
    router.push("/start/new");
  };
  const forget = async (id: string) => {
    const ok = await fetch(`/api/talks/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => r.ok, () => false);
    setAsking(null);
    if (ok) setTalks((ts) => ts.filter((x) => x.id !== id));
    else setNote(t.failed);
  };

  const nav: { id: Section; label: string; n: number }[] = [
    { id: "talks", label: t.talks, n: talks.length },
    { id: "recordings", label: t.recordings, n: recordings.length },
  ];

  return (
    <div data-site className={`${siteFonts} min-h-dvh lg:grid lg:grid-cols-[248px_1fr]`}>
      <aside className="dash-side">
        <div className="flex items-center justify-between gap-3 lg:block">
          <Link href="/" aria-label={en.site.home} className="inline-flex rounded-[10px] pl-1"><Logo /></Link>
          <Link href="/account" aria-label={t.account} className="rounded-full lg:hidden"><Avatar user={user} /></Link>
        </div>
        <button type="button" onClick={newTalk} data-testid="new-talk" className="s-key dash-new">
          <Plus aria-hidden className="size-4" strokeWidth={2} />{t.newTalk}
        </button>
        <nav aria-label={t.sections} className="dash-nav">
          {nav.map((n) => (
            <button key={n.id} type="button" aria-current={section === n.id ? "page" : undefined} onClick={() => setSection(n.id)} className="dash-tab">
              <span>{n.label}</span>
              <span className="tabular-nums text-s-faint">{n.n}</span>
            </button>
          ))}
        </nav>
        <Link href="/account" className="dash-me">
          <Avatar user={user} />
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-medium text-s-ink">{user.name}</span>
            <span className="block truncate text-[12.5px] text-s-muted">{user.email}</span>
          </span>
        </Link>
      </aside>

      <main id="main" className="min-w-0 px-4 pb-16 pt-2 sm:px-8 lg:px-10 lg:pt-10">
        <header className="flex items-baseline gap-3 pb-5">
          <h1 className="text-[24px] font-medium tracking-[-0.02em] text-s-ink">{section === "talks" ? t.talks : t.recordings}</h1>
          <span className="text-[14px] tabular-nums text-s-faint">{section === "talks" ? talks.length : recordings.length}</span>
          <p role="status" className="ml-auto text-[13px] text-s-red">{note}</p>
        </header>

        {section === "talks" ? (
          <ul data-testid="talks" className="dash-grid">
            {draft !== null && (
              <li className="dash-card dash-draft">
                <span className="dash-kind">{t.draft}</span>
                <p className="dash-title">{t.draftHint(draft)}</p>
                <Link href="/start/new" className="dash-stretch rounded-[20px]">{t.resume}<span aria-hidden> →</span></Link>
              </li>
            )}
            {talks.map((x) => (
              <li key={x.id} className="dash-card">
                <span className="dash-kind">{k[x.kind]}</span>
                <Link href={`/board?s=${encodeURIComponent(x.id)}`} aria-label={t.open(x.title || k.board)} className="dash-title dash-stretch rounded-[20px]">{x.title || k.board}</Link>
                <p className="mt-auto flex items-center gap-2 pt-4 text-[13px] text-s-muted">
                  {t.edited(when(x.updatedAt))}
                  {recorded.has(x.id) && <><span aria-hidden>·</span>{t.recorded}</>}
                </p>
                {asking === x.id ? (
                  <div role="alertdialog" aria-label={t.removeAsk} className="dash-ask">
                    <p className="text-[13px] text-s-ink">{t.removeAsk}</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" autoFocus onClick={() => void forget(x.id)} className="h-8 rounded-2xl bg-s-red px-3 text-[13px] font-medium text-white">{t.removeYes}</button>
                      <button type="button" onClick={() => setAsking(null)} className="h-8 rounded-2xl px-3 text-[13px] text-s-muted hover:text-s-ink">{t.cancel}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setAsking(x.id)} aria-label={t.remove(x.title || k.board)} title={t.remove(x.title || k.board)} className="dash-x">
                    <X aria-hidden className="size-4" strokeWidth={1.8} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <ul data-testid="recordings" className="dash-grid">
            {recordings.map((r) => (
              <li key={r.talk} className="dash-card">
                <span className="dash-kind">{en.account.minutes(r.durationMs)}</span>
                <Link href={`/playback?s=${encodeURIComponent(r.talk)}`} className="dash-title dash-stretch rounded-[20px]">{titleOf(r.talk)}</Link>
                <p className="mt-auto flex items-center gap-2 pt-4 text-[13px] text-s-muted">
                  <Play aria-hidden className="size-3.5" strokeWidth={2} />{t.play} · {when(new Date(r.startedAt).toISOString())}
                </p>
              </li>
            ))}
          </ul>
        )}

        {section === "talks" && !talks.length && draft === null && (
          <Empty title={t.noTalks} hint={t.noTalksHint} action={<button type="button" onClick={newTalk} className="s-key"><Plus aria-hidden className="size-4" strokeWidth={2} />{t.newTalk}</button>} />
        )}
        {section === "recordings" && !recordings.length && <Empty title={t.noRecordings} hint={t.noRecordingsHint} />}
      </main>
    </div>
  );
}

function Empty({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="dash-empty">
      <p className="text-[16px] font-medium text-s-ink">{title}</p>
      <p className="mt-1 max-w-[42ch] text-[14px] text-s-muted">{hint}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

function Avatar({ user }: { user: DashboardProps["user"] }) {
  return user.image
    // eslint-disable-next-line @next/next/no-img-element -- a Google avatar URL; next/image would need its host allow-listed for no gain
    ? <img src={user.image} alt="" referrerPolicy="no-referrer" className="size-8 shrink-0 rounded-full" />
    : <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-s-indigo-soft text-[14px] font-medium text-s-indigo">{user.name.slice(0, 1).toUpperCase()}</span>;
}
