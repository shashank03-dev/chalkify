"use client";
// One of the five characters, stacked from its art files (/art): the boiling body, a moving part, the marks it makes
// when it acts, and its eyes. The pupils follow the pointer, the eyes blink now and then, and hovering (or tapping)
// makes it do its job: the mic hears, the marker scribbles, the arrow points, the eraser rubs, the clapper claps.
// Decorative: hidden from assistive tech, never focusable. Spans throughout, so it can sit inside a sentence.
import { useEffect, useRef } from "react";
import { artUrl, CAST, CHAR_BOX, lookAt, PUPIL, type CharacterId } from "@/site/cast";

interface Live { el: HTMLElement; id: CharacterId; pupils: SVGGElement[] }
const live = new Set<Live>();
let pointer: { x: number; y: number } | null = null;
let frame = 0;

function aim() {
  frame = 0;
  for (const c of live) {
    const r = c.el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.width === 0) continue;
    const k = r.width / CHAR_BOX.w;
    CAST[c.id].eyes.forEach((e, i) => {
      const g = c.pupils[i];
      if (!g) return;
      const o = pointer ? lookAt(e, pointer.x - (r.left + e.cx * k), pointer.y - (r.top + e.cy * k), k) : { x: 0, y: 0 };
      g.setAttribute("transform", `translate(${o.x.toFixed(2)} ${o.y.toFixed(2)})`);
    });
  }
}
const schedule = () => { if (!frame) frame = requestAnimationFrame(aim); };
function onMove(e: PointerEvent) {
  if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
  pointer = { x: e.clientX, y: e.clientY };
  schedule();
}
function track(c: Live) {
  if (!live.size) {
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("scroll", schedule, { passive: true });
  }
  live.add(c);
  schedule();
  return () => {
    live.delete(c);
    if (!live.size) {
      removeEventListener("pointermove", onMove);
      removeEventListener("scroll", schedule);
    }
  };
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Plays the character's job once: a hop, its own move, and its marks drawn on in stop motion (10 fps). */
export function act(el: HTMLElement) {
  if (reduced() || el.dataset.acting) return;
  el.dataset.acting = "";
  const id = el.dataset.char as CharacterId;
  const fig = el.querySelector<HTMLElement>(".char-fig"), mark = el.querySelector<HTMLElement>(".char-act"), limb = el.querySelector<HTMLElement>(".char-limb");
  const done: Promise<unknown>[] = [];
  const run = (t: HTMLElement | null, k: Keyframe[], o: KeyframeAnimationOptions) => t && done.push(t.animate(k, o).finished.catch(() => {}));
  run(fig, [{ transform: "none" }, { transform: "translateY(-9%) scaleY(1.03)" }, { transform: "translateY(0) scaleY(0.92)" }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.23,1,.32,1)" });
  if (id === "eraser") run(fig, [{ translate: "0 0" }, { translate: "-5% 0" }, { translate: "5% 0" }, { translate: "-4% 0" }, { translate: "0 0" }], { duration: 600, composite: "add" });
  if (id === "arrow") run(fig, [{ translate: "0 0" }, { translate: "4% -4%" }, { translate: "0 0" }], { duration: 480, delay: 120, easing: "ease-in-out", composite: "add" });
  if (id === "marker") run(fig, [{ rotate: "0deg" }, { rotate: "-5deg" }, { rotate: "4deg" }, { rotate: "0deg" }], { duration: 560, composite: "add" });
  // The stick rests open (-14deg) and claps shut twice.
  if (limb) run(limb, [{ rotate: "-14deg" }, { rotate: "0deg" }, { rotate: "-14deg" }, { rotate: "0deg" }, { rotate: "-14deg" }], { duration: 640, easing: "steps(8, jump-none)" });
  if (mark) run(mark, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 1300, easing: "steps(13, jump-none)" });
  void Promise.all(done).then(() => delete el.dataset.acting);
}

export function Character({ id, className = "", interactive = true, copy = false }: { id: CharacterId; className?: string; interactive?: boolean; copy?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const pupils = useRef<SVGGElement[]>([]);
  const cast = CAST[id];

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = track({ el, id, pupils: pupils.current });
    // Blink every few seconds, each character on its own clock.
    let t = 0;
    const eyes = el.querySelector<HTMLElement>(".char-eyes");
    const blink = () => {
      t = window.setTimeout(() => {
        if (!reduced()) eyes?.animate([{ transform: "scaleY(1)" }, { transform: "scaleY(0.08)" }, { transform: "scaleY(1)" }], { duration: 170, easing: "ease-in-out" });
        blink();
      }, 2400 + Math.random() * 4200);
    };
    blink();
    return () => { stop(); clearTimeout(t); };
  }, [id]);

  const still = (name: string) => artUrl(`${name}-still`);
  const layer = (name: string, cls: string, style?: React.CSSProperties) => (
    <picture className={cls} style={style}>
      <source media="(prefers-reduced-motion: reduce)" srcSet={still(name)} />
      <img src={artUrl(name)} alt="" draggable={false} decoding="async" />
    </picture>
  );
  const eyeY = (cast.eyes.reduce((s, e) => s + e.cy, 0) / cast.eyes.length / CHAR_BOX.h) * 100;

  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-char={id}
      data-copy={copy ? "" : undefined}
      className={`char ${interactive ? "char-live" : ""} ${className}`}
      onPointerEnter={interactive ? (e) => e.pointerType === "mouse" && act(e.currentTarget) : undefined}
      onClick={interactive ? (e) => act(e.currentTarget) : undefined}
    >
      <span className="char-shadow" />
      <span className="char-fig">
        {layer(`char-${id}`, "char-body")}
        {cast.limb && layer(`char-${id}-limb`, "char-limb", { transformOrigin: `${(cast.limb.pivot[0] / CHAR_BOX.w) * 100}% ${(cast.limb.pivot[1] / CHAR_BOX.h) * 100}%`, rotate: "-14deg" })}
        {cast.act && layer(`char-${id}-act`, "char-act")}
        <span className="char-eyes" style={{ transformOrigin: `50% ${eyeY}%` }}>
          {/* A static, cached SVG layer (like the <picture> layers above); next/image does nothing for it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={artUrl(`char-${id}-eyes`)} alt="" draggable={false} decoding="async" />
          <svg viewBox={`0 0 ${CHAR_BOX.w} ${CHAR_BOX.h}`} focusable="false">
            {cast.eyes.map((e, i) => (
              <g key={i} ref={(g) => { if (g) pupils.current[i] = g; }}>
                <circle cx={e.cx} cy={e.cy} r={e.r * PUPIL.ratio} fill="#1c1d22" />
                <circle cx={e.cx + e.r * 0.16} cy={e.cy - e.r * 0.18} r={e.r * 0.13} fill="#fff" />
              </g>
            ))}
          </svg>
        </span>
      </span>
    </span>
  );
}
