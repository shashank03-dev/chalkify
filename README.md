# Voice board

An infinite whiteboard that listens to a teacher (any subject), draws what they explain, and takes spoken orders ("zoom in", "erase the board", "point out the aorta"). Everything is hand-drawn and appears in stop motion, and the camera follows it. The product name and brand live in `src/config/brand.ts`.

Right now the app is only the board. Sign-in, the class list and new-class setup come later.

## Product demos (Demo Pack)

A demo runs on the same board with a prepared Demo Pack: `demo-packs/<name>.json`, written in prep by the `product-demo` skill (spec: `docs/superpowers/specs/2026-11-24-product-demo-design.md`). Open the board as `/?pack=<name>`.

- The pack is knowledge, not drawings: the product, its parts with the picture for each, how they link, flows, topics in talk order, team, glossary and facts with their sources. Nothing appears until the presenter says it.
- Every decide request names the pack; the server adds its DEMO BRIEF to the prompt, counts aliases ("jiminy") as the real name, and makes each drawn part exactly the prepared one (label and picture).
- The product, team and glossary names go to Deepgram as keyterms (kept under its 500-token cap).
- `npm run pack:check` (or `PACK=<name>`) loads packs exactly as the board does and lists every problem, plus the pictures still to be drawn. A pack that fails to load says why in the pill; the board still works without it.
- Architecture diagrams: each prepared part gets its group, so the diagram draws its zones ("In the room", "Our server", "Cloud services") as dashed hand-drawn loops and reads left to right; arrows are curves with their label beside the line; a two-way link is two arrows. The pack's links fill in arrows the model left out between parts that were named. Tech icons: server, database, browser, phone, API plug, queue, lock, AI chip, chart, terminal, mic, mail.
- When the model tries to add parts to a drawing that is not a diagram (seen live: after a doodle), the plan check turns it into a new diagram, with each arrow end that was said.
- Alive while you talk: a packet in the brand colour runs the newest diagram's arrows (at most every 5 s, not right after the board acted), and a part named again rings briefly in the brand and wiggles. No camera moves, nothing under reduced motion.
- `?clean` (for recording, e.g. `/?pack=chalkify&clean`) hides tldraw's menus and toolbars; the mic pill and the activity line stay. Record from `pnpm build && pnpm start` so the Next.js dev badge is not in the video.
- The opening ("Problem to product", `src/demo/opening.ts`), played by the board from the presenter's words with no model call: the problem (`talk.problem`, at most 3 words) writes on in grey; when they say the product name, one scratch crosses it and its strokes slide into the name in the brand colour (8 stop-motion frames) with an underline and the logo; the tagline (`talk.opening`, at most 5 words) and "Up next: <first topic>" follow the same way. A line that says several steps plays them one after another (1.2 s hold). Forward only; Z undoes a step; a reload shows the step without replaying; reduced motion cross-fades. The model's own copy of those words (a heading or picture) is dropped; its diagrams never are.
- Team intro ("Ink portrait", `src/demo/team.ts`), from the pack's team (`team`, at most 12, roles at most 3 words, photos as `https://` or `/site/path`): as each teammate is named (full name, `saidAs`, or a first name no one else on the team has), their name writes on and its underline curls into a circle with a person sketch; the photo fades in clipped to the circle, or their initial stays. One team drawing, 6 a row, growing a member at a time; Z undoes a line's teammates.
- Closing ("Bookend", `src/demo/closing.ts`), when they say the call to action (`talk.cta`, at most 5 words) or a closing topic's cue: everything shows, then a recap row (for each talk topic, the drawing that best stands for it, exported by tldraw) and the call to action draw under it; after a hold, its strokes morph back into the product name with the underline and logo. The session tracks the topic each drawing was made in. Once per session; Z undoes it step by step.
- The opening only ever opens the talk: it never starts once a topic, a drawing of the talk or the closing has begun.
- Not built yet: brand colours on the model's drawings, and quiet mode while the real product is on screen.

## Topic research (lessons)

When the teacher announces a topic and the board writes its heading, the server looks the topic up in the background and every later request carries short TOPIC NOTES: the key things with an icon each, how they connect, and the usual order. Drawing never waits for it, and nothing is drawn from the notes before the teacher says it. Not used in a demo (the Demo Pack is its research).

- Search is a local SearXNG (Google + DuckDuckGo results) behind a small Caddy gate that only answers requests carrying `SEARCH_KEY`: `npm run search:up` / `npm run search:down` (Docker; keys in `docker/search/.env`, never committed). The app needs `SEARCH_URL` and `SEARCH_KEY` (`.env.local`); without them research is off.
- Only the topic text leaves the server. Only the search snippets are used, not the pages (reading pages helped 1 of 4 test topics, and big sites refuse server fetches). The web text is reduced to short labels, icon ids and links, each checked; labels that read like orders ("erase the board") are dropped.
- **Deployed (Vercel):** SearXNG stays on this Mac (a home connection is blocked far less than a server's) and a Cloudflare Tunnel publishes the gate. A quick tunnel (`cloudflared tunnel --url http://127.0.0.1:8889`) needs no account but gets a new address every start, so `SEARCH_URL` in Vercel must be updated and redeployed each time; a named tunnel (free Cloudflare account) keeps one address ([quick tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)). The Mac must be on during the showcase; if it isn't, research is skipped and the board still draws.

## How it works

1. **Speech to text.** Press **Start listening**. The mic opens with no browser processing (no echo cancellation, noise suppression or gain control): the board plays no sound, and on macOS echo cancellation starts the system's call voice processing, which made a screen recorder hear the voice much quieter. The browser streams the mic to Deepgram (nova-3) over a WebSocket, using a 30-second token from `POST /api/asr/token`. The Deepgram key never reaches the browser.
2. **Deciding what to draw.** At each sentence end, or when the teacher pauses, `BoardSession` sends what was just said, the last 30 s of context and the last 8 drawings to `POST /api/board/decide`.
   - The server asks a model with tool calling (`src/server/agent.ts`, tools in `src/board/tools.ts`). Any provider works: Gemini, Claude, or any OpenAI-compatible API (OpenAI, Groq, OpenRouter, Ollama, a self-hosted endpoint). Set a provider's key in `.env.local` (see `.env.example`) and it joins the pool; `src/server/providers.ts` translates the one tool list for each API. The model first calls `analyze` (who it was said to, what it heard, its plan, how sure it is), then the board tools: `draw_shape`, `draw_picture`, `draw_diagram`, `write`, `draw_sketch`, `draw_component`, `add_to`, `connect`, `change`, `animate`, `camera`, `erase`, or `nothing`. If it stops after `analyze`, a second turn asks it to carry the plan out.
   - **Who it was said to.** The speaker talks to three listeners: the board (an order), the room or a student about the subject (teaching), or people with nothing to show (a question to a student, admin, an aside). `analyze` names one. Talk to people draws nothing; teaching draws, but never moves the camera or erases (so "zoom in on a cell and you see the nucleus" never zooms); only an order does that. Saying the board's name ("Chalkify, zoom in") always makes the line an order. The name is a Deepgram keyterm so it is heard right.
   - **Its own drawings.** When no doodle, library drawing or icon shows the thing (a hot-air balloon, a guitar, a printing press), `draw_sketch` draws it: named parts made of circles, ellipses, rectangles, lines and simple paths on a 400 x 400 canvas (`src/library/sketch.ts`). Every primitive is checked (only M L Q C Z paths, numbers on the canvas, at most 8 parts and 48 primitives); the rest is drawn by the doodle engine, so it has the same strokes, crayon fills, labels, draw-on and boil as the library. `pnpm vitest run -c vitest.sheet.config.ts tests/sheet/sketches.sheet.ts` renders samples next to a library doodle.
   - `parsePlan` (`src/board/plan.ts`) turns the calls into a checked plan. A step that doesn't check out is dropped on its own: an unknown picture, a target not on the board, or diagram nodes the speaker never said.
   - Steps can build on each other: "a square inside a circle" is a circle with a name, then a square placed `inside` it. They come out as one drawing.
   - **Drawing rules** (the prompt in `src/board/tools.ts`, with three worked examples written as tool calls): what Chalkify is (a live board for a class or a product demo, read from the back of the room); pictures first, words last; a topic announced gets a heading plus one picture of the 2–4 things everyone thinks of first (no dates or numbers not said), while the presenter's own product gets the heading only; icons only when they show the thing itself; draw only what is new; nothing off the lesson. (`src/board/skill.ts` holds the older rulebook for the JSON-mode eval only.)
   - The model hears the session as a whole: FRESH (the new words), RECENT (the last 30 s) and EARLIER (what was said before that: its opening and its latest part). It sees the board as a numbered list of up to 20 drawings, oldest first (the last line is the newest), with the newest 8 drawings' parts (`s2.root`, `s4.aorta`), so "that", "the diagram you showed" and "the root" resolve to real drawings. Orders become tool calls aimed at those refs (`change`, `animate`, `camera`, `erase`).
3. **Short orders skip the model.** "Zoom in", "zoom out", "show everything", "go back", "undo" / "scratch that" and "erase the board" are matched in the browser by a strict whole-sentence grammar (`src/board/commands.ts`), so teaching like "we erase the error term" never matches. Zoom orders run from the interim transcript, before the sentence ends.
4. **On the board.**
   - **Sure plans** (≥ 0.5) run step by step; erasing needs ≥ 0.8. An unsure plan leaves the board alone. A line under the mic pill says what was heard and what the board did ("Drew circle · Drew square"), or why it did nothing.
   - **Composing:** a drawing can go inside, around, beside, above or below another. Inside and around join it to that drawing, so they move, resize and erase together; the joined one is still its own line on the board list ("square inside circle"), so it can be recoloured, resized or erased alone. Diagrams grow in place (`add_to`) and only the new parts draw in. Arrows (`connect`) follow their two drawings, also when the teacher drags one by hand, and go when either is erased. Dragging a drawing by hand takes what is inside or around it along; dragging the inner one right out makes it a drawing of its own again. Anything a drawing grows or lands onto is pushed out of the way, the teacher's own ink included (not locked shapes, grouped shapes or tldraw arrows). A part (a diagram node) can be renamed or recoloured; erasing, moving or resizing only ever acts on whole drawings.
   - **Motion:** `point` rings it in red, `flow` sends a dot along a diagram's arrows, and `pulse`, `shake`, `spin` and `grow` move the drawing in stop motion. Under reduced motion, every motion just rings.
   - **Z** (or saying "undo" / "scratch that") takes back the whole last plan. That covers drawings, changes, pushed neighbours and erasures. Anything changed by hand since keeps the teacher's change: a drawing they dragged stays where they put it, one they erased stays gone. Tab is the browser's normal focus key.
   - **Highlight:** "point out X" circles the part in red for 6 s and brings it into view.
   - **Placement** follows reading order, down a column and then a new column, stepping around anything drawn by hand.
   - **Look:** ink/marker strokes with varied width and tapered ends, crayon fills with a paper grain, and handwriting from a single-stroke marker font (EMS Tech, SIL OFL) with hand-drawn maths glyphs. Simple TeX (`\frac`, `\sqrt`, powers, Greek) is handwritten too; the rest falls back to MathJax.
   - **Stop motion:** every new drawing draws itself on in whole 100 ms frames, stroke by stroke, in at most 1.5 s, then boils (3 seeded variants swapped at 10 fps, pure CSS). The boil pauses below 30% zoom and under reduced motion.
   - **While thinking:** a small pen scribble marks where the next drawing will go.
   - **Camera:** it glides to each new drawing, unless you moved the board in the last 5 s.
   - **Reload:** the board persists in the browser and does not replay its animations.

Code map: `src/board` (session, order grammar, speech-to-text client, placement and composition, camera, tldraw adapter, plan parser, tools and prompt), `src/server` (route logic, Gemini call, request guard), `src/components/board` (page, mic pill, activity line), `src/canvas` (chalk shapes, stop-motion draw-in and boil, handwriting), `src/library` (components, doodles, stickers, the house style in `design.ts`), `src/layout` (formula layout, MathJax).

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

- **Free-tier Gemini keys.** (Other providers use `LLM_RPM`/`LLM_RPD`, default 120 a minute, 20000 a day.) Each key is limited to 15 requests a minute and 500 a day per model, counted per Google Cloud project (keys from one project share it). The server spreads calls over every key and model (`src/server/pool.ts`) and stops each lane just under those limits. When every lane is spent for the day the board says "AI daily limit reached" and only the browser orders work.
- **Decision quality.** 37 of 40 on `pnpm eval:decide` (2026-11-25, gemini-3.5-flash-lite, minimal thinking); the 3 fails were calls Gemini never answered (overloaded), not wrong decisions. Through the app, topic pictures took 1.7–2.8 s. Topic announcements (Battle of Plassey, Industrial Revolution) draw a heading plus an icon picture; the water cycle uses its doodle; off-lesson chatter and facts already on the board draw nothing.
- **Icon fit.** The model picks from 69 icons (16 added 2026-11-27: payment card, cart, search, file, calendar, bell, chat, camera, map pin, shield, wifi, target, warning, check, brain, pill). When nothing shows the thing it is told to sketch it instead of picking a near icon; how often it does so with each model is not measured yet.
- **Providers measured live.** Gemini flash-lite: 56/60, avg 1.8 s (2026-11-27). OpenAI-compatible path with DeepSeek V4.1 Flash: 57/60, avg 0.77 s (2026-11-27). Claude is tested against recorded API shapes only (no key yet). `pnpm eval:agent` measures whichever lane the server tries first (`PROVIDER=` / `MODEL=` to pick).
- **Gemini capacity.** The lite models answer about 3 calls in 4. The rest return 503 "high demand" or hang (measured 2026-11-24). Each decision starts on the best free lane (key x model), starts a second lane (another model, then another key) if the first fails or runs past that lane's usual p90 time (0.8–2.5 s), and uses whichever answers first. A lane that returns busy rests 30 s (doubling, up to 5 min); one that hits the daily quota rests until midnight Pacific. Each call stops at 4 s, a decision at 6 s. A line that still fails is retried once more with the next sentence. Lane state is in memory, so per server process.
- **No login.** The two API routes are open: they block cross-origin browser requests, but a request with no Origin header (curl, scripts) gets through. Limits are 60 requests/min per IP and 64 KB bodies. Fine on localhost; auth must come back before any public deploy.
- **No voice check.** Anyone near the mic can trigger a drawing. Undo with Z.
- **Tested in Chromium only.** Boil performance was measured in headless Chromium (about 60 fps panning 200 boiling shapes); Safari and GPU Chrome were not measured. A big board reloading mounts slowly (200 components: one 386 ms task).
- **Order quality with the real model is unmeasured.** The order cases in `pnpm eval:decide` could not run because the daily quota was used up.
- **Old boards.** Diagrams saved before the stop-motion change show but don't boil; notes saved before the handwriting change may re-wrap.
