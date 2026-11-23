"use client";
// Student live view body (spec 4.10, F5). Read-only, follows the teacher's morphing viewport.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { BoardOp, SyncMessage, Viewport } from "@contracts/types";
import { enG } from "@/i18n/en-g";
import { planMorph, prefersReducedMotion, runMorph, type Screen } from "../../canvas/camera/morph";
import { planCatchup, StudentFollow, type StudentViewInput } from "../../canvas/attention/attentionLock";

export interface WatchPageProps {
  /** Sync room subscription (R). Returns an unsubscribe function. */
  subscribe: (onMessage: (m: SyncMessage) => void) => () => void;
  online: boolean;
  screen: Screen;
  /** Read-only board (R's adapter). `onUserMove` returns false when the gesture is blocked by the lock. */
  renderBoard: (p: { viewport: Viewport | null; opacity: number; onUserMove: (kind: StudentViewInput, v: Viewport) => boolean }) => ReactNode;
  /** Applies one op during catch-up replay. */
  applyOp: (op: BoardOp) => void;
  activeDiagramId: string | null;
  /** Optional "I'm lost" tap (F2 signal c); only the aggregate reaches the teacher. */
  onLostTap?: (diagramId: string) => void;
}

export function WatchPage({ subscribe, online, screen, renderBoard, applyOp, activeDiagramId, onLostTap }: WatchPageProps) {
  // A stable mutable controller; React state only holds what is rendered.
  const [follow] = useState(() => new StudentFollow());
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [opacity, setOpacity] = useState(1);
  const [, force] = useState(0);
  const [catchingUp, setCatchingUp] = useState(false);
  const [lostSent, setLostSent] = useState<Set<string>>(new Set());
  const viewportRef = useRef<Viewport | null>(null);
  useEffect(() => { viewportRef.current = viewport; }, [viewport]);
  const cancelMorph = useRef<() => void>(() => {});
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // Props from the route may change identity every render; keep them in refs so the subscription is stable.
  const applyRef = useRef(applyOp);
  useEffect(() => { applyRef.current = applyOp; }, [applyOp]);
  const screenRef = useRef(screen);
  useEffect(() => { screenRef.current = screen; }, [screen]);
  useEffect(() => () => { cancelMorph.current(); timers.current.forEach(clearTimeout); }, []);

  const morphTo = useCallback((to: Viewport) => {
    cancelMorph.current();
    const from = viewportRef.current;
    if (!from) { setViewport(to); return; }
    cancelMorph.current = runMorph(planMorph(from, to, screenRef.current, { reducedMotion: prefersReducedMotion() }), setViewport, { setOpacity });
  }, []);

  useEffect(() => {
    follow.setOnline(online);
  }, [online, follow]);

  useEffect(() => {
    const unsub = subscribe((m) => {
      if (m.type === "catchup") {
        const plan = planCatchup(m.ops, m.from_ts, m.to_ts);
        if (!plan.schedule.length) return;
        setCatchingUp(true);
        timers.current.forEach(clearTimeout);
        timers.current = plan.schedule.map((s) => setTimeout(() => applyRef.current(s.op), s.atMs));
        timers.current.push(setTimeout(() => setCatchingUp(false), plan.durationMs));
        return;
      }
      follow.onMessage(m);
      const target = follow.followTarget();
      if (target) morphTo(target);
      force((n) => n + 1);
    });
    return unsub;
  }, [subscribe, morphTo, follow]);

  const onUserMove = useCallback((kind: StudentViewInput, v: Viewport) => {
    // Never blocked by force: moving away during a lock just marks the student detached (shows the pill).
    const allowed = follow.allows(kind);
    follow.onUserMoved();
    cancelMorph.current();
    setViewport(v);
    force((n) => n + 1);
    return allowed;
  }, [follow]);

  const back = () => {
    const t = follow.backToClass();
    if (t) morphTo(t);
    force((n) => n + 1);
  };

  const f = follow;
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)" }}>
      {/* onUserMove is an event handler the board calls on user gestures, never during render. */}
      {/* eslint-disable-next-line react-hooks/refs */}
      {renderBoard({ viewport, opacity, onUserMove })}
      <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center" aria-live="polite">
        {!online ? (
          <span className="rounded-full px-3 py-1 text-sm" style={{ background: "var(--color-danger, #E5484D)", color: "#fff" }}>{enG.watch.offline}</span>
        ) : catchingUp ? (
          <span className="rounded-full px-3 py-1 text-sm" style={{ background: "var(--color-primary, #3B3FD8)", color: "#fff" }}>{enG.watch.catchingUp}</span>
        ) : f.focus === "locked" && !f.detached ? (
          <span className="rounded-full px-3 py-1 text-xs" style={{ background: "color-mix(in srgb, var(--color-primary, #3B3FD8) 12%, transparent)" }}>{enG.watch.locked}</span>
        ) : null}
      </div>
      {online && f.showBackToClass && (
        <button type="button" onClick={back} className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full px-4 py-2 text-sm font-medium shadow-md focus-visible:outline-2" style={{ background: "var(--color-primary, #3B3FD8)", color: "#fff" }}>
          {enG.watch.backToClass}
        </button>
      )}
      {onLostTap && activeDiagramId && (
        <button
          type="button"
          disabled={lostSent.has(activeDiagramId)}
          onClick={() => { onLostTap(activeDiagramId); setLostSent(new Set(lostSent).add(activeDiagramId)); }}
          className="absolute bottom-6 right-6 rounded-full border px-3 py-1.5 text-sm disabled:opacity-60"
          style={{ borderColor: "var(--color-muted, #6B6F7B)", background: "var(--color-paper, #FCFBF7)" }}
        >
          {lostSent.has(activeDiagramId) ? enG.watch.lostSent : enG.watch.lost}
        </button>
      )}
    </div>
  );
}
