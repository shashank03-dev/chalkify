import { Suspense } from "react";
import type { Metadata } from "next";
import { en } from "@/i18n/en";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = { title: en.login.title };

export default function LoginPage() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <Suspense fallback={<p className="text-muted">{en.common.loading}</p>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
