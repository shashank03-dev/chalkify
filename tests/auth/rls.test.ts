// RLS against a real Postgres (pgvector/pgvector:pg16 in Docker; `pnpm db:test:up`).
// Postgres does not verify JWT signatures; PostgREST does. So:
//  - forged/expired tokens are tested at the verify layer (verifyAccess -> null -> no claims are set),
//  - then the DB is tested with the claims a verified token yields (cross-org denied), with no claims,
//    and with expired claims set directly (defence in depth in app.claims()).
// Set RLS_TESTS=skip only on machines without Docker.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPair, SignJWT } from "jose";
import { KeyRing, verifyAccess } from "@/auth/server/jwt";
import type { JwtClaims } from "@contracts/types";
import { PostgresAuthRepo } from "@/auth/server/postgresRepo";

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/postgres";
const DB = "chalk_rls_test";
const MIGRATIONS = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const TA = "00000000-0000-4000-8000-0000000000a1"; // teacher org A
const SA = "00000000-0000-4000-8000-0000000000a2"; // student org A
const TB = "00000000-0000-4000-8000-0000000000b1"; // teacher org B
const CA = "00000000-0000-4000-8000-0000000000ca";
const CB = "00000000-0000-4000-8000-0000000000cb";
const LA = "00000000-0000-4000-8000-0000000000aa";
const LB = "00000000-0000-4000-8000-0000000000bb";

let admin: postgres.Sql;
let sql: postgres.Sql;

async function asClaims<T>(claims: Partial<JwtClaims> | null, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${claims ? JSON.stringify(claims) : ""}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  })) as T;
}

const nowS = () => Math.floor(Date.now() / 1000);
const claimsFor = (sub: string, org_id: string, role: JwtClaims["role"]): JwtClaims => ({ sub, org_id, role, iat: nowS(), exp: nowS() + 900 });

describe.skipIf(process.env.RLS_TESTS === "skip")("RLS (real Postgres)", () => {
  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 1, onnotice: () => undefined });
    await admin.unsafe(`drop database if exists ${DB} with (force)`);
    await admin.unsafe(`create database ${DB}`);
    const url = new URL(ADMIN_URL);
    url.pathname = `/${DB}`;
    sql = postgres(url.toString(), { max: 2, onnotice: () => undefined });
    for (const f of readdirSync(MIGRATIONS).sort()) await sql.unsafe(readFileSync(MIGRATIONS + f, "utf8"));
    await sql.unsafe(`
      insert into orgs (id, name) values ('${A}', 'School A'), ('${B}', 'School B');
      insert into users (id, org_id, role, display_name, password_hash, email, is_minor) values
        ('${TA}', '${A}', 'teacher', 'Teacher A', '$argon2id$secret', 'ta@a.test', false),
        ('${SA}', '${A}', 'student', 'Student A', '$argon2id$pin', null, true),
        ('${TB}', '${B}', 'teacher', 'Teacher B', '$argon2id$secret', 'tb@b.test', false);
      insert into classrooms (id, org_id, name, join_code) values ('${CA}', '${A}', '9A', 'JOINA1'), ('${CB}', '${B}', '9B', 'JOINB1');
      insert into lectures (id, org_id, classroom_id, teacher_ids) values ('${LA}', '${A}', '${CA}', '{${TA}}'), ('${LB}', '${B}', '${CB}', '{${TB}}');
      insert into ai_actions (id, org_id, lecture_id, action, confidence) values (gen_random_uuid(), '${A}', '${LA}', 'draw', 0.9), (gen_random_uuid(), '${B}', '${LB}', 'draw', 0.9);
      insert into refresh_tokens (id, user_id, family_id, token_hash, expires_at) values (gen_random_uuid(), '${TA}', gen_random_uuid(), 'h', now() + interval '1 day');
    `);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
    await admin?.unsafe(`drop database if exists ${DB} with (force)`);
    await admin?.end();
  });

  it("tests run as a role that cannot bypass RLS", async () => {
    const [r] = await asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select current_user as u, (select rolbypassrls or rolsuper from pg_roles where rolname = current_user) as bypass`);
    expect(r).toMatchObject({ u: "authenticated", bypass: false });
  });

  it("a teacher sees only their own org", async () => {
    const rows = await asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select id from lectures`);
    expect(rows.map((r) => r.id)).toEqual([LA]);
    const acts = await asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select org_id from ai_actions`);
    expect(acts.every((r) => r.org_id === A)).toBe(true);
    const orgs = await asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select id from orgs`);
    expect(orgs.map((r) => r.id)).toEqual([A]);
  });

  it("cross-org writes are denied", async () => {
    await expect(
      asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`insert into lectures (org_id, classroom_id) values (${B}, ${CB})`),
    ).rejects.toThrow(/row-level security/);
    const updated = await asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`update lectures set status = 'ended' where id = ${LB} returning id`);
    expect(updated).toHaveLength(0);
  });

  it("a forged JWT never yields claims, so the DB sees an anonymous request and returns nothing", async () => {
    const { ring } = await KeyRing.generate("real");
    const { privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    const forged = await new SignJWT({ org_id: B, role: "org_admin" }).setProtectedHeader({ alg: "EdDSA", kid: "real" }).setSubject(TA)
      .setIssuer("chalk-auth").setAudience("authenticated").setIssuedAt().setExpirationTime("15m").sign(privateKey);
    const claims = await verifyAccess(forged, ring.jwks());
    expect(claims).toBeNull();
    expect(await asClaims(claims, (tx) => tx`select id from lectures`)).toHaveLength(0);
  });

  it("an expired JWT is rejected by verify, and expired claims see nothing in the DB", async () => {
    const { ring } = await KeyRing.generate("k");
    const token = await ring.sign({ sub: TB, org_id: B, role: "teacher" }, nowS() - 3600);
    expect(await verifyAccess(token, ring.jwks())).toBeNull();
    const expired = { ...claimsFor(TB, B, "teacher"), exp: nowS() - 1 };
    expect(await asClaims(expired, (tx) => tx`select id from lectures`)).toHaveLength(0);
  });

  it("a real token's verified claims work end to end", async () => {
    const { ring } = await KeyRing.generate("k");
    const claims = await verifyAccess(await ring.sign({ sub: TB, org_id: B, role: "teacher" }), ring.jwks());
    const rows = await asClaims(claims, (tx) => tx`select id from lectures`);
    expect(rows.map((r) => r.id)).toEqual([LB]);
  });

  it("no claims: nothing visible", async () => {
    expect(await asClaims(null, (tx) => tx`select id from lectures`)).toHaveLength(0);
    expect(await asClaims(null, (tx) => tx`select id from users`)).toHaveLength(0);
  });

  it("password hashes, TOTP secrets and emails are not readable through the API role", async () => {
    await expect(asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select password_hash from users`)).rejects.toThrow(/permission denied/);
    await expect(asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select totp_secret from users`)).rejects.toThrow(/permission denied/);
    await expect(asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select email from users`)).rejects.toThrow(/permission denied/);
    const names = await asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select display_name from users order by display_name`);
    expect(names.map((r) => r.display_name)).toEqual(["Student A", "Teacher A"]);
  });

  it("refresh tokens are never reachable from the API role", async () => {
    await expect(asClaims(claimsFor(TA, A, "teacher"), (tx) => tx`select * from refresh_tokens`)).rejects.toThrow(/permission denied/);
  });

  it("students see only themselves and no staff-only tables", async () => {
    const me = await asClaims(claimsFor(SA, A, "student"), (tx) => tx`select id from users`);
    expect(me.map((r) => r.id)).toEqual([SA]);
    expect(await asClaims(claimsFor(SA, A, "student"), (tx) => tx`select id from ai_actions`)).toHaveLength(0);
    await expect(asClaims(claimsFor(SA, A, "student"), (tx) => tx`insert into lectures (org_id, classroom_id) values (${A}, ${CA})`)).rejects.toThrow(/row-level security/);
    expect((await asClaims(claimsFor(SA, A, "student"), (tx) => tx`select id from lectures`)).map((r) => r.id)).toEqual([LA]);
  });

  it("the Postgres auth repo creates a student and consent atomically, and rotates refresh tokens", async () => {
    const repo = new PostgresAuthRepo(sql);
    const sid = crypto.randomUUID();
    const now = new Date().toISOString();
    await repo.createStudentWithConsent(
      { id: sid, org_id: A, role: "student", display_name: "Kiran", password_hash: "$argon2id$x", email: null, is_minor: true, totp_secret: null, created_at: now },
      { id: crypto.randomUUID(), student_id: sid, guardian_contact: "g", method: "form", scope: "class", recorded_by: TA, ts: now },
      CA,
    );
    expect((await repo.studentByJoin(CA, "kiran"))?.id).toBe(sid);
    expect((await repo.classroomByJoinCode("joina1"))?.id).toBe(CA);
    // Consent is mandatory at the DB level too.
    await expect(sql`insert into parental_consents (student_id, guardian_contact, method, scope, recorded_by) values (${sid}, '', 'x', 'y', ${TA})`).rejects.toThrow();
    const fam = crypto.randomUUID();
    const id = crypto.randomUUID();
    await repo.insertRefresh({ id, user_id: TA, family_id: fam, token_hash: "hash-1", expires_at: new Date(Date.now() + 1e6).toISOString(), revoked_at: null, used_at: null });
    expect(await repo.markRefreshUsed(id, now)).toBe(true);
    expect(await repo.markRefreshUsed(id, now)).toBe(false);
    await repo.revokeFamily(fam, now);
    expect(await repo.familyRevoked(fam)).toBe(true);
    expect((await repo.refreshByHash("hash-1"))?.revoked_at).toBeTruthy();
    await repo.setTotpCounter(TA, 5);
    await repo.setTotpCounter(TA, 3);
    expect(await repo.getTotpCounter(TA)).toBe(5);
    await repo.insertEvent({ id: crypto.randomUUID(), user_id: TA, org_id: A, kind: "login", meta: { a: 1 }, ts: now });
    await repo.updateUser(TA, { password_hash: "$argon2id$new" });
    expect((await repo.userByEmail("TA@a.test"))?.password_hash).toBe("$argon2id$new");
    await repo.insertReset({ id: crypto.randomUUID(), user_id: TA, token_hash: "r1", expires_at: new Date(Date.now() + 1e6).toISOString(), used_at: null });
    const r = await repo.resetByHash("r1");
    expect(await repo.markResetUsed(r!.id, now)).toBe(true);
    expect(await repo.markResetUsed(r!.id, now)).toBe(false);
  });
});
