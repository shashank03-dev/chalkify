import type { Doodle } from "./engine";

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Five-point star outline. */
function star(cx: number, cy: number, R: number, r: number): string {
  const p: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, d = i % 2 ? r : R;
    p.push(`${i ? "L" : "M"}${r1(cx + d * Math.cos(a))} ${r1(cy + d * Math.sin(a))}`);
  }
  return `${p.join(" ")} Z`;
}

export const EVERYDAY: Doodle[] = [
  {
    id: "person-teaching", title: "Teacher at the board", tags: ["teacher", "person", "teaching", "class", "lesson", "explain"], w: 480, h: 450,
    parts: [
      { id: "board", label: "board", draw: [["r", 250, 40, 210, 150, { w: "bold" }], ["t", 355, 110, "a² + b²", 30], ["p", "M290 140 Q330 128 360 146 Q390 160 420 140", { w: "thin" }]] },
      { id: "head", label: "head", draw: [["c", 130, 110, 38], ["p", "M92 104 Q92 66 130 66 Q168 66 168 104 Q150 84 130 86 Q110 84 92 104 Z", { w: "thin", f: "ink" }], ["c", 118, 114, 3, { f: "ink" }], ["c", 142, 114, 3, { f: "ink" }], ["p", "M118 130 Q130 140 142 130", { w: "thin" }]] },
      { id: "body", label: "body", draw: [["l", 130, 148, 130, 158], ["p", "M95 162 Q130 152 165 162 L176 300 L84 300 Z", { f: "blue" }], ["p", "M100 178 Q78 232 98 272"]] },
      { id: "pointer", label: "pointing arm", at: [268, 108], draw: [["p", "M160 176 Q200 162 236 124"], ["l", 236, 124, 300, 92, { w: "thin" }]] },
      { id: "legs", label: "legs", draw: [["p", "M108 300 L102 416 M152 300 L162 416"], ["e", 94, 422, 18, 8, { f: "ink" }], ["e", 170, 422, 18, 8, { f: "ink" }]] },
    ],
  },
  {
    id: "people-talking", title: "People talking", tags: ["people", "group", "talking", "discussion", "conversation", "team", "person"], w: 560, h: 420,
    parts: [
      { id: "speech_bubble", label: "speech bubble", at: [390, 50], draw: [["p", "M200 30 Q200 10 230 10 L370 10 Q390 10 390 30 L390 80 Q390 100 370 100 L300 100 L282 126 L284 100 L230 100 Q200 100 200 80 Z", { w: "bold" }], ["p", "M230 44 L360 44 M230 68 L320 68", { w: "thin" }]] },
      { id: "person_left", label: "left listener", draw: [["c", 100, 210, 34], ["c", 90, 208, 3, { f: "ink" }], ["c", 110, 208, 3, { f: "ink" }], ["p", "M92 224 Q100 230 108 224", { w: "thin" }], ["p", "M50 410 Q50 270 100 258 Q150 270 150 410", { w: "bold", f: "amber" }]] },
      { id: "speaker", label: "speaker", at: [228, 300], draw: [["c", 280, 180, 38], ["c", 268, 176, 3, { f: "ink" }], ["c", 292, 176, 3, { f: "ink" }], ["e", 280, 198, 7, 5, { f: "ink" }], ["p", "M222 410 Q222 240 280 228 Q338 240 338 410", { w: "bold", f: "blue" }], ["p", "M332 290 Q372 270 392 230"]] },
      { id: "person_right", label: "right listener", draw: [["c", 460, 210, 34], ["c", 450, 208, 3, { f: "ink" }], ["c", 470, 208, 3, { f: "ink" }], ["p", "M452 224 Q460 230 468 224", { w: "thin" }], ["p", "M410 410 Q410 270 460 258 Q510 270 510 410", { w: "bold", f: "amber" }]] },
    ],
  },
  {
    id: "house", title: "House", tags: ["house", "home", "building", "roof", "shelter"], w: 480, h: 440,
    parts: [
      { id: "walls", label: "walls", at: [400, 320], draw: [["r", 80, 200, 320, 220, { w: "bold" }]] },
      { id: "roof", label: "roof", draw: [["p", "M50 210 L240 60 L430 210 Z", { w: "bold", f: "red" }]] },
      { id: "chimney", label: "chimney", draw: [["p", "M320 123 L320 80 L360 80 L360 155", { w: "bold" }], ["p", "M340 70 Q328 50 344 36 Q360 22 350 6", { w: "thin" }]] },
      { id: "door", label: "door", draw: [["r", 205, 300, 70, 120, { w: "bold" }], ["c", 262, 362, 5, { f: "ink" }]] },
      { id: "windows", label: "windows", at: [110, 280], draw: [["r", 110, 250, 70, 60, { f: "cyan" }], ["p", "M145 250 L145 310 M110 280 L180 280", { w: "thin" }], ["r", 300, 250, 70, 60, { f: "cyan" }], ["p", "M335 250 L335 310 M300 280 L370 280", { w: "thin" }]] },
    ],
  },
  {
    id: "palm-tree", title: "Palm tree", tags: ["palm tree", "tree", "beach", "island", "tropical", "coconut"], w: 440, h: 510,
    parts: [
      { id: "trunk", label: "trunk", draw: [["p", "M200 490 Q190 380 215 280 Q235 200 250 170 L272 176 Q258 210 240 285 Q218 380 232 490", { w: "bold" }], ["p", "M200 450 L230 446 M204 410 L230 404 M208 370 L234 362 M215 330 L240 322 M224 290 L246 282 M234 250 L254 244 M242 214 L262 208", { w: "thin" }]] },
      {
        id: "fronds", label: "palm leaves", at: [110, 70], draw: [
          ["p", "M258 168 Q170 110 80 190 Q170 150 258 178 Z", { f: "green" }], ["p", "M258 168 Q190 70 110 70 Q200 110 254 176 Z", { f: "green" }],
          ["p", "M262 166 Q300 70 370 60 Q310 120 266 176 Z", { f: "green" }], ["p", "M262 168 Q350 120 420 200 Q340 160 264 178 Z", { f: "green" }],
          ["p", "M262 172 Q320 180 360 260 Q310 210 262 182 Z", { f: "green" }], ["p", "M256 172 Q190 190 160 270 Q200 210 258 182 Z", { f: "green" }],
        ],
      },
      { id: "coconuts", label: "coconuts", draw: [["c", 248, 194, 12, { f: "ink" }], ["c", 272, 198, 12, { f: "ink" }], ["c", 260, 214, 11, { f: "ink" }]] },
      { id: "island", label: "sand", at: [380, 488], draw: [["p", "M40 496 Q240 440 420 496 Z", { w: "bold", f: "amber" }]] },
    ],
  },
  {
    id: "star", title: "Star", tags: ["star", "reward", "well done", "shine", "night"], w: 400, h: 400,
    parts: [
      { id: "star", label: "star", draw: [["p", star(200, 214, 170, 70), { w: "bold", f: "amber" }]] },
      { id: "sparkles", label: "sparkles", at: [52, 64], draw: [["p", "M52 40 L52 88 M28 64 L76 64 M350 300 L350 336 M332 318 L368 318 M356 40 L356 72 M340 56 L372 56", { c: "amber" }]] },
    ],
  },
  {
    id: "arrow-callout", title: "Note with arrow", tags: ["arrow", "callout", "note", "pointer", "attention", "look here"], w: 480, h: 300,
    parts: [
      { id: "note", label: "note", draw: [["p", "M30 24 L210 18 L216 104 L26 110 Z", { w: "bold", f: "amber" }], ["p", "M50 50 L180 46 M50 76 L150 74", { w: "thin" }]] },
      { id: "arrow", label: "arrow", draw: [["p", "M120 116 Q140 250 300 240 Q400 232 446 186", { w: "bold" }], ["p", "M418 186 L448 184 L442 214", { w: "bold" }]] },
    ],
  },
  {
    id: "t-rex", title: "T-rex dinosaur", tags: ["dinosaur", "t-rex", "tyrannosaurus", "fossil", "prehistoric", "reptile", "extinct"], w: 560, h: 440,
    parts: [
      { id: "head", label: "head", draw: [["p", "M340 110 Q345 70 400 66 L476 68 Q510 72 508 102 L506 124 Q502 142 476 142 L410 144 Q385 148 376 176 Q350 166 336 140 Z", { w: "bold", f: "green" }], ["c", 404, 94, 7, { f: "ink" }], ["l", 424, 128, 502, 124, { w: "thin" }], ["p", "M434 128 L439 137 L444 128 L449 137 L454 128 L459 137 L464 128", { w: "thin" }]] },
      { id: "body", label: "body", at: [214, 190], draw: [["p", "M150 250 Q190 172 300 168 Q372 168 384 240 Q388 300 322 332 Q252 352 192 322 Q142 296 150 250 Z", { w: "bold", f: "green" }], ["p", "M190 204 L198 182 L214 194 L224 170 L240 186 L252 164 L268 180", { w: "thin" }]] },
      { id: "tail", label: "tail", draw: [["p", "M162 226 Q92 206 20 146 Q58 232 152 292 Z", { w: "bold", f: "green" }]] },
      { id: "arms", label: "tiny arms", draw: [["p", "M370 218 Q394 226 400 244 M400 244 L410 240 M400 244 L406 252", { w: "bold" }]] },
      { id: "legs", label: "legs", draw: [["p", "M226 330 L220 400 L264 400 L264 388 L248 388 L254 336 Z", { w: "bold", f: "green" }], ["p", "M306 320 Q332 344 320 370 L324 400 L362 400 L362 388 L344 388 L342 364 Q356 334 334 304 Z", { w: "bold", f: "green" }]] },
      { id: "stars", label: "stars", at: [80, 80], draw: [["p", star(80, 80, 34, 14), { f: "amber" }], ["p", star(480, 320, 28, 11), { f: "amber" }], ["p", star(230, 66, 20, 8), { f: "amber" }]] },
    ],
  },
];
