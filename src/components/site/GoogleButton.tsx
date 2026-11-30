"use client";
// "Continue with Google": the only way in. A white pill like the site's other buttons (Google's "G" on a pale disc, as
// their branding asks); hover darkens the edge and nudges the arrow, a press gives a little. No lift, no tilt. Idle, opening (busy, a spinner in the disc,
// ignores more clicks, stays busy while the browser leaves for Google), and a status line under it when sign-in isn't
// switched on, Google can't be reached, or the last round trip came back with an error.
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { signInWithGoogle } from "@/auth/google";
import { en } from "@/i18n/en";

const t = en.signIn;

/** Google's "G" mark, in its own colours (Google's sign-in branding). */
function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className="size-5 shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function GoogleButton({ next, error = false }: { next?: string; error?: boolean }) {
  const [state, setState] = useState<"idle" | "opening" | "not_ready" | "failed" | "came_back">(error ? "came_back" : "idle");
  const busy = state === "opening";

  const go = async () => {
    if (busy) return;
    setState("opening");
    const r = await signInWithGoogle(next).catch(() => ({ ok: false as const, reason: "failed" as const }));
    if (!r.ok) setState(r.reason);
  };

  return (
    <div>
      <button
        type="button"
        onClick={go}
        aria-busy={busy}
        aria-describedby="sign-in-status"
        data-testid="google-sign-in"
        className="g-btn group"
      >
        <span className="g-disc" aria-hidden="true">
          {busy ? <span className="size-[18px] animate-spin rounded-full border-2 border-[#e3ded2] border-t-s-ink motion-reduce:animate-none" /> : <GoogleG />}
        </span>
        <span className="flex-1 text-center">{busy ? t.opening : t.google}</span>
        <ArrowRight aria-hidden className="g-arrow size-[18px]" strokeWidth={2} />
      </button>
      <p id="sign-in-status" role="status" className="mt-3 min-h-[1.5em] text-[14px] text-s-red-text">
        {state === "not_ready" ? t.notReady : state === "failed" ? t.failed : state === "came_back" ? t.cameBack : ""}
      </p>
    </div>
  );
}
