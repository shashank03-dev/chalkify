// Board sync room: one Durable Object per lecture running tldraw sync (spec 3, A5, A13).
// SQLite persistence in DO storage, WebSocket Hibernation for idle student sockets, students read-only,
// and an RPC the orchestrator uses to write AI shapes tagged origin "ai". Ghosts never come here.
import { DurableObject } from "cloudflare:workers";
import { DurableObjectSqliteSyncWrapper, SQLiteSyncStorage, TLSocketRoom, type SessionStateSnapshot } from "@tldraw/sync-core";
import { createTLSchema, defaultShapeSchemas, type TLRecord } from "@tldraw/tlschema";
import { CHALK_SHAPE_SCHEMAS } from "../../src/canvas/shapes/schema";
import type { AiWrite } from "./types";
import { verifyAccess } from "../../src/auth/server/jwt";
import { aiShapeRecord, arrowProps, richText, shapeLabel, toShapeId } from "../../src/canvas/records";

export type { AiWrite } from "./types";

export interface SyncEnv {
  SYNC_ROOM: DurableObjectNamespace<SyncRoom>;
  AUTH_JWKS: string; // public JWKS JSON from workers/auth (GET /api/auth/jwks)
}

interface Attachment { sessionId: string; readonly: boolean; snapshot: SessionStateSnapshot | null }


export class SyncRoom extends DurableObject<SyncEnv> {
  private room: TLSocketRoom<TLRecord, void>;

  constructor(ctx: DurableObjectState, env: SyncEnv) {
    super(ctx, env);
    const storage = new SQLiteSyncStorage<TLRecord>({ sql: new DurableObjectSqliteSyncWrapper(ctx.storage) });
    this.room = new TLSocketRoom<TLRecord, void>({
      schema: createTLSchema({ shapes: { ...defaultShapeSchemas, ...CHALK_SHAPE_SCHEMAS } }),
      storage,
      onSessionSnapshot: (sessionId, snapshot) => {
        for (const ws of this.ctx.getWebSockets(sessionId)) {
          const a = ws.deserializeAttachment() as Attachment;
          ws.serializeAttachment({ ...a, snapshot });
        }
      },
    });
    // Woken from hibernation: resume sessions whose sockets survived.
    for (const ws of ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.snapshot) this.room.handleSocketResume({ sessionId: a.sessionId, snapshot: a.snapshot, socket: ws });
    }
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const sessionId = url.searchParams.get("sessionId");
    if (!sessionId || req.headers.get("upgrade") !== "websocket") return new Response("bad request", { status: 400 });
    const readonly = url.searchParams.get("readonly") === "1";
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [sessionId]);
    server.serializeAttachment({ sessionId, readonly, snapshot: null } satisfies Attachment);
    this.room.handleSocketConnect({ sessionId, socket: server, isReadonly: readonly });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const a = ws.deserializeAttachment() as Attachment;
    this.room.handleSocketMessage(a.sessionId, message, ws);
  }

  webSocketClose(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Attachment;
    this.room.handleSocketClose(a.sessionId, ws);
  }

  webSocketError(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Attachment;
    this.room.handleSocketError(a.sessionId, ws);
  }

  /** RPC from the orchestrator. Never overwrites a shape a human has taken over (A5). */
  async applyAi(writes: AiWrite[]): Promise<{ applied: string[]; skipped: string[] }> {
    const applied: string[] = [];
    const skipped: string[] = [];
    await this.room.updateStore((store) => {
      for (const w of writes) {
        const id = toShapeId(w.id);
        const existing = store.get(id) as (TLRecord & { meta: Record<string, unknown>; props: Record<string, unknown> }) | null;
        if (w.kind === "create") {
          store.put(aiShapeRecord(w.id, w.rect, w.label, w.meta, w.spec, `a${Date.now().toString(36)}`) as unknown as TLRecord);
          applied.push(w.id);
        } else if (w.kind === "connect") {
          store.put({
            id, typeName: "shape", type: "arrow", x: w.from.x + w.from.w / 2, y: w.from.y + w.from.h / 2, rotation: 0,
            index: `a${Date.now().toString(36)}z`, parentId: "page:page", isLocked: false, opacity: 1, meta: w.meta, props: arrowProps(w.from, w.to, w.label),
          } as unknown as TLRecord);
          applied.push(w.id);
        } else if (!existing || existing.meta.origin !== "ai" || existing.meta.ai_controlled !== true) {
          skipped.push(w.id);
        } else if (w.kind === "update") {
          const meta: Record<string, unknown> = { ...existing.meta, ...w.patch };
          for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k];
          const terms = Array.isArray(meta.add_terms) ? (meta.add_terms as string[]) : [];
          const props = existing.props.richText ? { ...existing.props, richText: richText(shapeLabel(String(meta.title ?? ""), terms)) } : existing.props;
          store.put({ ...existing, meta, props } as TLRecord);
          applied.push(w.id);
        } else {
          store.delete(id);
          applied.push(w.id);
        }
      }
    });
    return { applied, skipped };
  }

  /** Shapes on the board (orchestrator rebuilds AI context from these after a crash, F6). */
  async shapes(): Promise<{ id: string; meta: Record<string, unknown>; x: number; y: number; w: number; h: number }[]> {
    const snap = this.room.getCurrentSnapshot();
    return snap.documents
      .map((d) => d.state as unknown as { typeName: string; id: string; meta: Record<string, unknown>; x: number; y: number; props: { w?: number; h?: number } })
      .filter((r) => r.typeName === "shape")
      .map((r) => ({ id: r.id.replace(/^shape:/, ""), meta: r.meta, x: r.x, y: r.y, w: r.props.w ?? 100, h: r.props.h ?? 100 }));
  }
}

const syncWorker = {
  async fetch(req: Request, env: SyncEnv): Promise<Response> {
    const url = new URL(req.url);
    const m = /^\/room\/([\w-]{1,64})$/.exec(url.pathname);
    if (!m) return new Response("not found", { status: 404 });
    const claims = await verifyAccess(url.searchParams.get("token") ?? "", JSON.parse(env.AUTH_JWKS));
    if (!claims) return new Response("unauthorized", { status: 401 });
    // Rooms are keyed by org, so another org's token can never reach this board (it gets its own empty room).
    // TODO(Chalkify): reject lecture ids that do not exist in claims.org_id (lectures table) so stray empty rooms are not created [workers/sync/index.ts]
    const fwd = new URL(req.url);
    fwd.searchParams.delete("token");
    fwd.searchParams.set("readonly", claims.role === "student" ? "1" : "0");
    if (!fwd.searchParams.get("sessionId")) fwd.searchParams.set("sessionId", crypto.randomUUID());
    const stub = env.SYNC_ROOM.get(env.SYNC_ROOM.idFromName(`${claims.org_id}:${m[1]}`));
    return stub.fetch(new Request(fwd, req));
  },
};

export default syncWorker;
