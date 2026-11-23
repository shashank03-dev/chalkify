// F4 pre-class dry run (spec 4.15 F4). Runs the real pipeline end to end against a scratch room,
// never the live lecture board, never broadcast. Every check is pass, fail or unknown.
import type { Rect, SafeFrame, ServiceName, TopicMap } from "@contracts/types";
import { findFreeSpace } from "../../layout/freeSpace";
import { registry } from "../../library/registry";

export type CheckStatus = "pass" | "fail" | "unknown";
export type CheckId = "mic" | "voice" | "asr" | "latency" | "layout" | "sync" | "session" | "cache";

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  /** i18n key for the one-line fix (fail) or degradation note (unknown). */
  fixKey: string | null;
  /** Degradation-matrix mode that will apply when a check could not run (section 8, injected). */
  degradeMode: string | null;
  detail: Record<string, number | string | boolean>;
}

export const PREFLIGHT_LIMITS = {
  micSnrDb: 20,
  keytermHitRatio: 0.6,
  gateMs: 300,
  plannerFirstActionMs: 900,
  checkTimeoutMs: 8000,
  freeSpaceProbe: { w: 480, h: 240 },
} as const;

/** Everything the dry run touches. The sync dep must point at the preflight room, see preflightRoomId. */
export interface PreflightDeps {
  lectureId: string;
  voiceThreshold: number;
  measureMicSnrDb(): Promise<number>;
  scoreVoice10s(): Promise<number>;
  asrRoundTrip(keyterms: string[]): Promise<{ ok: boolean; heardKeyterms: string[] }>;
  measureLatency(): Promise<{ gateMs: number; plannerFirstActionMs: number }>;
  safeFrame(): Promise<SafeFrame>;
  /** Connects to `roomId` and a test student viewer; resolves true when the viewer received a test op. */
  syncRoundTrip(roomId: string): Promise<boolean>;
  /** Refresh token (or session) expiry, epoch ms. */
  sessionExpiresAt(): Promise<number>;
  classEndsAt: number;
  topicMap: TopicMap | null;
  /** Degradation-matrix mode name for a service that is down (owned by section 8 / R). */
  degradeModeFor(service: ServiceName): string;
}

export const preflightRoomId = (lectureId: string) => `${lectureId}:preflight`;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

type Runner = { id: CheckId; service: ServiceName | null; run: (d: PreflightDeps) => Promise<Omit<CheckResult, "id" | "degradeMode">> };

const pass = (detail: CheckResult["detail"] = {}) => ({ status: "pass" as const, fixKey: null, detail });
const fail = (fixKey: string, detail: CheckResult["detail"] = {}) => ({ status: "fail" as const, fixKey, detail });

export const CHECKS: Runner[] = [
  { id: "mic", service: null, run: async (d) => { const snr = await d.measureMicSnrDb(); return snr >= PREFLIGHT_LIMITS.micSnrDb ? pass({ snr }) : fail("preflight.fix.mic", { snr }); } },
  { id: "voice", service: "voice", run: async (d) => { const s = await d.scoreVoice10s(); return s >= d.voiceThreshold ? pass({ score: s }) : fail("preflight.fix.voice", { score: s }); } },
  {
    id: "asr", service: "asr", run: async (d) => {
      const terms = [...new Set((d.topicMap?.nodes ?? []).flatMap((n) => n.keyterms))].slice(0, 10);
      const r = await d.asrRoundTrip(terms);
      if (!r.ok) return fail("preflight.fix.asr");
      const heard = new Set(r.heardKeyterms.map((t) => t.toLowerCase()));
      const ratio = terms.length ? terms.filter((t) => heard.has(t.toLowerCase())).length / terms.length : 1;
      return ratio >= PREFLIGHT_LIMITS.keytermHitRatio ? pass({ ratio }) : fail("preflight.fix.keyterms", { ratio });
    },
  },
  {
    id: "latency", service: "llm", run: async (d) => {
      const l = await d.measureLatency();
      return l.gateMs <= PREFLIGHT_LIMITS.gateMs && l.plannerFirstActionMs <= PREFLIGHT_LIMITS.plannerFirstActionMs ? pass(l) : fail("preflight.fix.latency", l);
    },
  },
  {
    id: "layout", service: null, run: async (d) => {
      const frame = await d.safeFrame();
      // Probe on an empty scratch layout: the live board is never read or written.
      const spot = findFreeSpace([] as Rect[], { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }, PREFLIGHT_LIMITS.freeSpaceProbe, frame);
      return spot ? pass({ minFontPx: frame.minFontPx }) : fail("preflight.fix.layout");
    },
  },
  { id: "sync", service: "sync", run: async (d) => ((await d.syncRoundTrip(preflightRoomId(d.lectureId))) ? pass() : fail("preflight.fix.sync")) },
  {
    id: "session", service: "supabase", run: async (d) => {
      const exp = await d.sessionExpiresAt();
      const minutesLeftAfterClass = Math.round((exp - d.classEndsAt) / 60000);
      return exp >= d.classEndsAt ? pass({ minutesLeftAfterClass }) : fail("preflight.fix.session", { expiresBeforeClassEnds: true, minutesLeftAfterClass });
    },
  },
  {
    id: "cache", service: null, run: async (d) => {
      const refs = (d.topicMap?.nodes ?? []).map((n) => n.candidate).filter((c): c is NonNullable<typeof c> => !!c);
      const missing = refs.filter((r) => !registry.get(r.component, r.version)).length;
      return missing === 0 ? pass({ cached: refs.length }) : fail("preflight.fix.cache", { missing });
    },
  },
];

/** Runs checks in order. A check that throws or times out is "unknown" with the degradation mode that will apply. */
export async function runPreflight(d: PreflightDeps, onProgress?: (r: CheckResult) => void, timeoutMs: number = PREFLIGHT_LIMITS.checkTimeoutMs): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const c of CHECKS) {
    let r: CheckResult;
    try {
      r = { id: c.id, degradeMode: null, ...(await withTimeout(c.run(d), timeoutMs)) };
    } catch {
      r = { id: c.id, status: "unknown", fixKey: "preflight.unknown", degradeMode: c.service ? d.degradeModeFor(c.service) : null, detail: {} };
    }
    out.push(r);
    onProgress?.(r);
  }
  return out;
}

export type PreflightColor = "green" | "amber" | "red";

export function summarize(results: CheckResult[]): { color: PreflightColor; warnOnGoLive: boolean } {
  const color: PreflightColor = results.some((r) => r.status === "fail") ? "red" : results.some((r) => r.status === "unknown") ? "amber" : "green";
  // Skippable: Go Live is never blocked, a red result only shows a warning.
  return { color, warnOnGoLive: color === "red" };
}
