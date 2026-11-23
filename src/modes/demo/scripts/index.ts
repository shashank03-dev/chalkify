import { BINARY_SEARCH } from "./binary-search";
import { NEWTONS_SECOND_LAW } from "./newtons-second-law";
import type { DemoScript } from "./types";

export type { DemoEvent, DemoScript } from "./types";
export const DEMO_SCRIPTS: DemoScript[] = [NEWTONS_SECOND_LAW, BINARY_SEARCH];
export const getDemoScript = (id: string) => DEMO_SCRIPTS.find((s) => s.id === id) ?? null;

// /demo plays through the real pipeline (R's DemoAsr). Bundle 0 is the default lecture; the two
// scripted lectures above are converted to the same line format and picked with ?script=<id>.
import type { DemoLine, DemoScript as AsrDemoScript } from "@/ai/asr/demo";
import { DEMO_BUNDLES as BASE_BUNDLES, type DemoBundle } from "@/ai/asr/demoScript";

export function toDemoBundle(s: DemoScript): DemoBundle {
  let prevEnd = 0;
  const lines: DemoLine[] = s.events.map(({ segment: g }) => {
    const line: DemoLine = {
      text: g.text,
      gapMs: Math.max(0, g.t_start - prevEnd),
      durationMs: Math.max(1, g.t_end - g.t_start),
      speakerId: g.speaker_id === "demo_teacher" ? undefined : "student", // anyone but the scripted teacher
      voice: g.voice_score,
      language: g.language,
      confidence: g.asr_confidence,
      overlap: g.overlap,
    };
    prevEnd = g.t_end;
    return line;
  });
  const script: AsrDemoScript = { id: s.id, title: s.title, lines };
  return { script, topicMap: s.topicMap };
}

export const DEMO_BUNDLES: DemoBundle[] = [...BASE_BUNDLES, ...DEMO_SCRIPTS.map(toDemoBundle)];
