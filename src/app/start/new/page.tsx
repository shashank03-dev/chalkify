"use client";
import dynamic from "next/dynamic";

// Setup keeps what was typed in this tab (sessionStorage): it renders in the browser only.
const SetupPage = dynamic(() => import("@/components/setup/SetupPage").then((m) => m.SetupPage), { ssr: false });

export default function NewTalk() {
  return <SetupPage />;
}
