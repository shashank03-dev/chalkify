import Link from "next/link";
import { BRAND } from "@/config/brand";
import { Logo } from "@/components/brand/Logo";
import { en } from "@/i18n/en";

export default function Home() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between py-5">
        <Logo size={26} />
        <nav className="flex gap-4 text-sm">
          <Link href="/demo" className="text-muted hover:text-ink">{en.nav.demo}</Link>
          <Link href="/login" className="text-muted hover:text-ink">{en.nav.login}</Link>
        </nav>
      </header>
      <main id="main" className="flex flex-1 flex-col justify-center gap-8 py-16">
        <h1 className="max-w-3xl text-5xl font-bold leading-tight tracking-tight sm:text-6xl">{en.home.heading}</h1>
        <p className="max-w-2xl text-lg text-muted">{en.home.lead}</p>
        <p className="text-sm text-muted">{en.home.subjects}</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/demo" className="rounded-xl bg-primary px-5 py-3 font-medium text-white hover:bg-primary-dark">{en.home.ctaDemo}</Link>
          <Link href="/login" className="rounded-xl border border-border px-5 py-3 font-medium">{en.home.ctaLogin}</Link>
        </div>
        <section aria-labelledby="how" className="mt-10">
          <h2 id="how" className="mb-4 text-xl font-semibold">{en.home.howTitle}</h2>
          <ol className="grid gap-4 sm:grid-cols-3">
            {en.home.how.map((s, i) => (
              <li key={s.title} className="rounded-2xl border border-border bg-surface p-5">
                <span className="font-mono text-xs text-accent">0{i + 1}</span>
                <h3 className="mt-2 font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <footer className="py-6 text-xs text-muted">{BRAND.tagline}</footer>
    </div>
  );
}
