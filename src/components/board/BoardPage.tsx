"use client";
// The whole app for now: an infinite board that listens and draws.
// mic -> BrowserAsr (Deepgram) -> BoardSession (decide via Gemini) -> TldrawBoardPort (place, draw-in, camera).
import { useCallback, useEffect, useRef, useState } from "react";
import { Tldraw, type Editor } from "tldraw";
import "tldraw/tldraw.css";
import { startCapture } from "@/ai/audio/capture";
import { BrowserAsr, type AsrStatus, type WsLike } from "@/board/asr";
import { CameraFollow } from "@/board/camera";
import { fetchAsrToken, fetchPack, postDecide, postResearch } from "@/board/client";
import { Listener, statusFor, type MicState } from "@/board/listener";
import { BoardSession, type Clock, type SessionState } from "@/board/session";
import { TldrawBoardPort } from "@/board/tldrawPort";
import { CHALK_SHAPE_UTILS } from "@/canvas/shapes/ChalkShapes";
import { en } from "@/i18n/en";
import { MicPill } from "./MicPill";
import { ActivityLine } from "./ActivityLine";
import { ThinkingMark } from "./ThinkingMark";

const licenseKey = process.env.NEXT_PUBLIC_TLDRAW_LICENSE_KEY;
const NOTICE_MS = 3000;
/** A Demo Pack problem stays up longer: the presenter must see it before the demo starts. */
const PACK_NOTICE_MS = 10_000;

const clock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Keys that belong to the board unless the teacher is typing somewhere. */
function isTyping(e: KeyboardEvent, editor: Editor | null): boolean {
  const t = e.target as HTMLElement | null;
  return !!editor?.getEditingShapeId() || !!t?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

export function BoardPage() {
  const editorRef = useRef<Editor | null>(null);
  const sessionRef = useRef<BoardSession | null>(null);
  const listenerRef = useRef<Listener | null>(null);
  /** Resolves once a ?pack= has loaded (or failed): listening starts after it, so the socket carries its keyterms. */
  const packReady = useRef<Promise<void>>(Promise.resolve());
  const [session, setSession] = useState<SessionState>({ thinking: false, thinkingAt: null, notice: null, noticeId: 0, activity: null });
  const [mic, setMic] = useState<MicState>("off");
  const [asr, setAsr] = useState<AsrStatus>("off");
  const [notice, setNotice] = useState<string | null>(null);

  const onMount = useCallback((editor: Editor) => {
    editorRef.current = editor;
    // Dev and e2e only: lets Playwright read the camera and shapes. Never in production builds.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __chalkEditor?: Editor }).__chalkEditor = editor;
    const camera = new CameraFollow(editor, Date.now, reducedMotion);
    const port = new TldrawBoardPort(editor, camera, { reducedMotion });
    const s = new BoardSession({ decide: (ctx) => postDecide(ctx), research: (topic) => postResearch(topic), board: port, clock });
    sessionRef.current = s;
    const offSession = s.subscribe(setSession);

    const speech = new BrowserAsr({ getToken: () => fetchAsrToken(), // WsLike is the slice of WebSocket BrowserAsr uses; DOM handler types are wider than it needs.
      openSocket: (url, protocols) => new WebSocket(url, protocols) as unknown as WsLike });
    const offAsr = speech.onEvent((e) => {
      if (e.type === "final") s.onFinal(e.text, e.sentenceEnd);
      else if (e.type === "speech") s.onSpeech(e.text);
      else if (e.type === "utterance_end") s.onUtteranceEnd();
      else setAsr(e.status);
    });
    // ?pack=<name>: run this board as a product demo with demo-packs/<name>.json. A pack that fails to load says so
    // (every problem in the console) and the board still works, without the brief.
    const packName = new URLSearchParams(window.location.search).get("pack");
    if (packName) {
      packReady.current = fetchPack(packName).then((p) => {
        if (sessionRef.current !== s) return; // the board closed meanwhile
        let text: string;
        if (p.ok) {
          s.setPack(p.name, p.look);
          speech.setKeyterms(p.keyterms);
          text = en.board.pack.loaded(p.product);
        } else {
          console.error(`Demo pack "${packName}" did not load:\n- ${p.problems.join("\n- ")}`);
          text = en.board.pack.failed(p.problems[0]!);
        }
        setNotice(text);
        setTimeout(() => setNotice((n) => (n === text ? null : n)), PACK_NOTICE_MS);
      });
    }
    const listener = new Listener(speech, startCapture);
    listenerRef.current = listener;
    const offMic = listener.subscribe(setMic);

    return () => {
      offSession();
      offAsr();
      offMic();
      listener.stop();
      s.dispose();
      port.dispose();
      camera.dispose();
      sessionRef.current = listenerRef.current = editorRef.current = null;
    };
  }, []);

  // Session notices show briefly in the pill.
  useEffect(() => {
    if (!session.notice) return;
    const text = en.board.notice[session.notice];
    queueMicrotask(() => setNotice(text));
    const t = setTimeout(() => setNotice((n) => (n === text ? null : n)), NOTICE_MS);
    return () => clearTimeout(t);
  }, [session.notice, session.noticeId]);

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

  const start = () => {
    const l = listenerRef.current;
    if (!l) return;
    if (l.state !== "off") l.stop(); // retry after an error starts clean
    void packReady.current.then(() => l.start());
  };

  return (
    <main id="main" aria-label={en.board.label} className="fixed inset-0">
      <Tldraw licenseKey={licenseKey} persistenceKey="chalkify-board" shapeUtils={CHALK_SHAPE_UTILS} onMount={onMount} hideUi={clean}>
        <ThinkingMark at={session.thinkingAt} />
      </Tldraw>
      <div className="pointer-events-none absolute inset-x-0 top-3 z-[400] flex flex-col items-center px-4">
        <MicPill mic={mic} status={statusFor(mic, asr, session.thinking)} notice={notice} onStart={start} onStop={() => listenerRef.current?.stop()} />
        <ActivityLine activity={session.activity} />
      </div>
    </main>
  );
}
