// Sign-in: Google only, through Better Auth, users and sessions in our own Postgres.
// The proxy only checks a session cookie exists; every page and API route calls `userOf` for the real check.
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import type { Db } from "./db/client";
import * as schema from "./db/schema";

export interface AuthEnv {
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  NODE_ENV?: string;
}

export interface AuthDeps {
  db: Db;
  env: AuthEnv;
  /** Removes every file a person owns (their board, recordings); runs before their rows are deleted. */
  removeFiles?: (userId: string) => Promise<void>;
  /** Extra plugins (tests add testUtils here; the app never does). nextCookies always goes last. */
  plugins?: BetterAuthPlugin[];
}

export const SESSION_DAYS = 30;

export function createAuth({ db, env, removeFiles, plugins = [] }: AuthDeps) {
  return betterAuth({
    appName: "Chalkify",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    // No passwords, no email: Google is the only way in.
    emailAndPassword: { enabled: false },
    socialProviders: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, prompt: "select_account" } }
      : {},
    user: {
      additionalFields: { kind: { type: "string", required: false, input: false } },
      deleteUser: { enabled: true, beforeDelete: async (u) => { await removeFiles?.(u.id); } },
    },
    session: {
      expiresIn: 60 * 60 * 24 * SESSION_DAYS,
      updateAge: 60 * 60 * 24,
      // The board asks the server every sentence; a 5-minute signed cookie saves a database read on most of them.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: { enabled: env.NODE_ENV === "production", storage: "database", window: 60, max: 100 },
    telemetry: { enabled: false },
    plugins: [...plugins, nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

export interface SignedIn {
  id: string;
  name: string;
  email: string;
  image: string | null;
  kind: string | null;
}

/** The signed-in person behind a request, or null (no cookie, expired, revoked, or their account is gone). */
export async function userOf(auth: Pick<Auth, "api">, headers: Headers): Promise<SignedIn | null> {
  const s = await auth.api.getSession({ headers }).catch(() => null);
  if (!s) return null;
  const u = s.user as typeof s.user & { kind?: string | null };
  return { id: u.id, name: u.name, email: u.email, image: u.image ?? null, kind: u.kind ?? null };
}
