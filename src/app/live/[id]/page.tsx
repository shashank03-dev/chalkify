"use client";
import { use } from "react";
import { LivePage } from "@/components/live/LivePage";

export default function Live({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <LivePage lectureId={id} />;
}
