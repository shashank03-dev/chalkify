"use client";
// The root layout itself failed: nothing of the app's styles may have loaded, so this is plain and self-contained.
import { useEffect } from "react";
import { en } from "@/i18n/en";

const t = en.errorPage;

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) void import("@sentry/nextjs").then((S) => S.captureException(error));
  }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#fafaf9", color: "#121216", font: "16px/1.5 -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif" }}>
        <main style={{ maxWidth: 420, padding: 24 }}>
          <h1 style={{ fontSize: 32, fontWeight: 500, margin: 0 }}>{t.failed}</h1>
          <p style={{ color: "#63636b" }}>{t.failedSub}</p>
          <button type="button" onClick={reset} style={{ height: 44, padding: "0 20px", borderRadius: 24, border: 0, background: "#141418", color: "#fff", fontSize: 15 }}>{t.retry}</button>
        </main>
      </body>
    </html>
  );
}
