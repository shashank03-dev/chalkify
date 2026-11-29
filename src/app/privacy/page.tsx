import type { Metadata } from "next";
import { LegalPage } from "@/components/site/LegalPage";
import { PRIVACY } from "@/site/legal";

export const metadata: Metadata = { title: "Privacy" };

export default function Privacy() {
  return <LegalPage doc={PRIVACY} />;
}
