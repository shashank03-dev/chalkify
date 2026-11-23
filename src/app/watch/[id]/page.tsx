"use client";
import { use } from "react";
import { WatchClient } from "@/components/student/WatchClient";

export default function Watch({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <WatchClient lectureId={id} />;
}
