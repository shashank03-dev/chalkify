// Access JWTs: EdDSA (Ed25519), 15 min, kid header, JWKS for verifiers (Postgres RLS reads the claims).
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, importJWK, jwtVerify, type JWK, type CryptoKey as JoseKey } from "jose";
import type { JwtClaims, Role } from "@contracts/types";

export const ACCESS_TTL_S = 15 * 60;
export const ISSUER = "chalk-auth";
export const AUDIENCE = "authenticated"; // matches the Postgres role used by RLS

interface KeyEntry { kid: string; privateKey: JoseKey | CryptoKey; publicJwk: JWK }

export class KeyRing {
  private constructor(private readonly keys: KeyEntry[]) {
    if (keys.length === 0) throw new Error("no_signing_keys");
  }

  /** First key signs; the rest stay in JWKS so tokens signed before a rotation still verify. */
  static async fromPrivateJwks(jwks: (JWK & { kid: string })[]): Promise<KeyRing> {
    const entries: KeyEntry[] = [];
    for (const j of jwks) {
      const privateKey = (await importJWK({ ...j, alg: "EdDSA" }, "EdDSA")) as JoseKey;
      const { d: _d, ...pub } = j;
      entries.push({ kid: j.kid, privateKey, publicJwk: { ...pub, alg: "EdDSA", use: "sig", kid: j.kid } });
    }
    return new KeyRing(entries);
  }

  static async generate(kid = `k_${Date.now().toString(36)}`): Promise<{ ring: KeyRing; privateJwk: JWK & { kid: string } }> {
    const { privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
    const privateJwk = { ...(await exportJWK(privateKey)), kid };
    return { ring: await KeyRing.fromPrivateJwks([privateJwk]), privateJwk };
  }

  get currentKid() {
    return this.keys[0]!.kid;
  }

  jwks(): { keys: JWK[] } {
    return { keys: this.keys.map((k) => k.publicJwk) };
  }

  async sign(c: { sub: string; org_id: string; role: Role }, nowS = Math.floor(Date.now() / 1000)): Promise<string> {
    const k = this.keys[0]!;
    return new SignJWT({ org_id: c.org_id, role: c.role })
      .setProtectedHeader({ alg: "EdDSA", kid: k.kid, typ: "JWT" })
      .setSubject(c.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(nowS)
      .setExpirationTime(nowS + ACCESS_TTL_S)
      .sign(k.privateKey);
  }
}

/** Verify against a JWKS. Forged, expired, wrong-issuer or unknown-kid tokens return null. */
export async function verifyAccess(token: string, jwks: { keys: JWK[] }, nowS?: number): Promise<JwtClaims | null> {
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["EdDSA"],
      currentDate: nowS !== undefined ? new Date(nowS * 1000) : undefined,
    });
    const role = payload.role;
    if (typeof payload.sub !== "string" || typeof payload.org_id !== "string") return null;
    if (role !== "org_admin" && role !== "teacher" && role !== "student") return null;
    return { sub: payload.sub, org_id: payload.org_id, role, exp: payload.exp!, iat: payload.iat! };
  } catch {
    return null;
  }
}
