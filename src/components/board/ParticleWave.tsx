"use client";
// The live dock's canvas: the dock's own gooey shape and its particle waveform, in one WebGL2 canvas.
// - Shape: a capsule (the open pill) melted into the button's circle with a smooth minimum, so the pill stretches out
//   of the button and pulls back into it with a gooey neck. Drawn here, not with an SVG filter: SVG filters on page
//   elements are unreliable in Safari (WebKit bug 184601) and slow on large areas.
// - Particles: a stream that pours out of the button. Each dot leaves just left of the button and drifts across the
//   pill, fading as it goes; how wide it sits is how loud the teacher was when it left (the level history, newest at
//   the button), so the voice visibly comes out of the mic: a thin trickle in a quiet room, a wide burst on a word.
//   Dots leave evenly spaced in time, so the stream never clumps. Opening fast-forwards the stream so it fills the
//   pill as it opens; closing pulls every dot back into the button, nearest first, speeding up.
// Every dot's place is worked out on the GPU from its index (dotAt below is the same maths, for the 2D fallback and
// the tests); the CPU sends 96 levels and a few numbers per frame. Frames run only while live or animating.
import { useEffect, useRef } from "react";
import { LEVEL, type LevelMeter } from "@/ai/audio/level";

/** Dots in the stream at once. */
export const PARTICLES = 420;
export type WaveMode = "idle" | "listening" | "thinking";

/** Canvas size in CSS px (room around the 40px pill for the shadow), the pill's radius and inset. */
export const DOCK = { w: 240, h: 56, r: 20, inset: 8 } as const;
/** The stream: seconds a dot takes to cross the pill, how far left of the button's centre it leaves, how far it can
 *  spread from the middle, and its size where it leaves and where it fades (CSS px). */
export const STREAM = { travel: 1.9, gap: 15, half: 13, big: 2.6, small: 1.2 } as const;

/** The animated state GSAP drives (MicPill.tsx). bx, open: 0..1 where the button sits and how far the pill is open.
 *  since: when the stream started (performance.now ms), or -1 when it is off. ff: seconds the stream is fast-forwarded
 *  (the opening burst). pull: 0..1 how far the dots are pulled back into the button (closing). */
export interface DockState { bx: number; open: number; since: number; ff: number; pull: number }

/** The button's centre x in CSS px: the middle when closed, the right end when open. */
export const buttonX = (bx: number) => DOCK.w / 2 + (DOCK.w - DOCK.inset - DOCK.r - DOCK.w / 2) * bx;
/** The pill's left end in CSS px: at the button when closed, the left inset when open. */
export const leftX = (bx: number, open: number) => buttonX(bx) + (DOCK.inset + DOCK.r - buttonX(bx)) * open;
/** How far a dot travels when the pill is fully open (CSS px): from just left of the button to near the left end. */
const LENGTH = buttonX(1) - STREAM.gap - (DOCK.inset + DOCK.r + 6);

const SHAPE_VERT = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const SHAPE_FRAG = `#version 300 es
precision highp float;
uniform vec2 u_res;
uniform float u_dpr, u_xl, u_bx, u_rbody;
uniform vec3 u_fill, u_line;
out vec4 o;
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0); return length(pa - ba * t); }
float smin(float a, float b, float k) { float t = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, t) - k * t * (1.0 - t); }
void main() {
  vec2 p = gl_FragCoord.xy / u_dpr;
  float cy = u_res.y * 0.5;
  float d = smin(seg(p, vec2(u_xl, cy), vec2(u_bx, cy)) - u_rbody, length(p - vec2(u_bx, cy)) - ${DOCK.r}.0, 14.0);
  float inside = 1.0 - smoothstep(-0.6, 0.6, d);
  float edge = 1.0 - smoothstep(0.35, 1.2, abs(d + 0.55));
  o = vec4(mix(u_fill, u_line, edge), inside);
}`;

/** The dot maths, shared by the shader (as GLSL) and dotAt (as TypeScript); keep the two the same. */
const POINT_VERT = `#version 300 es
precision highp float;
uniform float u_lv[${LEVEL.columns}];
uniform float u_ts, u_age, u_think, u_pull, u_dpr, u_btn, u_xl;
uniform vec2 u_res;
out float v_a;
float h(float n) { return fract(sin(n) * 43758.5453123); }
void main() {
  float id = float(gl_VertexID);
  float s = fract((id + h(id) * 0.7) / ${PARTICLES}.0 + u_ts / ${STREAM.travel});
  float lane = h(id * 2.31) + h(id * 3.77) - 1.0;
  float fi = (1.0 - s) * ${LEVEL.columns - 1}.0;
  int i0 = int(floor(fi));
  int i1 = min(i0 + 1, ${LEVEL.columns - 1});
  float lv = mix(u_lv[i0], u_lv[i1], fract(fi));
  float env = max(0.22 + 0.06 * sin(s * 10.0 - u_ts * 2.0), lv);
  float spread = env * mix(0.3, 1.0, smoothstep(0.0, 0.18, s)) * (1.0 - 0.35 * smoothstep(0.7, 1.0, s));
  float yThink = sin(s * 14.0 - u_ts * 5.0) * 0.55 * smoothstep(0.0, 0.2, s) + lane * 0.12;
  float y = mix(lane * spread, yThink, u_think);
  float back = pow(clamp(u_pull * 1.5 - s * 0.5, 0.0, 1.0), 2.0);
  float x = u_btn - ${STREAM.gap}.0 - s * ${LENGTH}.0 * (1.0 - back);
  vec2 pos = vec2(x, u_res.y * 0.5 + y * ${STREAM.half}.0 * (1.0 - back) + sin(u_ts * 3.0 + id) * 0.35);
  gl_Position = vec4(pos / u_res * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = mix(${STREAM.big}, ${STREAM.small}, s) * u_dpr + 0.6;
  float born = 1.0 - smoothstep(u_age - 0.06, u_age, s * ${STREAM.travel});
  v_a = smoothstep(0.0, 0.03, s) * (1.0 - smoothstep(0.62, 1.0, s)) * (0.55 + 0.45 * (1.0 - abs(lane)))
      * smoothstep(u_xl + 8.0, u_xl + 20.0, x) * born * (1.0 - smoothstep(0.85, 1.0, back));
}`;

const POINT_FRAG = `#version 300 es
precision mediump float;
uniform vec3 u_col;
in float v_a;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5);
  o = vec4(u_col, v_a * 0.9 * (1.0 - smoothstep(0.3, 0.5, d)));
}`;

/** "#3b3fd8", "#fff" or "rgb(59, 63, 216)" to 0..1 channels; indigo when it can't be read. */
export function parseColor(c: string): [number, number, number] {
  const s = c.trim();
  const short = /^#([0-9a-f]{3})$/i.exec(s); // built CSS shortens #ffffff to #fff
  if (short) return [...short[1]!].map((d) => parseInt(d + d, 16) / 255) as [number, number, number];
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16) / 255) as [number, number, number];
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s);
  if (rgb) return [rgb[1], rgb[2], rgb[3]].map((v) => Number(v) / 255) as [number, number, number];
  return [0.23, 0.25, 0.85];
}

const hash = (n: number) => { const v = Math.sin(n) * 43758.5453123; return v - Math.floor(v); };
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Where dot `id` is in its trip, 0 just out of the button .. 1 fading at the far end: the same as the shader. */
export const tripOf = (id: number, ts: number) => { const v = (id + hash(id) * 0.7) / PARTICLES + ts / STREAM.travel; return v - Math.floor(v); };

/** Dot `id` in CSS px with its size and opacity: the same maths as the shader (2D fallback and tests).
 *  ts: the stream's clock (s); age: seconds since it started (fast-forward included); xl: the pill's left end. */
export function dotAt(id: number, levels: ArrayLike<number>, ts: number, think: number, age: number, pull: number, btn: number, xl: number) {
  const s = tripOf(id, ts);
  const lane = hash(id * 2.31) + hash(id * 3.77) - 1;
  const fi = (1 - s) * (levels.length - 1), i0 = Math.floor(fi), i1 = Math.min(i0 + 1, levels.length - 1);
  const lv = levels[i0]! + (levels[i1]! - levels[i0]!) * (fi - i0);
  const env = Math.max(0.22 + 0.06 * Math.sin(s * 10 - ts * 2), lv);
  const spread = env * (0.3 + 0.7 * smooth(0, 0.18, s)) * (1 - 0.35 * smooth(0.7, 1, s));
  const yThink = Math.sin(s * 14 - ts * 5) * 0.55 * smooth(0, 0.2, s) + lane * 0.12;
  const y = lane * spread + (yThink - lane * spread) * think;
  const back = Math.min(1, Math.max(0, pull * 1.5 - s * 0.5)) ** 2;
  const x = btn - STREAM.gap - s * LENGTH * (1 - back);
  const born = 1 - smooth(age - 0.06, age, s * STREAM.travel);
  return {
    x,
    y: DOCK.h / 2 + y * STREAM.half * (1 - back) + Math.sin(ts * 3 + id) * 0.35,
    size: STREAM.big + (STREAM.small - STREAM.big) * s,
    alpha: smooth(0, 0.03, s) * (1 - smooth(0.62, 1, s)) * (0.55 + 0.45 * (1 - Math.abs(lane))) * smooth(xl + 8, xl + 20, x) * born * (1 - smooth(0.85, 1, back)),
  };
}

interface Colors { fill: number[]; line: number[]; dot: number[] }
interface Frame { s: DockState; levels: Float32Array; ts: number; age: number; think: number }
interface Drawer { draw(f: Frame): void; dispose(): void }

/** The body is thinner than the button while it pulls away: that difference is the gooey neck. */
const bodyRadius = (open: number) => DOCK.r * (0.5 + 0.5 * Math.min(1, open / 0.55));

function webgl(canvas: HTMLCanvasElement, col: Colors, dpr: number): Drawer | null {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const program = (vert: string, frag: string) => {
    const make = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    };
    const vs = make(gl.VERTEX_SHADER, vert), fs = make(gl.FRAGMENT_SHADER, frag);
    if (!vs || !fs) return null;
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  };
  const shape = program(SHAPE_VERT, SHAPE_FRAG), points = program(POINT_VERT, POINT_FRAG);
  if (!shape || !points) return null;
  const vao = gl.createVertexArray(); // no attributes: everything comes from gl_VertexID
  gl.bindVertexArray(vao);
  const us = (p: WebGLProgram, names: string[]) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)]));
  const su = us(shape, ["u_res", "u_dpr", "u_xl", "u_bx", "u_rbody", "u_fill", "u_line"]);
  const pu = us(points, ["u_lv", "u_ts", "u_age", "u_think", "u_pull", "u_dpr", "u_btn", "u_xl", "u_res", "u_col"]);
  gl.useProgram(shape);
  gl.uniform3fv(su.u_fill!, col.fill);
  gl.uniform3fv(su.u_line!, col.line);
  gl.uniform2f(su.u_res!, DOCK.w, DOCK.h);
  gl.uniform1f(su.u_dpr!, dpr);
  gl.useProgram(points);
  gl.uniform3fv(pu.u_col!, col.dot);
  gl.uniform1f(pu.u_dpr!, dpr);
  gl.uniform2f(pu.u_res!, DOCK.w, DOCK.h);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  return {
    draw({ s, levels, ts, age, think }) {
      const bx = buttonX(s.bx), xl = leftX(s.bx, s.open);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(shape);
      gl.uniform1f(su.u_xl!, xl);
      gl.uniform1f(su.u_bx!, bx);
      gl.uniform1f(su.u_rbody!, bodyRadius(s.open));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (s.since < 0) return; // the stream is off
      gl.useProgram(points);
      gl.uniform1fv(pu.u_lv!, levels);
      gl.uniform1f(pu.u_ts!, ts);
      gl.uniform1f(pu.u_age!, age);
      gl.uniform1f(pu.u_think!, think);
      gl.uniform1f(pu.u_pull!, s.pull);
      gl.uniform1f(pu.u_btn!, bx);
      gl.uniform1f(pu.u_xl!, xl);
      gl.drawArrays(gl.POINTS, 0, PARTICLES);
    },
    dispose() {
      gl.deleteProgram(shape);
      gl.deleteProgram(points);
      gl.deleteVertexArray(vao);
    },
  };
}

function canvas2d(canvas: HTMLCanvasElement, col: Colors, dpr: number): Drawer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const css = (c: number[], a = 1) => `rgba(${c.map((v) => Math.round(v * 255)).join(",")},${a})`;
  return {
    draw({ s, levels, ts, age, think }) {
      const bx = buttonX(s.bx), xl = leftX(s.bx, s.open), cy = DOCK.h / 2, rb = bodyRadius(s.open);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, DOCK.w, DOCK.h);
      ctx.fillStyle = css(col.fill);
      ctx.beginPath();
      ctx.arc(bx, cy, DOCK.r, 0, Math.PI * 2);
      ctx.roundRect(xl - rb, cy - rb, bx - xl + rb, rb * 2, rb);
      ctx.fill();
      if (s.since < 0) return;
      for (let i = 0; i < PARTICLES; i++) {
        const d = dotAt(i, levels, ts, think, age, s.pull, bx, xl);
        if (d.alpha < 0.02) continue;
        ctx.fillStyle = css(col.dot, d.alpha * 0.9);
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.size / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    dispose() {},
  };
}

/** Eases a value toward a target at `rate` per second (frame-rate independent). */
const ease = (v: number, to: number, dt: number, rate = 5) => v + (to - v) * (1 - Math.exp(-rate * dt));

export interface DockCanvasProps {
  meter: LevelMeter;
  mode: WaveMode;
  state: DockState;
  /** Set by the canvas: call it after changing `state` so a frame is drawn (MicPill calls it on every tween update). */
  kickRef: { current: () => void };
  /** True while GSAP is animating the dock: frames keep running even when idle. */
  busyRef: { current: boolean };
  className?: string;
}

export function DockCanvas({ meter, mode, state, kickRef, busyRef, className }: DockCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);

  useEffect(() => {
    modeRef.current = mode;
    kickRef.current();
  }, [mode, kickRef]);

  useEffect(() => {
    const canvas = ref.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(DOCK.w * dpr);
    canvas.height = Math.round(DOCK.h * dpr);
    const colors = (): Colors => {
      const css = getComputedStyle(canvas);
      const v = (name: string) => parseColor(css.getPropertyValue(name));
      canvas.dataset.surface = css.getPropertyValue("--c-surface").trim(); // what the dock was drawn with (tests)
      return { fill: v("--c-surface"), line: v("--c-border"), dot: v("--c-primary") };
    };
    let col = colors();
    let drawer = webgl(canvas, col, dpr) ?? canvas2d(canvas, col, dpr);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let raf = 0, last = 0, t = 0, think = 0, lastDraw = 0;

    const frame = (now: number) => {
      raf = 0;
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      const m = modeRef.current, calm = !!reduced?.matches;
      if (!calm) t += dt;
      think = ease(think, m === "thinking" ? 1 : 0, dt);
      // Reduced motion: about 8 frames a second while live (the dock's own open and close still draw every frame).
      if (!calm || busyRef.current || now - lastDraw > 120) {
        // The stream's clock runs with the page's, plus the opening fast-forward.
        const age = state.since < 0 ? 0 : (now - state.since) / 1000 + state.ff;
        drawer?.draw({ s: state, levels: meter.history, ts: t + state.ff, age, think });
        lastDraw = now;
      }
      const settling = Math.abs(think - (m === "thinking" ? 1 : 0)) > 0.01;
      if (m !== "idle" || settling || busyRef.current) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const start = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    kickRef.current = start;
    start();

    // The page's theme can be pinned after this mounts (the board pins light; seen live: a dark OS gave the dock a
    // dark body), so the colours are read again whenever data-theme changes.
    const themeWatch = new MutationObserver(() => {
      col = colors();
      drawer?.dispose();
      drawer = webgl(canvas, col, dpr) ?? canvas2d(canvas, col, dpr);
      start();
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const lost = (e: Event) => {
      e.preventDefault(); // lets the browser restore the context
      cancelAnimationFrame(raf);
      raf = 0;
      drawer = null;
    };
    const restored = () => {
      drawer = webgl(canvas, col, dpr);
      start();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      cancelAnimationFrame(raf);
      themeWatch.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      drawer?.dispose();
      kickRef.current = () => undefined;
    };
  }, [meter, state, kickRef, busyRef]);

  return <canvas ref={ref} aria-hidden data-testid="particle-wave" data-mode={mode} style={{ width: DOCK.w, height: DOCK.h }} className={className} />;
}
