import type { Doodle, Prim } from "./engine";

const K = 0.5523;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Top-right quarter of a ring (r0 > r1), centred on (cx, cy): one layer of the cut-away Earth. */
function quarterRing(cx: number, cy: number, r0: number, ri: number): string {
  return `M${cx} ${cy - r0} C${r1(cx + K * r0)} ${cy - r0} ${cx + r0} ${r1(cy - K * r0)} ${cx + r0} ${cy} L${cx + ri} ${cy} ` +
    `C${cx + ri} ${r1(cy - K * ri)} ${r1(cx + K * ri)} ${cy - ri} ${cx} ${cy - ri} Z`;
}

/** Quarter orbit around the sun at (60, 60), from the x axis down to the y axis. */
const orbit = (d: number): Prim => ["p", `M${60 + d} 60 C${60 + d} ${r1(60 + K * d)} ${r1(60 + K * d)} ${60 + d} 60 ${60 + d}`, { w: "thin" }];

const rays: string[] = [];
for (let i = 0; i < 12; i++) {
  const a = (i * Math.PI) / 6, long = i % 2 ? 180 : 200;
  rays.push(`M${r1(220 + 138 * Math.cos(a))} ${r1(220 + 138 * Math.sin(a))} L${r1(220 + long * Math.cos(a))} ${r1(220 + long * Math.sin(a))}`);
}

const drop = (x: number, y: number): Prim => ["p", `M${x} ${y} Q${x - 12} ${y + 22} ${x} ${y + 28} Q${x + 12} ${y + 22} ${x} ${y} Z`, { w: "thin", f: "cyan" }];

export const EARTH: Doodle[] = [
  {
    id: "sun", title: "Sun", tags: ["sun", "star", "solar", "light", "heat", "energy", "space"], w: 440, h: 440,
    parts: [
      { id: "surface", label: "sun", draw: [["c", 220, 220, 112, { w: "bold", f: "amber" }]] },
      { id: "sunspots", label: "sunspots", draw: [["c", 182, 188, 11, { f: "ink" }], ["c", 252, 250, 8, { f: "ink" }], ["c", 204, 266, 6, { f: "ink" }]] },
      { id: "rays", label: "rays", at: [376, 130], draw: [["p", rays.join(" "), { w: "bold", c: "amber" }]] },
    ],
  },
  {
    id: "earth-layers", title: "Earth's layers", tags: ["earth", "layers", "crust", "mantle", "core", "geology", "planet"], w: 480, h: 480,
    parts: [
      {
        id: "crust", label: "crust", at: [96, 380], draw: [
          ["p", "M440 240 C440 350.5 350.5 440 240 440 C129.5 440 40 350.5 40 240 C40 129.5 129.5 40 240 40", { w: "bold" }],
          ["p", quarterRing(240, 240, 200, 188), { w: "thin" }],
          ["p", "M90 170 Q120 120 170 130 Q190 170 160 200 Q120 230 100 210 Z", { w: "thin", f: "green" }],
          ["p", "M150 330 Q200 300 250 330 Q270 380 220 410 Q170 400 150 330 Z", { w: "thin", f: "green" }],
        ],
      },
      { id: "mantle", label: "mantle", at: [380, 200], draw: [["p", quarterRing(240, 240, 188, 115), { f: "amber" }]] },
      { id: "outer_core", label: "outer core", at: [320, 160], draw: [["p", quarterRing(240, 240, 115, 62), { f: "red" }]] },
      { id: "inner_core", label: "inner core", at: [270, 210], draw: [["p", quarterRing(240, 240, 62, 0), { f: "amber" }]] },
    ],
  },
  {
    id: "moon-phases", title: "Phases of the Moon", tags: ["moon", "phases", "lunar", "new moon", "full moon", "quarter", "space"], w: 440, h: 440,
    parts: [
      { id: "new_moon", label: "new moon", draw: [["c", 110, 110, 70, { w: "bold", f: "ink" }]] },
      { id: "first_quarter", label: "first quarter", draw: [["c", 330, 110, 70, { w: "bold" }], ["p", "M330 40 C291.3 40 260 71.3 260 110 C260 148.7 291.3 180 330 180 Z", { w: "thin", f: "ink" }]] },
      { id: "full_moon", label: "full moon", draw: [["c", 330, 330, 70, { w: "bold", f: "amber" }], ["c", 306, 312, 12, { w: "thin" }], ["c", 352, 350, 9, { w: "thin" }]] },
      { id: "last_quarter", label: "last quarter", draw: [["c", 110, 330, 70, { w: "bold" }], ["p", "M110 260 C148.7 260 180 291.3 180 330 C180 368.7 148.7 400 110 400 Z", { w: "thin", f: "ink" }]] },
    ],
  },
  {
    id: "solar-system", title: "Solar system", tags: ["solar system", "planets", "sun", "orbit", "space", "astronomy"], w: 540, h: 540,
    parts: [
      { id: "sun", label: "sun", draw: [["c", 60, 60, 52, { w: "bold", f: "amber" }]] },
      { id: "orbits", label: "orbits", at: [530, 60], draw: [orbit(140), orbit(180), orbit(225), orbit(265), orbit(330), orbit(390), orbit(440), orbit(470)] },
      { id: "mercury", label: "Mercury", draw: [["c", 130, 181, 8, { f: "ink" }]] },
      { id: "venus", label: "Venus", draw: [["c", 207, 163, 12, { f: "amber" }]] },
      { id: "earth", label: "Earth", draw: [["c", 189, 244, 14, { f: "blue" }]] },
      { id: "mars", label: "Mars", draw: [["c", 289, 192, 10, { f: "red" }]] },
      { id: "jupiter", label: "Jupiter", draw: [["c", 272, 313, 32, { w: "bold", f: "amber" }], ["p", "M244 300 Q272 306 300 300 M242 322 Q272 328 302 322", { w: "thin" }]] },
      { id: "saturn", label: "Saturn", draw: [["c", 413, 225, 24, { f: "amber" }], ["e", 413, 225, 46, 10]] },
      { id: "uranus", label: "Uranus", draw: [["c", 312, 420, 18, { f: "cyan" }]] },
      { id: "neptune", label: "Neptune", draw: [["c", 445, 330, 18, { f: "blue" }]] },
    ],
  },
  {
    id: "volcano", title: "Volcano", tags: ["volcano", "eruption", "magma", "lava", "crater", "geology", "earth"], w: 520, h: 460,
    parts: [
      { id: "cone", label: "volcano cone", at: [90, 360], draw: [["p", "M20 440 Q120 300 196 142 M324 142 Q400 300 500 440", { w: "bold" }], ["l", 0, 440, 520, 440, { w: "thin" }]] },
      { id: "crater", label: "crater", at: [260, 150], draw: [["e", 260, 140, 66, 12, { w: "bold" }]] },
      { id: "magma_chamber", label: "magma chamber", draw: [["p", "M170 400 Q180 350 260 350 Q340 350 350 400 Q340 436 260 436 Q180 436 170 400 Z", { w: "bold", f: "red" }]] },
      { id: "vent", label: "vent", at: [274, 260], draw: [["p", "M246 352 L250 150 L270 150 L276 352 Z", { f: "red" }]] },
      { id: "lava", label: "lava", at: [174, 232], draw: [["p", "M206 146 Q194 200 164 242 Q156 262 176 252 Q204 220 218 150 Z", { w: "thin", f: "red" }], ["p", "M312 146 Q326 210 360 250 Q370 268 350 262 Q318 226 302 150 Z", { w: "thin", f: "red" }]] },
      { id: "ash_cloud", label: "ash cloud", draw: [["p", "M200 110 Q170 92 188 66 Q188 30 228 34 Q250 8 286 26 Q322 16 332 50 Q362 64 338 94 Q312 114 276 100 Q250 114 226 102 Q212 112 200 110 Z"], ["p", "M226 70 Q240 60 254 72 M286 56 Q300 48 312 60", { w: "thin" }]] },
    ],
  },
  {
    id: "mountain", title: "Mountains", tags: ["mountain", "peak", "landform", "snow", "geography", "earth"], w: 560, h: 400,
    parts: [
      { id: "peak", label: "peak", at: [220, 72], draw: [["p", "M20 380 L220 70 L300 190 L360 120 L540 380", { w: "bold" }], ["l", 10, 382, 550, 382, { w: "thin" }]] },
      { id: "snow_cap", label: "snow cap", at: [372, 140], draw: [["p", "M180 132 L220 70 L262 132 Q246 120 232 140 Q220 126 206 142 Q194 126 180 132 Z", { w: "thin", f: "cyan" }], ["p", "M336 158 L360 120 L386 158 Q372 150 362 162 Q350 150 336 158 Z", { w: "thin", f: "cyan" }]] },
      { id: "ridges", label: "ridge", draw: [["p", "M232 140 Q240 200 268 252 M362 162 Q372 220 400 270", { w: "thin" }]] },
      { id: "trees", label: "tree line", draw: [["p", "M60 380 L80 330 L100 380 Z M100 380 L118 340 L136 380 Z M440 380 L460 335 L480 380 Z M476 380 L492 344 L508 380 Z", { w: "thin", f: "green" }]] },
    ],
  },
  {
    id: "rain-cloud", title: "Rain cloud", tags: ["cloud", "rain", "weather", "precipitation", "water", "storm"], w: 460, h: 420,
    parts: [
      { id: "cloud", label: "cloud", draw: [["p", "M90 200 Q40 200 45 150 Q50 105 100 110 Q110 50 180 55 Q220 20 280 50 Q350 40 360 100 Q420 105 415 160 Q410 205 360 200 Z", { w: "bold", f: "blue" }]] },
      { id: "raindrops", label: "raindrops", at: [120, 254], draw: [drop(120, 236), drop(190, 256), drop(260, 232), drop(330, 252), drop(150, 312), drop(230, 324), drop(300, 304), drop(372, 318)] },
      { id: "puddle", label: "puddle", draw: [["e", 230, 394, 150, 18, { w: "thin", f: "cyan" }]] },
    ],
  },
  {
    id: "water-cycle", title: "Water cycle", tags: ["water cycle", "evaporation", "condensation", "precipitation", "collection", "rain", "earth"], w: 600, h: 420,
    parts: [
      { id: "sun", label: "sun", draw: [["c", 80, 80, 40, { w: "bold", f: "amber" }], ["p", "M80 20 L80 6 M80 140 L80 154 M20 80 L6 80 M140 80 L154 80 M38 38 L28 28 M122 38 L132 28", { w: "thin", c: "amber" }]] },
      { id: "sea", label: "sea", at: [100, 350], draw: [["p", "M20 350 Q60 335 100 350 Q140 365 180 350 Q220 335 260 350 Q300 365 340 350 L340 410 L20 410 Z", { w: "bold", f: "blue" }]] },
      { id: "land", label: "land", at: [560, 330], draw: [["p", "M340 410 L340 350 Q400 330 440 250 L480 190 L520 250 Q560 320 590 330 L590 410 Z", { w: "bold" }]] },
      { id: "evaporation", label: "evaporation", at: [150, 250], draw: [["p", "M140 320 Q130 280 150 250 Q170 220 160 190 M220 320 Q210 280 230 250 Q250 220 240 190"], ["p", "M152 202 L160 186 L170 200 M232 202 L240 186 L250 200"]] },
      { id: "cloud", label: "condensation (cloud)", at: [455, 85], draw: [["p", "M290 130 Q260 130 262 105 Q266 80 292 84 Q300 50 345 55 Q370 30 410 50 Q450 45 455 85 Q485 95 478 120 Q470 140 440 135 Z", { w: "bold" }]] },
      { id: "rain", label: "precipitation (rain)", at: [450, 165], draw: [["p", "M330 155 L320 185 M360 155 L350 185 M390 155 L380 185 M420 155 L410 185 M450 150 L440 180", { c: "blue" }]] },
      { id: "runoff", label: "collection (runoff)", draw: [["p", "M470 262 Q420 320 362 344", { c: "blue" }], ["p", "M378 334 L360 345 L376 352", { c: "blue" }]] },
    ],
  },
];
