"use client";
// Class start screen (A3): lapel mic check. Voice enrollment needs a verifier; without one the class runs ghost-only.
import { useEffect, useRef, useState } from "react";
import { micLevel } from "@/ai/voice/verifier";
import { en } from "@/i18n/en";

export function MicCheck({ onDone }: { onDone: () => void }) {
  const [level, setLevel] = useState(0);
  const [verdict, setVerdict] = useState<"ok" | "low" | "clipped" | "denied" | null>(null);
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 2048;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);
        let raf = 0;
        const tick = () => {
          an.getFloatTimeDomainData(buf);
          const m = micLevel(buf);
          setLevel(m.rms);
          setVerdict(m.clipped ? "clipped" : m.rms > 0.01 ? "ok" : "low");
          raf = requestAnimationFrame(tick);
        };
        tick();
        stop.current = () => {
          cancelAnimationFrame(raf);
          stream.getTracks().forEach((t) => t.stop());
          void ctx.close();
        };
      } catch {
        setVerdict("denied");
      }
    })();
    return () => {
      cancelled = true;
      stop.current();
    };
  }, []);

  const finish = () => {
    stop.current();
    onDone();
  };
  const text = verdict === "ok" ? en.live.micOk : verdict === "clipped" ? en.live.micClipped : verdict === "denied" ? en.live.micDenied : en.live.micLow;
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4">
      <h1 className="text-2xl font-semibold">{en.live.micCheckTitle}</h1>
      <p className="text-muted">{en.live.micCheckBody}</p>
      <div aria-label={en.live.micLevel} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, level * 8) * 100)} className="h-3 overflow-hidden rounded-full bg-border">
        <div className="h-full bg-success transition-[width]" style={{ width: `${Math.min(1, level * 8) * 100}%` }} />
      </div>
      <p role="status" className={verdict === "ok" ? "text-success" : "text-muted"}>{verdict ? text : en.common.loading}</p>
      {/* TODO(Chalkify): record 30-60 s here and call verifier.enroll once Eagle or the ECAPA path is installed [src/components/live/MicCheck.tsx] */}
      <p className="text-sm text-muted">{en.live.skipChecks}</p>
      <button type="button" onClick={finish} className="self-start rounded-lg bg-primary px-4 py-2 font-medium text-white">{en.live.start}</button>
    </main>
  );
}
