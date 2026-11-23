"use client";
import { use } from "react";
import { BriefingWizard } from "@/components/briefing/BriefingWizard";

export default function BriefingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <BriefingWizard lectureId={id} />;
}
