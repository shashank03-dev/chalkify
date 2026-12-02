// Audit of what the live AI draws on its own: real model calls on clean and messy speech, every drawing rendered
// the way the board renders it, laid out on contact sheets to be judged by eye. Spends real model calls.
// Run: PROVIDER=gemini pnpm vitest run -c vitest.sheet.config.ts tests/sheet/audit-drawings.sheet.ts
//   -> test-results/audit/sheet-N.png and results.json. ONLY=<regex> runs the matching cases.
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import { askAgent } from "@/server/agent";
import { toPlan } from "@/server/gemini";
import { lanesFromEnv } from "@/server/pool";
import { buildShape } from "@/board/tldrawPort";
import { noteMark, spotPoint } from "@/board/compose";
import { itemTitle, type BoardItem, type DecideContext, type InkItem, type Item } from "@/board/types";
import { buildSketch } from "@/library/sketch";

/** `drawn`: drawings already on the board (listed to the model as BOARD); `ink`: the speaker's own ink. */
type Case = { id: string; say: string; recent?: string; drawn?: Item[]; ink?: InkItem[] };

const sketch = (title: string, parts: { id: string; label: string; draw: string; fill?: string }[]): Item => ({ kind: "sketch", title, sketch: buildSketch(title, parts)! });
const BALLOON = sketch("Hot-air balloon", [{ id: "envelope", label: "envelope", draw: "path M200 20 Q320 20 320 140 Q320 220 230 270 L170 270 Q80 220 80 140 Q80 20 200 20 Z bold", fill: "red" }, { id: "basket", label: "basket", draw: "line 172 270 180 320; line 228 270 220 320; rect 165 320 70 50", fill: "amber" }]);
const LIGHTHOUSE = sketch("Lighthouse", [{ id: "tower", label: "tower", draw: "path M160 380 L180 120 L220 120 L240 380 Z bold" }, { id: "top", label: "lamp room", draw: "rect 170 70 60 50", fill: "amber" }]);
const LEAF_DOODLE: Item = { kind: "doodle", doodle: "leaf", title: "Leaf" };
const HEART: Item = { kind: "doodle", doodle: "heart", title: "Heart" };
const FLOW: Item = { kind: "diagram", title: "Request flow", nodes: [{ id: "b", label: "browser", icon: "browser" }, { id: "s", label: "server", icon: "server" }, { id: "d", label: "database", icon: "database" }], edges: [{ from: "b", to: "s" }, { from: "s", to: "d" }] };
const INK_SUN: InkItem[] = [{ id: "ink1", where: "top left" }];
const INK_TWO: InkItem[] = [{ id: "ink1", where: "left" }, { id: "ink2", where: "right" }];

/** Things no library drawing shows: the model has to sketch them. */
const SKETCH: Case[] = [
  ["balloon", "A hot-air balloon has a huge envelope, a burner, and a basket hanging underneath."],
  ["guitar", "The acoustic guitar has a hollow body, a long neck and six strings."],
  ["windmill", "A windmill has four big sails on top of a tall tower, and the wind turns the sails."],
  ["lighthouse", "A lighthouse is a tall tower with a lamp room at the top that warns ships at night."],
  ["bicycle", "A bicycle has two wheels, pedals that turn a chain, handlebars and a seat."],
  ["telescope", "A telescope is a long tube on a tripod with a lens at the front and an eyepiece at the back."],
  ["submarine", "A submarine is a long boat that dives underwater, with a tower on top and a periscope."],
  ["helicopter", "A helicopter has a big rotor on top, a small tail rotor, and skids to land on."],
  ["umbrella", "An umbrella is a dome of cloth on thin ribs with a curved handle."],
  ["kite", "A kite is a diamond of paper on two crossed sticks, with a long tail and a string."],
  ["chair", "A chair has four legs, a seat and a back rest."],
  ["drone", "A quadcopter drone has four propellers on four arms around a small body with a camera underneath."],
  ["piano", "A grand piano has black and white keys, a big curved lid and three pedals."],
  ["press", "Gutenberg's printing press had a big screw that pressed paper down onto inked metal letters."],
  ["camera", "An old film camera has a lens in the front, a viewfinder on top and a shutter button."],
  ["teapot", "The teapot has a round body, a spout, a handle and a lid with a little knob."],
  ["robotarm", "A robot arm has a base, two long segments joined at an elbow, and a gripper at the end."],
  ["saturn", "Saturn is a big gas planet with wide flat rings around it."],
  ["volcano-x", "An erupting volcano throws lava and ash out of the crater at the top."],
  ["satellite", "A satellite has a box-shaped body, two big solar panels like wings and a dish antenna."],
].map(([id, say]) => ({ id: `sketch-${id}`, say: say! }));

/** Flows and systems: nodes with icons and arrows. */
const DIAGRAM: Case[] = [
  ["photosynthesis", "In photosynthesis the leaf takes in sunlight, water and carbon dioxide and makes sugar and oxygen."],
  ["request", "When you open the app, your browser sends a request to our server, the server asks the database, and sends the page back."],
  ["foodchain", "Grass is eaten by a rabbit, the rabbit is eaten by a fox, and the fox is eaten by an eagle."],
  ["digestion", "Food goes from the mouth down the oesophagus to the stomach, then the small intestine, then the large intestine."],
  ["circulation", "Blood leaves the heart through arteries, goes to the body, and comes back through veins."],
  ["vaccine", "A vaccine shows your immune system a harmless piece of the virus, so it makes antibodies before the real infection."],
  ["rain", "Water evaporates from the sea, forms clouds, falls as rain, and flows back to the sea in rivers."],
  ["compile", "Your source code goes through the compiler, which turns it into machine code that the CPU runs."],
  ["supply", "When supply goes down and demand stays the same, prices go up."],
  ["election", "Citizens vote, the votes are counted, and the winning party forms the government."],
  ["oauth", "The user clicks sign in with Google, Google asks them to agree, and then sends a token back to our app."],
  ["cicd", "Every push goes to GitHub, CI runs the tests, and if they pass it deploys to Vercel."],
  ["nitrogen", "Bacteria in the soil fix nitrogen from the air, plants absorb it, animals eat the plants, and decomposers return it to the soil."],
  ["revolution", "High bread prices and heavy taxes made the people angry, which led to the storming of the Bastille."],
  ["payments", "The customer pays at checkout, Stripe charges the card, and a webhook tells our server the order is paid."],
].map(([id, say]) => ({ id: `diagram-${id}`, say: say! }));

/** Real speech: filler, restarts, half sentences. */
const MESSY: Case[] = [
  ["heart", "so um the heart, the heart has like, uh, four rooms basically, two on top and two at the, the bottom"],
  ["balloon", "okay so a hot air uh balloon right it's got this massive like bag thing on top and uh a fire under it and you stand in a basket"],
  ["server", "and then the uh the request it goes to the, sorry, first it hits the load balancer then the, the servers"],
  ["bike", "you know a bike, yeah, two wheels, the pedals, the chain thing that, uh, turns the back wheel"],
  ["cycle", "so the water, it goes up, uh, evaporates, makes the clouds and then you know it rains and it goes back down, round and round"],
  ["volcano", "um so like inside the earth there's magma and when the pressure gets, gets too much it like bursts out the top"],
  ["plant", "plants need, what do they need, they need sunlight obviously, water, and uh the carbon dioxide from the air"],
  ["guitar", "the guitar, so the body's hollow right, and the neck, and um you've got six, six strings on it"],
  ["atom", "an atom, right, there's the nucleus in the middle with protons and neutrons and the electrons kind of whizz around it"],
  ["login", "so login, the user types their email, uh, we check it in the database and then they get, they get let in"],
  ["rocket", "um rockets, so a rocket burns fuel and the hot gas shoots out the bottom and that pushes it up, yeah"],
  ["ecosystem", "and the, the plants feed the, uh, the insects, and the birds eat the insects I think, yeah"],
].map(([id, say]) => ({ id: `messy-${id}`, say: say! }));

/** Abstract ideas: easy to draw a wrong picture for. */
const ABSTRACT: Case[] = [
  ["democracy", "Democracy means the people choose their leaders."],
  ["inflation", "Inflation is when prices keep rising and your money buys less."],
  ["recursion", "Recursion is when a function calls itself on a smaller problem until it reaches a base case."],
  ["entropy", "Entropy is a measure of disorder, and in a closed system it always increases."],
  ["friction", "Friction is the force that slows things down when two surfaces rub."],
].map(([id, say]) => ({ id: `abstract-${id}`, say: say! }));

/** Must draw nothing. */
const NOTHING: Case[] = [
  ["settle", "Okay everyone, settle down, phones away please."],
  ["question", "Does anyone have a question so far?"],
  ["filler", "um, yeah, so, okay, right"],
  ["admin", "Homework is due on Friday, don't forget."],
  ["thanks", "Thanks for having me here today, it's great to be here."],
].map(([id, say]) => ({ id: `nothing-${id}`, say: say! }));

/** Talk about what is already on the board: label it (annotate), point at it, or draw something new. */
const ANNOTATE: Case[] = [
  { id: "note-balloon-burner", say: "And this little flame in between, right under the envelope, that's the burner.", drawn: [BALLOON] },
  { id: "note-balloon-ropes", say: "The basket hangs from the envelope on strong ropes.", drawn: [BALLOON] },
  { id: "note-balloon-order", say: "Chalkify, label the burner on the balloon.", drawn: [BALLOON] },
  { id: "note-lighthouse-gallery", say: "Around the lamp room there's a little balcony called the gallery.", drawn: [LIGHTHOUSE] },
  { id: "note-lighthouse-door", say: "At the bottom of the tower is the door the keeper uses.", drawn: [LIGHTHOUSE] },
  { id: "note-flow-api", say: "and this server here, that's our API, it's written in Go", drawn: [FLOW] },
  { id: "note-flow-cache", say: "Label the database as Postgres please.", drawn: [FLOW] },
  { id: "note-heart-left", say: "this side here, on the left of the drawing, is actually the right side of the heart", drawn: [HEART] },
  { id: "note-leaf-already", say: "and this line down the middle is the midrib, remember.", drawn: [LEAF_DOODLE] },
  { id: "note-ink-sun", say: "So this one I just drew is the sun.", ink: INK_SUN },
  { id: "note-ink-rays", say: "and these lines coming out of it are its rays", ink: INK_SUN },
  { id: "note-ink-two", say: "label the one on the right as the moon", ink: INK_TWO },
  { id: "note-messy-envelope", say: "uh so the, this big bit, the top, yeah that's the envelope", drawn: [BALLOON] },
  { id: "note-new-thing", say: "A guitar has a hollow body, a long neck and six strings.", drawn: [BALLOON] },
  { id: "note-unrelated", say: "Okay, before we go on, does anyone want a short break?", drawn: [BALLOON], ink: INK_SUN },
];

export const CASES: Case[] = [...SKETCH, ...DIAGRAM, ...MESSY, ...ABSTRACT, ...NOTHING, ...ANNOTATE];

const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);

it("audits the AI's own drawings", async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  // Gemini lanes have no provider field and ids like k1/<model>.
  const lanes = lanesFromEnv(env).filter((l) => (!process.env.PROVIDER || (l.provider ?? "gemini") === process.env.PROVIDER || l.id.startsWith(process.env.PROVIDER)) && (!process.env.MODEL || l.model === process.env.MODEL));
  if (!lanes.length) throw new Error("no lane: set a provider key in .env.local");
  // One lane per key, first model: the order the live pool tries them.
  const perKey = [...new Map([...lanes].reverse().map((l) => [l.keyIx, l])).values()];
  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  const cases = CASES.filter((c) => !only || only.test(c.id));
  fs.mkdirSync("test-results/audit", { recursive: true });

  const results: { id: string; say: string; lane: string; ms: number; ok: boolean; calls: unknown; steps: unknown; cards: string[] }[] = [];
  let next = 0;
  const worker = async (w: number) => {
    for (let i = next++; i < cases.length; i = next++) {
      const c = cases[i]!;
      const built = (c.drawn ?? []).map((item, k) => ({ id: `d${k}`, item, b: buildShape(item, `d${k}`)! }));
      const board: BoardItem[] = built.map(({ id, item, b }) => ({ id, kind: item.kind, title: itemTitle(item), inView: true, ...(b.parts?.length ? { parts: b.parts.map(({ id: p, label }) => ({ id: p, label })) } : {}) }));
      const ctx: DecideContext = { recent: c.recent ?? c.say, fresh: c.say, board, ...(c.ink ? { ink: c.ink } : {}) };
      let a: Awaited<ReturnType<typeof askAgent>> | null = null, lane = "";
      const t0 = Date.now();
      // A busy or rate-limited lane gets the next key.
      for (let k = 0; k < perKey.length && !a?.ok; k++) {
        const l = perKey[(w + k) % perKey.length]!;
        lane = l.id;
        a = await askAgent(ctx, l, fetch, AbortSignal.timeout(25000)).catch((e: Error) => ({ ok: false as const, kind: e.message }) as never);
      }
      const ms = Date.now() - t0;
      const plan = a?.ok ? toPlan(a.calls, ctx) : null;
      const cards: string[] = [];
      for (const st of plan?.steps ?? []) {
        if (st.do === "annotate" && "id" in st.target) {
          // The drawing (or a stand-in circle for their ink) with the label where the board would put it.
          const t = st.target, on = built.find((x) => x.id === t.id);
          const w = on?.b.w ?? 160, h = on?.b.h ?? 160;
          // As the board places it (tldrawPort notePlace): a spot on the part, else on the drawing's ink; clear of its labels.
          const part = t.part ? on?.b.parts?.find((p) => p.id === t.part)?.bbox : undefined;
          const boxes = (on?.b.parts ?? []).flatMap((p) => (p.bbox ? [p.bbox] : []));
          const ink = boxes.length ? { x: Math.min(...boxes.map((r) => r.x)), y: Math.min(...boxes.map((r) => r.y)), w: Math.max(...boxes.map((r) => r.x + r.w)) - Math.min(...boxes.map((r) => r.x)), h: Math.max(...boxes.map((r) => r.y + r.h)) - Math.min(...boxes.map((r) => r.y)) } : { x: 0, y: 0, w, h };
          const m = noteMark({ x: 0, y: 0, w, h }, spotPoint(part ?? ink, st.spot), st.label, on?.b.labels ?? []);
          const art = on ? String((on.b.props as { svg: string }).svg).replace(/^<svg[^>]*>|<\/svg>$/g, "") : `<circle cx="80" cy="80" r="60" fill="none" stroke="#333" stroke-width="4" stroke-dasharray="6 4"/>`;
          const x0 = Math.min(0, m.x), y0 = Math.min(0, m.y), x1 = Math.max(w, m.x + m.w), y1 = Math.max(h, m.y + m.h);
          cards.push(`<div class="art"><svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" width="${x1 - x0}" height="${y1 - y0}">${art}<g transform="translate(${m.x} ${m.y})">${m.svg.replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g></svg></div><b>annotate ${esc(JSON.stringify(st.target))} ${st.spot ?? ""}</b>`);
          continue;
        }
        if (st.do !== "draw") { cards.push(`<pre>${esc(JSON.stringify(st).slice(0, 220))}</pre>`); continue; }
        const b = st.item.kind === "component" ? null : buildShape(st.item, c.id);
        const svg = b && "svg" in b.props ? (b.props as { svg: string }).svg : null;
        cards.push(svg ? `<div class="art">${svg}</div><b>${st.item.kind}</b>` : `<pre>${esc(JSON.stringify(st.item).slice(0, 260))}</pre>`);
      }
      results.push({ id: c.id, say: c.say, lane, ms, ok: !!a?.ok, calls: a?.ok ? a.calls : (a as { kind?: string } | null)?.kind, steps: plan?.steps ?? null, cards });
      process.stdout.write(`${c.id}: ${a?.ok ? (plan?.steps ?? []).map((s) => (s.do === "draw" ? s.item.kind : s.do)).join("+") || "nothing" : "FAILED " + (a as { kind?: string })?.kind} (${ms} ms)\n`);
    }
  };
  await Promise.all(perKey.map((_, w) => worker(w)));
  results.sort((x, y) => CASES.findIndex((c) => c.id === x.id) - CASES.findIndex((c) => c.id === y.id));
  fs.writeFileSync("test-results/audit/results.json", JSON.stringify(results.map(({ cards: _c, ...r }) => r), null, 1));

  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1600, height: 900 } });
  const PER = 12;
  for (let s = 0; s * PER < results.length; s++) {
    const figs = results.slice(s * PER, s * PER + PER).map((r) =>
      `<figure><figcaption><b>${r.id}</b> ${esc(r.say)}</figcaption><div class="row">${r.cards.join("") || "<i>nothing drawn</i>"}</div></figure>`).join("");
    await page.setContent(`<style>body{background:#FCFBF7;color:#1C1D22;font:13px system-ui;margin:8px}main{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
figure{margin:0;border:1px solid #ccc;padding:6px;background:#fff}figcaption{margin-bottom:4px}.row{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-end}
.art svg{max-width:360px;max-height:260px;width:auto;height:auto}pre{white-space:pre-wrap;font-size:10px;max-width:360px;margin:0;color:#a33}</style><main>${figs}</main>`);
    await page.screenshot({ path: `test-results/audit/sheet-${s + 1}.png`, fullPage: true });
  }
  await b.close();
}, 900_000);
