// Framework-agnostic HTTP layer for the auth service (Fetch API Request/Response).
// Mounted at /api/auth/* by the Next route handler and by workers/auth.
import { z } from "zod";
import type { JwtClaims } from "@contracts/types";
import { verifyAccess } from "./jwt";
import {
  CSRF_COOKIE, checkCsrf, clearRefreshCookie, csrfCookie, newCsrfToken, parseCookies, refreshCookie, REFRESH_COOKIE,
} from "./cookies";
import { AuthError, AuthService, type Session } from "./service";
import type { KeyRing } from "./jwt";

export interface HttpDeps {
  service: AuthService;
  keys: KeyRing;
  allowedOrigins: string[];
  /** Trusted client IP (CF-Connecting-IP / x-forwarded-for from the platform). */
  ip: (req: Request) => string;
  now?: () => number;
}

const LoginBody = z.object({ email: z.string().email().max(320), password: z.string().min(1).max(256), totp: z.string().max(10).optional() });
const StudentBody = z.object({ joinCode: z.string().min(4).max(16), displayName: z.string().min(1).max(60), pin: z.string().max(12) });
const ResetReq = z.object({ email: z.string().email().max(320) });
const ResetConfirm = z.object({ token: z.string().min(10).max(200), password: z.string().max(256) });
const CreateStudent = z.object({
  joinCode: z.string().min(4).max(16),
  displayName: z.string().min(1).max(60),
  pin: z.string().max(12),
  isMinor: z.boolean(),
  consent: z.object({ guardianContact: z.string().max(200), method: z.string().max(60), scope: z.string().max(200) }).optional(),
});
const RoleBody = z.object({ userId: z.string().uuid(), role: z.enum(["org_admin", "teacher"]) });
const TotpEnable = z.object({ secret: z.string().min(16).max(64), code: z.string().max(10) });

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function json(body: unknown, status = 200, cookies: string[] = []): Response {
  const h = new Headers(JSON_HEADERS);
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers: h });
}

function sessionResponse(s: Session): Response {
  // The access token goes to page memory only; the refresh token only to the HttpOnly cookie.
  return json({ accessToken: s.accessToken, user: s.user }, 200, [refreshCookie(s.refreshToken)]);
}

async function bearer(req: Request, keys: KeyRing, now?: () => number): Promise<JwtClaims | null> {
  const h = req.headers.get("authorization");
  if (!h?.startsWith("Bearer ")) return null;
  return verifyAccess(h.slice(7), keys.jwks(), now ? Math.floor(now() / 1000) : undefined);
}

export async function handleAuth(req: Request, path: string, d: HttpDeps): Promise<Response> {
  const method = req.method.toUpperCase();
  try {
    if (method === "GET" && path === "jwks") return json(d.keys.jwks(), 200);
    if (method === "GET" && path === "csrf") {
      const existing = parseCookies(req.headers.get("cookie"))[CSRF_COOKIE];
      const token = existing ?? newCsrfToken();
      return json({ csrf: token }, 200, existing ? [] : [csrfCookie(token)]);
    }
    if (method !== "POST") return json({ error: "not_found" }, 404);
    if (!checkCsrf(req, d.allowedOrigins)) return json({ error: "csrf" }, 403);

    const body = await req.json().catch(() => ({}));
    const ip = d.ip(req);
    const rt = parseCookies(req.headers.get("cookie"))[REFRESH_COOKIE];

    switch (path) {
      case "login": {
        const b = LoginBody.parse(body);
        return sessionResponse(await d.service.login(b.email, b.password, ip, b.totp));
      }
      case "login/student": {
        const b = StudentBody.parse(body);
        return sessionResponse(await d.service.loginStudent(b.joinCode, b.displayName, b.pin, ip));
      }
      case "refresh":
        try {
          return sessionResponse(await d.service.refresh(rt));
        } catch (e) {
          if (e instanceof AuthError) return json({ error: e.code }, e.status, [clearRefreshCookie()]);
          throw e;
        }
      case "logout":
        await d.service.logout(rt);
        return json({ ok: true }, 200, [clearRefreshCookie()]);
      case "reset/request":
        await d.service.requestReset(ResetReq.parse(body).email, ip);
        return json({ ok: true });
      case "reset/confirm": {
        const b = ResetConfirm.parse(body);
        await d.service.confirmReset(b.token, b.password, ip);
        return json({ ok: true });
      }
    }

    const claims = await bearer(req, d.keys, d.now);
    if (!claims) return json({ error: "unauthorized" }, 401);
    switch (path) {
      case "students":
        return json({ user: await d.service.createStudent(claims, CreateStudent.parse(body)) }, 201);
      case "role": {
        const b = RoleBody.parse(body);
        await d.service.changeRole(claims, b.userId, b.role);
        return json({ ok: true });
      }
      case "totp/setup":
        return json(await d.service.totpSetup(claims));
      case "totp/enable": {
        const b = TotpEnable.parse(body);
        await d.service.totpEnable(claims, b.secret, b.code);
        return json({ ok: true });
      }
    }
    // There is deliberately no "register" route: students never self-register.
    return json({ error: "not_found" }, 404);
  } catch (e) {
    if (e instanceof AuthError) return json({ error: e.code }, e.status);
    if (e instanceof z.ZodError) return json({ error: "bad_request" }, 400);
    return json({ error: "server_error" }, 500);
  }
}
