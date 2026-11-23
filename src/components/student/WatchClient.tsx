"use client";
// /watch/[id]: read-only student view. The board arrives through the sync room; focus lock (F5) rides in
// tldraw document meta (set by the teacher's L key / drawing) and is turned into focus_state messages here.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor, TLRecord } from "tldraw";
import type { ServiceStatus, SyncMessage, Viewport } from "@contracts/types";
import { authClient } from "@/auth/client";
import { useAuth } from "@/components/auth/useAuth";
import { WatchPage } from "@/components/pages/WatchPage";
import { LocalBoard, SyncedBoard } from "@/components/live/Board";
import { StatusBadges } from "@/components/status/StatusBadges";
import { en } from "@/i18n/en";

const SYNC = process.env.NEXT_PUBLIC_SYNC_URL;

type Meta = { focus_state?: "locked" | "free"; focus_viewport?: { x: number; y: number; zoom: number }; focus_ts?: number };

export function focusMessageFromDocument(rec: { typeName?: string; meta?: unknown }): SyncMessage | null {
  if (rec.typeName !== "document") return null;
  const m = (rec.meta ?? {}) as Meta;
  if (!m.focus_state || !m.focus_viewport) return null;
  const viewport: Viewport = { x: m.focus_viewport.x, y: m.focus_viewport.y, zoom: m.focus_viewport.zoom, target_shape_id: null };
  return { type: "focus_state", state: m.focus_state, viewport, ts: m.focus_ts ?? 0 };
}

export function WatchClient({ lectureId }: { lectureId: string }) {
  const { user, ready } = useAuth();
  const listeners = useRef(new Set<(m: SyncMessage) => void>());
  const [editor, setEditor] = useState<Editor | null>(null);
  const [online, setOnline] = useState(true);
  const [sync, setSync] = useState<ServiceStatus>(SYNC ? "degraded" : "down");
  const [screen, setScreen] = useState({ width: 1280, height: 720 });

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    const size = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
    on(); size();
    window.addEventListener("online", on); window.addEventListener("offline", on); window.addEventListener("resize", size);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", on); window.removeEventListener("resize", size); };
  }, []);

  const subscribe = useCallback((fn: (m: SyncMessage) => void) => {
    listeners.current.add(fn);
    return () => { listeners.current.delete(fn); };
  }, []);

  const onMount = useCallback((editor: Editor) => {
    setEditor(editor);
    const emit = (r: TLRecord) => {
      const msg = focusMessageFromDocument(r);
      if (msg) for (const l of listeners.current) l(msg);
    };
    for (const r of editor.store.allRecords()) emit(r);
    const offDoc = editor.store.listen((entry) => {
      for (const r of Object.values(entry.changes.added)) emit(r);
      for (const [, r] of Object.values(entry.changes.updated)) emit(r);
    }, { scope: "document", source: "remote" });
    return () => { offDoc(); setEditor(null); };
  }, []);

  const uri = useCallback(() => `${SYNC}/room/${encodeURIComponent(lectureId)}?token=${encodeURIComponent(authClient().get().accessToken ?? "")}`, [lectureId]);

  if (!ready) return <p className="p-6 text-muted">{en.watch.loading}</p>;
  if (!user) return <p className="p-6"><a className="text-primary" href="/login">{en.nav.login}</a></p>;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-2">
        <h1 className="font-display text-sm font-semibold">{en.watch.title}</h1>
        <StatusBadges services={{ asr: "ok", llm: "ok", voice: "ok", supabase: "ok", sync }} muted={false} paused={false} voiceRecognised={null} />
      </header>
      <div className="relative min-h-0 flex-1">
        <WatchPage
          subscribe={subscribe}
          online={online && sync !== "down"}
          screen={screen}
          activeDiagramId={null}
          applyOp={() => { /* the sync room already holds every op; catch-up only re-plays the camera */ }}
          renderBoard={({ viewport, opacity, onUserMove }) => {
            return (
              <div className="absolute inset-0" style={{ opacity }}>
                <CameraFollower editor={editor} viewport={viewport} onUserMove={(v) => onUserMove("pan", v)} />
                {SYNC ? (
                  <SyncedBoard uri={uri} readOnly onMount={onMount} onStatus={setSync} />
                ) : (
                  <LocalBoard readOnly onMount={onMount} />
                )}
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}

/** Applies the followed viewport to the camera and reports the student's own pans/zooms. */
function CameraFollower({ editor, viewport, onUserMove }: { editor: Editor | null; viewport: Viewport | null; onUserMove: (v: Viewport) => void }) {
  const applyingRef = useRef(false);
  const moveRef = useRef(onUserMove);
  useEffect(() => { moveRef.current = onUserMove; }, [onUserMove]);
  useEffect(() => {
    if (!editor) return;
    return editor.store.listen(() => {
      if (applyingRef.current) return;
      const c = editor.getCamera();
      moveRef.current({ x: c.x, y: c.y, zoom: c.z, target_shape_id: null });
    }, { scope: "session", source: "user" });
  }, [editor]);
  useEffect(() => {
    if (!editor || !viewport) return;
    applyingRef.current = true;
    try { editor.setCamera({ x: viewport.x, y: viewport.y, z: viewport.zoom }); } finally { applyingRef.current = false; }
  }, [editor, viewport]);
  return null;
}
