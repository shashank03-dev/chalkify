"use client";
// The teacher's live board, shared by /live/[id] and /demo. Wires the session (local or orchestrator),
// the tldraw adapter, ghosts, hotkeys, status badges, typed fallback, recovery and metrics.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "tldraw";
import type { OrchestratorEvent, ServiceName, ServiceStatus, TopicMap, TranscriptSegment } from "@contracts/types";
import { getComponent } from "@/library";
import { findFreeSpace } from "@/layout";
import { DemoAsr } from "@/ai/asr/demo";
import type { DemoBundle } from "@/ai/asr/demoScript";
import type { SessionControl } from "@/ai/control";
import { RulesLlmProvider } from "@/ai/llm/rules";
import { Metrics } from "@/ai/metrics";
import { PipelineBus, systemClock } from "@/ai/pipeline";
import { RemoteSession } from "@/ai/remote";
import { LectureSession, type SessionDeps } from "@/ai/session";
import { DemoVerifier } from "@/ai/voice/verifier";
import { EagleVerifier } from "@/ai/voice/eagle";
import { OfflineAudioBuffer } from "@/ai/audio/offlineBuffer";
import { startCapture, type Capture } from "@/ai/audio/capture";
import { GhostLayer } from "@/canvas/adapter";
import { TldrawCanvasAdapter } from "@/canvas/tldrawAdapter";
import { Logo } from "@/components/brand/Logo";
import { Cheatsheet } from "@/components/hotkeys/Cheatsheet";
import { useHotkeys } from "@/components/hotkeys/useHotkeys";
import { StatusBadges } from "@/components/status/StatusBadges";
import { en } from "@/i18n/en";
import { CheckpointManager, type KvStorage } from "../../../workers/orchestrator/checkpoint";
import { saveMetrics } from "./metricsStore";
import { LocalBoard, SyncedBoard } from "./Board";
import { GhostOverlay } from "./GhostOverlay";
import { LibraryPanel, handleLibraryDrop } from "@/components/library/LibraryPanel";
import type { CanvasAdapterLike } from "@/canvas/adapterTypes";
import { exportEditorPdf } from "@/export/editorPdf";
import { recordReplay } from "@/replay/log";
import { enG } from "@/i18n/en-g";

export interface LiveClassroomProps {
  lectureId: string;
  topicMap: TopicMap;
  /** sandbox: practice board, local only, never synced or broadcast. */
  mode: "demo" | "live" | "sandbox";
  /** Every pipeline event, for wrappers such as the sandbox page. */
  onEvent?: (e: OrchestratorEvent) => void;
  presenterId: string;
  presenterName: string;
  orgId: string;
  /** Called at every (re)connect so it always carries the current access token. */
  orchestratorUrl?: (lectureId: string) => string | null;
  syncUri?: (() => string) | null;
  demo?: DemoBundle;
  onDemoState?: (s: "idle" | "playing" | "done") => void;
  /** Ask for sign-in again (session expired) - shown only when not mid-lecture. */
  reauthNeeded?: boolean;
  /** Demo only: simulate outages to show the degradation matrix. */
  simulate?: { asr?: boolean; voice?: boolean; llm?: boolean };
}

/** An LLM that is down, for the demo's simulated outage. */
const downLlm = {
  name: "down",
  gate: () => Promise.reject(new Error("simulated outage")),
  planFreeform: () => Promise.reject(new Error("simulated outage")),
};

type Services = Record<ServiceName, ServiceStatus>;
const OK: Services = { asr: "ok", llm: "ok", voice: "ok", sync: "ok", supabase: "ok" };
const ANIMATION_MODES = ["static", "stop-motion", "smooth"] as const;

/** localStorage-backed KV for browser-side checkpoints (F6 in local mode). */
function localKv(prefix: string): KvStorage {
  return {
    async get<T>(key: string) {
      try {
        const v = localStorage.getItem(`${prefix}:${key}`);
        return v ? (JSON.parse(v) as T) : undefined;
      } catch {
        return undefined;
      }
    },
    async put<T>(key: string, value: T) {
      try {
        localStorage.setItem(`${prefix}:${key}`, JSON.stringify(value));
      } catch {
        /* quota: the sync room still has the board */
      }
    },
  };
}

export function LiveClassroom(p: LiveClassroomProps) {
  const bus = useMemo(() => new PipelineBus(), []);
  const ghosts = useMemo(() => new GhostLayer(), []);
  const metrics = useMemo(() => new Metrics(), []);
  const control = useRef<SessionControl | null>(null);
  const [demoAsr, setDemoAsr] = useState<DemoAsr | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const [services, setServices] = useState<Services>(OK);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [voiceRecognised, setVoiceRecognised] = useState<boolean | null>(null);
  const [transcript, setTranscript] = useState<TranscriptSegment[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [offScript, setOffScript] = useState(false);
  const [cheatsheet, setCheatsheet] = useState(false);
  const [locked, setLocked] = useState(false);
  const [typed, setTyped] = useState("");
  const [restoreNote, setRestoreNote] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [gateLatencyMs, setGateLatencyMs] = useState<number | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryAdapter, setLibraryAdapter] = useState<CanvasAdapterLike | null>(null);
  const { mode, lectureId, onEvent } = p;
  const componentFor = useMemo(() => Object.fromEntries(p.topicMap.nodes.map((n) => [n.id, n.candidate?.component ?? null])), [p.topicMap]);

  const labels = useMemo(() => Object.fromEntries(p.topicMap.nodes.map((n) => [n.id, n.title])), [p.topicMap]);
  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 2500);
  }, []);

  useEffect(() => {
    const offMetrics = metrics.attach(bus);
    const offSave = metrics.subscribe(() => saveMetrics(metrics.snapshot()));
    const off = bus.on((e) => {
      if (e.type === "service_status") setServices((s) => ({ ...s, [e.service]: e.status }));
      if (e.type === "voice_badge") setVoiceRecognised(e.recognised);
      if (e.type === "transcript" && e.segment.is_final) setTranscript((t) => [...t.slice(-30), e.segment]);
      if (e.type === "gate") setGateLatencyMs(e.latency_ms);
      if (mode !== "sandbox") recordReplay(lectureId, e, Date.now());
      onEvent?.(e);
    });
    return () => {
      off();
      offMetrics();
      offSave();
    };
  }, [bus, metrics, mode, lectureId, onEvent]);

  const onMount = useCallback(
    (editor: Editor) => {
      editorRef.current = editor;
      const canvas = new TldrawCanvasAdapter(editor);
      // Drag-drop and the library panel create shapes through the same adapter path the AI uses (4.6).
      setLibraryAdapter({
        createShape: (action, o) => {
          if (action.type !== "create") return null;
          const size = action.ref ? (getComponent(action.ref.component, action.ref.version)?.bbox ?? { w: 120, h: 120 }) : { w: 320, h: 220 };
          const c = editor.getViewportPageBounds().center;
          const pt = o.at ?? { x: c.x - size.w / 2, y: c.y - size.h / 2 };
          const label = action.ref ? (getComponent(action.ref.component, action.ref.version)?.title ?? action.ref.component) : "";
          return canvas.createShape(action, { ghost: false, aiActionId: null, nodeId: null, at: { x: pt.x, y: pt.y, w: size.w, h: size.h }, label });
        },
        getBounds: () => canvas.getBounds(),
      });
      const layout: SessionDeps["layout"] = (bounds, near, size) => findFreeSpace(bounds, near ?? { x: 80, y: 80 }, size, null);
      const componentSize: SessionDeps["componentSize"] = (ref) => (ref ? (getComponent(ref.component, ref.version)?.bbox ?? { w: 320, h: 220 }) : { w: 360, h: 160 });
      const rules = new RulesLlmProvider(p.topicMap);
      const cursor = () => {
        const pt = editor.inputs.getCurrentPagePoint();
        return { x: pt.x, y: pt.y };
      };
      const viewport = () => {
        const c = editor.getCamera();
        return { x: c.x, y: c.y, zoom: c.z, target_shape_id: null };
      };
      let capture: Capture | null = null;
      let remote: RemoteSession | null = null;
      let local: LectureSession | null = null;
      let asrForCleanup: DemoAsr | null = null;
      const orchestratorUrl = p.mode === "live" ? p.orchestratorUrl : undefined;
      const offline = p.mode === "live" ? new OfflineAudioBuffer(p.lectureId) : null;

      if (orchestratorUrl) {
        remote = new RemoteSession(() => orchestratorUrl(p.lectureId) ?? "", bus);
        remote.onRestore = (status) => setRestoreNote(status === "restored" ? en.live.restored : en.live.aiContextReset);
        bus.onType("ghost", (e) => {
          const action = e.ghost.action;
          const size = action.type === "create" ? componentSize(action.ref) : { w: 320, h: 220 };
          ghosts.clear();
          ghosts.set(e.ghost, layout(canvas.getBounds(), cursor(), size), action.type === "create" ? (labels[String(action.ref?.component)] ?? labels[e.ghost.candidates[0]?.node_id ?? ""] ?? "") : "");
        });
        bus.onType("commit", () => ghosts.clear());
        remote.connect();
        control.current = remote;
      } else {
        const isDemo = p.mode === "demo";
        const asr = isDemo && p.demo && !p.simulate?.asr ? new DemoAsr(p.demo.script, systemClock, Date.now()) : null;
        asrForCleanup = asr;
        setDemoAsr(asr);
        const mgr = new CheckpointManager(localKv(`lecture:${p.lectureId}`));
        local = new LectureSession({
          lectureId: p.lectureId, orgId: p.orgId, topicMap: p.topicMap, clock: systemClock, bus, asr, llm: p.simulate?.llm ? downLlm : rules, rules,
          verifier: isDemo ? new DemoVerifier(p.presenterId, !!p.simulate?.voice) : new EagleVerifier(process.env.NEXT_PUBLIC_PICOVOICE_ACCESS_KEY),
          canvas, ghosts, presenterId: p.presenterId, metrics, layout, componentSize, cursor, viewport,
          commitGuard: mgr.guard(), onCheckpoint: (cp) => void mgr.save(cp),
          audioBuffer: offline ?? undefined,
        });
        const session = local;
        control.current = session;
        if (p.mode === "live") {
          // F6: reopening restores AI context; the board itself comes back from the sync room.
          void mgr.load().then(() => mgr.restore()).then((r) => {
            if (r.status === "restored") {
              session.restore(r.checkpoint);
              setRestoreNote(en.live.restored);
            }
          });
        }
        void session.start();
      }

      if (p.mode === "live" || p.mode === "sandbox") {
        void startCapture((frame, isSpeech) => {
          setListening(isSpeech);
          if (remote) {
            // Orchestrator unreachable: keep the audio for post-class transcription (edge case 8).
            if (remote.connected) {
              if (isSpeech) remote.sendAudio(frame);
            } else offline?.append(frame, Date.now());
          } else local?.onAudio(frame, isSpeech);
        }).then((c) => (capture = c)).catch(() => flash(en.live.micDenied));
      }

      const onOnline = () => control.current?.setOnline(true);
      const onOffline = () => control.current?.setOnline(false);
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
      bus.onType("service_status", (e) => {
        if (e.service === "sync") setPaused(e.status === "down");
      });

      return () => {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
        capture?.stop();
        remote?.close();
        local?.stop();
        asrForCleanup?.stop();
        canvas.dispose();
        control.current = null;
      };
    },
    // The editor mounts once per lecture; inputs are stable for its lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.lectureId],
  );

  const draw = useCallback(
    async (text?: string, anyway = false) => {
      const r = await control.current?.drawWhatISaid(text, anyway);
      if (r?.status === "offscript") setOffScript(true);
      else setOffScript(false);
    },
    [],
  );

  const setFocus = useCallback((lock: boolean) => {
    const editor = editorRef.current;
    if (!editor) return;
    const c = editor.getCamera();
    // Focus state rides in document meta, so the sync room carries it to every student (F5).
    editor.updateDocumentSettings({ meta: { focus_state: lock ? "locked" : "free", focus_viewport: { x: c.x, y: c.y, zoom: c.z }, focus_ts: Date.now() } });
    setLocked(lock);
    flash(lock ? en.live.locked : en.live.unlocked);
  }, [flash]);

  const cycleAnimation = useCallback(() => {
    const editor = editorRef.current;
    const shape = editor?.getOnlySelectedShape();
    if (!editor || !shape || shape.meta?.origin !== "ai") return false;
    const cur = ANIMATION_MODES.indexOf((shape.meta.animation_mode as (typeof ANIMATION_MODES)[number]) ?? "static");
    const next = ANIMATION_MODES[(cur + 1) % ANIMATION_MODES.length]!;
    editor.updateShape({ id: shape.id, type: shape.type, meta: { ...shape.meta, animation_mode: next } });
    flash(next);
    return true;
  }, [flash]);

  useHotkeys(
    {
      acceptGhost: () => control.current?.accept() ?? false,
      dismissGhost: () => control.current?.dismiss() ?? false,
      drawWhatISaid: () => void draw(services.asr === "down" && typed ? typed : undefined),
      pickAlternative: (i) => control.current?.pickAlternative(i + 1) ?? false,
      undoAi: () => flash(control.current?.undo() ? en.live.undone : en.live.nothingToUndo),
      toggleMute: () => setMuted(control.current?.toggleMute() ?? false),
      cycleAnimation: () => cycleAnimation(),
      presenterToken: () => {
        control.current?.setPresenter(p.presenterId);
        flash(en.live.presenter(p.presenterName));
      },
      // Sandbox opens in its own tab so the live session here keeps running (never broadcast).
      toggleSandbox: () => void window.open("/sandbox", "_blank", "noopener"),
      toggleLock: () => setFocus(!locked),
      cheatsheet: () => setCheatsheet(true),
      clickerNext: () => control.current?.accept() ?? false,
    },
    { enabled: !cheatsheet, isEditing: () => !!editorRef.current?.getEditingShapeId() },
  );

  const asrDown = services.asr === "down";
  const board = p.syncUri ? (
    <SyncedBoard uri={p.syncUri} onMount={onMount} onStatus={(s) => setServices((x) => (x.sync === s ? x : { ...x, sync: s }))}>
      <GhostOverlay layer={ghosts} labels={labels} componentFor={componentFor} gateLatencyMs={gateLatencyMs} onPick={(n) => control.current?.pickAlternative(n)} />
    </SyncedBoard>
  ) : (
    <LocalBoard onMount={onMount}>
      <GhostOverlay layer={ghosts} labels={labels} componentFor={componentFor} gateLatencyMs={gateLatencyMs} onPick={(n) => control.current?.pickAlternative(n)} />
    </LocalBoard>
  );

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2">
        <div className="flex items-center gap-3">
          <Logo listening={!muted && (listening || p.mode === "demo")} size={20} />
          <StatusBadges services={services} muted={muted} paused={paused} voiceRecognised={voiceRecognised} />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          {locked && <span data-testid="lock-state">{en.live.locked}</span>}
          <button type="button" onClick={() => setLibraryOpen((o) => !o)} aria-pressed={libraryOpen} className="rounded-md border border-border px-2 py-1" data-testid="library-toggle">
            {enG.library.title}
          </button>
          <button type="button" data-testid="export-pdf" className="rounded-md border border-border px-2 py-1" onClick={() => {
            const editor = editorRef.current;
            if (!editor) return;
            void exportEditorPdf(editor, p.topicMap.nodes[0]?.title ?? p.lectureId, transcript, `${p.lectureId}.pdf`)
              .then((ok) => { if (!ok) flash(enG.pdf.nothing); })
              .catch(() => flash(enG.replay.exportFailed));
          }}>
            {enG.replay.export}
          </button>
          <button type="button" onClick={() => setCheatsheet(true)} className="rounded-md border border-border px-2 py-1" aria-keyshortcuts="?">
            ?
          </button>
        </div>
      </header>

      {(restoreNote || (p.reauthNeeded && p.mode === "live")) && (
        <div role="status" className="bg-primary/10 px-4 py-2 text-sm text-ink">
          {restoreNote}
          {p.reauthNeeded && <span className="ml-3">{en.live.reauth}</span>}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <main
          className="relative flex-1"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const editor = editorRef.current;
            if (editor && libraryAdapter) handleLibraryDrop(e, libraryAdapter, (pt) => editor.screenToPage(pt));
          }}
        >
          {board}
        </main>
        {libraryOpen && libraryAdapter && (
          <aside className="w-72 overflow-y-auto border-l border-border bg-surface" data-testid="library-panel">
            <LibraryPanel adapter={libraryAdapter} subject={p.topicMap.subject} centre={() => editorRef.current?.getViewportPageBounds().center ?? { x: 0, y: 0 }} />
          </aside>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-3 border-t border-border bg-surface px-4 py-2 text-sm">
        {asrDown && (
          <form
            className="flex flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim()) void draw(typed.trim());
              setTyped("");
            }}
          >
            <input
              aria-label={en.live.typedPlaceholder}
              placeholder={en.live.typedPlaceholder}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="flex-1 rounded-lg border border-border bg-paper px-3 py-1.5"
            />
          </form>
        )}
        {offScript && (
          <div className="flex items-center gap-2 opacity-70" data-testid="draw-anyway">
            <span>{en.live.drawAnyway}</span>
            <button type="button" className="rounded-md border border-accent px-2 py-1" onClick={() => void draw(undefined, true)}>
              {en.live.drawAnywayYes}
            </button>
          </div>
        )}
        {!asrDown && (
          <p className="line-clamp-1 flex-1 text-muted" data-testid="transcript-tail">
            {transcript.at(-1)?.text ?? ""}
          </p>
        )}
        {p.mode === "demo" && demoAsr && <DemoControls asr={demoAsr} onState={p.onDemoState} />}
        {toast && <span role="status" className="rounded-md bg-ink px-2 py-1 text-xs text-paper">{toast}</span>}
      </footer>
      <Cheatsheet open={cheatsheet} onClose={() => setCheatsheet(false)} />
    </div>
  );
}

function DemoControls({ asr, onState }: { asr: DemoAsr; onState?: (s: "idle" | "playing" | "done") => void }) {
  const [state, setState] = useState<"idle" | "playing" | "done">("idle");
  const set = (s: "idle" | "playing" | "done") => {
    setState(s);
    onState?.(s);
  };
  return (
    <button
      type="button"
      data-testid="demo-play"
      disabled={state === "playing"}
      onClick={() => {
        set("playing");
        asr.play(() => set("done"));
      }}
      className="rounded-lg bg-primary px-3 py-1.5 font-medium text-white disabled:opacity-60"
    >
      {state === "playing" ? en.demo.playing : state === "done" ? en.demo.restart : en.demo.play}
    </button>
  );
}
