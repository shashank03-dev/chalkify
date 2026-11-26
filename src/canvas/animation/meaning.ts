// Motion that matches what is said ("the request travels to the server", "the earth spins", "this is the key
// part"). Same stop-motion contract as the draw-on (motion.ts): whole 100 ms frames, never a smooth tween, the
// same output for the same input. Pure: the board port plays these on the rendered shape.
import { MOTION } from "./motion";

export type Move = "pulse" | "shake" | "spin" | "grow";

/** Keyframes on the drawing itself, played with steps() so each frame is held, like a stop-motion puppet. */
export const MOVES: Record<Move, { keyframes: Keyframe[]; frames: number; iterations: number }> = {
  pulse: { keyframes: [{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }], frames: 6, iterations: 2 },
  shake: { keyframes: [{ transform: "translateX(0)" }, { transform: "translateX(-7px)" }, { transform: "translateX(7px)" }, { transform: "translateX(-7px)" }, { transform: "translateX(7px)" }, { transform: "translateX(0)" }], frames: 6, iterations: 2 },
  spin: { keyframes: [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], frames: 12, iterations: 2 },
  grow: { keyframes: [{ transform: "scale(0.7)" }, { transform: "scale(1)" }], frames: 6, iterations: 1 },
};

/** A part named again: a small stop-motion wiggle of just that part, about its own centre (frames, at 10 fps). */
export const WIGGLE = { keyframes: [{ transform: "rotate(0deg)" }, { transform: "rotate(-6deg)" }, { transform: "rotate(5deg)" }, { transform: "rotate(-3deg)" }, { transform: "rotate(0deg)" }], frames: 5 } as const;

/** Web Animations options for a move: whole frames (steps), centred on the drawing. */
export function moveTiming(m: Move): KeyframeAnimationOptions {
  const { frames, iterations } = MOVES[m];
  return { duration: frames * MOTION.frameMs, iterations, easing: `steps(${frames}, jump-end)` };
}

export interface FlowEdge { from: string; to: string; points: { x: number; y: number }[] }

/**
 * Arrows in the order something would travel them: from the starting nodes (nothing points into them) outwards,
 * breadth first; a pure cycle starts at its first arrow. Every arrow appears once.
 */
export function flowOrder(edges: FlowEdge[]): FlowEdge[] {
  if (!edges.length) return [];
  const into = new Set(edges.map((e) => e.to));
  const starts = [...new Set(edges.map((e) => e.from).filter((f) => !into.has(f)))];
  const queue = starts.length ? starts : [edges[0]!.from];
  const out: FlowEdge[] = [];
  const used = new Set<FlowEdge>();
  const seen = new Set(queue);
  while (queue.length) {
    const at = queue.shift()!;
    for (const e of edges) {
      if (e.from !== at || used.has(e)) continue;
      used.add(e);
      out.push(e);
      if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
    }
  }
  return [...out, ...edges.filter((e) => !used.has(e))];
}

/** Frames a dot takes to cross one arrow, and how many times the whole flow plays. */
export const FLOW = { framesPerEdge: 6, passes: 2, dot: 9 } as const;

const d = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

/**
 * An overlay svg (in the drawing's own coordinates, `w` x `h`) in which a dot travels each arrow in flow order,
 * hopping in whole frames (SMIL discrete steps), twice. Returns null when there is no arrow to travel.
 */
/** `passes`: how many times the dot runs the whole flow (a spoken flow plays twice, a background packet once). */
export function flowSvg(edges: FlowEdge[], w: number, h: number, color: string, passes: number = FLOW.passes): { svg: string; ms: number } | null {
  const order = flowOrder(edges).filter((e) => e.points.length >= 2);
  if (!order.length) return null;
  const step = FLOW.framesPerEdge, edgeMs = step * MOTION.frameMs;
  const keys = Array.from({ length: step + 1 }, (_, i) => +(i / step).toFixed(4)).join(";");
  const pass = order.length * edgeMs;
  let dots = "";
  for (let p = 0; p < passes; p++) {
    order.forEach((e, i) => {
      const begin = p * pass + i * edgeMs;
      dots += `<circle r="${FLOW.dot}" fill="${color}" opacity="0"><set attributeName="opacity" to="1" begin="${begin}ms" dur="${edgeMs}ms"/>` +
        `<animateMotion path="${d(e.points)}" begin="${begin}ms" dur="${edgeMs}ms" calcMode="discrete" keyPoints="${keys}" keyTimes="${keys}" fill="freeze"/></circle>`;
    });
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${dots}</svg>`, ms: passes * pass };
}
