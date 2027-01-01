"use client";
// The whole app for now: an infinite board that listens and draws.
// mic -> BrowserAsr (Deepgram) -> BoardSession (decide via Gemini) -> TldrawBoardPort (place, draw-in, camera).
import { CloudChunks, HEADER_WAIT_MS, MirroredChunks } from "@/account/recordings";
import { DocSaver, loaded, readMark } from "@/account/boardSync";
import { boardKey } from "@/account/local";
import { useMe } from "@/components/account/Me";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DefaultToolbar, loadSnapshot, Tldraw, type Editor, type TLComponents, type TLEditorSnapshot } from "tldraw";
import "tldraw/tldraw.css";
import { startCapture } from "@/ai/audio/capture";
import { LevelMeter } from "@/ai/audio/level";
import { BrowserAsr, KEYTERMS, type AsrStatus, type WsLike } from "@/board/asr";
import { withWords } from "@/demo/pack";
import { CameraFollow } from "@/board/camera";
import { fetchAsrToken, fetchInlinePack, fetchPack, postDecide, postResearch, postTrace, warmUp } from "@/board/client";
import { Listener, statusFor, type MicState } from "@/board/listener";
import { BoardSession, type Clock, type DemoLook, type DrawnLive, type SessionState } from "@/board/session";
import { TldrawBoardPort } from "@/board/tldrawPort";
import { started, type Roadmap } from "@/board/roadmap";
import { roadmapKey, RoadmapStore } from "@/board/roadmapStore";
import { IdbChunks, MemoryChunks } from "@/playback/chunks";
import { mediaAudio, StreamBox, talkOf } from "@/playback/media";
import { Recorder } from "@/playback/recorder";
import { LIVE_KEY, PACK_KEY } from "@/setup/demo";
import { finishOnBoard, notesFor, takePending } from "@/setup/bowl";
import { coachDone } from "@/board/coach";
import { Coach } from "./Coach";
import { RotateHint } from "./RotateHint";
import type { Understood } from "@/setup/understand";
import { snapshotOf, tapEditor, type TapEditor } from "@/playback/tap";
import { CHALK_SHAPE_UTILS } from "@/canvas/shapes/ChalkShapes";
import { en } from "@/i18n/en";
import { MicPill } from "./MicPill";
import { TypeBar } from "./TypeBar";
import { ActivityLine } from "./ActivityLine";
import { BoardActions, LessonStrip, LightBoard, TalkTopic } from "./LessonStrip";
import { ThinkingMark } from "./ThinkingMark";
import { RoadmapSection } from "./RoadmapSection";
import { SidePanel } from "./SidePanel";
import { logActivity } from "@/board/talkLog";

const licenseKey = process.env.NEXT_PUBLIC_TLDRAW_LICENSE_KEY;
/**
 * The tool bar runs down the left edge (tldraw's own vertical layout), keeping the bottom of the board clear.
 * No style panel (colours, fill, dash, size): Chalkify's drawings come from its own component library.
 * Top left is the lesson strip (LessonStrip.tsx) instead of tldraw's menus.
 */
const COMPONENTS: TLComponents = { Toolbar: () => <DefaultToolbar orientation="vertical" />, StylePanel: null, MenuPanel: LessonStrip };
const NOTICE_MS = 3000;
/** A Demo Pack problem stays up longer: the presenter must see it before the demo starts. */
const PACK_NOTICE_MS = 10_000;

const clock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Screen px the open side panel hides on the board's right (its width and margin); 0 when it is closed. */
function panelCover(): number {
  const el = document.getElementById("side-panel"), board = el?.parentElement?.getBoundingClientRect();
  return el && board ? Math.max(0, board.right - el.getBoundingClientRect().left) : 0;
}

/** The pack setup made for this talk, kept in this browser (none, or one that doesn't read, is no pack). */
function inlineOf(talk: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(PACK_KEY(talk)) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

/** Keys that belong to the board unless the teacher is typing somewhere. */
function isTyping(e: KeyboardEvent, editor: Editor | null): boolean {
  const t = e.target as HTMLElement | null;
  return !!editor?.getEditingShapeId() || !!t?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

/** `initialDoc`: the board from the account, newer than this browser's (BoardWithAccount decides); loaded first. */
export function BoardPage({ initialDoc }: { initialDoc?: { document: unknown; version: number } } = {}) {
  const editorRef = useRef<Editor | null>(null);
  const sessionRef = useRef<BoardSession | null>(null);
  const listenerRef = useRef<Listener | null>(null);
  /** Resolves once a ?pack= has loaded (or failed): listening starts after it, so the socket carries its keyterms. */
  const packReady = useRef<Promise<void>>(Promise.resolve());
  const speechRef = useRef<BrowserAsr | null>(null);
  /** The speech service's word list before any corrections: the board's orders, or a Demo Pack's names. */
  const baseTerms = useRef<readonly string[]>(KEYTERMS);
  const [session, setSession] = useState<SessionState>({ thinking: false, thinkingAt: null, notice: null, noticeId: 0, activity: null });
  const [mic, setMic] = useState<MicState>("off");
  const [asr, setAsr] = useState<AsrStatus>("off");
  const [notice, setNotice] = useState<string | null>(null);
  const [meter] = useState(() => new LevelMeter());
  // The talk: the setup's session id, else one for this tab (kept through reloads).
  const me = useMe();
  const [talk] = useState(() => talkOf(window.location.search, window.sessionStorage));
  // The roadmap panel is for lessons: never in a demo (the screen is shared) or in ?clean.
  const [demo, setDemo] = useState(() => new URLSearchParams(window.location.search).has("pack") || !!inlineOf(talk));
  // A demo drew something its pack didn't have: kept for setup to offer back after the talk (session-setup rule 7).
  const [logLive] = useState(() => (e: DrawnLive) => {
    try {
      const k = LIVE_KEY(talk), list = JSON.parse(localStorage.getItem(k) ?? "[]") as DrawnLive[];
      localStorage.setItem(k, JSON.stringify([...list, e].slice(-50)));
    } catch {
      // storage blocked: nothing is offered later, the talk carries on
    }
  });
  // The talk's roadmap: one for the whole talk (every board shares it), kept for the talk in sessionStorage.
  const [roadmap] = useState(() => new RoadmapStore(window.sessionStorage, roadmapKey(talk)));
  // Playback: the voice and everything the board shows, recorded in this browser while the mic is on.
  // The mic stream, shared by the capture and the audio recording (a plain holder: it is read outside render only).
  const [stream] = useState(() => new StreamBox());
  // Each chunk also goes to the account behind this browser's copy (src/account/recordings.ts).
  const [chunks] = useState(() => {
    if (typeof indexedDB === "undefined") return new MemoryChunks();
    if (!me) return new IdbChunks();
    return new MirroredChunks(new IdbChunks(), new CloudChunks(me.id), () => {
      const text = en.board.saving.storage_full;
      setNotice(text);
      setTimeout(() => setNotice((x) => (x === text ? null : x)), PACK_NOTICE_MS);
    }, HEADER_WAIT_MS);
  });
  // Anything an earlier visit recorded that never reached the account goes now, once the board has settled.
  useEffect(() => {
    if (!(chunks instanceof MirroredChunks)) return;
    chunks.prefetch(talk); // a talk carried on from another device: its recording's header, before the mic starts
    const t = setTimeout(() => void chunks.resync().catch(() => 0), 8000);
    return () => clearTimeout(t);
  }, [chunks, talk]);
  const [recorder] = useState(() => new Recorder({
    clock, store: chunks,
    ...(navigator.storage?.estimate ? { estimate: () => navigator.storage.estimate() } : {}),
    audio: mediaAudio(() => stream.get()),
    say: (n) => {
      const text = en.board.recording[n];
      setNotice(text);
      setTimeout(() => setNotice((x) => (x === text ? null : x)), PACK_NOTICE_MS);
    },
  }));
  // The topic setup gave the talk (a lesson's title), for the strip until the board has a name of its own.
  const [notesTopic, setNotesTopic] = useState(() => notesFor(window.sessionStorage, talk)?.topic ?? null);
  const plan = useSyncExternalStore((fn) => roadmap.subscribe(fn), () => roadmap.get(), () => roadmap.get());
  // The panel's "minutes so far" line moves on its own; once a minute is enough.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const onMount = useCallback((editor: Editor) => {
    editorRef.current = editor;
    // The account's newer board replaces this browser's before anything reads it (a broken one is skipped).
    if (initialDoc && me) {
      try {
        loadSnapshot(editor.store, { document: initialDoc.document } as Partial<TLEditorSnapshot>);
        loaded(window.localStorage, me.id, talk, initialDoc.version);
      } catch { /* a board that won't load: keep this browser's */ }
    }
    // Every change is saved to the account a few seconds later; leaving the page saves what's left.
    const saver = me ? new DocSaver(me.id, talk, window.localStorage, () => editor.store.getStoreSnapshot(), (p) => {
      if (!p) return;
      const text = en.board.saving[p];
      setNotice(text);
      setTimeout(() => setNotice((x) => (x === text ? null : x)), PACK_NOTICE_MS);
    }) : null;
    const offDoc = saver ? editor.store.listen(() => saver.changed(), { scope: "document" }) : () => {};
    // Never saved from this browser yet (a board from before accounts, or a first visit): save what is here.
    if (saver && !readMark(window.localStorage, me!.id, talk) && editor.getCurrentPageShapeIds().size) saver.changed();
    const flushDoc = () => saver?.flush();
    addEventListener("pagehide", flushDoc);
    // Dev and e2e only: lets Playwright read the camera and shapes. Never in production builds.
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __chalkEditor: editor, __chalkRecorder: recorder, __chalkPlayback: () => Promise.all([import("@/playback/export"), import("@/playback/replay"), import("@/canvas/animation/frameAt"), import("@/canvas/animation/boil")]) });
    const offTap = tapEditor(editor as unknown as TapEditor, recorder);
    const offRoadmap = roadmap.subscribe((r) => recorder.event({ k: "roadmap", roadmap: r }));
    // One session per board (tldraw page): its undo history and the drawings it knows about are that board's, so
    // switching boards starts a fresh one (an old history would take drawings off a board nobody is looking at).
    let pack: { name: string; look: DemoLook; inline?: unknown } | null = null;
    // A lesson set up in setup: the teacher's material and who is watching, sent with every request.
    let notes = notesFor(window.sessionStorage, talk);
    let live: { s: BoardSession; port: TldrawBoardPort; camera: CameraFollow; off: () => void } | null = null;
    const close = () => {
      if (!live) return;
      live.off();
      live.s.dispose();
      live.port.dispose();
      live.camera.dispose();
      live = null;
    };
    const build = () => {
      close();
      const camera = new CameraFollow(editor, Date.now, reducedMotion, panelCover);
      const port = new TldrawBoardPort(editor, camera, { reducedMotion, cover: panelCover, onMotion: (e) => recorder.event({ k: "motion", ...e }) });
      const s = new BoardSession({ decide: (ctx) => postDecide(ctx), research: (topic) => postResearch(topic), trace: (r) => postTrace(r), board: port, clock, roadmap, onDrawnLive: logLive });
      if (pack) s.setPack(pack.name, pack.look, pack.inline);
      if (notes) s.setNotes(notes.topic, notes.text);
      sessionRef.current = s;
      live = { s, port, camera, off: s.subscribe(setSession) };
      setSession(s.state);
    };
    build();
    const offPage = editor.sideEffects.registerAfterChangeHandler("instance", (prev, next) => {
      if (prev.currentPageId !== next.currentPageId) build();
    });

    const speech = new BrowserAsr({ getToken: () => fetchAsrToken(), // WsLike is the slice of WebSocket BrowserAsr uses; DOM handler types are wider than it needs.
      openSocket: (url, protocols) => new WebSocket(url, protocols) as unknown as WsLike });
    speechRef.current = speech;
    const offAsr = speech.onEvent((e) => {
      const s = sessionRef.current;
      if (e.type === "status") setAsr(e.status);
      else if (!s) return;
      else if (e.type === "final") {
        recorder.event({ k: "line", text: e.text });
        s.onFinal(e.text, e.sentenceEnd);
      }
      else if (e.type === "speech") s.onSpeech(e.text);
      else if (e.type === "utterance_end") s.onUtteranceEnd();
    });
    // ?pack=<name>: run this board as a product demo with demo-packs/<name>.json. A pack that fails to load says so
    // (every problem in the console) and the board still works, without the brief.
    // A pack made in setup for this talk (kept in this browser) runs the board the same way, sent whole with each call.
    const packName = new URLSearchParams(window.location.search).get("pack");
    const inline = inlineOf(talk);
    const loadPack = (inline: unknown) => (packName ? fetchPack(packName) : fetchInlinePack(inline)).then((p) => {
        if (editorRef.current !== editor) return; // the board closed meanwhile
        let text: string;
        if (p.ok) {
          pack = { name: p.name, look: p.look, ...(inline && !packName ? { inline } : {}) };
          sessionRef.current?.setPack(p.name, p.look, pack.inline);
          baseTerms.current = p.keyterms;
          speech.setKeyterms(withWords(p.keyterms, sessionRef.current?.state.words ?? []));
          text = en.board.pack.loaded(p.product);
        } else {
          console.error(`Demo pack "${packName ?? "from setup"}" did not load:\n- ${p.problems.join("\n- ")}`);
          text = en.board.pack.failed(p.problems[0]!);
        }
        setNotice(text);
        setTimeout(() => setNotice((n) => (n === text ? null : n)), PACK_NOTICE_MS);
      });
    if (packName || inline) packReady.current = loadPack(inline);
    // Go was pressed before setup finished understanding the talk: finish it here. The talk doesn't wait for it; the
    // roadmap and notes (a lesson) or the brief (a demo) join when it comes.
    const pending = packName ? null : takePending(window.sessionStorage, talk);
    if (pending) void fetch("/api/setup/understand", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pieces: pending }) })
      .then((r) => (r.ok ? (r.json() as Promise<Understood>) : null)).catch(() => null).then((u) => {
        if (!u?.kind || editorRef.current !== editor) return;
        const got = finishOnBoard(window.sessionStorage, window.localStorage, talk, u);
        if (got.roadmap) roadmap.set(got.roadmap as Roadmap);
        if (got.notes) { notes = got.notes; sessionRef.current?.setNotes(got.notes.topic, got.notes.text); setNotesTopic(got.notes.topic); }
        if (got.pack) { setDemo(true); void loadPack(got.pack); }
      });
    // Every mic frame also feeds the dock's waveform (read on the renderer's clock, not through React).
    const listener = new Listener(speech, (onFrame) => startCapture((pcm, isSpeech, raw) => {
      meter.push(raw);
      onFrame(pcm, isSpeech);
    }, (s) => stream.set(s)));
    listenerRef.current = listener;
    const offMic = listener.subscribe(setMic);

    return () => {
      offDoc();
      removeEventListener("pagehide", flushDoc);
      // Save what this board has, then this saver is done: a late change event or timer never saves an old board.
      saver?.flush();
      saver?.dispose();
      offTap();
      offRoadmap();
      offPage();
      offAsr();
      offMic();
      listener.stop();
      close();
      sessionRef.current = listenerRef.current = editorRef.current = null;
    };
  }, [meter, roadmap, recorder, stream, talk, logLive, initialDoc, me]);

  // A typed line, or one of the sample talk's, goes where a finished spoken sentence goes.
  const sayLine = useCallback((text: string) => {
    const s = sessionRef.current;
    if (!s) return;
    recorder.event({ k: "line", text });
    s.onFinal(text, true);
    s.onUtteranceEnd();
  }, [recorder]);

  // Leaving the board with the mic still on (to Playback, home): the recording is written up to this moment, its last
  // chunk and the voice's last slice included, instead of ending at the last 5 s chunk.
  useEffect(() => () => void recorder.stop(), [recorder]);

  // The waveform falls silent when the mic stops (no frames come to bring it down).
  useEffect(() => {
    if (mic !== "on") meter.reset();
  }, [mic, meter]);

  // The talk starts when the mic first comes on: roadmap times count from there. Recording runs while the mic is on;
  // stopping the mic pauses it (starting again carries on the same recording).
  useEffect(() => {
    const editor = editorRef.current;
    if (mic === "on") {
      roadmap.set(started(roadmap.get(), Date.now()));
      if (editor) void recorder.start(talk, () => snapshotOf(editor as unknown as TapEditor));
    } else if (mic !== "starting") {
      stream.set(null);
      void recorder.stop();
    }
  }, [mic, roadmap, recorder, talk, stream]);

  // Session notices show briefly in the pill.
  useEffect(() => {
    if (!session.notice) return;
    const text = en.board.notice[session.notice];
    queueMicrotask(() => setNotice(text));
    const t = setTimeout(() => setNotice((n) => (n === text ? null : n)), NOTICE_MS);
    return () => clearTimeout(t);
  }, [session.notice, session.noticeId]);

  // A word the speaker corrected ("it's puliyogare, not polyogre") joins the speech service's word list: it applies from
  // its next connection (the list is fixed while a connection is open). The model already gets it with every call.
  useEffect(() => {
    if (session.words?.length) speechRef.current?.setKeyterms(withWords(baseTerms.current, session.words));
  }, [session.words]);

  // What was taught: every line the board drew or built on for, kept with the talk (prepared or not).
  useEffect(() => {
    if (session.activity) logActivity(window.localStorage, talk, session.activity, Date.now());
  }, [session.activity, talk]);

  // Z. Capture phase, so Z undoes the last AI drawing instead of picking tldraw's zoom tool.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = sessionRef.current;
      if (!s || e.metaKey || e.ctrlKey || e.altKey || isTyping(e, editorRef.current)) return;
      let handled = false;
      if ((e.key === "z" || e.key === "Z") && !e.shiftKey) {
        s.undo();
        handled = true;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ?clean (for recording a demo): only the board, the mic pill and the activity line; tldraw's menus and toolbars
  // are hidden. Read once: the board only ever renders in the browser.
  const [clean] = useState(() => new URLSearchParams(window.location.search).has("clean"));
  // The first-board tour, once per browser; never while recording a clean board.
  const [touring, setTouring] = useState(() => !clean && !coachDone(window.localStorage));
  const endTour = useCallback(() => setTouring(false), []);

  const [actions] = useState(() => ({ undo: () => void sessionRef.current?.undo() }));

  const start = () => {
    const l = listenerRef.current;
    if (!l) return;
    if (l.state !== "off") l.stop(); // retry after an error starts clean
    void warmUp(); // the model is ready by the first line (one call of today's limit)
    void packReady.current.then(() => l.start());
  };

  return (
    <main id="main" aria-label={en.board.label} className="fixed inset-0">
      <BoardActions.Provider value={actions}>
        <TalkTopic.Provider value={plan.title || notesTopic}>
          <Tldraw licenseKey={licenseKey} persistenceKey={boardKey(me?.id, talk)} shapeUtils={CHALK_SHAPE_UTILS} onMount={onMount} hideUi={clean} components={COMPONENTS}>
            <ThinkingMark at={session.thinkingAt} />
            <LightBoard />
          </Tldraw>
        </TalkTopic.Provider>
      </BoardActions.Provider>
      {!clean && !demo && <SidePanel sections={[{ id: "roadmap", title: plan.title || en.board.roadmap.title, body: <RoadmapSection roadmap={plan} now={now} /> }]} />}
      {/* Bottom centre: the tool bar is on the left and the lesson strip top left, so nothing ever sits under it. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-2 z-[400] flex flex-col-reverse items-center gap-2 px-3">
        {!clean && <TypeBar onLine={sayLine} />}
        <MicPill mic={mic} status={statusFor(mic, asr, session.thinking)} notice={notice} meter={meter} onStart={start} onStop={() => listenerRef.current?.stop()} />
        <ActivityLine activity={session.activity} />
      </div>
      <RotateHint />
      {touring && <Coach mic={mic === "on"} activity={session.activity} undone={session.notice === "undone" ? session.noticeId : 0} onDone={endTour} onStart={start} />}
    </main>
  );
}
