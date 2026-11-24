# Voice board

An infinite whiteboard that listens to a STEM teacher and draws what they explain. Each drawing draws itself in, and the camera follows it. The product name and brand live in `src/config/brand.ts`.

Right now the app is only the board. Sign-in, the class list and new-class setup come later.

## How it works

1. **Speech to text.** Press **Start listening**. The browser streams the mic to Deepgram (nova-3) over a WebSocket, using a 30-second token from `POST /api/asr/token`. The Deepgram key never reaches the browser.
2. **Deciding what to draw.** At each sentence end, or when the teacher pauses, `BoardSession` sends what was just said, the last 30 s of context and the last 8 drawings to `POST /api/board/decide`.
   - The server asks Gemini and validates the answer.
   - The answer is `none`, `undo`, `replace_last` or `draw`, with up to 3 items: a library component, a formula with meaning cards, a box-and-arrow diagram, or a handwritten heading or note.
3. **On the board.**
   - **Clear answers** (confidence ≥ 0.8) draw at once. **Unsure ones** (≥ 0.55) show as a dashed preview: **Tab** adds it, **Esc** skips it, and it fades after 6 s.
   - **Z** (or saying "scratch that") removes the last AI drawing.
   - **Placement** follows reading order, down a column and then a new column, stepping around anything drawn by hand.
   - **Draw-in:** every new drawing draws itself stroke by stroke.
   - **Camera:** it glides to each new drawing, unless you moved the board in the last 5 s.
   - **Reload:** the board persists in the browser and does not replay its animations.

Code map: `src/board` (session, speech-to-text client, placement, camera, tldraw adapter, decision schema, prompt), `src/server` (route logic, Gemini call, request guard), `src/components/board` (page, mic pill, preview), `src/canvas` (chalk shapes, draw-in, handwriting), `src/library` (components and stickers), `src/layout` (formula layout, MathJax).

## Setup

```bash
pnpm install
cp .env.example .env.local   # DEEPGRAM_API_KEY (Member role) and GEMINI_API_KEY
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
pnpm eval:decide                          # decision quality on 14 labelled sentences, real Gemini (~2 min)
```

## Known limits

- **Free-tier Gemini key.** The key in use is limited to 15 requests a minute per model (Google returned "free_tier_requests, limit: 15"). One class sentence is one request, plus a second when the hedge fires. A paid key is needed for real classes.
- **Decision quality.** 13 of 14 on `pnpm eval:decide` in two runs (2026-11-24). The steady miss: "A binary tree has a root, and every node has at most two children" gets a note or nothing instead of the tree diagram.
- **Gemini capacity.** The lite models answer about 3 calls in 4. The rest return 503 "high demand" or hang (measured 2026-11-24). Each decision starts the main model, also starts the second one if the first fails or takes over 2.5 s, and uses whichever answers first. Two rounds at most. A line that still fails is retried once more with the next sentence. Drawings usually appear 1–3 s after a sentence, up to about 12 s when Gemini is overloaded.
- **No login.** The two API routes are open: they block cross-origin browser requests, but a request with no Origin header (curl, scripts) gets through. Limits are 60 requests/min per IP and 16 KB bodies. Fine on localhost; auth must come back before any public deploy.
- **No voice check.** Anyone near the mic can trigger a drawing. Undo with Z.
- **Tested in Chromium only.**
