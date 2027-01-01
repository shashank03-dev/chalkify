// The browser side of recording: the mic audio through MediaRecorder, and which talk this tab
// is recording. Takes its browser APIs as arguments so it is testable without a browser.
import { pickAudioType, RECORD, type AudioStart } from "./recorder";

type MR = { isTypeSupported(t: string): boolean; new (s: MediaStream, o: { mimeType: string }): { state: string; ondataavailable: ((e: { data: Blob }) => void) | null; onstop: (() => void) | null; start(ms: number): void; stop(): void } };

/** How long stopping waits for MediaRecorder's last slice before giving up on it. */
export const LAST_SLICE_MS = 1000;

/** The audio of the mic stream, in RECORD.audioSliceMs slices; null when there is no stream, no MediaRecorder or no format. */
export function mediaAudio(stream: () => MediaStream | null, Recorder: MR | undefined = (globalThis as { MediaRecorder?: MR }).MediaRecorder): AudioStart {
  return (onData) => {
    const s = stream();
    const mime = Recorder && s ? pickAudioType((t) => Recorder.isTypeSupported(t)) : null;
    if (!Recorder || !s || !mime) return null;
    const r = new Recorder(s, { mimeType: mime });
    r.ondataavailable = (e) => { if (e.data.size) onData(e.data); };
    r.start(RECORD.audioSliceMs);
    // Resolves once the last slice has been handed over (its dataavailable comes before stop), or after LAST_SLICE_MS.
    const stop = () => new Promise<void>((done) => {
      if (r.state === "inactive") return done();
      const t = setTimeout(done, LAST_SLICE_MS);
      r.onstop = () => { clearTimeout(t); done(); };
      r.stop();
    });
    return { mime, stop };
  };
}

/** The talk this tab records: the setup's session id (?s=), else one made for this tab and kept through reloads. */
export function talkOf(search: string, store: { getItem(k: string): string | null; setItem(k: string, v: string): void }, make: () => string = () => crypto.randomUUID()): string {
  const s = new URLSearchParams(search).get("s");
  if (s) return s;
  const kept = store.getItem("chalkify:talk");
  if (kept) return kept;
  const id = `board-${make()}`;
  store.setItem("chalkify:talk", id);
  return id;
}

/** The live mic stream, shared by the capture (which opens it) and the audio recording (which reads it). */
export class StreamBox {
  private s: MediaStream | null = null;
  set(s: MediaStream | null) { this.s = s; }
  get(): MediaStream | null { return this.s; }
}
