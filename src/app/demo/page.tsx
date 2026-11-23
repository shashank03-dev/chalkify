import { Suspense } from "react";
import type { Metadata } from "next";
import { en } from "@/i18n/en";
import { DemoRunner } from "@/components/live/DemoRunner";

export const metadata: Metadata = { title: en.demo.title };

export default function DemoPage() {
  return (
    <Suspense>
      <DemoRunner />
    </Suspense>
  );
}
