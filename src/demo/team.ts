// The team intro, "Ink portrait" (demo-visuals skill): as each teammate is named, their name writes on, its
// underline keeps going and curls into a circle, a quick person sketch draws inside, then their photo fades in over
// it (or the sketch stays with their initial), and their role goes under it. The product name and logo sit small on
// top, up to 6 a row. One drawing for the whole team, growing a member at a time. Pure: who a line names, and the drawing.
import { normText } from "@/board/types";
import { boiled, DIAGRAM, esc } from "@/library/design";
import { iconSvg } from "@/library/icons";
import { group, path, text } from "@/library/svg";
import { HAND, handStrokes } from "@/canvas/handwriting/handwriting";

export interface TeamMember { name: string; saidAs?: string; role?: string; photo?: string }
/** What the team intro needs from a Demo Pack. */
export interface TeamCues { product: string; brand: string; logo?: string; members: TeamMember[] }
/** The team as drawn: the members named so far, in the order they were named. */
export type TeamDrawing = Omit<TeamCues, "members"> & { members: Omit<TeamMember, "saidAs">[] };

/**
 * Sizes: product name, member name and role lettering; circle radius; member cell width; gap under the header;
 * members a row. A pack has at most 12 teammates (PACK_LIMITS.team), so at most two rows.
 */
export const TEAM = { headPx: 56, namePx: 42, rolePx: 28, r: 84, cellW: 330, headGap: 44, perRow: 6 } as const;

const words = (s: string) => ` ${normText(s)} `;
const says = (line: string, name: string) => !!normText(name) && words(line).includes(words(name));

/**
 * Teammates this line names that are not on the board yet (`drawn`: names already there), in the order said. A
 * member is named by their name, how it is said, or their first name when no other teammate shares it.
 */
export function namedIn(c: TeamCues, drawn: string[], line: string): TeamMember[] {
  const first = (m: TeamMember) => normText(m.name).split(" ")[0]!;
  const unique = (m: TeamMember) => c.members.filter((x) => first(x) === first(m)).length === 1;
  const at = (m: TeamMember) => {
    const ways = [m.name, m.saidAs, unique(m) ? first(m) : undefined].filter((x): x is string => !!x && says(line, x));
    return ways.length ? Math.min(...ways.map((w) => words(line).indexOf(words(w)))) : -1;
  };
  return c.members.filter((m) => !drawn.includes(m.name)).map((m) => ({ m, i: at(m) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i).map((x) => x.m);
}

/** Part id of a member (pointing, and drawing in only the one just named). */
export const memberPart = (i: number) => `member:${i}`;
export const HEAD_PART = "team:head";

const inkW = (s: string, px: number) => handStrokes(s, { fontPx: px, seed: s }).width + 2 * HAND.padLeft * px;
const n1 = (v: number) => v.toFixed(1);

/**
 * The underline under a name that keeps going and curls into the circle around the portrait, as one pen stroke:
 * along under the name, a smooth sweep down into the circle's right side, then once round it and a little past.
 */
function curl(x0: number, x1: number, y: number, cx: number, cy: number, r: number): string {
  const pts: [number, number][] = [];
  for (let k = 0; k <= 6; k++) pts.push([x0 + ((x1 - x0) * k) / 6, y]);
  // A cubic from the end of the underline, leaving it level, arriving at the circle's right side heading down.
  const c1: [number, number] = [x1 + r * 0.5, y], c2: [number, number] = [cx + r, cy - r * 0.9], end: [number, number] = [cx + r, cy];
  for (let k = 1; k <= 8; k++) {
    const t = k / 8, u = 1 - t;
    pts.push([u ** 3 * x1 + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * end[0], u ** 3 * y + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * end[1]]);
  }
  for (let k = 1; k <= 26; k++) {
    const a = (k / 24) * Math.PI * 2; // clockwise from the right side, about one and a twelfth turns
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return `M${pts.map(([x, yy]) => `${n1(x)} ${n1(yy)}`).join(" L")}`;
}

/** A photo address the board may show: a web address or a path on this site (checked again by the pack check). */
export const safePhoto = (p: string | undefined) => (p && /^(https?:\/\/[^\s"'<>]+|\/[^/\s"'<>][^\s"'<>]*)$/.test(p) ? p : undefined);

function member(m: TeamDrawing["members"][number], i: number, x: number, y: number, brand: string, seed: string) {
  const cx = x + TEAM.cellW / 2, w = inkW(m.name, TEAM.namePx);
  const lineY = y + TEAM.namePx * 1.25, r = TEAM.r, cy = lineY + r * 0.5 + r;
  const photo = safePhoto(m.photo), clip = `team-${normText(seed).replace(/ /g, "")}-${i}`;
  // The quick person sketch: the house person icon (art 28..72 wide, 13..90 tall) filling most of the circle.
  const k = (r * 1.9) / 100;
  const sketch = `<g transform="translate(${n1(cx - 50 * k)} ${n1(cy - 52 * k)}) scale(${k.toFixed(3)})">${iconSvg("person")!}</g>`;
  const face = photo
    ? `<clipPath id="${clip}"><circle cx="${n1(cx)}" cy="${n1(cy)}" r="${r - 5}"/></clipPath><image data-fade="" href="${esc(photo)}" x="${n1(cx - r)}" y="${n1(cy - r)}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"/>`
    : text(cx + r * 0.64, cy - r * 0.08, m.name.trim()[0]!.toUpperCase(), Math.round(r * 0.47), "middle", brand); // beside the head, inside the circle
  return group(memberPart(i),
    text(cx, y + TEAM.namePx, m.name, TEAM.namePx) +
    path(curl(cx - w / 2, cx + w / 2, lineY, cx, cy, r), "none", DIAGRAM.stroke.normal, brand) +
    sketch + face + (m.role ? text(cx, cy + r + TEAM.rolePx * 1.6, m.role, TEAM.rolePx) : ""));
}

/** The team drawing: header (product name, logo, underline), then each member; its size and the members' boxes. */
export function teamSvg(t: TeamDrawing, seed: string): { svg: string; w: number; h: number; parts: { id: string; label: string; bbox: { x: number; y: number; w: number; h: number } }[] } {
  const pad = 24, headW = inkW(t.product, TEAM.headPx), logo = t.logo ? TEAM.headPx : 0;
  const top = pad + TEAM.headPx * 1.3 + TEAM.headGap;
  const cellH = TEAM.namePx * 1.25 + TEAM.r * 2.5 + TEAM.rolePx * 2.4;
  const cols = Math.min(TEAM.perRow, Math.max(1, t.members.length)), rows = Math.ceil(t.members.length / TEAM.perRow);
  const w = Math.ceil(Math.max(pad * 2 + headW + logo * 1.3, pad * 2 + cols * TEAM.cellW)), h = Math.ceil(top + rows * cellH + pad);
  const parts = t.members.map((m, i) => ({ id: memberPart(i), label: m.name, bbox: { x: pad + (i % TEAM.perRow) * TEAM.cellW, y: top + Math.floor(i / TEAM.perRow) * cellH, w: TEAM.cellW, h: cellH } }));
  const body = () => {
    const head = text(pad, pad + TEAM.headPx, t.product, TEAM.headPx, "start", t.brand) +
      path(`M${pad} ${n1(pad + TEAM.headPx * 1.3)} L${n1(pad + headW)} ${n1(pad + TEAM.headPx * 1.3)}`, "none", DIAGRAM.stroke.normal, t.brand) +
      (t.logo ? `<image data-fade="" x="${n1(pad + headW + logo * 0.3)}" y="${pad}" width="${logo}" height="${logo}" href="${esc(`data:image/svg+xml,${encodeURIComponent(t.logo)}`)}"/>` : "");
    return group(HEAD_PART, head) + t.members.map((m, i) => member(m, i, parts[i]!.bbox.x, parts[i]!.bbox.y, t.brand, seed)).join("");
  };
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="${esc(["Team", ...t.members.map((m) => m.name)].join(", "))}">${boiled(body)}</svg>`, w, h, parts };
}
