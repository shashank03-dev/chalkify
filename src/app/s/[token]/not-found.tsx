import Link from "next/link";
import { ErrorScreen } from "@/components/site/ErrorScreen";
import { en } from "@/i18n/en";

// A share link that was stopped, or never was.
export default function ShareGone() {
  return (
    <ErrorScreen title={en.share.gone} sub={en.share.goneSub}>
      <Link href="/" className="inline-flex h-11 items-center rounded-3xl bg-s-dark px-5 text-[15px] font-medium text-white">{en.share.home}</Link>
    </ErrorScreen>
  );
}
