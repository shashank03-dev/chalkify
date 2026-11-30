import type { Metadata } from "next";
import { en } from "@/i18n/en";

export const metadata: Metadata = { title: en.setup.eyebrow };

export default function NewTalkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
