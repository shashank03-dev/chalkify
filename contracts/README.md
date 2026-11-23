# Contracts (read-only for sub-agents)

- `contracts/types.ts`: gate JSON, planner actions, component schema (A6), sticker entry, sync messages, orchestrator events, checkpoint, topic map, style profile, JWT claims.
- `contracts/db.ts`: DB row types (section 5). Every tenant table has `org_id` for RLS.
- `src/config/brand.ts` (BRAND), `src/config/hotkeys.ts` (HOTKEYS), `src/config/gate.ts` (GATE): shared config, also read-only.

## Repo layout after merge (section 10)
Root = Next.js app. `src/app/` routes, `src/canvas/`, `src/ai/{asr,voice,gate,planner,confusion}`, `src/layout/`, `src/library/`, `src/briefing/`, `src/auth/`, `src/export/`, `src/modes/{rehearsal,preflight,demo,sandbox}`, `src/components/`, `src/styles/`, `src/config/`, `workers/{orchestrator,sync,auth}`, `supabase/migrations/`, `public/stickers/`, `tests/{unit,auth,e2e}`.

## Import aliases (same in parts and after merge)
- `@contracts/*` -> `contracts/*`
- `@/config/*` -> `src/config/*` (shared, at repo root)
- `@/*` -> `src/*`

Inside `_parts/<name>/` set tsconfig/vitest paths so `@contracts/*` -> `../../contracts/*` and `@/config/*` -> `../../src/config/*`.

## Ownership seams
- R owns the Next.js app shell, `package.json`, `src/canvas/adapter.ts`, the live page `/live/[id]` wiring, orchestrator, auth, migrations, sync. R exposes: `src/canvas/adapter.ts` (`CanvasAdapter`: `createShape(action, {ghost})`, `updateShape`, `deleteShape`, `getBounds()`, `setViewport`, `onHumanEdit`), `src/ai/pipeline.ts` (event bus of `OrchestratorEvent`).
- G owns `src/library/` (`getComponent(id, version)`, `searchComponents(query, subject, grade, k=5)`, `STICKERS`), `src/canvas/shapes/` (custom tldraw shapes), `src/canvas/camera/morph.ts`, `src/canvas/safeFrame.ts`, `src/layout/` (`findFreeSpace(bounds, near, size, safeFrame)`, `placeFormula`), `src/canvas/ghost/ConfidenceRing.tsx` + `CandidateTray.tsx`, `src/ai/confusion/`, `src/modes/{rehearsal,preflight}`, demo scripts in `src/modes/demo/scripts/`, `/watch`, `/replay`, `/sandbox` page bodies, `src/export/`.
- G writes page bodies as components (`src/components/pages/*.tsx`); R's routes render them. Each agent lists any extra npm deps in its report.
- Need a contract change? Don't edit; write it in your final report.
