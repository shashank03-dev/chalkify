// Request guard for the board, setup, demo pack and voice routes: same origin only, a per-IP rate limit and a body
// cap. In-memory, so per instance: it stops bursts; the daily limits per person (quota.ts) are what hold.

// 64 KB: a full board (8 drawings of 12 parts) with non-English words is ~25 KB; the route's schema bounds the rest.
export const GUARD = { limitPerMin: 60, maxBytes: 65_536 } as const;

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs = 60_000, private readonly now: () => number = Date.now) {}

  /** True when the request is allowed (and counts it). */
  take(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    return true;
  }
}

const json = (status: number, error: string) => Response.json({ error }, { status });

/** Returns an error response, or null when the request may proceed. */
export function guard(req: Request, limiter: RateLimiter): Response | null {
  const origin = req.headers.get("origin");
  if (req.headers.get("sec-fetch-site") === "cross-site" || (origin !== null && origin !== new URL(req.url).origin)) return json(403, "forbidden");
  if (Number(req.headers.get("content-length") ?? 0) > GUARD.maxBytes) return json(413, "too_large");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!limiter.take(ip)) return json(429, "rate_limited");
  return null;
}

/** Reads a JSON body with the size cap enforced on the actual bytes (content-length can lie or be absent). */
export async function readJson(req: Request): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  const text = await req.text().catch(() => null);
  if (text === null) return { ok: false, res: json(400, "bad_request") };
  if (new TextEncoder().encode(text).length > GUARD.maxBytes) return { ok: false, res: json(413, "too_large") };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, res: json(400, "bad_request") };
  }
}
