// Storage seam for the auth service. Postgres in production (postgresRepo.ts), memory for tests/dev seed.
import type { AuthEvent, Classroom, ParentalConsent, RefreshToken, User } from "@contracts/db";
import type { Role } from "@contracts/types";

export interface ResetTokenRow { id: string; user_id: string; token_hash: string; expires_at: string; used_at: string | null }

export interface AuthRepo {
  userByEmail(email: string): Promise<User | null>;
  userById(id: string): Promise<User | null>;
  studentByJoin(classroomId: string, displayName: string): Promise<User | null>;
  classroomByJoinCode(code: string): Promise<Classroom | null>;
  updateUser(id: string, patch: Partial<Pick<User, "password_hash" | "totp_secret" | "role">>): Promise<void>;
  /** Atomic: consent row and student row together, consent first (spec 5, DPDP). */
  createStudentWithConsent(student: User, consent: ParentalConsent, classroomId: string): Promise<void>;
  insertRefresh(t: RefreshToken): Promise<void>;
  refreshByHash(hash: string): Promise<RefreshToken | null>;
  /** Marks a token used only if it is still unused; returns false if someone else used it first. */
  markRefreshUsed(id: string, at: string): Promise<boolean>;
  revokeFamily(familyId: string, at: string): Promise<void>;
  familyRevoked(familyId: string): Promise<boolean>;
  insertReset(r: ResetTokenRow): Promise<void>;
  resetByHash(hash: string): Promise<ResetTokenRow | null>;
  markResetUsed(id: string, at: string): Promise<boolean>;
  insertConsent(c: ParentalConsent): Promise<void>;
  insertEvent(e: AuthEvent): Promise<void>;
  setTotpCounter(userId: string, counter: number): Promise<void>;
  getTotpCounter(userId: string): Promise<number>;
}

export class MemoryAuthRepo implements AuthRepo {
  users = new Map<string, User>();
  classrooms = new Map<string, Classroom>();
  classroomStudents: { classroom_id: string; student_id: string }[] = [];
  refresh = new Map<string, RefreshToken>();
  resets = new Map<string, ResetTokenRow>();
  consents: ParentalConsent[] = [];
  events: AuthEvent[] = [];
  totp = new Map<string, number>();

  async userByEmail(email: string) {
    const e = email.trim().toLowerCase();
    return [...this.users.values()].find((u) => u.email?.toLowerCase() === e) ?? null;
  }
  async userById(id: string) {
    return this.users.get(id) ?? null;
  }
  async studentByJoin(classroomId: string, displayName: string) {
    const ids = new Set(this.classroomStudents.filter((c) => c.classroom_id === classroomId).map((c) => c.student_id));
    const n = displayName.trim().toLowerCase();
    return [...this.users.values()].find((u) => ids.has(u.id) && u.role === "student" && u.display_name.toLowerCase() === n) ?? null;
  }
  async classroomByJoinCode(code: string) {
    return [...this.classrooms.values()].find((c) => c.join_code === code.trim().toUpperCase()) ?? null;
  }
  async updateUser(id: string, patch: Partial<User>) {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, ...patch });
  }
  async createStudentWithConsent(student: User, consent: ParentalConsent, classroomId: string) {
    this.consents.push(consent);
    this.users.set(student.id, student);
    this.classroomStudents.push({ classroom_id: classroomId, student_id: student.id });
  }
  async insertRefresh(t: RefreshToken) {
    this.refresh.set(t.id, { ...t });
  }
  async refreshByHash(hash: string) {
    return [...this.refresh.values()].find((t) => t.token_hash === hash) ?? null;
  }
  async markRefreshUsed(id: string, at: string) {
    const t = this.refresh.get(id);
    if (!t || t.used_at) return false;
    t.used_at = at;
    return true;
  }
  async revokeFamily(familyId: string, at: string) {
    for (const t of this.refresh.values()) if (t.family_id === familyId && !t.revoked_at) t.revoked_at = at;
  }
  async familyRevoked(familyId: string) {
    return [...this.refresh.values()].some((t) => t.family_id === familyId && t.revoked_at !== null);
  }
  async insertReset(r: ResetTokenRow) {
    this.resets.set(r.id, { ...r });
  }
  async resetByHash(hash: string) {
    return [...this.resets.values()].find((r) => r.token_hash === hash) ?? null;
  }
  async markResetUsed(id: string, at: string) {
    const r = this.resets.get(id);
    if (!r || r.used_at) return false;
    r.used_at = at;
    return true;
  }
  async insertConsent(c: ParentalConsent) {
    this.consents.push(c);
  }
  async insertEvent(e: AuthEvent) {
    this.events.push(e);
  }
  async setTotpCounter(userId: string, counter: number) {
    this.totp.set(userId, counter);
  }
  async getTotpCounter(userId: string) {
    return this.totp.get(userId) ?? -1;
  }
}

export type { Role };
