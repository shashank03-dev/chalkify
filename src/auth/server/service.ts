// Custom auth service (spec 5). Framework-free: hosted by the Next route handler and by workers/auth.
import type { AuthEvent, ParentalConsent, User } from "@contracts/db";
import type { Role } from "@contracts/types";
import { BRAND } from "@/config/brand";
import { randomToken, sha256 } from "./crypto";
import { KeyRing } from "./jwt";
import { dummyHash, hashPassword, passwordPolicy, verifyPassword } from "./password";
import { LIMITS, RateLimiter } from "./rateLimit";
import type { AuthRepo } from "./repo";
import { REFRESH_TTL_S } from "./cookies";
import { newTotpSecret, otpauthUrl, verifyTotp } from "./totp";

export const RESET_TTL_MS = 30 * 60_000;

export interface EmailSender {
  send(to: string, subject: string, text: string): Promise<void>;
}

export interface AuthDeps {
  repo: AuthRepo;
  keys: KeyRing;
  limiter: RateLimiter;
  email: EmailSender;
  appUrl: string;
  now?: () => number;
}

export type PublicUser = Pick<User, "id" | "org_id" | "role" | "display_name" | "is_minor"> & { totp_enabled: boolean };

export class AuthError extends Error {
  constructor(public readonly code: string, public readonly status = 400) {
    super(code);
  }
}

export interface Session { accessToken: string; refreshToken: string; user: PublicUser }

export function publicUser(u: User): PublicUser {
  return { id: u.id, org_id: u.org_id, role: u.role, display_name: u.display_name, is_minor: u.is_minor, totp_enabled: !!u.totp_secret };
}

const iso = (ms: number) => new Date(ms).toISOString();

export class AuthService {
  private readonly now: () => number;
  constructor(private readonly d: AuthDeps) {
    this.now = d.now ?? Date.now;
  }

  private async event(kind: string, user: Pick<User, "id" | "org_id"> | null, meta: Record<string, unknown> = {}) {
    const e: AuthEvent = { id: crypto.randomUUID(), user_id: user?.id ?? null, org_id: user?.org_id ?? null, kind, meta, ts: iso(this.now()) };
    try {
      await this.d.repo.insertEvent(e);
    } catch {
      /* audit write failure must not block login; the DB outage shows on the status badge */
    }
  }

  private async issue(u: User, familyId: string = crypto.randomUUID()): Promise<Session> {
    const refreshToken = randomToken(32);
    await this.d.repo.insertRefresh({
      id: crypto.randomUUID(), user_id: u.id, family_id: familyId, token_hash: await sha256(refreshToken),
      expires_at: iso(this.now() + REFRESH_TTL_S * 1000), revoked_at: null, used_at: null,
    });
    const accessToken = await this.d.keys.sign({ sub: u.id, org_id: u.org_id, role: u.role }, Math.floor(this.now() / 1000));
    return { accessToken, refreshToken, user: publicUser(u) };
  }

  /** Teachers and admins: email + password (+ TOTP when enabled). */
  async login(email: string, password: string, ip: string, totp?: string): Promise<Session> {
    if (!(await this.d.limiter.allow(`login:${ip}`, LIMITS.loginPerIpPerMin, 60_000))) throw new AuthError("rate_limited", 429);
    const account = `email:${email.trim().toLowerCase()}`;
    if (await this.d.limiter.lockedUntil(account)) {
      await this.event("login_locked", null, { account_hint: account.slice(0, 12) });
      throw new AuthError("locked", 423);
    }
    const u = await this.d.repo.userByEmail(email);
    const ok = u ? await verifyPassword(password, u.password_hash) : (await verifyPassword(password, await dummyHash()), false);
    if (!u || !ok || u.role === "student") {
      const { locked } = await this.d.limiter.fail(account);
      await this.event("login_failed", u, { locked });
      throw new AuthError("invalid_credentials", 401);
    }
    if (u.totp_secret) {
      if (!totp) throw new AuthError("totp_required", 401);
      const ctr = await verifyTotp(u.totp_secret, totp, this.now(), await this.d.repo.getTotpCounter(u.id));
      if (ctr === null) {
        await this.d.limiter.fail(account);
        await this.event("login_failed", u, { totp: true });
        throw new AuthError("invalid_totp", 401);
      }
      await this.d.repo.setTotpCounter(u.id, ctr);
    }
    await this.d.limiter.succeed(account);
    await this.event("login", u);
    return this.issue(u);
  }

  /** Students: class join code + display name + PIN set by the teacher. No email, no self-registration. */
  async loginStudent(joinCode: string, displayName: string, pin: string, ip: string): Promise<Session> {
    if (!(await this.d.limiter.allow(`join:${ip}`, LIMITS.joinPerIpPerMin, 60_000))) throw new AuthError("rate_limited", 429);
    const account = `join:${joinCode.trim().toUpperCase()}:${displayName.trim().toLowerCase()}`;
    if (await this.d.limiter.lockedUntil(account)) throw new AuthError("locked", 423);
    const room = await this.d.repo.classroomByJoinCode(joinCode);
    const u = room ? await this.d.repo.studentByJoin(room.id, displayName) : null;
    const ok = u ? await verifyPassword(pin, u.password_hash) : (await verifyPassword(pin, await dummyHash()), false);
    if (!u || !ok) {
      await this.d.limiter.fail(account);
      await this.event("login_failed", u, { student: true });
      throw new AuthError("invalid_credentials", 401);
    }
    await this.d.limiter.succeed(account);
    await this.event("login", u, { student: true });
    return this.issue(u);
  }

  /** Rotating, single-use refresh. Reuse of a used or revoked token revokes the whole family. */
  async refresh(token: string | undefined): Promise<Session> {
    if (!token) throw new AuthError("no_refresh", 401);
    const row = await this.d.repo.refreshByHash(await sha256(token));
    if (!row) throw new AuthError("invalid_refresh", 401);
    const user = await this.d.repo.userById(row.user_id);
    if (row.used_at || row.revoked_at) {
      await this.d.repo.revokeFamily(row.family_id, iso(this.now()));
      await this.event("refresh_reuse_detected", user, { family_id: row.family_id });
      throw new AuthError("refresh_reused", 401);
    }
    if (Date.parse(row.expires_at) <= this.now() || !user) throw new AuthError("refresh_expired", 401);
    if (!(await this.d.repo.markRefreshUsed(row.id, iso(this.now())))) {
      // Lost a race with a concurrent use of the same token: treat as reuse.
      await this.d.repo.revokeFamily(row.family_id, iso(this.now()));
      await this.event("refresh_reuse_detected", user, { family_id: row.family_id, race: true });
      throw new AuthError("refresh_reused", 401);
    }
    await this.event("refresh", user);
    const next = await this.issue(user, row.family_id);
    // A concurrent reuse may have revoked the family while we issued: then the new token dies too.
    if (await this.d.repo.familyRevoked(row.family_id)) {
      await this.d.repo.revokeFamily(row.family_id, iso(this.now()));
      throw new AuthError("refresh_reused", 401);
    }
    return next;
  }

  async logout(token: string | undefined) {
    if (!token) return;
    const row = await this.d.repo.refreshByHash(await sha256(token));
    if (!row) return;
    await this.d.repo.revokeFamily(row.family_id, iso(this.now()));
    await this.event("logout", await this.d.repo.userById(row.user_id));
  }

  /** Always resolves the same way, whether or not the email exists. */
  async requestReset(email: string, ip: string): Promise<void> {
    if (!(await this.d.limiter.allow(`reset:${ip}`, LIMITS.resetPerIpPerHour, 3600_000))) throw new AuthError("rate_limited", 429);
    const u = await this.d.repo.userByEmail(email);
    if (!u || !u.email || u.role === "student") return;
    const token = randomToken(32);
    await this.d.repo.insertReset({ id: crypto.randomUUID(), user_id: u.id, token_hash: await sha256(token), expires_at: iso(this.now() + RESET_TTL_MS), used_at: null });
    await this.event("reset_requested", u);
    const link = `${this.d.appUrl}/login?reset=${encodeURIComponent(token)}`;
    await this.d.email.send(u.email, `Reset your ${BRAND.name} password`, `Use this link within 30 minutes to set a new password:\n${link}\n\nIf you did not ask for this, ignore this email.`);
  }

  async confirmReset(token: string, newPassword: string, ip: string): Promise<void> {
    if (!(await this.d.limiter.allow(`reset_confirm:${ip}`, LIMITS.resetPerIpPerHour * 2, 3600_000))) throw new AuthError("rate_limited", 429);
    const policy = passwordPolicy(newPassword);
    if (policy) throw new AuthError(policy);
    const row = await this.d.repo.resetByHash(await sha256(token));
    if (!row || row.used_at || Date.parse(row.expires_at) <= this.now()) throw new AuthError("invalid_reset", 400);
    if (!(await this.d.repo.markResetUsed(row.id, iso(this.now())))) throw new AuthError("invalid_reset", 400);
    await this.d.repo.updateUser(row.user_id, { password_hash: await hashPassword(newPassword) });
    await this.event("password_reset", await this.d.repo.userById(row.user_id));
  }

  /**
   * Teacher/admin creates a student with the class join code. Minors need verifiable parental consent
   * in the same request; it is recorded before (atomically with) the student row.
   */
  async createStudent(
    actor: { sub: string; org_id: string; role: Role },
    input: { joinCode: string; displayName: string; pin: string; isMinor: boolean; consent?: { guardianContact: string; method: string; scope: string } },
  ): Promise<PublicUser> {
    if (actor.role !== "teacher" && actor.role !== "org_admin") throw new AuthError("forbidden", 403);
    const room = await this.d.repo.classroomByJoinCode(input.joinCode);
    if (!room || room.org_id !== actor.org_id) throw new AuthError("unknown_class", 404);
    const name = input.displayName.trim();
    if (name.length < 1 || name.length > 60) throw new AuthError("bad_name");
    if (!/^\d{6}$/.test(input.pin)) throw new AuthError("pin_must_be_6_digits");
    const c = input.consent;
    if (input.isMinor && (!c || !c.guardianContact.trim() || !c.method.trim() || !c.scope.trim())) throw new AuthError("consent_required", 422);
    if (await this.d.repo.studentByJoin(room.id, name)) throw new AuthError("name_taken", 409);

    const student: User = {
      id: crypto.randomUUID(), org_id: actor.org_id, role: "student", display_name: name, password_hash: await hashPassword(input.pin),
      email: null, is_minor: input.isMinor, totp_secret: null, created_at: iso(this.now()),
    };
    const consent: ParentalConsent = {
      id: crypto.randomUUID(), student_id: student.id, guardian_contact: c?.guardianContact.trim() ?? "adult-self",
      method: c?.method.trim() ?? "adult", scope: c?.scope.trim() ?? "class-participation", recorded_by: actor.sub, ts: iso(this.now()),
    };
    await this.d.repo.createStudentWithConsent(student, consent, room.id);
    await this.event("consent_recorded", { id: actor.sub, org_id: actor.org_id }, { student_id: student.id, method: consent.method, scope: consent.scope });
    await this.event("student_created", { id: actor.sub, org_id: actor.org_id }, { student_id: student.id });
    return publicUser(student);
  }

  async changeRole(actor: { sub: string; org_id: string; role: Role }, userId: string, role: Role) {
    if (actor.role !== "org_admin") throw new AuthError("forbidden", 403);
    const u = await this.d.repo.userById(userId);
    if (!u || u.org_id !== actor.org_id) throw new AuthError("not_found", 404);
    if (u.role === "student" || role === "student") throw new AuthError("students_role_fixed");
    await this.d.repo.updateUser(userId, { role });
    await this.event("role_changed", u, { from: u.role, to: role, by: actor.sub });
  }

  /** Step 1: create a secret (not active until confirmed). */
  async totpSetup(actor: { sub: string; role: Role }): Promise<{ secret: string; url: string }> {
    if (actor.role === "student") throw new AuthError("forbidden", 403);
    const u = await this.d.repo.userById(actor.sub);
    if (!u) throw new AuthError("not_found", 404);
    const secret = newTotpSecret();
    return { secret, url: otpauthUrl(secret, u.email ?? u.display_name, BRAND.name) };
  }

  /** Step 2: confirm with a code; only then store the secret. */
  async totpEnable(actor: { sub: string; role: Role }, secret: string, code: string) {
    if (actor.role === "student") throw new AuthError("forbidden", 403);
    const ctr = await verifyTotp(secret, code, this.now());
    if (ctr === null) throw new AuthError("invalid_totp");
    await this.d.repo.updateUser(actor.sub, { totp_secret: secret });
    await this.d.repo.setTotpCounter(actor.sub, ctr);
    const u = await this.d.repo.userById(actor.sub);
    await this.event("totp_enabled", u);
  }
}
