// Argon2id password hashing (spec 5). WASM build, so it runs in Node, Next route handlers and Workers.
import { argon2id, argon2Verify } from "hash-wasm";

// OWASP 2025 minimum for Argon2id is m=19 MiB, t=2, p=1. We use m=19 MiB, t=2, p=1, 32-byte tag.
export const ARGON2_PARAMS = { memorySize: 19_456, iterations: 2, parallelism: 1, hashLength: 32 } as const;

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length === 0) throw new Error("empty_password");
  return argon2id({ password, salt: randomBytes(16), ...ARGON2_PARAMS, outputType: "encoded" });
}

export async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  if (!encoded || !encoded.startsWith("$argon2id$")) return false;
  try {
    return await argon2Verify({ password, hash: encoded });
  } catch {
    return false;
  }
}

/** Hash used to equalise timing when the account doesn't exist. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword("chalk-timing-equaliser");
  return dummy;
}

export function passwordPolicy(pw: string): string | null {
  if (pw.length < 10) return "password_too_short";
  if (pw.length > 256) return "password_too_long";
  return null;
}
