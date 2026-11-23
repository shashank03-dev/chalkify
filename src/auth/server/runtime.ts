// Builds the auth service from env for the Next route handler (Node runtime).
// Production: Postgres (DATABASE_URL, service role) + JWKs from AUTH_JWT_PRIVATE_JWKS + Resend email.
// Local dev / e2e only: AUTH_DEV_SEED=1 uses an in-memory repo with a seeded demo school. Never in production.
import type { JWK } from "jose";
import type { User } from "@contracts/db";
import { BRAND } from "@/config/brand";
import { KeyRing } from "./jwt";
import { hashPassword } from "./password";
import { MemoryCounterStore, RateLimiter } from "./rateLimit";
import { MemoryAuthRepo, type AuthRepo } from "./repo";
import { AuthService, type EmailSender } from "./service";
import type { HttpDeps } from "./http";

export const DEV_SEED = {
  teacher: { email: "teacher@demo.test", password: "demo-teacher-pass" },
  student: { joinCode: "DEMO9A", displayName: "Asha", pin: "246810" },
  orgId: "00000000-0000-4000-8000-000000000001",
  lectureId: "00000000-0000-4000-8000-0000000000d1",
};

class ResendEmail implements EmailSender {
  constructor(private readonly key: string, private readonly from: string) {}
  async send(to: string, subject: string, text: string) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.key}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to, subject, text }),
    });
    if (!res.ok) throw new Error(`email ${res.status}`);
  }
}

/** Dev seed mode only: keeps reset emails in memory so the flow can be exercised locally. */
export class DevOutboxEmail implements EmailSender {
  sent: { to: string; subject: string; text: string }[] = [];
  async send(to: string, subject: string, text: string) {
    this.sent.push({ to, subject, text });
  }
}

async function seed(repo: MemoryAuthRepo) {
  const now = new Date().toISOString();
  const teacher: User = {
    id: "00000000-0000-4000-8000-0000000000a1", org_id: DEV_SEED.orgId, role: "teacher", display_name: "Demo Teacher",
    password_hash: await hashPassword(DEV_SEED.teacher.password), email: DEV_SEED.teacher.email, is_minor: false, totp_secret: null, created_at: now,
  };
  repo.users.set(teacher.id, teacher);
  repo.classrooms.set("dev-class", { id: "dev-class", org_id: DEV_SEED.orgId, name: "Grade 9 Physics", join_code: DEV_SEED.student.joinCode, projector_profile: { width: 1920, height: 1080, aspect: "16:9", safeInsetPct: 5, minFontPx: 28 } });
  const studentId = "00000000-0000-4000-8000-0000000000b1";
  await repo.createStudentWithConsent(
    { id: studentId, org_id: DEV_SEED.orgId, role: "student", display_name: DEV_SEED.student.displayName, password_hash: await hashPassword(DEV_SEED.student.pin), email: null, is_minor: true, totp_secret: null, created_at: now },
    { id: crypto.randomUUID(), student_id: studentId, guardian_contact: "guardian@demo.test", method: "dev seed", scope: "class participation", recorded_by: teacher.id, ts: now },
    "dev-class",
  );
}

let cached: Promise<HttpDeps> | null = null;

export function authRuntime(): Promise<HttpDeps> {
  cached ??= build();
  return cached;
}

async function build(): Promise<HttpDeps> {
  const devSeed = process.env.AUTH_DEV_SEED === "1" && process.env.NODE_ENV !== "production";
  const jwks = process.env.AUTH_JWT_PRIVATE_JWKS;
  let keys: KeyRing;
  if (jwks) keys = await KeyRing.fromPrivateJwks(JSON.parse(jwks) as (JWK & { kid: string })[]);
  else if (devSeed) keys = (await KeyRing.generate("dev")).ring;
  else throw new Error("AUTH_JWT_PRIVATE_JWKS is required");

  let repo: AuthRepo;
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import("postgres");
    const { PostgresAuthRepo } = await import("./postgresRepo");
    repo = new PostgresAuthRepo(postgres(process.env.DATABASE_URL, { max: 5 }));
  } else if (devSeed) {
    const mem = new MemoryAuthRepo();
    await seed(mem);
    repo = mem;
  } else throw new Error("DATABASE_URL is required");

  let email: EmailSender;
  if (process.env.RESEND_API_KEY) email = new ResendEmail(process.env.RESEND_API_KEY, `${BRAND.name} <no-reply@${BRAND.domain}>`);
  else if (devSeed) email = new DevOutboxEmail();
  else throw new Error("RESEND_API_KEY is required"); // never drop reset emails silently
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? `https://${BRAND.domain}`;
  // TODO(Chalkify): move login rate-limit counters to a shared store (Durable Object) for multi-instance deploys [src/auth/server/runtime.ts]
  const limiter = new RateLimiter(new MemoryCounterStore());
  const service = new AuthService({ repo, keys, limiter, email, appUrl });
  const allowedOrigins = [new URL(appUrl).origin];
  return {
    service, keys, allowedOrigins,
    ip: (req) => req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
  };
}
