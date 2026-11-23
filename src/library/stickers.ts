// Sticker registry (spec 4.6): everyday doodles the planner picks by meaning. Files: public/stickers/<id>.svg
// TODO(Chalkify): dark-mode sticker variants (strokes are fixed light-mode ink #1C1D22) [src/library/stickers.ts]
import type { StickerEntry, Subject } from "@contracts/types";
import { tokens } from "./registry";

type Row = [id: string, label: string, tags: string[], subjects: Subject[]];
const P: Subject[] = ["physics"], C: Subject[] = ["chemistry"], B: Subject[] = ["biology"], M: Subject[] = ["maths"], CS: Subject[] = ["computer_science"];

const ROWS: Row[] = [
  ["cat", "Cat", ["normal force", "rest", "animal", "sitting", "balanced forces", "weight"], [...P, ...B]],
  ["dog", "Dog", ["animal", "mammal", "pet", "momentum", "running"], [...B, ...P]],
  ["bicycle", "Bicycle", ["friction", "braking", "wheel", "motion", "velocity", "gears", "speed"], P],
  ["car", "Car", ["velocity", "acceleration", "speed", "momentum", "motion", "engine", "energy"], P],
  ["ball", "Football", ["projectile", "kick", "force", "motion", "sphere", "momentum"], [...P, ...M]],
  ["apple", "Apple", ["gravity", "falling", "fruit", "mass", "newton", "counting"], [...P, ...B, ...M]],
  ["pizza-slice", "Pizza slice", ["fractions", "fraction", "share", "part of a whole", "sector", "angle", "division"], M],
  ["phone", "Phone", ["battery", "signal", "electricity", "waves", "device", "memory"], [...P, ...CS]],
  ["laptop", "Laptop", ["computer", "program", "algorithm", "code", "memory", "data"], CS],
  ["beaker", "Beaker", ["solution", "liquid", "volume", "experiment", "lab", "concentration"], C],
  ["magnet", "Magnet", ["magnetism", "magnetic field", "poles", "attraction", "repulsion", "force"], P],
  ["battery", "Battery", ["voltage", "cell", "energy", "current", "circuit", "potential difference", "charge"], [...P, ...C]],
  ["sun", "Sun", ["energy", "heat", "light", "photosynthesis", "evaporation", "radiation", "star"], [...P, ...B]],
  ["tree", "Tree", ["photosynthesis", "plant", "oxygen", "growth", "hierarchy", "tree structure"], [...B, ...CS]],
  ["bricks", "Box of bricks", ["mass", "how much stuff", "matter", "inertia", "heavy", "quantity"], [...P, ...C]],
  ["cricket-ball", "Cricket ball", ["momentum", "velocity", "impact", "collision", "force", "projectile"], P],
  ["water-tank", "Water tank", ["current", "flow", "pressure", "potential", "rate", "voltage analogy"], [...P, ...C]],
  ["table", "Table", ["normal force", "surface", "support", "rest", "contact force"], P],
  ["book", "Book", ["definition", "read", "knowledge", "rest", "inertia", "stack"], [...P, ...CS, ...M]],
  ["clock", "Clock", ["time", "rate", "period", "seconds", "speed", "frequency"], [...P, ...M, ...CS]],
  ["rocket", "Rocket", ["thrust", "action reaction", "newton's third law", "acceleration", "launch", "force"], P],
  ["feather", "Feather", ["air resistance", "light", "falling", "drag", "small mass"], P],
  ["rock", "Rock", ["heavy", "mass", "inertia", "falling", "weathering"], [...P, ...B]],
  ["spring", "Spring", ["elastic", "hooke's law", "stretch", "potential energy", "oscillation", "force constant"], P],
  ["pulley", "Pulley", ["tension", "machine", "lift", "work", "mechanical advantage"], P],
  ["light-bulb", "Light bulb", ["electricity", "resistance", "power", "idea", "energy", "light"], P],
  ["flask", "Flask", ["reaction", "chemistry", "titration", "conical flask", "solution", "experiment"], C],
  ["test-tube", "Test tube", ["reaction", "sample", "experiment", "chemistry", "precipitate"], C],
  ["atom", "Atom", ["atom", "electron", "nucleus", "particle", "element", "matter"], [...C, ...P]],
  ["dna", "DNA", ["dna", "gene", "heredity", "nucleus", "genetics", "double helix"], B],
  ["leaf", "Leaf", ["photosynthesis", "chlorophyll", "plant", "chloroplast", "oxygen"], B],
  ["flower", "Flower", ["pollination", "plant", "reproduction", "growth"], B],
  ["cloud", "Cloud", ["condensation", "water cycle", "weather", "vapour", "cloud storage"], [...B, ...P, ...CS]],
  ["raindrop", "Raindrop", ["precipitation", "rain", "water", "drop", "water cycle"], [...B, ...P]],
  ["fish", "Fish", ["animal", "respiration", "gills", "water", "buoyancy"], [...B, ...P]],
  ["bird", "Bird", ["animal", "flight", "lift", "air", "wings"], [...B, ...P]],
  ["house", "House", ["home", "address", "memory address", "location", "pointer"], [...CS, ...M]],
  ["coin", "Coin", ["money", "probability", "toss", "chance", "value", "unit"], [...M, ...CS]],
  ["cake", "Cake", ["fractions", "share", "divide", "part of a whole", "ratio"], M],
  ["balance-scale", "Balance scale", ["equation", "equal", "balance", "equilibrium", "mass", "both sides"], [...M, ...P, ...C]],
  ["ruler", "Ruler", ["length", "distance", "measure", "displacement", "units", "scale"], [...M, ...P]],
  ["pencil", "Pencil", ["write", "draw", "variable", "notes", "graphite"], [...M, ...C]],
  ["globe", "Globe", ["earth", "gravity", "planet", "weight", "world"], [...P, ...B]],
  ["thermometer", "Thermometer", ["temperature", "heat", "degrees", "thermal", "kinetic energy"], [...P, ...C]],
  ["ice-cube", "Ice cube", ["melting", "solid", "freezing", "state of matter", "cold", "latent heat"], [...P, ...C]],
  ["fire", "Fire", ["combustion", "heat", "energy", "reaction", "oxidation", "exothermic"], [...C, ...P]],
  ["robot", "Robot", ["algorithm", "program", "instructions", "automation", "computer"], CS],
  ["key", "Key", ["key", "unlock", "password", "hash", "lookup", "dictionary"], CS],
  ["box", "Box", ["variable", "container", "store", "value", "mass", "how much stuff"], [...CS, ...P, ...M]],
  ["ladder", "Ladder", ["steps", "levels", "energy levels", "sequence", "stack", "climb"], [...C, ...CS, ...M]],
  ["water-glass", "Glass of water", ["volume", "liquid", "half full", "fraction", "solution", "density"], [...M, ...C]],
  ["skateboard", "Skateboard", ["friction", "acceleration", "rolling", "motion", "push"], P],
  ["boy-running", "Runner", ["speed", "velocity", "distance", "time", "acceleration", "how fast"], [...P, ...M]],
  ["bowl", "Bowl of fruit", ["set", "group", "counting", "collection", "array", "how many"], [...M, ...CS]],
];

export const STICKERS: readonly StickerEntry[] = Object.freeze(ROWS.map(([id, label, tags, subjects]) => Object.freeze({ id, label, file: `/stickers/${id}.svg`, tags, subjects: [...new Set(subjects)] })));

export function getSticker(id: string): StickerEntry | null {
  return STICKERS.find((s) => s.id === id) ?? null;
}

/** Best stickers for a meaning ("how much stuff", "friction", ...). Exact tag phrase beats token overlap. */
export function searchStickers(meaning: string, subject?: Subject | null, k = 3): StickerEntry[] {
  const q = tokens(meaning);
  const lq = meaning.toLowerCase().trim();
  if (!q.length && !lq) return [];
  return STICKERS.map((s) => {
    let score = 0;
    for (const t of s.tags) {
      if (t === lq) score += 3;
      else if (lq.includes(t) || t.includes(lq)) score += 1.5;
    }
    const st = new Set(s.tags.flatMap(tokens).concat(tokens(s.label)));
    score += q.filter((t) => st.has(t)).length * 0.5;
    if (subject && s.subjects.includes(subject)) score += 0.25;
    return { s, score };
  })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id))
    .slice(0, k)
    .map((x) => x.s);
}
