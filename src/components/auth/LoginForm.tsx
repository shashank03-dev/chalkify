"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient, AuthHttpError } from "@/auth/client";
import { Logo } from "@/components/brand/Logo";
import { en } from "@/i18n/en";

type Tab = "teacher" | "student";
const field = "w-full rounded-lg border border-border bg-surface px-3 py-2 outline-none focus:border-primary";

function message(e: unknown): string {
  const code = e instanceof AuthHttpError ? e.code : e instanceof TypeError ? "network" : "unknown";
  return en.login.errors[code] ?? en.login.errors.unknown!;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const resetToken = params.get("reset");
  const [tab, setTab] = useState<Tab>("teacher");
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [needTotp, setNeedTotp] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof AuthHttpError && e.code === "totp_required") setNeedTotp(true);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  // Students land on their dashboard and open the class link their teacher shares.
  const go = () => router.push("/dashboard");

  if (resetToken) {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const pw = String(new FormData(e.currentTarget).get("password") ?? "");
          void run(async () => {
            await authClient().confirmReset(resetToken, pw);
            setInfo(en.login.resetDone);
            router.replace("/login");
          });
        }}
      >
        <Logo size={24} />
        <h1 className="text-2xl font-semibold">{en.login.resetTitle}</h1>
        <label className="block text-sm">{en.login.newPassword}<input name="password" type="password" minLength={10} required autoComplete="new-password" className={field} /></label>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <button disabled={busy} className="w-full rounded-lg bg-primary py-2 font-medium text-white disabled:opacity-60">{en.login.resetConfirm}</button>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <Logo size={24} />
      <h1 className="text-2xl font-semibold">{mode === "forgot" ? en.login.resetTitle : en.login.title}</h1>
      {mode === "login" && (
        <div role="tablist" className="grid grid-cols-2 rounded-lg border border-border p-1 text-sm">
          {(["teacher", "student"] as const).map((t) => (
            <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => { setTab(t); setError(null); }}
              className={"rounded-md py-1.5 " + (tab === t ? "bg-primary text-white" : "text-muted")}>
              {t === "teacher" ? en.login.teacherTab : en.login.studentTab}
            </button>
          ))}
        </div>
      )}

      {mode === "forgot" ? (
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          const email = String(new FormData(e.currentTarget).get("email") ?? "");
          void run(async () => {
            await authClient().requestReset(email);
            setInfo(en.login.resetSent);
          });
        }}>
          <label className="block text-sm">{en.login.email}<input name="email" type="email" required autoComplete="email" className={field} /></label>
          <button disabled={busy} className="w-full rounded-lg bg-primary py-2 font-medium text-white disabled:opacity-60">{en.login.resetSend}</button>
          <button type="button" className="text-sm text-primary" onClick={() => { setMode("login"); setInfo(null); }}>{en.login.back}</button>
        </form>
      ) : tab === "teacher" ? (
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(async () => {
            await authClient().login(String(f.get("email")), String(f.get("password")), needTotp ? String(f.get("totp") ?? "") : undefined);
            go();
          });
        }}>
          <label className="block text-sm">{en.login.email}<input name="email" type="email" required autoComplete="username" className={field} /></label>
          <label className="block text-sm">{en.login.password}<input name="password" type="password" required autoComplete="current-password" className={field} /></label>
          {needTotp && <label className="block text-sm">{en.login.totp}<input name="totp" inputMode="numeric" pattern="\d{6}" required autoComplete="one-time-code" className={field} /></label>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <button disabled={busy} className="w-full rounded-lg bg-primary py-2 font-medium text-white disabled:opacity-60">{busy ? en.login.submitting : en.login.submit}</button>
          <button type="button" className="text-sm text-primary" onClick={() => { setMode("forgot"); setError(null); }}>{en.login.forgot}</button>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(async () => {
            await authClient().loginStudent(String(f.get("joinCode")), String(f.get("displayName")), String(f.get("pin")));
            go();
          });
        }}>
          <label className="block text-sm">{en.login.joinCode}<input name="joinCode" required autoCapitalize="characters" className={field + " uppercase"} /></label>
          <label className="block text-sm">{en.login.displayName}<input name="displayName" required autoComplete="nickname" className={field} /></label>
          <label className="block text-sm">{en.login.pin}<input name="pin" type="password" inputMode="numeric" pattern="\d{6}" required className={field} /></label>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <button disabled={busy} className="w-full rounded-lg bg-primary py-2 font-medium text-white disabled:opacity-60">{busy ? en.login.submitting : en.login.submit}</button>
          <p className="text-xs text-muted">{en.login.studentNote}</p>
        </form>
      )}
      {info && <p role="status" className="text-sm text-success">{info}</p>}
    </div>
  );
}
