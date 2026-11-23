import { describe, expect, it } from "vitest";
import { decodeProtectedHeader, SignJWT, generateKeyPair } from "jose";
import { ARGON2_PARAMS, hashPassword, passwordPolicy, verifyPassword } from "@/auth/server/password";
import { ACCESS_TTL_S, KeyRing, verifyAccess } from "@/auth/server/jwt";
import { checkCsrf, parseCookies, refreshCookie, csrfCookie } from "@/auth/server/cookies";
import { LIMITS } from "@/auth/server/rateLimit";
import { RESET_TTL_MS } from "@/auth/server/service";
import { base32Decode, base32Encode, newTotpSecret, otpauthUrl, totpAt, verifyTotp } from "@/auth/server/totp";
import { sha256 } from "@/auth/server/crypto";
import { ORG_A, ORG_B, ORIGIN, makeAuth, post, refreshCookieFrom } from "./helpers";

describe("Argon2id password hashing", () => {
  it("uses argon2id with memory-hard params and a per-user salt", async () => {
    const a = await hashPassword("same password");
    const b = await hashPassword("same password");
    expect(a.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(ARGON2_PARAMS.memorySize).toBeGreaterThanOrEqual(19_456);
    expect(a).not.toBe(b); // different salts
    expect(await verifyPassword("same password", a)).toBe(true);
    expect(await verifyPassword("wrong", a)).toBe(false);
  });
  it("rejects non-argon2id and missing hashes, and empty passwords", async () => {
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "$2b$10$abcdefghijklmnopqrstuv")).toBe(false);
    expect(await verifyPassword("x", "$argon2id$garbage")).toBe(false);
    await expect(hashPassword("")).rejects.toThrow();
    expect(passwordPolicy("short")).toBe("password_too_short");
    expect(passwordPolicy("x".repeat(300))).toBe("password_too_long");
    expect(passwordPolicy("long enough pass")).toBeNull();
  });
  it("never returns the hash from login", async () => {
    const h = await makeAuth();
    await h.call("csrf");
    const res = await h.call("login", post({ email: "rao@school.test", password: "correct horse battery" }));
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain("argon2");
    expect(body).not.toContain("password_hash");
  });
});

describe("access JWT", () => {
  it("is EdDSA, 15 minutes, with a kid that the JWKS serves", async () => {
    const h = await makeAuth();
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip");
    const header = decodeProtectedHeader(s.accessToken);
    expect(header.alg).toBe("EdDSA");
    expect(header.kid).toBe("k1");
    const claims = await verifyAccess(s.accessToken, h.ring.jwks(), Math.floor(h.nowRef.t / 1000));
    expect(claims).toMatchObject({ sub: h.teacher.id, org_id: ORG_A, role: "teacher" });
    expect(claims!.exp - claims!.iat).toBe(ACCESS_TTL_S);
    expect(JSON.stringify(h.ring.jwks())).not.toContain('"d"'); // no private key material
  });
  it("rejects expired, forged and unknown-kid tokens", async () => {
    const h = await makeAuth();
    const now = Math.floor(h.nowRef.t / 1000);
    const token = await h.ring.sign({ sub: h.teacher.id, org_id: ORG_A, role: "teacher" }, now);
    expect(await verifyAccess(token, h.ring.jwks(), now + ACCESS_TTL_S + 1)).toBeNull();
    const { privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    const forged = await new SignJWT({ org_id: ORG_B, role: "org_admin" }).setProtectedHeader({ alg: "EdDSA", kid: "k1" }).setSubject(h.teacher.id)
      .setIssuer("chalk-auth").setAudience("authenticated").setIssuedAt(now).setExpirationTime(now + 60).sign(privateKey);
    expect(await verifyAccess(forged, h.ring.jwks(), now)).toBeNull();
    const parts = token.split(".");
    const tampered = `${parts[0]}.${btoa(JSON.stringify({ sub: h.teacher.id, org_id: ORG_B, role: "org_admin", exp: now + 60 })).replace(/=+$/, "")}.${parts[2]}`;
    expect(await verifyAccess(tampered, h.ring.jwks(), now)).toBeNull();
    expect(await verifyAccess("not.a.jwt", h.ring.jwks(), now)).toBeNull();
  });
  it("key rotation: the old kid still verifies while the new key signs", async () => {
    const a = await KeyRing.generate("old");
    const b = await KeyRing.generate("new");
    const ring = await KeyRing.fromPrivateJwks([b.privateJwk, a.privateJwk]);
    expect(ring.currentKid).toBe("new");
    const oldToken = await a.ring.sign({ sub: "u", org_id: ORG_A, role: "student" });
    expect(await verifyAccess(oldToken, ring.jwks())).not.toBeNull();
    expect(ring.jwks().keys.map((k) => k.kid)).toEqual(["new", "old"]);
  });
  it("rejects tokens with a bad role claim", async () => {
    const { privateJwk, ring } = await KeyRing.generate("k");
    void privateJwk;
    const bad = await ring.sign({ sub: "u", org_id: ORG_A, role: "superuser" as never });
    expect(await verifyAccess(bad, ring.jwks())).toBeNull();
  });
});

describe("rotating refresh tokens with reuse detection", () => {
  it("rotates on every refresh and stores only a hash", async () => {
    const h = await makeAuth();
    const s1 = await h.service.login("rao@school.test", "correct horse battery", "ip");
    const row = [...h.repo.refresh.values()][0]!;
    expect(row.token_hash).toBe(await sha256(s1.refreshToken));
    expect(JSON.stringify([...h.repo.refresh.values()])).not.toContain(s1.refreshToken);
    const s2 = await h.service.refresh(s1.refreshToken);
    expect(s2.refreshToken).not.toBe(s1.refreshToken);
    const rows = [...h.repo.refresh.values()];
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.family_id)).size).toBe(1);
  });
  it("reusing a rotated token revokes the whole family", async () => {
    const h = await makeAuth();
    const s1 = await h.service.login("rao@school.test", "correct horse battery", "ip");
    const s2 = await h.service.refresh(s1.refreshToken);
    await expect(h.service.refresh(s1.refreshToken)).rejects.toMatchObject({ code: "refresh_reused" });
    await expect(h.service.refresh(s2.refreshToken)).rejects.toMatchObject({ code: "refresh_reused" });
    expect([...h.repo.refresh.values()].every((r) => r.revoked_at)).toBe(true);
    expect(h.repo.events.some((e) => e.kind === "refresh_reuse_detected")).toBe(true);
  });
  it("concurrent use of one token: the family is revoked and no new token survives", async () => {
    const h = await makeAuth();
    const s1 = await h.service.login("rao@school.test", "correct horse battery", "ip");
    const results = await Promise.allSettled([h.service.refresh(s1.refreshToken), h.service.refresh(s1.refreshToken)]);
    expect(results.filter((r) => r.status === "rejected").length).toBeGreaterThanOrEqual(1);
    expect([...h.repo.refresh.values()].every((r) => r.revoked_at)).toBe(true);
  });
  it("expired, unknown and missing tokens fail", async () => {
    const h = await makeAuth();
    const s1 = await h.service.login("rao@school.test", "correct horse battery", "ip");
    await expect(h.service.refresh(undefined)).rejects.toMatchObject({ code: "no_refresh" });
    await expect(h.service.refresh("nope")).rejects.toMatchObject({ code: "invalid_refresh" });
    h.nowRef.t += 31 * 24 * 3600_000;
    await expect(h.service.refresh(s1.refreshToken)).rejects.toMatchObject({ code: "refresh_expired" });
  });
  it("logout revokes the family", async () => {
    const h = await makeAuth();
    const s1 = await h.service.login("rao@school.test", "correct horse battery", "ip");
    await h.service.logout(s1.refreshToken);
    await h.service.logout(undefined);
    await h.service.logout("unknown");
    await expect(h.service.refresh(s1.refreshToken)).rejects.toMatchObject({ code: "refresh_reused" });
  });
});

describe("cookies and CSRF", () => {
  it("refresh cookie is HttpOnly, Secure, SameSite=Strict, host-only", async () => {
    const c = refreshCookie("abc");
    expect(c).toMatch(/^__Host-chalk_rt=abc;/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) expect(c).toContain(flag);
    expect(c).not.toContain("Domain=");
    const csrf = csrfCookie("t");
    expect(csrf).not.toContain("HttpOnly");
    expect(csrf).toContain("SameSite=Strict");
  });
  it("login over HTTP sets the refresh cookie and returns the access token in the body only", async () => {
    const h = await makeAuth();
    const res = await h.call("login", post({ email: "rao@school.test", password: "correct horse battery" }));
    const rt = refreshCookieFrom(res);
    expect(rt).toBeTruthy();
    const body = (await res.json()) as { accessToken: string; refreshToken?: string };
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeUndefined();
    expect(res.headers.get("cache-control")).toBe("no-store");
    const refreshed = await h.call("refresh", post({}, { cookie: `__Host-chalk_rt=${rt}` }));
    expect(refreshed.status).toBe(200);
    expect(refreshCookieFrom(refreshed)).not.toBe(rt);
    const reused = await h.call("refresh", post({}, { cookie: `__Host-chalk_rt=${rt}` }));
    expect(reused.status).toBe(401);
    expect(reused.headers.getSetCookie().join()).toContain("Max-Age=0");
  });
  it("state-changing requests without a matching CSRF token or origin are rejected", async () => {
    const h = await makeAuth();
    const noHeader = post({ email: "rao@school.test", password: "correct horse battery" });
    delete (noHeader.headers as Record<string, string>)["x-csrf-token"];
    expect((await h.call("login", noHeader)).status).toBe(403);
    const mismatch = post({ email: "rao@school.test", password: "x" });
    (mismatch.headers as Record<string, string>)["x-csrf-token"] = "other";
    expect((await h.call("login", mismatch)).status).toBe(403);
    expect((await h.call("login", post({}, { origin: "https://evil.test" }))).status).toBe(403);
    expect(checkCsrf(new Request(ORIGIN, { method: "POST" }), [ORIGIN])).toBe(false);
  });
  it("GET /csrf issues a token once and reuses an existing cookie", async () => {
    const h = await makeAuth();
    const r1 = await h.call("csrf");
    expect(r1.headers.getSetCookie()[0]).toContain("__Host-chalk_csrf=");
    const r2 = await h.call("csrf", { headers: { cookie: "__Host-chalk_csrf=existing" } });
    expect(((await r2.json()) as { csrf: string }).csrf).toBe("existing");
    expect(r2.headers.getSetCookie()).toHaveLength(0);
  });
  it("parses cookies defensively", () => {
    expect(parseCookies("a=1; b=%E0%A4%A; c")).toEqual({ a: "1" });
    expect(parseCookies(null)).toEqual({});
  });
  it("there is no self-registration route", async () => {
    const h = await makeAuth();
    expect((await h.call("register", post({ displayName: "kid" }))).status).toBe(401);
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip");
    expect((await h.call("register", post({ displayName: "kid" }, { bearer: s.accessToken }))).status).toBe(404);
    expect((await h.call("anything", { method: "GET" })).status).toBe(404);
  });
  it("malformed bodies are 400, not 500", async () => {
    const h = await makeAuth();
    expect((await h.call("login", post({ email: "not-an-email" }))).status).toBe(400);
  });
});

describe("login rate limit and lockout", () => {
  it("locks an account after 5 failures, even with the right password", async () => {
    const h = await makeAuth();
    for (let i = 0; i < LIMITS.failuresBeforeLock; i++) {
      await expect(h.service.login("rao@school.test", "wrong password", `ip${i}`)).rejects.toMatchObject({ code: "invalid_credentials" });
    }
    await expect(h.service.login("rao@school.test", "correct horse battery", "ipX")).rejects.toMatchObject({ code: "locked", status: 423 });
    h.nowRef.t += LIMITS.lockMs + 1;
    await expect(h.service.login("rao@school.test", "correct horse battery", "ipX")).resolves.toBeTruthy();
  });
  it("limits login attempts per IP", async () => {
    const h = await makeAuth();
    const tries = [];
    for (let i = 0; i < LIMITS.loginPerIpPerMin + 1; i++) tries.push(h.service.login(`nobody${i}@x.test`, "pw", "9.9.9.9").catch((e) => e.code));
    const codes = await Promise.all(tries);
    expect(codes.at(-1)).toBe("rate_limited");
    const res = await h.call("login", post({ email: "rao@school.test", password: "correct horse battery" }, { ip: "9.9.9.9" }));
    expect(res.status).toBe(429);
  });
  it("unknown accounts fail the same way as wrong passwords", async () => {
    const h = await makeAuth();
    await expect(h.service.login("ghost@x.test", "pw", "ip")).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
  });
  it("students cannot use the staff login", async () => {
    const h = await makeAuth();
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip");
    const claims = (await verifyAccess(s.accessToken, h.ring.jwks(), Math.floor(h.nowRef.t / 1000)))!;
    await h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "Asha", pin: "123456", isMinor: true, consent: { guardianContact: "parent@x.test", method: "signed form", scope: "class" } });
    const asha = [...h.repo.users.values()].find((u) => u.display_name === "Asha")!;
    h.repo.users.set(asha.id, { ...asha, email: "asha@x.test" });
    await expect(h.service.login("asha@x.test", "123456", "ip")).rejects.toMatchObject({ code: "invalid_credentials" });
  });
});

describe("students: consent before creation, join-code login", () => {
  async function staff() {
    const h = await makeAuth();
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip");
    const claims = (await verifyAccess(s.accessToken, h.ring.jwks(), Math.floor(h.nowRef.t / 1000)))!;
    return { h, claims };
  }
  it("a minor cannot be created without verifiable parental consent", async () => {
    const { h, claims } = await staff();
    await expect(h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "Ravi", pin: "123456", isMinor: true })).rejects.toMatchObject({ code: "consent_required" });
    await expect(h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "Ravi", pin: "123456", isMinor: true, consent: { guardianContact: " ", method: "form", scope: "class" } })).rejects.toMatchObject({ code: "consent_required" });
    expect([...h.repo.users.values()].some((u) => u.display_name === "Ravi")).toBe(false);
    expect(h.repo.consents).toHaveLength(0);
  });
  it("with consent: consent row + student row, audit events, no email stored", async () => {
    const { h, claims } = await staff();
    const u = await h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "Ravi", pin: "123456", isMinor: true, consent: { guardianContact: "+91 90000 00000", method: "OTP to guardian", scope: "class participation, replay" } });
    expect(u.role).toBe("student");
    expect(h.repo.consents[0]).toMatchObject({ student_id: u.id, method: "OTP to guardian", recorded_by: claims.sub });
    expect(h.repo.users.get(u.id)!.email).toBeNull();
    expect(h.repo.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["consent_recorded", "student_created"]));
    await expect(h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "ravi", pin: "654321", isMinor: true, consent: { guardianContact: "x", method: "y", scope: "z" } })).rejects.toMatchObject({ code: "name_taken" });
  });
  it("students cannot create students; teachers cannot create in another org's class", async () => {
    const { h, claims } = await staff();
    await expect(h.service.createStudent({ ...claims, role: "student" }, { joinCode: "PHYS9A", displayName: "X", pin: "123456", isMinor: false })).rejects.toMatchObject({ code: "forbidden" });
    await expect(h.service.createStudent(claims, { joinCode: "OTHER1", displayName: "X", pin: "123456", isMinor: false })).rejects.toMatchObject({ code: "unknown_class" });
    await expect(h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "X", pin: "12", isMinor: false })).rejects.toMatchObject({ code: "pin_must_be_6_digits" });
    await expect(h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: " ", pin: "123456", isMinor: false })).rejects.toMatchObject({ code: "bad_name" });
  });
  it("student logs in with join code + name + PIN; join endpoint is rate limited", async () => {
    const { h, claims } = await staff();
    await h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "Ravi", pin: "123456", isMinor: true, consent: { guardianContact: "g", method: "m", scope: "s" } });
    const s = await h.service.loginStudent("phys9a", "ravi", "123456", "5.5.5.5");
    expect(s.user.role).toBe("student");
    await expect(h.service.loginStudent("PHYS9A", "Ravi", "000000", "5.5.5.5")).rejects.toMatchObject({ code: "invalid_credentials" });
    await expect(h.service.loginStudent("NOPE00", "Ravi", "123456", "5.5.5.5")).rejects.toMatchObject({ code: "invalid_credentials" });
    for (let i = 0; i < LIMITS.joinPerIpPerMin; i++) await h.service.loginStudent("PHYS9A", "Ravi", "123456", "6.6.6.6").catch(() => undefined);
    await expect(h.service.loginStudent("PHYS9A", "Ravi", "123456", "6.6.6.6")).rejects.toMatchObject({ code: "rate_limited" });
  });
  it("student PIN guessing locks that student", async () => {
    const { h, claims } = await staff();
    await h.service.createStudent(claims, { joinCode: "PHYS9A", displayName: "Ravi", pin: "123456", isMinor: false });
    for (let i = 0; i < LIMITS.failuresBeforeLock; i++) await h.service.loginStudent("PHYS9A", "Ravi", "000000", `ip${i}`).catch(() => undefined);
    await expect(h.service.loginStudent("PHYS9A", "Ravi", "123456", "ipz")).rejects.toMatchObject({ code: "locked" });
  });
  it("HTTP: creating a student needs a valid bearer token", async () => {
    const { h } = await staff();
    const body = { joinCode: "PHYS9A", displayName: "Mia", pin: "123456", isMinor: true, consent: { guardianContact: "g", method: "m", scope: "s" } };
    expect((await h.call("students", post(body))).status).toBe(401);
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip2");
    expect((await h.call("students", post(body, { bearer: s.accessToken }))).status).toBe(201);
    expect((await h.call("students", post({ ...body, displayName: "Zed", consent: undefined }, { bearer: s.accessToken }))).status).toBe(422);
    const st = await h.call("login/student", post({ joinCode: "PHYS9A", displayName: "Mia", pin: "123456" }));
    expect(st.status).toBe(200);
  });
});

describe("password reset", () => {
  it("single-use token that expires in 30 minutes; same response for unknown emails", async () => {
    const h = await makeAuth();
    await h.service.requestReset("nobody@x.test", "ip");
    expect(h.email.sent).toHaveLength(0);
    await h.service.requestReset("rao@school.test", "ip");
    expect(h.email.sent).toHaveLength(1);
    const token = decodeURIComponent(/reset=([^\s]+)/.exec(h.email.sent[0]!.text)![1]!);
    await expect(h.service.confirmReset(token, "short", "ip")).rejects.toMatchObject({ code: "password_too_short" });
    await h.service.confirmReset(token, "a brand new password", "ip");
    await expect(h.service.confirmReset(token, "another new password", "ip")).rejects.toMatchObject({ code: "invalid_reset" });
    await expect(h.service.login("rao@school.test", "a brand new password", "ip")).resolves.toBeTruthy();

    await h.service.requestReset("rao@school.test", "ip");
    const t2 = decodeURIComponent(/reset=([^\s]+)/.exec(h.email.sent[1]!.text)![1]!);
    h.nowRef.t += RESET_TTL_MS + 1;
    await expect(h.service.confirmReset(t2, "late new password", "ip")).rejects.toMatchObject({ code: "invalid_reset" });
  });
  it("reset requests are rate limited per IP", async () => {
    const h = await makeAuth();
    for (let i = 0; i < LIMITS.resetPerIpPerHour; i++) await h.service.requestReset("rao@school.test", "7.7.7.7");
    await expect(h.service.requestReset("rao@school.test", "7.7.7.7")).rejects.toMatchObject({ code: "rate_limited" });
    const res = await h.call("reset/request", post({ email: "rao@school.test" }, { ip: "7.7.7.7" }));
    expect(res.status).toBe(429);
    expect((await h.call("reset/confirm", post({ token: "x".repeat(20), password: "whatever long" }, { ip: "8.8.8.8" }))).status).toBe(400);
  });
});

describe("TOTP 2FA (optional for teachers/admins)", () => {
  it("RFC 6238 test vector and base32 round trip", async () => {
    // RFC 6238 SHA-1 secret "12345678901234567890", T=59 -> 94287082 (8 digits); 6-digit = 287082
    const secret = base32Encode(new TextEncoder().encode("12345678901234567890"));
    expect(await totpAt(secret, 1)).toBe("287082");
    expect(base32Decode(base32Encode(new Uint8Array([1, 2, 3])))).toEqual(new Uint8Array([1, 2, 3]));
    expect(() => base32Decode("!!")).toThrow();
    expect(otpauthUrl("ABC", "a@b", "Brand")).toContain("secret=ABC");
  });
  it("setup + enable, then login needs the code; codes cannot be replayed", async () => {
    const h = await makeAuth();
    const actor = { sub: h.teacher.id, role: "teacher" as const };
    const { secret } = await h.service.totpSetup(actor);
    await expect(h.service.totpEnable(actor, secret, "000000")).rejects.toMatchObject({ code: "invalid_totp" });
    await h.service.totpEnable(actor, secret, await totpAt(secret, Math.floor(h.nowRef.t / 30_000)));
    await expect(h.service.login("rao@school.test", "correct horse battery", "ip")).rejects.toMatchObject({ code: "totp_required" });
    h.nowRef.t += 30_000;
    const code = await totpAt(secret, Math.floor(h.nowRef.t / 30_000));
    await expect(h.service.login("rao@school.test", "correct horse battery", "ip", code)).resolves.toBeTruthy();
    await expect(h.service.login("rao@school.test", "correct horse battery", "ip", code)).rejects.toMatchObject({ code: "invalid_totp" });
    expect(await verifyTotp(newTotpSecret(), "abc")).toBeNull();
    await expect(h.service.totpSetup({ sub: h.teacher.id, role: "student" })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("audit log and roles", () => {
  it("logs login, refresh, failures and role changes", async () => {
    const h = await makeAuth();
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip");
    await h.service.refresh(s.refreshToken);
    await h.service.login("rao@school.test", "bad", "ip").catch(() => undefined);
    const other = { ...h.teacher, id: crypto.randomUUID(), email: "t2@x.test" };
    h.repo.users.set(other.id, other);
    await expect(h.service.changeRole({ sub: h.teacher.id, org_id: ORG_A, role: "teacher" }, other.id, "org_admin")).rejects.toMatchObject({ code: "forbidden" });
    await h.service.changeRole({ sub: "admin", org_id: ORG_A, role: "org_admin" }, other.id, "org_admin");
    await expect(h.service.changeRole({ sub: "admin", org_id: ORG_B, role: "org_admin" }, other.id, "teacher")).rejects.toMatchObject({ code: "not_found" });
    expect(h.repo.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["login", "refresh", "login_failed", "role_changed"]));
    expect(JSON.stringify(h.repo.events)).not.toContain("correct horse battery");
  });
  it("an audit-log write failure does not block login", async () => {
    const h = await makeAuth();
    h.repo.insertEvent = async () => {
      throw new Error("db");
    };
    await expect(h.service.login("rao@school.test", "correct horse battery", "ip")).resolves.toBeTruthy();
  });
});

describe("HTTP routes for staff actions", () => {
  it("role change and TOTP setup/enable over HTTP require a bearer token", async () => {
    const h = await makeAuth();
    const s = await h.service.login("rao@school.test", "correct horse battery", "ip");
    expect((await h.call("totp/setup", post({}, { bearer: s.accessToken }))).status).toBe(200);
    expect((await h.call("totp/enable", post({ secret: "A".repeat(32), code: "000000" }, { bearer: s.accessToken }))).status).toBe(400);
    expect((await h.call("role", post({ userId: h.teacher.id, role: "org_admin" }, { bearer: s.accessToken }))).status).toBe(403);
    expect((await h.call("role", post({ userId: "not-a-uuid", role: "org_admin" }, { bearer: s.accessToken }))).status).toBe(400);
    expect((await h.call("logout", post({}, { cookie: "__Host-chalk_rt=whatever" }))).status).toBe(200);
    expect((await h.call("jwks", { method: "GET" })).status).toBe(200);
    const bad = await h.call("login", { method: "POST", headers: { origin: ORIGIN, "x-csrf-token": "t", cookie: "__Host-chalk_csrf=t", "content-type": "application/json" }, body: "{not json" });
    expect(bad.status).toBe(400);
  });
});
