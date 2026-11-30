// The server's shared parts, made once per process from the environment: database, sign-in, file store, limits.
// Route files use these; handlers and tests take them as arguments instead.
import { createAuth, userOf, type Auth } from "./auth";
import { db, type Db } from "./db/client";
import type { Gate } from "./gate";
import { limitsFrom, Quota } from "./quota";
import { removeUserFiles, S3Store, type FileStore } from "./storage";

type Env = Record<string, string | undefined>;

export interface App {
  db: Db;
  auth: Auth;
  store: FileStore | null;
  quota: Quota;
  gate: Gate;
}

let made: App | null = null;

/** `parts` stand in for the database and file store in tests; the app makes both from the environment. */
export function makeApp(env: Env, parts: { db?: Db; store?: FileStore | null } = {}): App {
  const d = parts.db ?? db(env.DATABASE_URL);
  const store = parts.store !== undefined ? parts.store : S3Store.fromEnv(env);
  const auth = createAuth({ db: d, env, removeFiles: store ? (id) => removeUserFiles(store, id) : undefined });
  const quota = new Quota(d, limitsFrom(env));
  return { db: d, auth, store, quota, gate: { user: (req) => userOf(auth, req.headers), take: (id, what) => quota.take(id, what), giveBack: (id, what) => quota.giveBack(id, what) } };
}

/** The process's app (made on first use). */
export function app(env: Env = process.env): App {
  return (made ??= makeApp(env));
}
