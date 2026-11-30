"use client";
// The account page: who you are, what you use Chalkify for (your starter drawings), today's use against the daily
// limits, and your data: download it, sign out, delete it. Same look as the site (light, one card per group).
import { ArrowLeft, Check, Download, LogOut, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { browserData, release } from "@/account/local";
import { authClient } from "@/auth/client";
import { signInWithGoogle } from "@/auth/google";
import { Logo } from "@/components/site/Logo";
import { en } from "@/i18n/en";
import { SITE_ROUTES } from "@/site/routes";

const t = en.account;
type Kind = keyof typeof t.kinds;
type Usage = Record<keyof typeof t.usage, { used: number; limit: number }>;

export interface TalkRow { id: string; title: string; kind: keyof typeof t.talkKinds; updatedAt: string; summary?: { topics: string[]; drawn: number; first: string | null } }

export interface RecordingRow { talk: string; startedAt: number; durationMs: number; bytes: number }

export interface AccountProps {
  user: { id: string; name: string; email: string; image: string | null; kinds: string[] };
  usage: Usage;
  talks: TalkRow[];
  recordings: RecordingRow[];
  storage: { used: number; limit: number };
}

/** One fixed format (not the reader's locale or zone): the server renders it, the browser must render the same. */
const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const card = "rounded-[24px] border border-s-line bg-s-card p-6 sm:p-7";
const h2 = "text-[15px] font-medium text-s-ink";
const quiet = "flex h-11 items-center gap-2 rounded-3xl border border-s-line px-5 text-[14.5px] font-medium text-s-ink transition-colors duration-150 hover:bg-[#f4f3f0] disabled:cursor-progress disabled:opacity-60";

export function AccountPage({ user, usage, talks: initialTalks, recordings: initialRecs, storage }: AccountProps) {
  const [talks, setTalks] = useState(initialTalks);
  const [recs, setRecs] = useState(initialRecs);
  const [used, setUsed] = useState(storage.used);
  const titleOf = (talk: string) => initialTalks.find((x) => x.id === talk)?.title ?? t.talkKinds.board;
  const forgetRec = async (r: RecordingRow) => {
    const ok = await fetch(`/api/recordings/${encodeURIComponent(r.talk)}`, { method: "DELETE", headers: { "x-chalkify-owner": user.id } }).then((x) => x.ok, () => false);
    if (ok) { setRecs((rs) => rs.filter((x) => x.talk !== r.talk)); setUsed((u) => Math.max(0, u - r.bytes)); }
  };
  const forget = async (id: string) => {
    const ok = await fetch(`/api/talks/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => r.ok, () => false);
    if (ok) setTalks((ts) => ts.filter((x) => x.id !== id));
  };
  const router = useRouter();
  const leave = () => { router.replace("/"); router.refresh(); };
  const [kinds, setKinds] = useState<Kind[]>(() => user.kinds.filter((k): k is Kind => k in t.kinds));
  const [kindNote, setKindNote] = useState("");
  const [out, setOut] = useState(false);
  const [del, setDel] = useState<"idle" | "ask" | "busy" | "fresh" | "failed">("idle");

  // Saves go one after another, each sending the set as it is by then, so quick presses can't land out of order.
  const saving = useRef(Promise.resolve());
  const latest = useRef(kinds);
  const saved = useRef(kinds);
  /** Any mix: each press adds or takes away one, saved whole (and put back to the last saved set if it fails). */
  const toggle = (k: Kind) => {
    const next = latest.current.includes(k) ? latest.current.filter((x) => x !== k) : [...latest.current, k];
    latest.current = next;
    setKinds(next);
    setKindNote("");
    saving.current = saving.current.then(async () => {
      const want = latest.current;
      if (want === saved.current) return;
      const ok = await fetch("/api/me/kind", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kinds: want }) }).then((r) => r.ok, () => false);
      if (ok) { saved.current = want; if (latest.current === want) setKindNote(t.saved); }
      else { latest.current = saved.current; setKinds(saved.current); setKindNote(t.failed); }
    });
  };

  const signOut = async () => {
    setOut(true);
    await authClient.signOut().catch(() => null);
    // Their talks are in the account; this browser keeps nothing of theirs.
    await release(browserData(), user.id).catch(() => undefined);
    leave();
  };

  const remove = async () => {
    setDel("busy");
    const r = await authClient.deleteUser().catch(() => ({ error: { code: "NETWORK" } }));
    if (!r.error) { await release(browserData(), user.id).catch(() => undefined); return leave(); }
    setDel(r.error.code === "SESSION_EXPIRED" ? "fresh" : "failed");
  };

  const again = async () => {
    await authClient.signOut().catch(() => null);
    await signInWithGoogle(SITE_ROUTES.account);
  };

  return (
    <div data-site className="min-h-dvh">
      <header className="mx-auto flex max-w-[760px] items-center justify-between px-5 py-5">
        <Link href="/" aria-label={en.site.home} className="rounded-lg"><Logo /></Link>
        <Link href={SITE_ROUTES.start} className="flex items-center gap-1.5 rounded-lg text-[14px] text-s-muted transition-colors duration-150 hover:text-s-ink">
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.8} />
          {t.back}
        </Link>
      </header>

      <main id="main" className="mx-auto flex max-w-[760px] flex-col gap-4 px-5 pb-20 pt-6">
        <h1 className="sr-only">{t.title}</h1>
        <section aria-label={user.name} className={`${card} flex items-center gap-4`}>
          {user.image
            // eslint-disable-next-line @next/next/no-img-element -- a Google avatar URL; next/image would need its host allow-listed for no gain
            ? <img src={user.image} alt="" referrerPolicy="no-referrer" className="size-12 rounded-full" />
            : <span aria-hidden className="grid size-12 place-items-center rounded-full bg-s-indigo-soft text-[18px] font-medium text-s-indigo">{user.name.slice(0, 1).toUpperCase()}</span>}
          <div className="min-w-0">
            <p className="truncate text-[17px] font-medium text-s-ink">{user.name}</p>
            <p className="truncate text-[14px] text-s-muted">{user.email}</p>
          </div>
        </section>

        <section aria-labelledby="use" className={card}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="use" className={h2}>{t.use}</h2>
            <p role="status" className="text-[13px] text-s-muted">{kindNote}</p>
          </div>
          <p className="mt-1 text-[14px] text-s-muted">{t.useHint}</p>
          <div role="group" aria-labelledby="use" className="mt-4 grid gap-2 sm:grid-cols-3">
            {(Object.keys(t.kinds) as Kind[]).map((k) => (
              <button key={k} type="button" aria-pressed={kinds.includes(k)} onClick={() => toggle(k)}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-s-line text-[14.5px] font-medium text-s-ink transition-colors duration-150 hover:bg-[#f7f6f3] aria-pressed:border-s-indigo aria-pressed:bg-s-indigo-soft aria-pressed:text-s-indigo">
                <Check aria-hidden className="size-4 opacity-0 transition-opacity duration-150 [[aria-pressed=true]>&]:opacity-100" strokeWidth={2.2} />
                {t.kinds[k]}
              </button>
            ))}
          </div>
        </section>

        <section aria-labelledby="talks" className={card}>
          <h2 id="talks" className={h2}>{t.talks}</h2>
          {talks.length === 0
            ? <p className="mt-2 text-[14px] text-s-muted">{t.noTalks}</p>
            : (
              <ul className="mt-3 divide-y divide-s-line">
                {talks.map((x) => (
                  <li key={x.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] text-s-ink">{x.title || t.talkKinds.board}</p>
                      <p className="text-[13px] text-s-muted">{t.talkKinds[x.kind]} · {when(x.updatedAt)}</p>
                    </div>
                    <Link href={`/board?s=${encodeURIComponent(x.id)}`} className="h-9 rounded-3xl border border-s-line px-4 text-[14px] font-medium leading-9 text-s-ink transition-colors duration-150 hover:bg-[#f4f3f0]">{t.open}</Link>
                    <button type="button" onClick={() => forget(x.id)} aria-label={t.removeTalk(x.title)} title={t.removeTalk(x.title)} className="grid size-9 place-items-center rounded-full text-s-muted transition-colors duration-150 hover:bg-[#f4f3f0] hover:text-s-ink">
                      <X aria-hidden className="size-4" strokeWidth={1.8} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <section aria-labelledby="recs" className={card}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="recs" className={h2}>{t.recordings}</h2>
            <p className="text-[13px] tabular-nums text-s-muted">{t.storage(used, storage.limit)}</p>
          </div>
          {recs.length === 0
            ? <p className="mt-2 text-[14px] text-s-muted">{t.noRecordings}</p>
            : (
              <ul className="mt-3 divide-y divide-s-line">
                {recs.map((r) => (
                  <li key={r.talk} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] text-s-ink">{titleOf(r.talk)}</p>
                      <p className="text-[13px] text-s-muted">{when(new Date(r.startedAt).toISOString())} · {t.minutes(r.durationMs)}</p>
                    </div>
                    <Link href={`/playback?s=${encodeURIComponent(r.talk)}`} className="h-9 rounded-3xl border border-s-line px-4 text-[14px] font-medium leading-9 text-s-ink transition-colors duration-150 hover:bg-[#f4f3f0]">{t.play}</Link>
                    <button type="button" onClick={() => forgetRec(r)} aria-label={t.removeRecording(titleOf(r.talk))} title={t.removeRecording(titleOf(r.talk))} className="grid size-9 place-items-center rounded-full text-s-muted transition-colors duration-150 hover:bg-[#f4f3f0] hover:text-s-ink">
                      <X aria-hidden className="size-4" strokeWidth={1.8} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <section aria-labelledby="today" className={card}>
          <h2 id="today" className={h2}>{t.today}</h2>
          <dl className="mt-3 divide-y divide-s-line">
            {(Object.keys(t.usage) as (keyof Usage)[]).map((k) => (
              <div key={k} className="flex items-center justify-between py-2.5 text-[14.5px]">
                <dt className="text-s-ink-2">{t.usage[k]}</dt>
                <dd className="tabular-nums text-s-muted">{t.of(usage[k].used, usage[k].limit)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="data" className={card}>
          <h2 id="data" className={h2}>{t.data}</h2>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="/api/me/export" download className={quiet}><Download aria-hidden className="size-4" strokeWidth={1.8} />{t.download}</a>
            <button type="button" onClick={signOut} disabled={out} aria-busy={out} className={quiet}><LogOut aria-hidden className="size-4" strokeWidth={1.8} />{out ? t.signingOut : t.signOut}</button>
            {del === "idle" && <button type="button" onClick={() => setDel("ask")} className={`${quiet} text-[#b42318] hover:bg-[#fdf1f0]`}><Trash2 aria-hidden className="size-4" strokeWidth={1.8} />{t.delete}</button>}
          </div>
          {del !== "idle" && (
            <div role="alertdialog" aria-labelledby="del-ask" className="mt-4 rounded-2xl border border-[#f3c9c4] bg-[#fdf5f4] p-4">
              <p id="del-ask" className="text-[14.5px] text-s-ink">{del === "fresh" ? t.deleteFresh : del === "failed" ? t.failed : t.deleteAsk}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {del === "fresh"
                  ? <button type="button" onClick={again} className="h-10 rounded-3xl bg-s-dark px-5 text-[14px] font-medium text-white">{t.signInAgain}</button>
                  : <button type="button" onClick={remove} disabled={del === "busy"} aria-busy={del === "busy"} autoFocus className="h-10 rounded-3xl bg-[#b42318] px-5 text-[14px] font-medium text-white disabled:cursor-progress disabled:opacity-70">{del === "busy" ? t.deleting : t.deleteYes}</button>}
                <button type="button" onClick={() => setDel("idle")} disabled={del === "busy"} className="h-10 rounded-3xl px-4 text-[14px] text-s-muted hover:text-s-ink">{t.cancel}</button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
