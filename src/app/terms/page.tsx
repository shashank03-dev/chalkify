import type { Metadata } from "next";
import { LegalPage } from "@/components/site/LegalPage";
import { TERMS } from "@/site/legal";

export const metadata: Metadata = { title: "Terms" };

export default function Terms() {
  return <LegalPage doc={TERMS} />;
}
