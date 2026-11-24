# Voice board

An infinite whiteboard that listens to a teacher (any subject), draws what they explain, and takes spoken orders ("zoom in", "erase the board", "point out the aorta"). Everything is hand-drawn and appears in stop motion, and the camera follows it. The product name and brand live in `src/config/brand.ts`.

Right now the app is only the board. Sign-in, the class list and new-class setup come later.

## How it works

1. **Speech to text.** Press **Start listening**. The browser streams the mic to Deepgram (nova-3) over a WebSocket, using a 30-second token from `POST /api/asr/token`. The Deepgram key never reaches the browser.
2. **Deciding what to draw.** At each sentence end, or when the teacher pauses, `BoardSession` sends what was just said, the last 30 s of context and the last 8 drawings to `POST /api/board/decide`.
   - The server asks Gemini and validates the answer.
   - The answer is `none`, `undo`, `replace_last`, `draw` or `command`. A draw has up to 3 items: a library component, a labelled doodle (50 in `src/library/doodles`), a formula with meaning cards, a picture diagram (small icons such as sea, cloud, king or swords joined by arrows, never boxes; a cycle is drawn as a ring), or a handwritten heading or note.
   - **Drawing skill** (`src/board/skill.ts`): the rulebook in every prompt. Pictures first, words last; when the teacher announces a topic, a heading plus a picture of the 2–4 things everyone thinks of first (no dates or numbers the teacher did not say); never redraw what is already on the board; nothing off the lesson.
   - The model sees the board as a numbered list, newest first, with each drawing's parts (`s2.root`, `s4.aorta`), so "that", "the diagram you showed" and "the root" resolve to real drawings. Orders come back as ops: `clear`, `remove`, `zoom_to`, `highlight`, `enlarge`, `shrink`, or `replace_last` with a target.
3. **Short orders skip the model.** "Zoom in", "zoom out", "show everything", "go back", "undo" / "scratch that" and "erase the board" are matched in the browser by a strict whole-sentence grammar (`src/board/commands.ts`), so teaching like "we erase the error term" never matches. Zoom orders run from the interim transcript, before the sentence ends.
4. **On the board.**
   - **Clear answers** (confidence ≥ 0.8) draw at once. **Unsure ones** (≥ 0.55) show as a dashed preview: **Tab** adds it, **Esc** skips it, and it fades after 6 s.
   - **Z** (or saying "undo" / "scratch that") takes back the last step: a drawing, a removal, or a cleared board.
   - **Highlight:** "point out X" circles the part in red for 6 s and brings it into view.
   - **Placement** follows reading order, down a column and then a new column, stepping around anything drawn by hand.
   - **Look:** ink/marker strokes with varied width and tapered ends, crayon fills with a paper grain, and handwriting from a single-stroke marker font (EMS Tech, SIL OFL) with hand-drawn maths glyphs. Simple TeX (`\frac`, `\sqrt`, powers, Greek) is handwritten too; the rest falls back to MathJax.
   - **Stop motion:** every new drawing draws itself on in whole 100 ms frames, stroke by stroke, then boils (3 seeded variants swapped at 10 fps, pure CSS). The boil pauses below 30% zoom and under reduced motion.
   - **While thinking:** a small pen scribble marks where the next drawing will go.
   - **Camera:** it glides to each new drawing, unless you moved the board in the last 5 s.
   - **Reload:** the board persists in the browser and does not replay its animations.

Code map: `src/board` (session, order grammar, speech-to-text client, placement, camera, tldraw adapter, decision schema, prompt), `src/server` (route logic, Gemini call, request guard), `src/components/board` (page, mic pill, preview), `src/canvas` (chalk shapes, stop-motion draw-in and boil, handwriting), `src/library` (components, doodles, stickers, the house style in `design.ts`), `src/layout` (formula layout, MathJax).

## Setup

```bash
pnpm install
cp .env.example .env.local   # DEEPGRAM_API_KEY (Member role) and GEMINI_API_KEYS (comma separated)
pnpm dev                     # http://localhost:3000
```

The Deepgram key needs the **Member** role. A key without it can stream audio, but `/v1/auth/grant` refuses to mint browser tokens (403).

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm build
pnpm test:coverage                        # unit tests; src/board, src/server and draw-in are held to 100%
pnpm exec playwright install chromium     # first time only
pnpm test:e2e                             # mocked end to end on port 3000 (reuses a running `pnpm dev`)
LIVE=1 pnpm test:e2e tests/e2e/live.spec.ts tests/e2e/live-idle.spec.ts   # real Deepgram + Gemini, spoken by macOS `say`
pnpm eval:decide                          # decision quality on 40 labelled sentences (teaching, doodles, topic pictures, orders), real Gemini (~5 min); ONLY=<regex> runs a subset
```

## Known limits

- **Free-tier Gemini keys.** Each key is limited to 15 requests a minute and 500 a day per model, counted per Google Cloud project (keys from one project share it). The server spreads calls over every key and model (`src/server/pool.ts`) and stops each lane just under those limits. When every lane is spent for the day the board says "AI daily limit reached" and only the browser orders work.
- **Decision quality.** 37 of 40 on `pnpm eval:decide` (2026-11-25, gemini-3.5-flash-lite, minimal thinking); the 3 fails were calls Gemini never answered (overloaded), not wrong decisions. Through the app, topic pictures took 1.7–2.8 s. Topic announcements (Battle of Plassey, Industrial Revolution) draw a heading plus an icon picture; the water cycle uses its doodle; off-lesson chatter and facts already on the board draw nothing.
- **Icon fit.** The model picks from about 50 icons. When nothing shows the thing (mitochondria), it sometimes still picks a near one (germ) instead of leaving the words alone.
- **Gemini capacity.** The lite models answer about 3 calls in 4. The rest return 503 "high demand" or hang (measured 2026-11-24). Each decision starts on the best free lane (key x model), starts a second lane (another model, then another key) if the first fails or runs past that lane's usual p90 time (0.8–2.5 s), and uses whichever answers first. A lane that returns busy rests 30 s (doubling, up to 5 min); one that hits the daily quota rests until midnight Pacific. Each call stops at 4 s, a decision at 6 s. A line that still fails is retried once more with the next sentence. Lane state is in memory, so per server process.
- **No login.** The two API routes are open: they block cross-origin browser requests, but a request with no Origin header (curl, scripts) gets through. Limits are 60 requests/min per IP and 16 KB bodies. Fine on localhost; auth must come back before any public deploy.
- **No voice check.** Anyone near the mic can trigger a drawing. Undo with Z.
- **Tested in Chromium only.** Boil performance was measured in headless Chromium (about 60 fps panning 200 boiling shapes); Safari and GPU Chrome were not measured. A big board reloading mounts slowly (200 components: one 386 ms task).
- **Order quality with the real model is unmeasured.** The order cases in `pnpm eval:decide` could not run because the daily quota was used up.
- **Old boards.** Diagrams saved before the stop-motion change show but don't boil; notes saved before the handwriting change may re-wrap.
