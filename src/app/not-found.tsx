import type { Metadata } from "next";
import Link from "next/link";
import { ErrorScreen } from "@/components/site/ErrorScreen";
import { en } from "@/i18n/en";

const t = en.errorPage;
export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <ErrorScreen title={t.notFound} sub={t.notFoundSub}>
      <Link href="/" className="inline-flex h-11 items-center rounded-3xl bg-s-dark px-5 text-[15px] font-medium text-white">{t.home}</Link>
    </ErrorScreen>
  );
}
