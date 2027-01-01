"use client";
// Playback: a recorded talk plays back here, the voice with the board doing what it did, drawn by the
// same renderer as the MP4 download (src/playback/frame.ts). The scrubber has the roadmap's topics; clicking a drawing
// jumps to when it was said. Read from this browser, else from the account (a talk recorded on another device).
import { Download, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tldraw, type Editor } from "tldraw";
import "tldraw/tldraw.css";
import { CHALK_SHAPE_UTILS } from "@/canvas/shapes/ChalkShapes";
import { clockOf } from "@/board/roadmap";
import { timelineAudio } from "@/playback/audio";
import { IdbChunks, type ChunkStore, type Header, type Timed } from "@/playback/chunks";
import { CloudChunks, MirroredChunks } from "@/account/recordings";
import { useMe } from "@/components/account/Me";
import { exportSupport, makeVideo, VIDEO, type ExportSupport } from "@/playback/export";
import { FrameRenderer, type Fallback } from "@/playback/frame";
import { inkFallback } from "@/playback/ink";
import { recordingLength, saidAt, topicMarkers } from "@/playback/player";
import { Replay } from "@/playback/replay";
import { en } from "@/i18n/en";

const t = en.playback;
/** The board's paper (tldraw's light background). */
const PAPER = "rgb(249, 250, 251)";
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** `length`: how long it runs (recordingLength), the scrubber's end and the video's. */
interface Loaded { head: Header; events: Timed[]; audio: AudioBuffer | null; replay: Replay; length: number }

/**
 * `shared`: a talk opened through its share link (/s/<token>): played from the link, read-only, with no recording
 * picker, no way back to a board and no MP4 download (the share page has its own header).
 */
export function PlaybackPage({ shared }: { shared?: { store: ChunkStore; talk: string } } = {}) {
  const me = useMe();
  const store = useMemo(() => shared?.store ?? (me ? new MirroredChunks(new IdbChunks(), new CloudChunks(me.id)) : new IdbChunks()), [me, shared]);
  // Opened for one talk (?s=, or a share link): that talk's recording only, never a picker of every other talk's.
  const [fixed] = useState<string | null>(() => shared?.talk ?? new URLSearchParams(window.location.search).get("s"));
  const [talks, setTalks] = useState<Header[] | null>(() => (fixed ? [] : null));
  const [talk, setTalk] = useState<string | null>(fixed);
  const [rec, setRec] = useState<Loaded | "loading" | "failed" | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [support, setSupport] = useState<ExportSupport | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hidden, setHidden] = useState<Editor | null>(null);
  const abort = useRef<AbortController | null>(null);
  const clock = useRef<{ ctx: AudioContext | null; node: AudioBufferSourceNode | null; from: number; at: number }>({ ctx: null, node: null, from: 0, at: 0 });

  useEffect(() => {
    if (!fixed) void store.talks().then((l) => { setTalks(l); setTalk((x) => x ?? l[0]?.talk ?? null); }, () => setTalks([]));
    void exportSupport().then(setSupport);
  }, [store, fixed]);

  // Load the chosen recording: its events, and its voice placed on its timeline.
  useEffect(() => {
    if (!talk) return;
    let live = true;
    queueMicrotask(() => setRec("loading"));
    void (async () => {
      try {
        const head = await store.header(talk);
        if (!head) throw new Error("gone");
        const chunks = await store.chunks(talk);
        const events = chunks.flatMap((c) => c.events);
        // Decoded at 48 kHz whatever the device's rate, the rate the video's sound is made at.
        const ac = new AudioContext();
        const audio = await timelineAudio(head, chunks, (b) => ac.decodeAudioData(b), recordingLength(head.durationMs, events));
        void ac.close();
        const length = recordingLength(head.durationMs, events, audio ? audio.duration * 1000 : 0);
        // A shared talk opens on its finished board (0:00 is an empty one); Play starts it from the beginning.
        if (live) { setRec({ head, events, audio, replay: new Replay(events), length }); setTime(shared ? length : 0); }
      } catch {
        if (live) setRec("failed");
      }
    })();
    return () => { live = false; };
  }, [talk, store, shared]);

  const loaded = rec && typeof rec === "object" ? rec : null;
  // tldraw's own SVG for what Chalkify doesn't draw itself (the teacher's ink), from a hidden board.
  const fallback: Fallback = useMemo(() => inkFallback(hidden), [hidden]);
  const frame = useMemo(() => (loaded ? new FrameRenderer({ startedAt: loaded.head.startedAt, background: PAPER, fallback, reduced: reduced() }) : null), [loaded, fallback]);
  const duration = loaded?.length ?? 0;
  const markers = useMemo(() => (loaded ? topicMarkers(loaded.events, loaded.head.startedAt) : []), [loaded]);

  // Draw the frame for the current time. One frame at a time; a time asked for while one is drawing is drawn right
  // after it (the latest only), so the frame a seek or the end of the talk lands on is never skipped.
  const drawing = useRef(false);
  const wanted = useRef<number | null>(null);
  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (!c || !loaded || !frame) return;
    wanted.current = time;
    if (drawing.current) return;
    drawing.current = true;
    void (async () => {
      while (wanted.current !== null) {
        const at = wanted.current;
        wanted.current = null;
        await frame.draw(c, loaded.replay.at(at), VIDEO.w, VIDEO.h).catch(() => undefined);
      }
      drawing.current = false;
    })();
  }, [time, loaded, frame]);

  const stop = useCallback(() => {
    const c = clock.current;
    c.node?.stop();
    c.node = null;
    setPlaying(false);
  }, []);
  const play = useCallback((from: number) => {
    stop();
    const c = clock.current;
    c.ctx ??= new AudioContext();
    c.from = from;
    c.at = c.ctx.currentTime;
    if (loaded?.audio) {
      c.node = c.ctx.createBufferSource();
      c.node.buffer = loaded.audio;
      c.node.connect(c.ctx.destination);
      c.node.start(0, from / 1000);
    }
    setPlaying(true);
  }, [loaded, stop]);

  // The clock: the voice's own time while playing.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const c = clock.current;
      const now = c.from + (c.ctx!.currentTime - c.at) * 1000;
      if (now >= duration) { setTime(duration); stop(); return; }
      setTime(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, stop]);

  const seek = (ms: number) => {
    const to = Math.max(0, Math.min(duration, ms));
    setTime(to);
    if (playing) play(to);
  };

  const onBoardClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!frame || !loaded) return;
    const r = e.currentTarget.getBoundingClientRect();
    const id = frame.hit(((e.clientX - r.left) / r.width) * VIDEO.w, ((e.clientY - r.top) / r.height) * VIDEO.h);
    const at = id ? saidAt(loaded.replay.at(time), id, loaded.head.startedAt) : null;
    if (at !== null) seek(at);
  };

  const download = async () => {
    if (!loaded) return;
    stop();
    abort.current = new AbortController();
    setNote(null);
    setProgress(0);
    try {
      const r = await makeVideo({ events: loaded.events, startedAt: loaded.head.startedAt, durationMs: duration, audio: loaded.audio, background: PAPER, fallback, onProgress: setProgress, signal: abort.current.signal });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(r.blob);
      a.download = `chalkify-${new Date(loaded.head.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${r.ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      if (r.ext === "webm") setNote(t.webm);
      else if (r.audio === "opus") setNote(t.opus);
    } catch (e) {
      setNote((e as Error).name === "AbortError" ? t.cancelled : t.exportFailed);
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const btn = "inline-flex h-9 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm text-ink motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4";
  return (
    <Shell shared={!!shared}>
      {!shared && <header className="flex flex-wrap items-center gap-3">
        <h1 className="flex-1 font-display text-xl font-semibold">{t.title}</h1>
        {talks && talks.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-muted">
            {t.pick}
            <select value={talk ?? ""} onChange={(e) => { stop(); setTalk(e.target.value); }} className="h-9 rounded-full border border-border bg-surface px-3 text-ink">
              {talks.map((h) => <option key={h.talk} value={h.talk}>{t.started(new Date(h.startedAt).toLocaleString())}</option>)}
            </select>
          </label>
        )}
        <a href={talk ? `/board?s=${encodeURIComponent(talk)}` : "/board"} className="text-sm text-muted underline-offset-4 hover:text-ink hover:underline">{t.back}</a>
      </header>}

      {talks === null || rec === "loading" ? <p data-testid="playback-loading" className="text-sm text-muted">{t.loading}</p>
        : talks.length === 0 && !talk ? <p data-testid="playback-empty" className="text-sm text-muted">{t.empty}</p>
        : rec === "failed" ? <p data-testid="playback-failed" role="alert" className="text-sm text-danger">{t.failed}</p>
        : loaded ? (
          <>
            <canvas ref={canvas} width={VIDEO.w} height={VIDEO.h} onClick={onBoardClick} role="img" aria-label={t.board} data-testid="playback-board" className="aspect-video w-full cursor-pointer rounded-2xl border border-border bg-[rgb(249,250,251)]" />
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => (playing ? stop() : play(time >= duration ? 0 : time))} aria-label={playing ? t.pause : t.play} data-testid="playback-play" className={btn}>
                {playing ? <Pause aria-hidden /> : <Play aria-hidden />}{playing ? t.pause : t.play}
              </button>
              <div className="relative min-w-[200px] flex-1">
                <input type="range" min={0} max={Math.max(1, duration)} step={100} value={time} onChange={(e) => seek(Number(e.target.value))} aria-label={t.seek} aria-valuetext={`${clockOf(time, 0)} / ${clockOf(duration, 0)}`} data-testid="playback-seek" className="w-full accent-[var(--c-primary-solid)]" />
                {markers.map((m) => <span key={`${m.at}${m.title}`} aria-hidden title={m.title} className="pointer-events-none absolute top-0 h-2 w-0.5 -translate-x-1/2 rounded bg-ink-2" style={{ left: `${(m.at / Math.max(1, duration)) * 100}%` }} />)}
              </div>
              <span className="text-sm tabular-nums text-muted" data-testid="playback-time">{clockOf(time, 0)} / {clockOf(duration, 0)}</span>
              {shared ? null : progress === null ? (
                <button type="button" onClick={() => void download()} disabled={!support?.video && !support?.webm} aria-describedby={support?.why ? "why-no-video" : undefined} data-testid="playback-download" className={btn}>
                  <Download aria-hidden />{t.download}
                </button>
              ) : (
                <span className="flex items-center gap-2">
                  <progress max={1} value={progress} aria-label={t.downloading(Math.round(progress * 100))} data-testid="playback-progress" className="h-1.5 w-32" />
                  <span className="text-sm tabular-nums text-muted">{Math.round(progress * 100)}%</span>
                  <button type="button" onClick={() => abort.current?.abort()} data-testid="playback-cancel" className={btn}>{t.cancel}</button>
                </span>
              )}
            </div>
            {support?.why && <p id="why-no-video" data-testid="playback-why" className="text-sm text-muted">{t.why[support.why]}</p>}
            {!loaded.audio && <p className="text-sm text-muted">{t.noSound}</p>}
            {note && <p role="status" data-testid="playback-note" className="text-sm text-muted">{note}</p>}
            {markers.length > 0 && (
              <nav aria-label={t.topics}>
                <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {markers.map((m) => (
                    <li key={`${m.at}${m.title}`}>
                      <button type="button" onClick={() => seek(m.at)} aria-label={t.jump(m.title)} className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">
                        <span className="tabular-nums text-muted">{clockOf(m.at, 0)}</span> {m.title}
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
            )}
          </>
        ) : null}
      {/* tldraw's own drawing of the teacher's ink, for the frames: hidden, never shown. */}
      <div aria-hidden className="pointer-events-none fixed -left-[9999px] top-0 h-[300px] w-[400px] overflow-hidden">
        <Tldraw hideUi shapeUtils={CHALK_SHAPE_UTILS} onMount={setHidden} />
      </div>
    </Shell>
  );
}

/** Its own page (with the main landmark), or a section inside the share page, which has its own. */
function Shell({ shared, children }: { shared: boolean; children: React.ReactNode }) {
  return shared
    ? <section aria-label={t.title} data-testid="shared-playback" className="flex flex-col gap-4 text-ink">{children}</section>
    : <main id="main" className="mx-auto flex min-h-screen max-w-5xl flex-col gap-4 px-4 py-6 text-ink">{children}</main>;
}
