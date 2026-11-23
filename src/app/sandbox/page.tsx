"use client";
import { Suspense } from "react";
import { SandboxClient } from "@/components/live/SandboxClient";

export default function Sandbox() {
  return (
    <Suspense>
      <SandboxClient />
    </Suspense>
  );
}
