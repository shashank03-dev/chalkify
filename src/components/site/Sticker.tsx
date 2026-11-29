"use client";
// A die-cut sticker that flicks away when the pointer brushes past it and springs back (momentum from the pointer's
// own speed and angle, GSAP Inertia), like the stickers on extrafazant.nl. Fine pointers with motion only.
import { gsap } from "gsap";
import { InertiaPlugin } from "gsap/InertiaPlugin";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

gsap.registerPlugin(InertiaPlugin);

/** The pointer's latest movement per frame, shared by every sticker on the page. */
const motion = { x: 0, y: 0, dx: 0, dy: 0, started: false, users: 0 };
function onMove(e: PointerEvent) {
  if (!motion.started) { motion.started = true; motion.x = e.clientX; motion.y = e.clientY; return; }
  motion.dx = e.clientX - motion.x; motion.dy = e.clientY - motion.y;
  motion.x = e.clientX; motion.y = e.clientY;
}

const clampV = gsap.utils.clamp(-1080, 1080), clampR = gsap.utils.clamp(-60, 60);

export function Sticker({ className = "", style, tilt = 0, children }: { className?: string; style?: CSSProperties; tilt?: number; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return;
    const face = el.firstElementChild as HTMLElement | null;
    if (!face) return;
    if (!motion.users++) addEventListener("pointermove", onMove, { passive: true });
    const flick = (e: PointerEvent) => {
      const r = face.getBoundingClientRect();
      const ox = e.clientX - (r.left + r.width / 2), oy = e.clientY - (r.top + r.height / 2);
      // Torque: which way the pointer's path turns the sticker about its centre.
      const spin = (ox * motion.dy - oy * motion.dx) / (Math.hypot(ox, oy) || 1);
      gsap.to(face, {
        inertia: {
          x: { velocity: clampV(motion.dx * 30), end: 0 },
          y: { velocity: clampV(motion.dy * 30), end: 0 },
          rotation: { velocity: clampR(spin * 20), end: 0 },
          resistance: 200,
        },
      });
    };
    el.addEventListener("pointerenter", flick);
    return () => {
      el.removeEventListener("pointerenter", flick);
      gsap.killTweensOf(face);
      if (!--motion.users) removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <span ref={ref} aria-hidden="true" className={`s-sticker ${className}`} style={{ ...style, rotate: `${tilt}deg` }}>
      <span className="s-sticker-face">{children}</span>
    </span>
  );
}
