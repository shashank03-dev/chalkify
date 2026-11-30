// Shared end-to-end helpers: the fake Deepgram socket, the mocked API routes, and readers for the board.
import { expect, type Page } from "@playwright/test";

export type Step = Record<string, unknown>;
/** A plan as the route returns it; analyze's co-presenter fields (retakeOf, recalls, covers) ride along. */
export type Plan = { heard: string; plan: string; sure: number; steps: Step[]; [field: string]: unknown };
type Line = { id: string; title: string; kind?: string; parts?: { id: string }[]; takeOf?: string; take?: number; copyOf?: string; inView?: boolean };
export type Ctx = { board: Line[]; older?: Line[]; roadmap?: { id: string; title: string; state: string }[]; pack?: string; notes?: string; inlinePack?: unknown; fresh?: string };
export const plan = (sure: number, ...steps: Step[]): Plan => ({ heard: "", plan: "", sure, steps });
export const draw = (item: unknown, extra: Step = {}): Step => ({ do: "draw", item, ...extra });
export const heading = (text: string, sure = 0.95): Plan => plan(sure, draw({ kind: "note", style: "heading", text }));
export const blockItem = { kind: "component", component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 30 }, title: "Block on incline" };
export const block: Plan = plan(0.95, draw(blockItem));
export const pipeline = { kind: "diagram", title: "Pipeline", nodes: [{ id: "a", label: "App" }, { id: "b", label: "API" }], edges: [{ from: "a", to: "b" }] };

/** Fake Deepgram: opens when asked, and lets the test "say" finished sentences. */
export async function fakeDeepgram(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __dg: { say(t: string): void; hear(t: string): void; sockets: number; urls: string[] }; WebSocket: unknown };
    const sockets: { onmessage: ((e: { data: string }) => void) | null }[] = [];
    w.__dg = {
      sockets: 0,
      urls: [],
      say(text: string) {
        const ws = sockets.at(-1);
        ws?.onmessage?.({ data: JSON.stringify({ type: "Results", is_final: true, speech_final: true, channel: { alternatives: [{ transcript: text }] } }) });
      },
      /** Words still being spoken (an interim result). */
      hear(text: string) {
        sockets.at(-1)?.onmessage?.({ data: JSON.stringify({ type: "Results", is_final: false, speech_final: false, channel: { alternatives: [{ transcript: text }] } }) });
      },
    };
    class FakeWs {
      readyState = 0;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        w.__dg.urls.push(url);
        sockets.push(this);
        w.__dg.sockets++;
        setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 10);
      }
      send() {}
      close() { this.readyState = 3; }
    }
    // Only Deepgram is faked; Next's own dev socket keeps the real WebSocket.
    const Real = window.WebSocket;
    w.WebSocket = function (url: string, protocols?: string | string[]) {
      return String(url).startsWith("wss://api.deepgram.com") ? new FakeWs(String(url)) : new Real(url, protocols);
    };
  });
}

/** The board's warm-up call when the mic starts (answered, never a spoken line). */
export const warm = (r: import("@playwright/test").Route) => !!(r.request().postDataJSON() as { warm?: boolean } | null)?.warm;

/** Answers /api/board/decide with plans, in order; a function answer sees the board the session sent. */
export async function mockRoutes(page: Page, answers: (Plan | ((ctx: Ctx) => Plan))[]) {
  await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
  await page.route("**/api/board/decide", (r) => {
    // The board's warm-up when the mic starts is answered but never takes a test's answer.
    if (warm(r)) return r.fulfill({ json: { plan: plan(0), ms: 5 } });
    const a = answers.shift() ?? plan(0);
    return r.fulfill({ json: { plan: typeof a === "function" ? a(r.request().postDataJSON() as Ctx) : a, ms: 5 } });
  });
}

export const say = (page: Page, text: string) => page.evaluate((x) => (window as unknown as { __dg: { say(t: string): void } }).__dg.say(x), text);

export type Box = { x: number; y: number; w: number; h: number };
/** Page boxes of the AI drawings, in board order. */
export const boxes = (page: Page) =>
  page.evaluate(() => {
    type S = { id: string; type: string; meta: Record<string, unknown>; props: Record<string, unknown> };
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[]; getShapePageBounds(s: S): Box } }).__chalkEditor;
    return ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").sort((a, b) => Number(a.meta.order_at ?? a.meta.appear_at) - Number(b.meta.order_at ?? b.meta.appear_at)).map((s) => {
      const b = ed.getShapePageBounds(s);
      return { id: s.id, title: String(s.meta.title), x: b.x, y: b.y, w: b.w, h: b.h, svg: String(s.props.svg ?? ""), text: String(s.props.text ?? "") };
    });
  });
export const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
export const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;


export const aiShapes = (page: Page) =>
  page.evaluate(() => {
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; meta: Record<string, unknown> }[] } }).__chalkEditor;
    return ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").sort((a, b) => Number(a.meta.appear_at) - Number(b.meta.appear_at)).map((s) => s.type);
  });

export async function startListening(page: Page) {
  await page.goto("/board");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "off");
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
}

