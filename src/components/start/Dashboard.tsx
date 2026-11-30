"use client";
// The signed-in home (/start), laid out like Despo's: a quiet sidebar (the mark, the one main action, the sections,
// who is signed in) and the work on the right. Talks first, each opening its board; recordings beside them. A new
// talk starts from "New talk" (/start/new), and a setup left half-done in this tab can be picked up again.
import { NotebookText, Play, Plus, Share2, X, Zap } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RecordingRow, TalkRow } from "@/components/account/AccountPage";
import { Logo } from "@/components/site/Logo";
import { siteFonts } from "@/components/site/fonts";
import { LOG_KEY, readLog, type LogEntry } from "@/board/talkLog";
import { BOWL_KEY, draftOf } from "@/setup/bowl";
import { newSession } from "@/setup/lesson";
import { en } from "@/i18n/en";
import { ShareDialog } from "./ShareDialog";

const t = en.home, k = en.account.talkKinds;
type Section = "talks" | "recordings";

/** One fixed format (not the reader's locale or zone): the server renders it, the browser must render the same. */
const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const noop = () => () => {};
/** The setup draft in this tab, as stored (a string keeps the snapshot stable); null on the server. */
const readDraft = () => { try { return window.sessionStorage.getItem(BOWL_KEY); } catch { return null; } };

export interface DashboardProps {
  user: { name: string; email: string; image: string | null };
  talks: TalkRow[];
  recordings: RecordingRow[];
  /** Bytes this person's board and recordings use in storage, and their cap. */
  storage: { used: number; limit: number };
}

export function Dashboard({ user, talks: initialTalks, recordings: initialRecs, storage }: DashboardProps) {
  const router = useRouter();
  const [section, setSection] = useState<Section>("talks");
  const [talks, setTalks] = useState(initialTalks);
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const draft = draftOf(useSyncExternalStore(noop, readDraft, () => null));
  const [recordings, setRecordings] = useState(initialRecs);
  const [used, setUsed] = useState(storage.used);
  const recorded = new Set(recordings.map((r) => r.talk));
  const titleOf = (id: string) => talks.find((x) => x.id === id)?.title || k.board;

  const newTalk = () => {
    try { window.sessionStorage.removeItem(BOWL_KEY); } catch { /* setup starts fresh anyway when storage is blocked */ }
    router.push("/start/new");
  };
  /** No prep: a fresh talk straight onto the board. */
  const startBlank = () => {
    try { window.sessionStorage.removeItem(BOWL_KEY); } catch { /* nothing to clear */ }
    router.push(`/board?s=${encodeURIComponent(newSession())}`);
  };
  const [log, setLog] = useState<TalkRow | null>(null);
  const [sharing, setSharing] = useState<TalkRow | null>(null);
  const forget = async (id: string) => {
    const ok = await fetch(`/api/talks/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => r.ok, () => false);
    setAsking(null);
    if (ok) setTalks((ts) => ts.filter((x) => x.id !== id));
    else setNote(t.failed);
  };
  const forgetRec = async (r: RecordingRow) => {
    const ok = await fetch(`/api/recordings/${encodeURIComponent(r.talk)}`, { method: "DELETE" }).then((x) => x.ok, () => false);
    setAsking(null);
    if (ok) { setRecordings((rs) => rs.filter((x) => x.talk !== r.talk)); setUsed((u) => Math.max(0, u - r.bytes)); }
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
        <button type="button" onClick={startBlank} data-testid="start-blank" title={t.startBlankHint} className="dash-blank">
          <Zap aria-hidden className="size-4" strokeWidth={1.8} />{t.startBlank}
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

      <main id="main" className="min-w-0 px-4 pb-36 pt-2 sm:px-8 lg:px-10 lg:pb-16 lg:pt-10">
        <header className="flex items-baseline gap-3 pb-5">
          <h1 className="text-[24px] font-medium tracking-[-0.02em] text-s-ink">{section === "talks" ? t.talks : t.recordings}</h1>
          <span className="text-[14px] tabular-nums text-s-faint">{section === "talks" ? talks.length : recordings.length}</span>
          {section === "recordings" && <span data-testid="storage" className="text-[13px] tabular-nums text-s-muted">{en.account.storage(used, storage.limit)}</span>}
          <p role="status" className="ml-auto text-[13px] text-s-red">{note}</p>
        </header>

        {section === "talks" ? (
          <ul data-testid="talks" className="dash-grid">
            {draft !== null && (
              <li className="dash-card dash-draft">
                <span className="dash-kind">{t.draft}</span>
                <p className="dash-title">{draft.title}</p>
                <p className="mt-2 text-[13px] text-s-muted">{t.draftHint(draft.n)}</p>
                <Link href="/start/new" className="dash-stretch rounded-[20px]">{t.resume}<span aria-hidden> →</span></Link>
              </li>
            )}
            {talks.map((x) => (
              <li key={x.id} className="dash-card">
                <span className="dash-kind">{k[x.kind]}</span>
                <Link href={`/board?s=${encodeURIComponent(x.id)}`} aria-label={t.open(x.title || k.board)} className="dash-title dash-stretch rounded-[20px]">{x.title || k.board}</Link>
                {/* The topics covered, but not the talk's own name again (a talk named by its first topic said it twice). */}
                {(() => { const more = x.summary?.topics.filter((tp) => tp.trim().toLowerCase() !== (x.title || "").trim().toLowerCase()) ?? []; return more.length > 0 && (
                  <p className="mt-2 line-clamp-2 text-[13px] leading-[1.45] text-s-ink-2">{more.join(" · ")}</p>
                ); })()}
                <p className="mt-auto flex flex-wrap items-center gap-x-2 pt-4 text-[13px] text-s-muted">
                  {t.edited(when(x.updatedAt))}
                  {!!x.summary?.drawn && <><span aria-hidden>·</span>{t.drawings(x.summary.drawn)}</>}
                  {recorded.has(x.id) && <><span aria-hidden>·</span>{t.recorded}</>}
                </p>
                <div className="flex flex-wrap gap-x-4">
                  {(!!x.summary?.drawn || !!x.summary?.topics.length) && (
                    <button type="button" onClick={() => setLog(x)} className="dash-log"><NotebookText aria-hidden className="size-3.5" strokeWidth={1.8} />{t.seeLog}</button>
                  )}
                  <button type="button" onClick={() => setSharing(x)} aria-label={en.share.open(x.title || k.board)} className="dash-log"><Share2 aria-hidden className="size-3.5" strokeWidth={1.8} />{en.share.button}</button>
                </div>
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
                {asking === `rec:${r.talk}` ? (
                  <div role="alertdialog" aria-label={t.removeRecAsk} className="dash-ask">
                    <p className="text-[13px] text-s-ink">{t.removeRecAsk}</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" autoFocus onClick={() => void forgetRec(r)} className="h-8 rounded-2xl bg-s-red px-3 text-[13px] font-medium text-white">{t.removeYes}</button>
                      <button type="button" onClick={() => setAsking(null)} className="h-8 rounded-2xl px-3 text-[13px] text-s-muted hover:text-s-ink">{t.cancel}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setAsking(`rec:${r.talk}`)} aria-label={en.account.removeRecording(titleOf(r.talk))} title={en.account.removeRecording(titleOf(r.talk))} className="dash-x">
                    <X aria-hidden className="size-4" strokeWidth={1.8} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {section === "talks" && !talks.length && draft === null && (
          <Empty title={t.noTalks} hint={t.noTalksHint} action={<button type="button" onClick={newTalk} className="s-key"><Plus aria-hidden className="size-4" strokeWidth={2} />{t.newTalk}</button>} />
        )}
        {section === "recordings" && !recordings.length && <Empty title={t.noRecordings} hint={t.noRecordingsHint} />}
      </main>
      {log && <TalkLog talk={log} onClose={() => setLog(null)} />}
      {sharing && <ShareDialog talk={sharing.id} title={sharing.title || k.board} onClose={() => setSharing(null)} />}
    </div>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** A talk's log: the topics it covered, then each line said with what was drawn for it. Loaded when opened. */
function TalkLog({ talk, onClose }: { talk: TalkRow; onClose: () => void }) {
  const [entries, setEntries] = useState<LogEntry[] | "failed" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    fetch(`/api/talks/${encodeURIComponent(talk.id)}`)
      .then((r) => (r.ok && r.status !== 204 ? r.json() : { keys: {} }))
      .then((b: { keys?: Record<string, string> }) => { if (live) setEntries(readLog(b.keys?.[LOG_KEY(talk.id)])); }, () => { if (live) setEntries("failed"); });
    return () => { live = false; };
  }, [talk.id]);
  const title = talk.title || k.board;
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="log-title" data-testid="talk-log" className="dash-dialog">
      <div className="flex items-start justify-between gap-4 border-b border-s-line px-6 pb-4 pt-5">
        <h2 id="log-title" className="text-[17px] font-medium text-s-ink">{t.logTitle(title)}</h2>
        <button type="button" onClick={() => dialog.current?.close()} aria-label={t.closeLog} className="dash-x !static !opacity-100"><X aria-hidden className="size-4" strokeWidth={1.8} /></button>
      </div>
      <div className="max-h-[min(70dvh,640px)] overflow-y-auto px-6 pb-6 pt-4">
        {!!talk.summary?.topics.length && (
          <section aria-labelledby="log-covered" className="pb-4">
            <h3 id="log-covered" className="pb-2 text-[12px] font-medium text-s-faint">{t.covered}</h3>
            <ol className="flex flex-wrap gap-1.5">{talk.summary.topics.map((x, i) => <li key={i} className="rounded-full bg-s-sunk px-3 py-1 text-[13px] text-s-ink-2">{x}</li>)}</ol>
          </section>
        )}
        <h3 className="pb-2 text-[12px] font-medium text-s-faint">{t.drawn}</h3>
        {entries === null ? <p className="text-[14px] text-s-muted">{t.logLoading}</p>
          : entries === "failed" ? <p role="alert" className="text-[14px] text-s-red">{t.logFailed}</p>
          : entries.length === 0 ? <p className="text-[14px] text-s-muted">{t.logEmpty}</p>
          : (
            <ol className="flex flex-col">
              {entries.map((e, i) => (
                <li key={i} className="grid grid-cols-[64px_1fr] gap-3 border-t border-s-line py-3 first:border-t-0">
                  <time className="pt-0.5 text-[12px] tabular-nums text-s-faint">{clock(e.at)}</time>
                  <div className="min-w-0">
                    <p className="text-[14px] leading-[1.45] text-s-ink">“{e.said}”</p>
                    <p className="mt-1 text-[13px] text-s-muted">{e.drew.join(" · ")}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
      </div>
    </dialog>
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
