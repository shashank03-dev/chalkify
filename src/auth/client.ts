// Browser auth client (spec 5). Access token in memory only; refresh token only in the HttpOnly cookie.
// Silent background refresh; if it fails mid-class the class keeps running and the teacher is asked to
// sign in again only on a pause or after class.
import type { JwtClaims, Role } from "@contracts/types";

export interface ClientUser { id: string; org_id: string; role: Role; display_name: string; is_minor: boolean; totp_enabled: boolean }
export type LecturePhase = "idle" | "live" | "paused" | "ended";

export interface AuthState {
  user: ClientUser | null;
  accessToken: string | null;
  needsReauth: boolean;
}

export class AuthHttpError extends Error {
  constructor(public readonly code: string, public readonly status: number) {
    super(code);
  }
}

const REFRESH_EARLY_S = 60;

export function decodeClaims(token: string): JwtClaims | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(json) as JwtClaims;
  } catch {
    return null;
  }
}

export class AuthClient {
  private state: AuthState = { user: null, accessToken: null, needsReauth: false };
  private csrf: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<(s: AuthState) => void>();
  private inflight: Promise<boolean> | null = null;

  constructor(
    private readonly base = "/api/auth",
    private readonly f: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
  ) {}

  get(): AuthState {
    return this.state;
  }

  subscribe(fn: (s: AuthState) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(p: Partial<AuthState>) {
    this.state = { ...this.state, ...p };
    for (const l of this.listeners) l(this.state);
  }

  private async csrfToken(): Promise<string> {
    if (this.csrf) return this.csrf;
    const res = await this.f(`${this.base}/csrf`, { credentials: "same-origin" });
    const body = (await res.json()) as { csrf: string };
    this.csrf = body.csrf;
    return this.csrf;
  }

  private async post(path: string, body: unknown, auth = false): Promise<Response> {
    const headers: Record<string, string> = { "content-type": "application/json", "x-csrf-token": await this.csrfToken() };
    if (auth && this.state.accessToken) headers.authorization = `Bearer ${this.state.accessToken}`;
    return this.f(`${this.base}/${path}`, { method: "POST", credentials: "same-origin", headers, body: JSON.stringify(body) });
  }

  private async session(res: Response) {
    const body = (await res.json().catch(() => ({}))) as { accessToken?: string; user?: ClientUser; error?: string };
    if (!res.ok || !body.accessToken || !body.user) throw new AuthHttpError(body.error ?? "unknown", res.status);
    this.set({ accessToken: body.accessToken, user: body.user, needsReauth: false });
    this.schedule(body.accessToken);
    return body.user;
  }

  private schedule(token: string) {
    if (this.timer) clearTimeout(this.timer);
    const claims = decodeClaims(token);
    if (!claims) return;
    const ms = Math.max(5_000, (claims.exp - REFRESH_EARLY_S) * 1000 - this.now());
    this.timer = setTimeout(() => void this.refresh(), ms);
  }

  login(email: string, password: string, totp?: string) {
    return this.post("login", { email, password, ...(totp ? { totp } : {}) }).then((r) => this.session(r));
  }

  loginStudent(joinCode: string, displayName: string, pin: string) {
    return this.post("login/student", { joinCode, displayName, pin }).then((r) => this.session(r));
  }

  /** Never throws. On failure keeps the current user so a live class is not interrupted. */
  refresh(): Promise<boolean> {
    this.inflight ??= (async () => {
      try {
        await this.session(await this.post("refresh", {}));
        return true;
      } catch {
        if (this.state.user) this.set({ needsReauth: true });
        return false;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** Restores a session from the refresh cookie on page load. */
  async restore(): Promise<ClientUser | null> {
    const ok = await this.refresh();
    return ok ? this.state.user : null;
  }

  /** Ask for sign-in again only when the teacher is not mid-lecture. */
  shouldPromptReauth(phase: LecturePhase): boolean {
    return this.state.needsReauth && phase !== "live";
  }

  async logout() {
    if (this.timer) clearTimeout(this.timer);
    await this.post("logout", {}).catch(() => undefined);
    this.set({ user: null, accessToken: null, needsReauth: false });
  }

  requestReset(email: string) {
    return this.post("reset/request", { email }).then(async (r) => {
      if (!r.ok) throw new AuthHttpError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "unknown", r.status);
    });
  }

  confirmReset(token: string, password: string) {
    return this.post("reset/confirm", { token, password }).then(async (r) => {
      if (!r.ok) throw new AuthHttpError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "unknown", r.status);
    });
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
  }
}

let shared: AuthClient | null = null;
export function authClient(): AuthClient {
  shared ??= new AuthClient();
  return shared;
}
