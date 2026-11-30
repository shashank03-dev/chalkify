// The site's drawings, made by the board's own engine (src/library/design.ts), so the landing page shows exactly the
// hand the product draws in: crayon fills, tapered ink, handwriting and the 3-frame line boil. Server-side only.
// Every drawing is a function of nothing (deterministic, no Math.random or Date, like render() on the board), served
// as a static SVG file by src/app/art/[name]/route.ts: the page stays light and each file is cached and reused.
import type { FreeformDiagram } from "@contracts/types";
import { boilCss } from "@/canvas/animation/boil";
import { arrowHead, boiled, grainFilter, label, sketchCircle, sketchEllipse, sketchPath } from "@/library/design";
import { handStrokes } from "@/canvas/handwriting/handwriting";
import { iconSvg } from "@/library/icons";
import { layoutFreeform, renderFreeformSvg } from "@/library/miss";
import { CAST, CHAR_BOX, HERO_IDS, type CharacterId, type Eye } from "./cast";

/** Sticker crayon colours (icons.ts), so the characters sit in the same box of crayons as every board drawing. */
export const CRAYON = { yellow: "#FFD27A", blue: "#BFE3F7", green: "#A8E6C8", steel: "#E3E3E8", white: "#FFFFFF", dark: "#55565E", pink: "#F9C6DE", violet: "#C9CBF7", red: "#F7B2B4" } as const;
export const INK = "#1c1d22";
export const INDIGO = "#3b3fd8";
export const RED = "#D93D42";
const SHADE = "rgba(40,40,70,0.16)";

/** A character's layers. Its eyes are their own file (from CAST) so they can blink and the pupils can follow the pointer. */
interface Art {
  body: () => string;
  /** A part that moves on its own when the character acts (the clapper's stick). */
  limb?: () => string;
  /** Marks that appear when it acts (sound arcs, a scribble, sparks, crumbs). */
  act?: () => string;
}

const WASHED = new Set<string>(Object.values(CRAYON).filter((c) => c !== CRAYON.white));
/**
 * One ink shape. A crayon colour also gets a soft wash of itself underneath, so a character reads as a solid,
 * coloured object at hero size (the bare crayon zigzag is made for small board drawings).
 */
const P = (d: string, fill?: string, sw = 5, stroke = INK) =>
  (fill && WASHED.has(fill) ? `<path d="${d}" fill="${fill}" opacity="0.62"/>` : "") + sketchPath(d, sw, { fill, stroke });
const smile = (x: number, y: number, w = 8) => P(`M${x - w} ${y} Q${x} ${y + 6} ${x + w} ${y}`, undefined, 3.2);

const ART: Record<CharacterId, Art> = {
  mic: {
    body: () =>
      P("M46 80 C46 122 70 148 100 148 C130 148 154 122 154 80") +
      P("M100 148 L100 178") +
      sketchEllipse(100, 188, 36, 10, 5, { fill: CRAYON.dark }) +
      P("M58 72 C58 44 77 24 100 24 C123 24 142 44 142 72 L142 84 C142 110 123 128 100 128 C77 128 58 110 58 84 Z", CRAYON.violet) +
      P("M128 40 C140 52 142 70 142 84 C142 104 132 120 116 126 C130 108 134 88 132 66 C131 56 130 48 128 40 Z", SHADE, 1) +
      P("M72 40 Q100 31 128 40", undefined, 2.6) +
      P("M64 54 Q100 45 136 54", undefined, 2.6) +
      P("M68 70 C68 58 73 50 80 45", undefined, 3.2, CRAYON.white) +
      smile(100, 102),
    act: () =>
      P("M30 60 Q20 80 30 100", undefined, 3.5, INDIGO) + P("M18 50 Q4 80 18 110", undefined, 3.5, INDIGO) +
      P("M170 60 Q180 80 170 100", undefined, 3.5, INDIGO) + P("M182 50 Q196 80 182 110", undefined, 3.5, INDIGO),
  },
  marker: {
    body: () =>
      `<g transform="rotate(-7 100 120)">` +
      P("M70 56 L70 34 C70 26 76 20 84 20 L116 20 C124 20 130 26 130 34 L130 56 Z", CRAYON.violet) +
      P("M130 28 L141 28 L141 72", undefined, 4) +
      P("M66 70 C66 62 72 56 80 56 L120 56 C128 56 134 62 134 70 L134 166 L66 166 Z", CRAYON.yellow) +
      P("M122 62 C128 64 132 68 132 74 L132 162 L122 162 Z", SHADE, 1) +
      P("M66 150 L134 150", undefined, 3) +
      P("M72 166 L128 166 L113 192 L87 192 Z", CRAYON.steel) +
      P("M91 192 L109 192 L100 205 Z", INK, 3) +
      P("M76 70 L76 96", undefined, 3.2, CRAYON.white) +
      smile(100, 124) +
      `</g>`,
    act: () => P("M104 208 C122 214 136 200 152 207 C164 212 174 202 188 206", undefined, 4.5, INDIGO),
  },
  arrow: {
    body: () =>
      P("M52 202 C50 150 72 108 110 88 L96 68 L174 40 L153 119 L139 101 C113 119 110 158 110 202 Z", CRAYON.green) +
      P("M139 101 C113 119 110 158 110 202 L98 202 C98 160 104 128 128 108 Z", SHADE, 1) +
      P("M64 186 C62 152 74 124 94 108", undefined, 3.2, CRAYON.white) +
      smile(82, 172, 7),
    act: () => P("M150 28 L158 14", undefined, 3.5, INDIGO) + P("M170 32 L184 22", undefined, 3.5, INDIGO) + P("M180 50 L196 48", undefined, 3.5, INDIGO),
  },
  eraser: {
    body: () =>
      P("M30 112 L64 84 L182 84 L152 112 Z", CRAYON.white) +
      P("M106 112 L140 84 L182 84 L152 112 Z", CRAYON.blue) +
      P("M152 112 L182 84 L182 158 L152 188 Z", CRAYON.blue) +
      P("M152 112 L182 84 L182 158 L152 188 Z", SHADE, 1) +
      P("M30 112 L106 112 L106 188 L30 188 Z", CRAYON.pink) +
      P("M106 112 L152 112 L152 188 L106 188 Z", CRAYON.blue) +
      P("M38 120 L38 150", undefined, 3.2, CRAYON.white) +
      smile(68, 168, 8),
    act: () => sketchCircle(20, 200, 3, 2.5, { fill: CRAYON.pink }) + sketchCircle(36, 206, 2.4, 2.5, { fill: CRAYON.pink }) + sketchCircle(178, 204, 2.8, 2.5, { fill: CRAYON.pink }),
  },
  clapper: {
    body: () =>
      P("M40 98 L164 98 L164 198 L40 198 Z", CRAYON.steel) +
      P("M150 102 L160 102 L160 194 L150 194 Z", SHADE, 1) +
      P("M40 82 L164 82 L164 98 L40 98 Z", CRAYON.white) +
      stripes(82, 98) +
      P("M52 182 L152 182", undefined, 2.6) +
      P("M48 108 L48 140", undefined, 3.2, CRAYON.white) +
      smile(102, 160, 8),
    limb: () => P("M40 62 L164 62 L164 78 L40 78 Z", CRAYON.white) + stripes(62, 78),
  },
  // A small pile of slides: two sheets fanned behind, the front one with a title bar and a chart.
  deck: {
    body: () =>
      P("M44 70 L150 52 L164 176 L58 194 Z", CRAYON.blue) +
      P("M54 66 L162 66 L162 190 L54 190 Z", CRAYON.yellow) +
      P("M40 76 L150 76 L150 204 L40 204 Z", CRAYON.white) +
      P("M136 80 L146 80 L146 200 L136 200 Z", SHADE, 1) +
      P("M54 92 L118 92", undefined, 4, INDIGO) +
      P("M58 188 L58 168 L74 168 L74 188", undefined, 3) +
      P("M84 188 L84 156 L100 156 L100 188", undefined, 3) +
      P("M110 188 L110 174 L126 174 L126 188", undefined, 3) +
      P("M48 84 L48 112", undefined, 3.2, CRAYON.yellow) +
      smile(107, 140, 8),
    act: () => P("M170 58 Q184 70 178 90", undefined, 3.5, INDIGO) + P("M184 46 Q202 66 194 94", undefined, 3.5, INDIGO),
  },
  // A magnifying glass standing on its handle, the eyes looking out through the lens.
  lens: {
    body: () =>
      P("M124 118 L170 192 C174 200 166 208 158 204 L112 132 Z", CRAYON.dark) +
      sketchCircle(91, 82, 58, 6, { fill: CRAYON.white }) +
      sketchCircle(91, 82, 46, 3.2, { fill: CRAYON.blue }) +
      `<path d="M45 82 A46 46 0 0 1 137 82 A46 46 0 0 1 45 82 Z" fill="${CRAYON.blue}" opacity="0.62"/>` +
      P("M60 62 C66 50 76 44 88 42", undefined, 3.2, CRAYON.white) +
      smile(91, 106, 8),
    act: () => P("M152 24 L160 10", undefined, 3.5, INDIGO) + P("M166 40 L182 32", undefined, 3.5, INDIGO) + P("M20 30 L32 40", undefined, 3.5, INDIGO),
  },
  // The red pen, leaning the other way from the marker, with the line it strikes through a mistake.
  pen: {
    body: () =>
      `<g transform="rotate(9 100 120)">` +
      P("M80 52 L80 30 C80 24 86 18 92 18 L108 18 C114 18 120 24 120 30 L120 52 Z", CRAYON.white) +
      P("M120 26 L128 26 L128 64", undefined, 4) +
      P("M76 64 C76 58 82 52 88 52 L112 52 C118 52 124 58 124 64 L124 168 L76 168 Z", CRAYON.red) +
      P("M114 58 C119 60 122 64 122 70 L122 164 L114 164 Z", SHADE, 1) +
      P("M76 150 L124 150", undefined, 3) +
      P("M80 168 L120 168 L106 194 L94 194 Z", CRAYON.steel) +
      P("M96 194 L104 194 L100 205 Z", INK, 3) +
      P("M84 66 L84 92", undefined, 3.2, CRAYON.white) +
      smile(102, 124, 7) +
      `</g>`,
    act: () => P("M120 206 C140 200 160 210 190 202", undefined, 4.5, RED),
  },
};
function stripes(y0: number, y1: number) {
  return [50, 82, 114, 146].map((x) => P(`M${x} ${y0} L${x + 16} ${y0} L${x + 6} ${y1} L${x - 10} ${y1} Z`, INK, 2.5)).join("");
}

/** A sclera's hand-drawn outline (no boil: eyes hold still so the pupils can move inside them). */
const sclera = (e: Eye) => sketchCircle(e.cx, e.cy, e.r, 3, { fill: CRAYON.white });

// ---------- drawings that draw on as you scroll ----------

const iconAt = (id: string, x: number, y: number, size = 100) => `<g transform="translate(${x} ${y}) scale(${size / 100})">${iconSvg(id)!}</g>`;


/** Picture diagrams as the live board draws them (icons, handwritten labels, curved arrows, dashed zones). */
export const LESSON: FreeformDiagram = {
  nodes: [
    { id: "nawab", label: "Nawab Siraj", icon: "crown", color: "#7C3AED" },
    { id: "british", label: "British", icon: "soldier", color: RED },
    { id: "battle", label: "Battle", icon: "swords" },
  ],
  edges: [{ from: "nawab", to: "battle" }, { from: "british", to: "battle" }],
};
export const DEMO: FreeformDiagram = {
  nodes: [
    { id: "app", label: "App", icon: "phone", group: "Your product" },
    { id: "api", label: "API", icon: "plug", group: "Your product" },
    { id: "db", label: "Database", icon: "database", group: "Cloud" },
    { id: "ai", label: "AI model", icon: "chip", group: "Cloud" },
  ],
  edges: [{ from: "app", to: "api", label: "requests" }, { from: "api", to: "db", label: "saves" }, { from: "api", to: "ai", label: "asks" }],
};

/** A team meeting, as the board drew it live (2026-11-30): the hiring plan's steps, people as people. */
export const MEETING: FreeformDiagram = {
  nodes: [
    { id: "source", label: "Sourcing", icon: "search" },
    { id: "screen", label: "Phone screen", icon: "phone" },
    { id: "task", label: "Take-home", icon: "file" },
    { id: "hire", label: "4 hires", icon: "people" },
  ],
  edges: [{ from: "source", to: "screen" }, { from: "screen", to: "task" }, { from: "task", to: "hire" }],
};

/** The water cycle as a ring (a pure cycle lays out as one): the sign-in board's lesson. */
export const WATER: FreeformDiagram = {
  nodes: [
    { id: "sea", label: "Sea", icon: "sea" },
    { id: "cloud", label: "Clouds", icon: "cloud" },
    { id: "rain", label: "Rain", icon: "rain" },
  ],
  edges: [{ from: "sea", to: "cloud", label: "evaporates" }, { from: "cloud", to: "rain", label: "condenses" }, { from: "rain", to: "sea", label: "flows back" }],
};

/** `boiled`: the body already holds its boil variants (a picture diagram boils itself), so it is not boiled again. */
interface Drawing { w: number; h: number; body: () => string; boiled?: boolean }

/** The diagram under a handwritten title, the way "Today, the Battle of Plassey" lands on the board. */
function titled(title: string, fd: FreeformDiagram, size = 40): Drawing {
  const l = layoutFreeform(fd);
  const inner = renderFreeformSvg(l).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  const top = Math.round(size * 1.9);
  const w = Math.ceil(Math.max(l.bbox.w, handStrokes(title, { fontPx: size }).width + 2 * size));
  return {
    w, h: l.bbox.h + top, boiled: true,
    body: () => boiled(() => label(w / 2, size * 1.25, title, size)) + `<g transform="translate(${(w - l.bbox.w) / 2} ${top})">${inner}</g>`,
  };
}

const DRAWINGS: Record<string, () => Drawing> = {
  rain: () => ({ w: 100, h: 100, body: () => iconSvg("rain")! }),
  point: () => ({
    w: 160, h: 150,
    body: () => iconAt("sun", 30, 14) + sketchEllipse(80, 64, 60, 56, 4, { stroke: INDIGO }) + label(80, 142, "sun", 24, "middle", INDIGO),
  }),
  tree: () => ({ w: 100, h: 100, body: () => iconSvg("tree")! }),
  correct: () => ({
    w: 520, h: 120,
    body: () => {
      const wrong = label(20, 74, "F = m / a", 38, "start", RED);
      return wrong + sketchPath("M14 60 C80 56 150 62 206 57", 3.4, { stroke: RED }) +
        sketchPath("M236 62 L300 62", 3.4, { stroke: RED }) + arrowHead(316, 62, 0, 16, RED) +
        label(340, 74, "F = m a", 38, "start", RED);
    },
  }),
  take: () => ({
    w: 470, h: 210,
    body: () => {
      // The board's second-take mark: one big handwritten "or" in the gap, no line (compose.ts orLink).
      return iconAt("atom", 30, 30) + label(80, 168, "atom", 26) +
        label(206, 102, "or", 34, "middle", "#6b6f7b") +
        iconAt("sun", 334, 54, 56) + sketchEllipse(362, 82, 92, 34, 2.6, {}) +
        sketchCircle(450, 92, 9, 3, { fill: CRAYON.blue }) + label(370, 168, "like planets", 26);
    },
  }),
  brand: () => ({
    w: 460, h: 210,
    body: () =>
      label(230, 60, "Slides nobody reads", 30, "middle", "#8b8d96") +
      sketchPath("M70 50 C160 40 300 52 392 44", 3.6, { stroke: INK }) +
      label(230, 158, "Acme", 72, "middle", INDIGO) +
      sketchPath("M150 182 C210 176 270 186 318 178", 5, { stroke: CRAYON.yellow }),
  }),
  heading: () => ({ w: 420, h: 76, body: () => label(210, 56, "The water cycle", 46) }),
  water: () => titled("The water cycle", WATER),
  lesson: () => titled("The Battle of Plassey", LESSON),
  meeting: () => titled("Hiring next quarter", MEETING),
  demo: () => titled("How Acme works", DEMO),
};

// ---------- the files ----------

/** A self-contained SVG file: its own boil player (or none, for the still copy) and the crayon grain. */
function file(w: number, h: number, inner: string, boil: boolean): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" color="${INK}" style="color:${INK}">` +
    `<style>${boil ? boilCss() : ""}</style><defs>${grainFilter()}</defs>${inner}</svg>`;
}

/** Every art file by name, e.g. "char-mic.svg", "char-mic-still.svg", "draw-lesson.svg". */
export function artNames(): string[] {
  const names: string[] = [];
  for (const id of HERO_IDS) {
    const a = ART[id];
    names.push(`char-${id}`, `char-${id}-still`, `char-${id}-eyes`);
    if (a.act) names.push(`char-${id}-act`, `char-${id}-act-still`);
    if (a.limb) names.push(`char-${id}-limb`, `char-${id}-limb-still`);
  }
  for (const k of Object.keys(DRAWINGS)) names.push(`draw-${k}`);
  return names.map((n) => `${n}.svg`);
}

/** The file's SVG text, or null for a name that isn't one. */
export function artFile(name: string): string | null {
  const m = /^(char|draw)-([a-z]+)(?:-(eyes|act|limb))?(-still)?\.svg$/.exec(name);
  if (!m) return null;
  const [, kind, key, layer, still] = m;
  if (kind === "draw") {
    const d = Object.hasOwn(DRAWINGS, key!) && !layer && !still ? DRAWINGS[key!]!() : null;
    return d ? file(d.w, d.h, d.boiled ? d.body() : boiled(d.body), true) : null;
  }
  if (!(HERO_IDS as string[]).includes(key!)) return null;
  const a = ART[key as CharacterId];
  const draw = layer === "eyes" ? (still ? null : () => CAST[key as CharacterId].eyes.map(sclera).join("")) : layer === "act" ? a.act : layer === "limb" ? a.limb : a.body;
  if (!draw) return null;
  const boil = !still && layer !== "eyes";
  return file(CHAR_BOX.w, CHAR_BOX.h, boil ? boiled(draw) : draw(), boil);
}

/** The drawing's size, for reserving its space before it loads (no layout shift). */
export function drawingSize(key: string): { w: number; h: number } | null {
  if (!Object.hasOwn(DRAWINGS, key)) return null;
  const { w, h } = DRAWINGS[key]!();
  return { w, h };
}
