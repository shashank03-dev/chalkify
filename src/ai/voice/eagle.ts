// Picovoice Eagle speaker verification (prototype path). Loaded lazily so no SDK ships unless used.
// Needs NEXT_PUBLIC_PICOVOICE_ACCESS_KEY and the Eagle model file at /models/eagle_params.pv.
import type { ServiceStatus } from "@contracts/types";
import type { AsrSegment } from "../asr/provider";
import type { VoiceMatch, VoiceVerifier } from "./verifier";

// TODO(Chalkify): add @picovoice/eagle-web, ship eagle_params.pv, and wire EagleProfiler/Eagle here [src/ai/voice/eagle.ts]
export class EagleVerifier implements VoiceVerifier {
  readonly name = "eagle";
  private state: ServiceStatus = "down";

  constructor(private readonly accessKey: string | undefined) {
    this.state = accessKey ? "degraded" : "down";
  }

  status() {
    return this.state;
  }

  async enroll(_teacherId: string): Promise<string> {
    throw new Error(this.accessKey ? "eagle_not_installed" : "eagle_unavailable");
  }

  async score(_segment: AsrSegment, _pcm: Int16Array | null): Promise<VoiceMatch | null> {
    // Unavailable => null => the pipeline runs ghost-only (degradation matrix), never auto-commits.
    return null;
  }
}
