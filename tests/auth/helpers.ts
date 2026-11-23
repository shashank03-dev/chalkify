import type { User } from "@contracts/db";
import { KeyRing } from "@/auth/server/jwt";
import { hashPassword } from "@/auth/server/password";
import { MemoryCounterStore, RateLimiter } from "@/auth/server/rateLimit";
import { MemoryAuthRepo } from "@/auth/server/repo";
import { AuthService, type EmailSender } from "@/auth/server/service";
import { handleAuth, type HttpDeps } from "@/auth/server/http";

export const ORIGIN = "https://app.test";
export const ORG_A = "00000000-0000-4000-8000-00000000000a";
export const ORG_B = "00000000-0000-4000-8000-00000000000b";

export class CapturingEmail implements EmailSender {
  sent: { to: string; subject: string; text: string }[] = [];
  async send(to: string, subject: string, text: string) {
    this.sent.push({ to, subject, text });
  }
}

export async function makeAuth(nowRef = { t: Date.parse("2026-11-23T10:00:00Z") }) {
  const repo = new MemoryAuthRepo();
  const { ring } = await KeyRing.generate("k1");
  const store = new MemoryCounterStore();
  const limiter = new RateLimiter(store, () => nowRef.t);
  const email = new CapturingEmail();
  const service = new AuthService({ repo, keys: ring, limiter, email, appUrl: ORIGIN, now: () => nowRef.t });
  const teacher: User = {
    id: crypto.randomUUID(), org_id: ORG_A, role: "teacher", display_name: "Ms Rao", password_hash: await hashPassword("correct horse battery"),
    email: "rao@school.test", is_minor: false, totp_secret: null, created_at: new Date(nowRef.t).toISOString(),
  };
  repo.users.set(teacher.id, teacher);
  repo.classrooms.set("c1", { id: "c1", org_id: ORG_A, name: "9A", join_code: "PHYS9A", projector_profile: { width: 1920, height: 1080, aspect: "16:9", safeInsetPct: 5, minFontPx: 28 } });
  repo.classrooms.set("c2", { id: "c2", org_id: ORG_B, name: "Other", join_code: "OTHER1", projector_profile: { width: 1920, height: 1080, aspect: "16:9", safeInsetPct: 5, minFontPx: 28 } });
  const http: HttpDeps = { service, keys: ring, allowedOrigins: [ORIGIN], ip: (r) => r.headers.get("x-test-ip") ?? "1.1.1.1", now: () => nowRef.t };
  return { repo, ring, store, limiter, email, service, teacher, nowRef, http, call: (path: string, init: RequestInit = {}) => handleAuth(new Request(`${ORIGIN}/api/auth/${path}`, init), path, http) };
}

export function post(body: unknown, opts: { csrf?: string; cookie?: string; bearer?: string; origin?: string; ip?: string } = {}): RequestInit {
  const csrf = opts.csrf ?? "csrf-token-123";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin: opts.origin ?? ORIGIN,
    "x-csrf-token": csrf,
    cookie: [`__Host-chalk_csrf=${csrf}`, opts.cookie].filter(Boolean).join("; "),
  };
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  if (opts.ip) headers["x-test-ip"] = opts.ip;
  return { method: "POST", headers, body: JSON.stringify(body) };
}

export function refreshCookieFrom(res: Response): string | null {
  for (const c of res.headers.getSetCookie()) if (c.startsWith("__Host-chalk_rt=")) return c.split(";")[0]!.slice("__Host-chalk_rt=".length);
  return null;
}
