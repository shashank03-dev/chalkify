// Auth server on Workers (spec 5): same AuthService/handleAuth as the Next route, Postgres via postgres.js
// (nodejs_compat + TCP sockets / Hyperdrive), Ed25519 JWKs from secrets, JWKS served at /api/auth/jwks.
import postgres from "postgres";
import type { JWK } from "jose";
import { BRAND } from "@/config/brand";
import { handleAuth, type HttpDeps } from "../../src/auth/server/http";
import { KeyRing } from "../../src/auth/server/jwt";
import { PostgresAuthRepo } from "../../src/auth/server/postgresRepo";
import { MemoryCounterStore, RateLimiter } from "../../src/auth/server/rateLimit";
import { AuthService, type EmailSender } from "../../src/auth/server/service";

export interface AuthEnv {
  DATABASE_URL: string;
  AUTH_JWT_PRIVATE_JWKS: string;
  RESEND_API_KEY: string;
  APP_URL: string;
}

class ResendEmail implements EmailSender {
  constructor(private readonly key: string) {}
  async send(to: string, subject: string, text: string) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.key}`, "content-type": "application/json" },
      body: JSON.stringify({ from: `${BRAND.name} <no-reply@${BRAND.domain}>`, to, subject, text }),
    });
    if (!res.ok) throw new Error(`email ${res.status}`);
  }
}

// TODO(Chalkify): back the limiter with a Durable Object so counters are shared across isolates [workers/auth/index.ts]
const counters = new MemoryCounterStore();
let deps: Promise<HttpDeps> | null = null;

function build(env: AuthEnv): Promise<HttpDeps> {
  deps ??= (async () => {
    const keys = await KeyRing.fromPrivateJwks(JSON.parse(env.AUTH_JWT_PRIVATE_JWKS) as (JWK & { kid: string })[]);
    const repo = new PostgresAuthRepo(postgres(env.DATABASE_URL, { max: 5, fetch_types: false }));
    const service = new AuthService({ repo, keys, limiter: new RateLimiter(counters), email: new ResendEmail(env.RESEND_API_KEY), appUrl: env.APP_URL });
    return { service, keys, allowedOrigins: [new URL(env.APP_URL).origin], ip: (r) => r.headers.get("cf-connecting-ip") ?? "unknown" };
  })();
  return deps;
}

const authWorker = {
  async fetch(req: Request, env: AuthEnv): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/auth/")) return new Response("not found", { status: 404 });
    try {
      return await handleAuth(req, url.pathname.slice("/api/auth/".length), await build(env));
    } catch {
      deps = null;
      return Response.json({ error: "auth_unavailable" }, { status: 503 });
    }
  },
};

export default authWorker;
