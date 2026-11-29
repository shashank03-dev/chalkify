"use client";
// A page that threw: say so plainly, let them retry or go home. The error itself goes to the console (and to the
// error tracker when one is set up), never on screen.
import Link from "next/link";
import { useEffect } from "react";
import { ErrorScreen } from "@/components/site/ErrorScreen";
import { en } from "@/i18n/en";

const t = en.errorPage;

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) void import("@sentry/nextjs").then((S) => S.captureException(error));
  }, [error]);
  return (
    <ErrorScreen title={t.failed} sub={t.failedSub}>
      <button type="button" onClick={reset} className="inline-flex h-11 items-center rounded-3xl bg-s-dark px-5 text-[15px] font-medium text-white">{t.retry}</button>
      <Link href="/" className="inline-flex h-11 items-center rounded-3xl border border-s-line px-5 text-[15px] font-medium text-s-ink">{t.home}</Link>
    </ErrorScreen>
  );
}
