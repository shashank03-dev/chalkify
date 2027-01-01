# Chalkify

**You talk. The board draws.**

**Live:** [chalkify.vercel.app](https://chalkify.vercel.app) · **Demo video:** [youtube.com/watch?v=2XJwbFgz9wo](https://www.youtube.com/watch?v=2XJwbFgz9wo)

Chalkify is a whiteboard that listens. A teacher explains a topic, a team lead walks through a plan, or a founder shows their product, and the board draws what they say as they say it: hand-drawn diagrams, sketches, headings and arrows, in stop motion, with the camera following along. Spoken orders like "zoom in", "erase the board" or "point out the aorta" work too.

## What it does

- **No mic? Type.** A line typed under the mic, or the built-in sample talk, is drawn the same way a spoken line is.
- **Draws while you talk.** Each sentence goes to a model that decides what to draw, grow, connect, move or leave alone. Pictures come first and words last.
- **Takes orders by voice.** Zoom, go back, undo, erase, highlight a part. Short orders are matched in the browser and skip the model.
- **Any talk, and showcases.** Start blank and just talk, or first drop in anything about the talk (a deck, a PDF, docs, notes, a zip, your website) and Chalkify prepares the topics. A topic you announce gets its heading; its parts are drawn as you teach them, never ahead of you. A product showcase is drawn in the product's brand colours, with an opening, a team intro and a closing.
- **Code, and how it runs.** Ask for code ("write a stack in Python") and it is written with its real lines and indentation, line numbers and short notes beside key lines. Say "run it" or "walk us through it" and it runs step by step: the line running now is marked, the data (variables, an array with its pointers, a stack, a queue, a linked list, a map, a tree, a graph, the output) changes beside it, and a caption says what each line did. "Next step", "step back", "pause", "play" and "run it again" steer it without a model call. The steps are worked out by a model, not by running the code, and are checked against the program before they are shown.
- **Co-presenter.** It draws an idea a second way when you rephrase it, links back to an earlier drawing when you mention it, keeps a roadmap of what you have covered, and in lessons can correct a plain factual slip in one red line.
- **Playback.** Every talk is recorded as your voice plus everything that happened on the board. Play it back in the app or download it as an MP4 (H.264, 1280x720, 30 fps). A browser that can't make MP4s gets a WebM instead.
- **Share links.** Share a talk as a link: anyone with it watches that talk's board and recording, read-only, with no sign-in. Links are unlisted (never indexed) and stop working the moment you stop sharing.
- **Your account.** Each talk has its own board. Talks, boards, recordings and your drawing library are saved to your account and sync across devices.
- **First board.** A short tour on your first board: the site's helpers point at the real controls one at a time (listen, draw, point, take back, record) and move on as you do each thing. On a phone the board asks to be turned sideways (Android locks landscape; iPhone can't, so it asks).

## How it works

1. The browser streams the mic to Deepgram (nova-3) with a short-lived token from the server. The Deepgram key never reaches the browser.
2. At each sentence end, the board sends what was said, recent context and the drawings on the board to `/api/board/decide`.
3. The server asks a model with tool calling (`draw_diagram`, `draw_sketch`, `write`, `connect`, `camera`, `erase` and more). Any provider works: Gemini, Claude, or any OpenAI-compatible API (DeepSeek, OpenAI, Groq, OpenRouter, Ollama). Calls are spread across every key and model, and a slow or busy one is covered by the next.
4. The plan is checked before anything is drawn. Steps that don't check out are dropped on their own.
5. The board draws on a [tldraw](https://tldraw.dev) canvas in one hand-drawn style. Every animation is computed from time alone, so the MP4 export shows exactly what was on screen.

## Build timeline

From the git history of `main` (dates in IST). 55 commits in total.

- **Nov 23–30, 2026: 50 commits** (1,450 file changes, +81,598 / −18,196 lines). The app was built in this week: the voice board, voice orders, the doodle library, handwriting and stop-motion ink (Nov 24); tool-call planning and undo (Nov 25); Demo Packs and web research (Nov 26); product showcases and any-model support (Nov 27); the co-presenter, setup and Playback (Nov 28); accounts, sync and the public site (Nov 29); the landing page redesign, the home dashboard, per-talk boards, share links, the first-board tour and Vercel deploys (Nov 30).
- **December 2026: 5 commits** (73 file changes, +4,164 / −121 lines), on Dec 2 and Dec 4: arrows that label parts of drawings, code written and run step by step on the board, Vercel Web Analytics, and faster Tavily search for topic research.


Next.js 16, React 19, TypeScript, tldraw, Better Auth (Google sign-in), Drizzle ORM on Neon Postgres, Cloudflare R2 for files, Deepgram for speech, WebCodecs and Mediabunny for the MP4 export. Vitest and Playwright for tests. Hosted on Vercel.

## Run it locally

Needs Node 20.9 or newer (Next.js 16's minimum), pnpm, and Docker.

```bash
pnpm install
cp .env.example .env.local
pnpm db:up        # local Postgres and S3 stand-in (Docker)
pnpm db:migrate
pnpm dev          # http://localhost:3000
```

In `.env.local`, set at least:

- `DEEPGRAM_API_KEY`: a key with the **Member** role. Without it the server can't mint browser tokens (403).
- One model provider, for example `GEMINI_API_KEYS` (comma separated) or `OPENAI_API_KEY` + `OPENAI_BASE_URL` + `OPENAI_MODELS`.
- The database, sign-in and storage values. For the Docker services:

  ```bash
  DATABASE_URL=postgres://chalkify:chalkify@127.0.0.1:54329/chalkify
  STORAGE_ENDPOINT=http://127.0.0.1:9191
  STORAGE_BUCKET=chalkify
  STORAGE_ACCESS_KEY_ID=local
  STORAGE_SECRET_ACCESS_KEY=local
  BETTER_AUTH_SECRET=<openssl rand -base64 36>
  BETTER_AUTH_URL=http://localhost:3000
  GOOGLE_CLIENT_ID=...
  GOOGLE_CLIENT_SECRET=...
  ```

  Google sign-in needs an OAuth client with `http://localhost:3000/api/auth/callback/google` as a redirect URI.

Optional, each one only switches a feature off when missing: `SEARCH_URL` and `SEARCH_KEY` (topic research, Tavily or a local SearXNG via `pnpm search:up`), `SEARCH_FALLBACK_URL` and `SEARCH_FALLBACK_KEY` (a SearXNG gate asked only when the main search fails or finds nothing), `NEXT_PUBLIC_SENTRY_DSN` (error reports), `NEXT_PUBLIC_TLDRAW_LICENSE_KEY` (needed off localhost). Every variable is explained in [`.env.example`](.env.example).

## Tests

```bash
pnpm lint && pnpm typecheck
pnpm test:coverage                       # unit tests; the logic folders are held to 100% coverage (vitest.config.ts)
pnpm exec playwright install chromium    # first time only
pnpm test:e2e                            # end to end on port 3100, against the Docker services
```

e2e reads `.env.e2e.local`: the Docker values above, with `BETTER_AUTH_URL=http://localhost:3100`. Each test signs in as its own fresh test user. Stop `pnpm dev` first, since Next runs one dev server per folder.

With real keys:

```bash
pnpm eval:decide          # drawing decisions against the real model
pnpm eval:copresenter     # second takes, callbacks, corrections, coverage
LIVE=1 pnpm test:e2e tests/e2e/live.spec.ts   # real Deepgram and model, spoken by macOS `say`
```

## Deploy

```bash
bash scripts/vercel-env.sh   # copy production values to Vercel (names only are printed)
bash scripts/deploy.sh       # deploy
```

`deploy.sh` only ships a committed tree. It runs lint, types and unit tests, builds on Vercel without touching the live site, smoke-tests that build, and only then makes it live. If the live site is unhealthy after the switch, it rolls back. Migrations run as part of the Vercel build (`vercel.json`). In production the server refuses to start without the database, sign-in and storage values, and names each missing one.

## Project layout

```
src/
  app/          pages and API routes (Next.js App Router)
  board/        the live session, order grammar, plan checks, placement, prompt and tools
  server/       route logic, model providers and lane pool, auth gate, quotas, database
  canvas/       hand-drawn shapes, draw-in, boil and motion, handwriting
  library/      diagrams, doodles, icons, stickers, the house style
  setup/        the drop zone: reading files, links and brand colours
  demo/         Demo Pack, opening, team intro, closing
  playback/     recorder, player, MP4 export
  account/      sync for talks, boards, recordings and the library
  components/   UI for the board, setup, playback, account and the public site
tests/          unit, e2e, eval and render-sheet tests
demo-packs/     prepared product demos, opened as /board?pack=<name>
drizzle/        database migrations
docker/         local Postgres + S3, and the SearXNG search gate
```

## Credits

- [Stageshow](https://github.com/benjitaylor/skills) kit by Benji Taylor (MIT), in `src/vendor/stageshow`, used on the public site.
- EMS Tech, a single-stroke font (SIL Open Font License), for the handwriting.
- [tldraw](https://tldraw.dev) for the canvas. Production use needs a tldraw licence key.
