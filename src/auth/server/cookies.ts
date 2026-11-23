// Refresh-token and CSRF cookies (spec 5). Refresh token: HttpOnly, Secure, SameSite=Strict, never localStorage.
import { randomToken, timingSafeEqual } from "./crypto";

export const REFRESH_COOKIE = "__Host-chalk_rt";
export const CSRF_COOKIE = "__Host-chalk_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const REFRESH_TTL_S = 30 * 24 * 3600;

export function serializeCookie(name: string, value: string, o: { maxAge: number; httpOnly: boolean }): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", `Max-Age=${o.maxAge}`, "Secure", "SameSite=Strict"];
  if (o.httpOnly) parts.push("HttpOnly");
  return parts.join("; ");
}

export const refreshCookie = (token: string) => serializeCookie(REFRESH_COOKIE, token, { maxAge: REFRESH_TTL_S, httpOnly: true });
export const clearRefreshCookie = () => serializeCookie(REFRESH_COOKIE, "", { maxAge: 0, httpOnly: true });
/** Double-submit CSRF token: readable by the page (not HttpOnly) and echoed in the x-csrf-token header. */
export const csrfCookie = (token: string) => serializeCookie(CSRF_COOKIE, token, { maxAge: REFRESH_TTL_S, httpOnly: false });
export const newCsrfToken = () => randomToken(24);

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* malformed cookie value: ignore */
    }
  }
  return out;
}

/** State-changing requests need a same-origin Origin and a matching double-submit token. */
export function checkCsrf(req: Request, allowedOrigins: string[]): boolean {
  const origin = req.headers.get("origin");
  if (!origin || !allowedOrigins.includes(origin)) return false;
  const cookie = parseCookies(req.headers.get("cookie"))[CSRF_COOKIE];
  const header = req.headers.get(CSRF_HEADER);
  return !!cookie && !!header && timingSafeEqual(cookie, header);
}
