# AI classroom canvas

Draws live diagrams from a STEM teacher's speech. The product name and brand live in `src/config/brand.ts`; the full spec is `MASTER_PROMPT.md`.

## Stack

- **Web app:** Next.js 16 + Tailwind 4 + tldraw (Vercel). Custom auth runs as Next API routes under `/api/auth`.
- **Realtime:** Cloudflare Workers + Durable Objects in `workers/` (`sync` = tldraw sync rooms, `orchestrator` = server-side listening pipeline, `auth` = the same auth service as a Worker).
- **Data:** Supabase as Postgres + pgvector + Storage only. Schema and RLS in `supabase/migrations/`.
- **AI:** Deepgram (ASR), Gemini (gate/planner), Picovoice Eagle (teacher voice check, not wired yet; see `ROADMAP.md`).

## Local setup

```bash
pnpm install
cp .env.example .env.local     # fill what you have; demo mode needs no keys
pnpm dev                       # http://localhost:3000
```

- `/demo` plays a scripted lecture through the real pipeline. No mic, no login, no keys.
- For login without a database, set `AUTH_DEV_SEED=1` in `.env.local` (dev only). Teacher: `teacher@demo.test` / `demo-teacher-pass`.
- Auth signing keys (Ed25519 JWK). `AUTH_JWT_PRIVATE_JWKS` takes the private array; `AUTH_JWKS` takes `{"keys":[...]}` with `d` removed:

```bash
node -e "import('jose').then(async j=>{const {privateKey}=await j.generateKeyPair('EdDSA',{crv:'Ed25519',extractable:true});console.log(JSON.stringify([{...await j.exportJWK(privateKey),kid:'k1'}]))})"
```

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm build
pnpm db:test:up                # Postgres + pgvector in Docker for the RLS tests (port 54329)
pnpm test                      # unit + auth + RLS (set RLS_TESTS=skip without Docker)
pnpm test:coverage
pnpm exec playwright install chromium   # first time only
pnpm test:e2e
```

## Deploy

1. **Supabase:** create a project, enable the `vector` extension, then run both files in `supabase/migrations/` in order (`supabase db push` or the SQL editor). Copy the Postgres connection string (`DATABASE_URL`), `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
2. **Cloudflare Workers:** for each of `workers/sync`, `workers/orchestrator` (and `workers/auth` if you serve auth from Cloudflare):
   ```bash
   cd workers/sync && pnpm dlx wrangler deploy
   pnpm dlx wrangler secret put AUTH_JWKS
   ```
   Secrets per Worker: `sync` → `AUTH_JWKS`; `orchestrator` → `AUTH_JWKS`, `DEEPGRAM_API_KEY`, `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; `auth` → `AUTH_JWT_PRIVATE_JWKS`, `DATABASE_URL`, `RESEND_API_KEY` and set `APP_URL` in its `wrangler.toml`. Deploy `sync` first: the orchestrator binds to its `SyncRoom` class (`script_name = "board-sync"`) so AI writes land in the rooms browsers are connected to.
3. **Vercel:** import the repo, set every variable from `.env.example` (never `AUTH_DEV_SEED`), with `NEXT_PUBLIC_SYNC_URL` and `NEXT_PUBLIC_ORCHESTRATOR_URL` pointing at the Workers. Deploy.

## Layout

`src/ai` listening pipeline · `src/briefing` topic maps · `src/canvas` tldraw adapter, shapes, layout, camera · `src/library` components and stickers · `src/modes` rehearsal/demo/sandbox · `src/replay`, `src/export` replay and PDF · `src/auth` custom auth · `contracts/` shared types · `tests/` unit, auth, e2e. Edge cases: `tests/EDGE_CASES.md`. Open work: `ROADMAP.md`.
