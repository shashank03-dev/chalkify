// Session orchestrator: one Durable Object per lecture (spec 3). Receives the teacher's audio frames and
// fans them out to ASR, voice check, gate, planner and layout; AI writes go to the sync room as origin "ai".
import { DurableObject } from "cloudflare:workers";
import type { LectureCheckpoint, TopicMap } from "@contracts/types";
import { DeepgramAsr, type WsLike } from "../../src/ai/asr/deepgram";
import { GeminiProvider } from "../../src/ai/llm/gemini";
import { RulesLlmProvider } from "../../src/ai/llm/rules";
import { ServiceHealth } from "../../src/ai/health";
import { Outbox, type DataSink } from "../../src/ai/outbox";
import { PipelineBus, systemClock } from "../../src/ai/pipeline";
import { parseClientMsg, type ServerMsg } from "../../src/ai/protocol";
import { LectureSession } from "../../src/ai/session";
import { EagleVerifier } from "../../src/ai/voice/eagle";
import { GhostLayer } from "../../src/canvas/adapter";
import { verifyAccess } from "../../src/auth/server/jwt";
import { costOf } from "@/config/pricing";
import { CheckpointManager } from "./checkpoint";
import { SyncRoomCanvas, type SyncRoomRpc } from "./syncCanvas";
import type { SyncEnv, SyncRoom } from "../sync/index";

export interface OrchestratorEnv extends SyncEnv {
  ORCHESTRATOR: DurableObjectNamespace<LectureOrchestrator>;
  SYNC_ROOM: DurableObjectNamespace<SyncRoom>;
  DEEPGRAM_API_KEY: string;
  GEMINI_API_KEY: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

/** Supabase PostgREST insert with the service role (server side only). */
class SupabaseSink implements DataSink {
  constructor(private readonly url: string, private readonly key: string) {}
  async insert(table: string, row: Record<string, unknown>) {
    const res = await fetch(`${this.url}/rest/v1/${table}`, {
      method: "POST",
      headers: { apikey: this.key, authorization: `Bearer ${this.key}`, "content-type": "application/json", prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify(row),
    });
    if (!res.ok) throw new Error(`supabase ${res.status}`);
  }
}

async function deepgramSocket(url: string, key: string): Promise<WsLike> {
  const res = await fetch(url.replace(/^wss:/, "https:"), { headers: { Upgrade: "websocket", Authorization: `Token ${key}` } });
  const ws = res.webSocket;
  if (!ws) throw new Error(`deepgram upgrade ${res.status}`);
  ws.accept();
  return ws as unknown as WsLike;
}

interface Attach { userId: string; orgId: string; lectureId: string }

export class LectureOrchestrator extends DurableObject<OrchestratorEnv> {
  private live: { session: LectureSession; outbox: Outbox; orgId: string; lectureId: string } | null = null;
  private starting: Promise<void> | null = null;
  private asrStartedAt = 0;

  private broadcast(m: ServerMsg) {
    const s = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(s);
      } catch {
        /* socket closing */
      }
    }
  }

  private async loadTopicMap(lectureId: string, orgId: string): Promise<TopicMap | null> {
    const res = await fetch(`${this.env.SUPABASE_URL}/rest/v1/topic_maps?lecture_id=eq.${lectureId}&org_id=eq.${orgId}&select=nodes`, {
      headers: { apikey: this.env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${this.env.SUPABASE_SERVICE_ROLE_KEY}` },
    }).catch(() => null);
    if (!res?.ok) return null;
    const rows = (await res.json()) as { nodes: TopicMap["nodes"] }[];
    // TODO(Chalkify): store subject and grade on topic_maps instead of defaulting here [workers/orchestrator/index.ts]
    return rows[0] ? { lecture_id: lectureId, subject: "physics", grade: 9, nodes: rows[0].nodes } : null;
  }

  private async init(a: Attach) {
    const bus = new PipelineBus();
    bus.on((event) => this.broadcast({ type: "event", event }));
    const health = new ServiceHealth(bus);
    const map = (await this.loadTopicMap(a.lectureId, a.orgId)) ?? { lecture_id: a.lectureId, subject: "physics" as const, grade: 9, nodes: [] };
    const room = this.env.SYNC_ROOM.get(this.env.SYNC_ROOM.idFromName(`${a.orgId}:${a.lectureId}`)) as unknown as SyncRoomRpc & {
      shapes(): Promise<Parameters<SyncRoomCanvas["seed"]>[0]>;
    };
    const canvas = new SyncRoomCanvas(room);
    canvas.seed(await room.shapes().catch(() => []));
    canvas.onSyncStatus = (ok) => health.set("sync", ok ? "ok" : "degraded");
    const mgr = new CheckpointManager(this.ctx.storage);
    await mgr.load();
    const outbox = new Outbox(new SupabaseSink(this.env.SUPABASE_URL, this.env.SUPABASE_SERVICE_ROLE_KEY), health, systemClock);
    this.asrStartedAt = Date.now();
    const session = new LectureSession({
      lectureId: a.lectureId, orgId: a.orgId, topicMap: map, clock: systemClock, bus, health, outbox,
      asr: new DeepgramAsr(this.env.DEEPGRAM_API_KEY, deepgramSocket, () => Date.now() - this.asrStartedAt),
      llm: new GeminiProvider({ apiKey: this.env.GEMINI_API_KEY }), rules: new RulesLlmProvider(map),
      // TODO(Chalkify): server-side speaker verification (ECAPA/TitaNet) for the orchestrator; until then it runs ghost-only [workers/orchestrator/index.ts]
      verifier: new EagleVerifier(undefined),
      canvas, ghosts: new GhostLayer(), presenterId: a.userId, commitGuard: mgr.guard(),
      onCheckpoint: (cp: LectureCheckpoint) =>
        void mgr.save(cp).then((saved) => {
          if (saved) outbox.write("lecture_checkpoints", { org_id: a.orgId, lecture_id: a.lectureId, snapshot: cp, ai_action_id: cp.ai_action_id, ts: new Date(cp.ts).toISOString() }, `cp:${cp.ai_action_id}:${cp.board_version}`);
        }),
    });
    const restored = await mgr.restore();
    if (restored.status === "restored") session.restore(restored.checkpoint);
    this.broadcast({ type: "restored", status: restored.status });
    await session.start();
    this.live = { session, outbox, orgId: a.orgId, lectureId: a.lectureId };
    await this.ctx.storage.setAlarm(Date.now() + 60_000);
  }

  async alarm() {
    // One usage row per minute of open, unmuted ASR (A13 cost dashboard).
    const l = this.live;
    if (!l) return;
    if (l.session.health.listening() && !l.session.muted) {
      l.outbox.write("usage_events", { id: crypto.randomUUID(), org_id: l.orgId, lecture_id: l.lectureId, kind: "asr_minutes", units: 1, cost_usd: costOf("asr_minutes", 1), ts: new Date().toISOString() });
    }
    if (this.ctx.getWebSockets().length) await this.ctx.storage.setAlarm(Date.now() + 60_000);
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("upgrade") !== "websocket") return new Response("bad request", { status: 400 });
    const url = new URL(req.url);
    const a: Attach = { userId: url.searchParams.get("u")!, orgId: url.searchParams.get("o")!, lectureId: url.searchParams.get("l")! };
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment(a);
    this.starting ??= this.init(a).catch(() => {
      this.starting = null;
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    await this.starting;
    const s = this.live?.session;
    if (!s) return;
    if (typeof message !== "string") return s.onAudio(message, true); // the browser sends VAD speech frames only
    const m = parseClientMsg(message);
    if (!m) return;
    const a = ws.deserializeAttachment() as Attach;
    switch (m.type) {
      case "accept": s.accept(); break;
      case "dismiss": s.dismiss(); break;
      case "pick": s.pickAlternative(m.n); break;
      case "undo": s.undo(); break;
      case "mute": this.broadcast({ type: "muted", muted: s.toggleMute() }); break;
      case "draw": this.broadcast({ type: "draw_result", result: await s.drawWhatISaid(m.text, m.anyway) }); break;
      // Presenter token: only a teacher on this lecture may take it.
      case "presenter": if (m.user_id === a.userId) s.setPresenter(a.userId); break;
      case "online": s.setOnline(m.online); break;
      case "cursor": case "viewport": break;
    }
  }

  /** Last teacher socket gone (tab closed or crashed): stop ASR; reopening re-inits and restores (F6). */
  webSocketClose() {
    if (this.ctx.getWebSockets().length > 0) return;
    this.live?.session.stop();
    this.live = null;
    this.starting = null;
  }
}

const orchestratorWorker = {
  async fetch(req: Request, env: OrchestratorEnv): Promise<Response> {
    const url = new URL(req.url);
    const m = /^\/lecture\/([\w-]{1,64})$/.exec(url.pathname);
    if (!m) return new Response("not found", { status: 404 });
    const claims = await verifyAccess(url.searchParams.get("token") ?? "", JSON.parse(env.AUTH_JWKS));
    if (!claims || claims.role === "student") return new Response("unauthorized", { status: 401 });
    const fwd = new URL(req.url);
    fwd.search = new URLSearchParams({ u: claims.sub, o: claims.org_id, l: m[1]! }).toString();
    const stub = env.ORCHESTRATOR.get(env.ORCHESTRATOR.idFromName(`${claims.org_id}:${m[1]}`));
    return stub.fetch(new Request(fwd, req));
  },
};

export default orchestratorWorker;
