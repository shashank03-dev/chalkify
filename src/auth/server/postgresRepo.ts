// Postgres implementation of AuthRepo (postgres.js). Runs as the auth server's service role.
// Works in Node (Next route handler) and in Workers with nodejs_compat + TCP sockets.
import type postgres from "postgres";
import type { AuthEvent, Classroom, ParentalConsent, RefreshToken, User } from "@contracts/db";
import type { AuthRepo, ResetTokenRow } from "./repo";

type Sql = postgres.Sql;
const ts = (v: unknown) => (v instanceof Date ? v.toISOString() : (v as string | null));

function toUser(r: Record<string, unknown> | undefined): User | null {
  if (!r) return null;
  return {
    id: r.id as string, org_id: r.org_id as string, role: r.role as User["role"], display_name: r.display_name as string,
    password_hash: (r.password_hash as string | null) ?? null, email: (r.email as string | null) ?? null, is_minor: r.is_minor as boolean,
    totp_secret: (r.totp_secret as string | null) ?? null, created_at: ts(r.created_at)!,
  };
}

function toRefresh(r: Record<string, unknown> | undefined): RefreshToken | null {
  if (!r) return null;
  return {
    id: r.id as string, user_id: r.user_id as string, family_id: r.family_id as string, token_hash: r.token_hash as string,
    expires_at: ts(r.expires_at)!, revoked_at: ts(r.revoked_at), used_at: ts(r.used_at),
  };
}

export class PostgresAuthRepo implements AuthRepo {
  constructor(private readonly sql: Sql) {}

  async userByEmail(email: string) {
    const [r] = await this.sql`select * from users where lower(email) = ${email.trim().toLowerCase()} limit 1`;
    return toUser(r);
  }
  async userById(id: string) {
    const [r] = await this.sql`select * from users where id = ${id}`;
    return toUser(r);
  }
  async studentByJoin(classroomId: string, displayName: string) {
    const [r] = await this.sql`
      select u.* from users u join classroom_students cs on cs.student_id = u.id
      where cs.classroom_id = ${classroomId} and u.role = 'student' and lower(u.display_name) = ${displayName.trim().toLowerCase()} limit 1`;
    return toUser(r);
  }
  async classroomByJoinCode(code: string) {
    const [r] = await this.sql`select * from classrooms where join_code = ${code.trim().toUpperCase()}`;
    return (r as unknown as Classroom | undefined) ?? null;
  }
  async updateUser(id: string, patch: Partial<Pick<User, "password_hash" | "totp_secret" | "role">>) {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (keys.length === 0) return;
    await this.sql`update users set ${this.sql(patch, keys)} where id = ${id}`;
  }
  async createStudentWithConsent(student: User, consent: ParentalConsent, classroomId: string) {
    await this.sql.begin(async (tx) => {
      // Consent first; the FK to users is deferred to commit time so both land atomically.
      await tx`insert into parental_consents ${tx(consent as unknown as Record<string, unknown>)}`;
      await tx`insert into users ${tx(student as unknown as Record<string, unknown>)}`;
      await tx`insert into memberships (user_id, org_id, role) values (${student.id}, ${student.org_id}, 'student')`;
      await tx`insert into classroom_students (classroom_id, student_id, org_id) values (${classroomId}, ${student.id}, ${student.org_id})`;
    });
  }
  async insertRefresh(t: RefreshToken) {
    await this.sql`insert into refresh_tokens ${this.sql(t as unknown as Record<string, unknown>)}`;
  }
  async refreshByHash(hash: string) {
    const [r] = await this.sql`select * from refresh_tokens where token_hash = ${hash}`;
    return toRefresh(r);
  }
  async markRefreshUsed(id: string, at: string) {
    const rows = await this.sql`update refresh_tokens set used_at = ${at} where id = ${id} and used_at is null and revoked_at is null returning id`;
    return rows.length === 1;
  }
  async revokeFamily(familyId: string, at: string) {
    await this.sql`update refresh_tokens set revoked_at = ${at} where family_id = ${familyId} and revoked_at is null`;
  }
  async familyRevoked(familyId: string) {
    const [r] = await this.sql`select exists(select 1 from refresh_tokens where family_id = ${familyId} and revoked_at is not null) as x`;
    return Boolean(r?.x);
  }
  async insertReset(r: ResetTokenRow) {
    await this.sql`insert into password_reset_tokens ${this.sql(r as unknown as Record<string, unknown>)}`;
  }
  async resetByHash(hash: string) {
    const [r] = await this.sql`select * from password_reset_tokens where token_hash = ${hash}`;
    if (!r) return null;
    return { id: r.id, user_id: r.user_id, token_hash: r.token_hash, expires_at: ts(r.expires_at)!, used_at: ts(r.used_at) } as ResetTokenRow;
  }
  async markResetUsed(id: string, at: string) {
    const rows = await this.sql`update password_reset_tokens set used_at = ${at} where id = ${id} and used_at is null returning id`;
    return rows.length === 1;
  }
  async insertConsent(c: ParentalConsent) {
    await this.sql`insert into parental_consents ${this.sql(c as unknown as Record<string, unknown>)}`;
  }
  async insertEvent(e: AuthEvent) {
    await this.sql`insert into auth_events (id, user_id, org_id, kind, meta, ts) values (${e.id}, ${e.user_id}, ${e.org_id}, ${e.kind}, ${this.sql.json(e.meta as never)}, ${e.ts})`;
  }
  async setTotpCounter(userId: string, counter: number) {
    await this.sql`insert into totp_state (user_id, last_counter) values (${userId}, ${counter})
      on conflict (user_id) do update set last_counter = greatest(totp_state.last_counter, excluded.last_counter)`;
  }
  async getTotpCounter(userId: string) {
    const [r] = await this.sql`select last_counter from totp_state where user_id = ${userId}`;
    return r ? Number(r.last_counter) : -1;
  }
}
