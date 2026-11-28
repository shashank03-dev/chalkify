"use client";
// What setup will use, folded under the summary (one tap to open): for a lesson, the points the board will track (reword
// or remove) and the things it will draw; for a demo, the inferred bits to confirm, the system and its pictures in the
// house style, and the brand colours with why. One line for any change ("add a slide on clouds"), each change undoable;
// the Mic check; and, after a demo, what the board drew live that the brief didn't have.
import { ChevronDown, X } from "lucide-react";
import { useMemo, useState } from "react";
import { fromTopics } from "@/board/roadmap";
import { buildShape } from "@/board/tldrawPort";
import type { DemoPack } from "@/demo/pack";
import { change, undo, type Bowl } from "@/setup/bowl";
import { addAlias, addLive, aliasSuggestions, checkInline, confirmPending, LIVE_KEY, namesOf, previewItems, talkTopics, type LiveEntry, type Pending } from "@/setup/demo";
import { removeItem, reword } from "@/setup/lesson";
import { lessonPreview, type LessonPlan } from "@/setup/understand";
import { en } from "@/i18n/en";
import { MicCheck } from "./MicCheck";

const t = en.setup, d = en.setup.demoSetup;
const field = "w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-muted focus-visible:border-primary";
const btn = "inline-flex h-9 items-center rounded-full border border-border bg-surface px-4 text-sm font-medium text-ink motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50";

/** One drawing, drawn by the board's own renderer (the house style). */
function Drawing({ item, seed, label }: { item: Parameters<typeof buildShape>[0]; seed: string; label: string }) {
  const svg = useMemo(() => String(buildShape(item, seed)?.props.svg ?? ""), [item, seed]);
  return <div role="img" aria-label={label} className="text-ink [&>svg]:h-auto [&>svg]:max-h-56 [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}

async function post(url: string, body: unknown): Promise<Record<string, unknown> | null> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r?.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : null;
}

export function Review({ bowl, setBowl }: { bowl: Bowl; setBowl: (f: (b: Bowl) => Bowl) => void }) {
  const u = bowl.result!;
  const [live, setLive] = useState<LiveEntry[]>(() => {
    try { return JSON.parse(localStorage.getItem(LIVE_KEY(bowl.session)) ?? "[]") as LiveEntry[]; } catch { return []; }
  });
  // Folded, unless there is something from the last talk to offer back; then it stays as they leave it.
  const [open, setOpen] = useState(() => live.length > 0);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const lesson = u.kind === "lesson" ? u.lesson : undefined, pack = u.kind === "demo" ? u.demo?.pack : undefined;
  const setLesson = (l: LessonPlan) => setBowl((b) => change(b, { ...b.result!, lesson: l }));
  const setPack = (p: DemoPack, pending?: Pending[]) => setBowl((b) => {
    const c = checkInline(p);
    return change(b, { ...b.result!, demo: { pack: p, pending: pending ?? b.result!.demo!.pending, ...(c.ok ? {} : { problems: c.problems }) } });
  });

  const revise = async () => {
    if (!feedback.trim()) return;
    setBusy(true);
    const r = await post("/api/setup/revise", lesson ? { kind: "lesson", lesson, feedback } : { pack, feedback });
    const applied = (r?.applied as string[] | undefined) ?? [];
    if (applied.length && r?.lesson) { setLesson(r.lesson as LessonPlan); setFeedback(""); setNote(t.changed(applied.join(", "))); }
    else if (applied.length && r?.pack) { setPack(r.pack as DemoPack); setFeedback(""); setNote(t.changed(applied.join(", "))); }
    else setNote(r?.problems ? d.refused((r.problems as string[])[0]!) : t.unchanged);
    setBusy(false);
  };
  const handleLive = (e: LiveEntry, add: boolean) => {
    if (add && pack) setPack(addLive(pack, e));
    const rest = live.filter((x) => x !== e);
    setLive(rest);
    try { localStorage.setItem(LIVE_KEY(bowl.session), JSON.stringify(rest)); } catch { /* nothing to keep */ }
  };

  const roadmap = lesson ? lesson.roadmap : pack ? fromTopics(pack.product.name, talkTopics(pack)) : null;
  const preview = pack ? previewItems(pack) : null, picture = lesson ? lessonPreview(lesson) : null;
  const names = pack ? namesOf(pack) : [];
  const partLabel = (id: string) => pack?.system?.parts.find((p) => p.id === id)?.label ?? id;

  return (
    <details data-testid="review" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="group rounded-2xl border border-border bg-surface open:pb-2">
      <summary className="flex h-12 cursor-pointer list-none items-center px-4 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{t.review}</span>
        <ChevronDown aria-hidden className="size-4 text-muted motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-6 border-t border-border px-4 pt-4">
        {lesson && (
          <section aria-labelledby="review-points" className="flex flex-col gap-2" data-testid="setup-roadmap">
            <div>
              <h2 id="review-points" className="text-sm font-semibold">{t.points}</h2>
              <p className="text-sm text-muted">{lesson.roadmap.items.length ? t.pointsHint : t.noPoints}</p>
            </div>
            {lesson.roadmap.items.length > 0 && (
              <ol className="flex flex-col divide-y divide-border rounded-xl border border-border">
                {lesson.roadmap.items.map((i) => (
                  <li key={i.id} className="flex h-11 items-center gap-2 pl-4 pr-1.5 text-sm">
                    {editing === i.id ? (
                      <input autoFocus defaultValue={i.title} aria-label={t.rename(i.title)} data-testid="setup-reword"
                        onBlur={(e) => { setLesson({ ...lesson, roadmap: reword(lesson.roadmap, i.id, e.target.value) }); setEditing(null); }}
                        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setEditing(null); }}
                        className="h-8 min-w-0 flex-1 rounded-lg bg-surface-2 px-2 outline-none" />
                    ) : (
                      <button type="button" onClick={() => setEditing(i.id)} aria-label={t.rename(i.title)} className="min-w-0 flex-1 truncate text-left text-ink">{i.title}</button>
                    )}
                    <button type="button" onClick={() => setLesson({ ...lesson, roadmap: removeItem(lesson.roadmap, i.id) })} aria-label={t.remove(i.title)}
                      className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink [&_svg]:size-4"><X aria-hidden /></button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
        {picture && (
          <figure className="flex flex-col gap-2 rounded-2xl border border-border bg-[var(--c-paper)] p-4" data-testid="lesson-things">
            <figcaption className="text-sm font-semibold">{t.things}</figcaption>
            <Drawing item={picture} seed={`${bowl.session}-lesson`} label={t.things} />
          </figure>
        )}

        {pack && u.demo && (
          <section aria-labelledby="demo-brief" className="flex flex-col gap-5" data-testid="demo-brief">
            <h2 id="demo-brief" className="sr-only">{d.library}</h2>
            {u.demo.problems?.length ? <p role="alert" data-testid="demo-problems" className="text-sm text-danger">{d.refused(u.demo.problems[0]!)}</p> : null}
            {u.demo.pending.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">{d.confirmTitle}</h3>
                <p className="text-sm text-muted">{d.confirmHint}</p>
                <ul className="flex flex-col divide-y divide-border rounded-xl border border-border" data-testid="demo-pending">
                  {u.demo.pending.map((p) => (
                    <li key={p.key} className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm">
                      <span className="min-w-0 flex-1 text-ink">{p.text}</span>
                      {p.kind === "part" && !p.part.picture ? <span className="text-xs text-muted">{d.noPicture}</span>
                        : <button type="button" onClick={() => setPack(confirmPending(pack, p), u.demo!.pending.filter((y) => y.key !== p.key))} className={btn + " h-8 px-3"}>{d.confirm}</button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {u.brand && u.brand.length > 0 && (
              <div className="flex flex-col gap-2" data-testid="demo-brand">
                <h3 className="text-sm font-semibold">{t.brand}</h3>
                <ul className="flex flex-col gap-1.5 text-sm text-ink">
                  {u.brand.map((c) => (
                    <li key={c.input} className="flex items-center gap-2">
                      <span aria-hidden className="size-4 shrink-0 rounded-full border border-border" style={{ background: c.use ?? c.input }} />
                      {t.brandLine(c.input, c.use, c.verdict, t.brandFrom[c.from] ?? c.from)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {preview?.system && (
              <figure className="flex flex-col gap-2 rounded-2xl border border-border bg-[var(--c-paper)] p-4">
                <figcaption className="text-sm font-semibold">{d.system}</figcaption>
                <Drawing item={preview.system} seed={`${bowl.session}-system`} label={d.system} />
              </figure>
            )}
            {preview && preview.pictures.length > 0 && (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="demo-pictures">
                {preview.pictures.map((p) => (
                  <li key={p.id} className="flex flex-col items-center gap-1 rounded-xl border border-border bg-[var(--c-paper)] p-3">
                    <Drawing item={p.item} seed={`${bowl.session}-${p.id}`} label={partLabel(p.id)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-labelledby="review-change" className="flex flex-col gap-2">
          <h2 id="review-change" className="text-sm text-ink" data-testid="demo-ask">{t.ask}</h2>
          <textarea aria-label={t.feedback} data-testid="demo-feedback" rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value.slice(0, 500))} placeholder={t.feedbackHint} className={field} />
          <MicCheck roadmap={null} label={t.speak} testId="feedback-mic" onLine={(line) => setFeedback((x) => `${x} ${line}`.trim().slice(0, 500))} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void revise()} disabled={!feedback.trim() || busy} data-testid="demo-change" className={btn}>{busy ? t.changing : t.change}</button>
            <button type="button" onClick={() => setBowl(undo)} disabled={!bowl.history.length} data-testid="demo-undo" className={btn}>{t.undo}</button>
          </div>
          {note && <p role="status" data-testid="demo-note" className="text-sm text-muted">{note}</p>}
        </section>

        {pack && live.length > 0 && (
          <section aria-labelledby="demo-live" className="flex flex-col gap-2" data-testid="demo-live">
            <h2 id="demo-live" className="text-sm font-semibold">{d.live}</h2>
            <p className="text-sm text-muted">{d.liveHint}</p>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm">
              <span className="min-w-0 flex-1 text-ink">{d.liveItem(live[0]!.title, live[0]!.words)}</span>
              <button type="button" onClick={() => handleLive(live[0]!, true)} className={btn + " h-8 px-3"}>{d.add}</button>
              <button type="button" onClick={() => handleLive(live[0]!, false)} className={btn + " h-8 px-3"}>{d.skip}</button>
            </div>
          </section>
        )}

        <section aria-labelledby="setup-mic" className="flex flex-col gap-2">
          <div>
            <h2 id="setup-mic" className="text-sm font-semibold">{t.micCheck}</h2>
            <p className="text-sm text-muted">{t.micHint}</p>
          </div>
          <MicCheck roadmap={roadmap} names={names} keyterms={names} extra={(line) => pack && (
            <div className="mt-1 flex flex-wrap gap-2">
              {aliasSuggestions(line, pack).map((a) => (
                <button key={a.heard + a.target} type="button" onClick={() => setPack(addAlias(pack, a.target, a.heard))} data-testid="demo-alias" className={btn + " h-7 px-3 text-xs"}>{d.alias(a.heard, a.label)}</button>
              ))}
            </div>
          )} />
        </section>
      </div>
    </details>
  );
}
