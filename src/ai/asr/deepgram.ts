// Deepgram Nova-3 streaming over WebSocket (server side in the orchestrator DO, key never in the browser).
import { selectKeyterms, type AsrOpenOptions, type AsrProvider } from "./provider";

export interface WsLike {
  readyState: number;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open" | "message" | "close" | "error", fn: (e: { data?: unknown }) => void): void;
}
export type WsFactory = (url: string, apiKey: string) => Promise<WsLike>;

interface DgResult {
  type?: string;
  is_final?: boolean;
  start?: number;
  duration?: number;
  channel?: { alternatives?: { transcript?: string; confidence?: number; languages?: string[] }[] };
}

export function deepgramUrl(keyterms: string[], endpointingMs: number, language = "en"): string {
  const p = new URLSearchParams({
    model: "nova-3",
    language,
    interim_results: "true",
    smart_format: "true",
    encoding: "linear16",
    sample_rate: "16000",
    channels: "1",
    endpointing: String(Math.round(endpointingMs)),
  });
  for (const k of selectKeyterms(keyterms)) p.append("keyterm", k);
  return `wss://api.deepgram.com/v1/listen?${p.toString()}`;
}

export function parseDeepgram(raw: string, offsetMs: number) {
  const msg = JSON.parse(raw) as DgResult;
  if (msg.type !== "Results") return null;
  const alt = msg.channel?.alternatives?.[0];
  const text = alt?.transcript?.trim() ?? "";
  if (!text) return null;
  const start = offsetMs + (msg.start ?? 0) * 1000;
  return {
    text,
    isFinal: !!msg.is_final,
    start,
    end: start + (msg.duration ?? 0) * 1000,
    confidence: alt?.confidence ?? 0,
    language: alt?.languages?.[0] ?? "en",
  };
}

export class DeepgramAsr implements AsrProvider {
  readonly name = "deepgram";
  private ws: WsLike | null = null;
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private closing = false;
  constructor(private readonly apiKey: string, private readonly wsFactory: WsFactory, private readonly lectureOffsetMs: () => number) {}

  get isOpen() {
    return this.ws !== null && this.ws.readyState === 1;
  }

  async open(o: AsrOpenOptions) {
    if (this.ws) return;
    try {
      const offset = this.lectureOffsetMs();
      const ws = await this.wsFactory(deepgramUrl(o.keyterms, o.endpointingMs), this.apiKey);
      this.ws = ws;
      ws.addEventListener("message", (e) => {
        if (typeof e.data !== "string") return;
        try {
          const seg = parseDeepgram(e.data, offset);
          if (seg) o.onSegment(seg);
        } catch {
          /* malformed frame: skip */
        }
      });
      ws.addEventListener("close", () => {
        const intentional = this.closing;
        this.closing = false;
        this.cleanup();
        // Idle or mute closes are deliberate (cost control); only an unexpected close is an outage.
        if (!intentional) o.onStatus("down");
      });
      ws.addEventListener("error", () => o.onStatus("degraded"));
      // Deepgram closes after ~10 s without audio; keep the socket alive between phrases.
      this.keepAlive = setInterval(() => this.isOpen && this.ws?.send(JSON.stringify({ type: "KeepAlive" })), 5000);
      o.onStatus("ok");
    } catch {
      this.cleanup();
      o.onStatus("down");
    }
  }

  send(frame: ArrayBuffer) {
    if (this.isOpen) this.ws!.send(frame);
  }

  close() {
    if (!this.ws) return;
    this.closing = true;
    if (this.isOpen) this.ws.send(JSON.stringify({ type: "CloseStream" }));
    this.ws?.close(1000, "idle");
    this.cleanup();
  }

  private cleanup() {
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = null;
    this.ws = null;
  }
}

/** Transcribe audio buffered during a network drop, after class (edge case 8). */
export async function transcribeBuffered(apiKey: string, wav: ArrayBuffer, keyterms: string[], fetchFn: typeof fetch = fetch): Promise<string> {
  const p = new URLSearchParams({ model: "nova-3", smart_format: "true", diarize: "true" });
  for (const k of selectKeyterms(keyterms)) p.append("keyterm", k);
  const res = await fetchFn(`https://api.deepgram.com/v1/listen?${p.toString()}`, {
    method: "POST",
    headers: { authorization: `Token ${apiKey}`, "content-type": "audio/wav" },
    body: wav,
  });
  if (!res.ok) throw new Error(`deepgram ${res.status}`);
  const json = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
  return json.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
}
