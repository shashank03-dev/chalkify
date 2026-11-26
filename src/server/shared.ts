// One Gemini pool per server process, shared by every route that calls Gemini (decide and research), so a lane's
// minute and day counters see all of its calls. Routes can be bundled separately, so it lives on globalThis.
// (Separate serverless instances still keep separate counters: see pool.ts.)
import type { Env } from "./handlers";
import { lanesFromEnv, Pool } from "./pool";

const g = globalThis as unknown as { __chalkPool?: Pool };

export function sharedPool(env: Env): Pool {
  return (g.__chalkPool ??= new Pool(lanesFromEnv(env)));
}
