"use client";
// Pre-class briefing wizard (spec 4.1): topic, class, textbook, objectives, examples, formulas -> topic map.
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Subject, TopicMap } from "@contracts/types";
import { buildTopicMap, prerenderCandidates, SUBJECTS, validateBriefing, type BriefingInput } from "@/briefing/topicMap";
import { saveLocal, saveRemote } from "@/briefing/store";
import { authClient } from "@/auth/client";
import { Logo } from "@/components/brand/Logo";
import { en } from "@/i18n/en";

const field = "w-full rounded-lg border border-border bg-surface px-3 py-2";
const split = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function BriefingWizard({ lectureId }: { lectureId: string }) {
  const router = useRouter();
  const steps = en.briefing.steps;
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ topic: "", subject: "physics" as Subject, grade: 9, syllabus: "", objectives: "", examples: "", formulas: "", keyterms: "" });
  const [result, setResult] = useState<{ map: TopicMap; error: string | null; cached: number; saved: boolean | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const input = (): BriefingInput => ({
    lectureId, topic: f.topic, subject: f.subject, grade: Number(f.grade), syllabus: f.syllabus,
    objectives: split(f.objectives), examples: split(f.examples), formulas: split(f.formulas), keyterms: f.keyterms.split(",").map((k) => k.trim()).filter(Boolean),
  });

  async function build() {
    const bad = validateBriefing(input());
    if (bad) {
      setProblem(bad);
      setStep(bad === "topic" ? 0 : 1);
      return;
    }
    const { map, error } = buildTopicMap(input());
    const { cached } = prerenderCandidates(map);
    setResult({ map, error: error ? en.briefing[error] : null, cached, saved: null });
    if (error) return;
    saveLocal({ map, topic: f.topic, savedAt: Date.now(), remote: false });
    const saved = await saveRemote(map, authClient().get().accessToken);
    if (saved) saveLocal({ map, topic: f.topic, savedAt: Date.now(), remote: true });
    setResult({ map, error: null, cached, saved });
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <Logo size={22} />
      <h1 className="mt-6 text-2xl font-semibold">{en.briefing.title}</h1>
      <ol className="my-4 flex flex-wrap gap-2 text-xs" aria-label={en.briefing.title}>
        {steps.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined} className={"rounded-full px-3 py-1 " + (i === step ? "bg-primary text-white" : "bg-surface text-muted")}>{s}</li>
        ))}
      </ol>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        if (step < steps.length - 2) setStep(step + 1);
        else {
          setStep(steps.length - 1);
          void build();
        }
      }}>
        {step === 0 && <label className="block text-sm">{en.briefing.topic}<input required value={f.topic} onChange={set("topic")} className={field} /></label>}
        {step === 1 && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">{en.briefing.subject}
              <select value={f.subject} onChange={set("subject")} className={field}>{SUBJECTS.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select>
            </label>
            <label className="block text-sm">{en.briefing.grade}<input type="number" min={1} max={12} required value={f.grade} onChange={set("grade")} className={field} /></label>
          </div>
        )}
        {step === 2 && (
          <>
            <label className="block text-sm">{en.briefing.syllabus}<input value={f.syllabus} onChange={set("syllabus")} className={field} /></label>
            {/* TODO(Chalkify): extract definitions from uploaded textbook PDF pages (pdf.js) and simplify with citations [src/components/briefing/BriefingWizard.tsx] */}
            <p className="text-xs text-muted">{en.briefing.uploadHint}</p>
          </>
        )}
        {step === 3 && <label className="block text-sm">{en.briefing.objectives}<textarea rows={6} value={f.objectives} onChange={set("objectives")} className={field} /></label>}
        {step === 4 && <label className="block text-sm">{en.briefing.examples}<textarea rows={5} value={f.examples} onChange={set("examples")} className={field} /></label>}
        {step === 5 && (
          <>
            <label className="block text-sm">{en.briefing.formulas}<textarea rows={4} value={f.formulas} onChange={set("formulas")} className={field + " font-mono"} /></label>
            <label className="block text-sm">{en.briefing.keyterms}<input value={f.keyterms} onChange={set("keyterms")} className={field} /></label>
          </>
        )}
        {step === 6 && result && (
          <section aria-labelledby="map">
            <h2 id="map" className="font-semibold">{en.briefing.mapTitle} · {en.briefing.nodeCount(result.map.nodes.length)} · {en.briefing.cached}: {result.cached}</h2>
            {result.error && <p role="alert" className="mt-2 text-sm text-danger">{result.error}</p>}
            {result.saved === false && <p role="status" className="mt-2 text-sm text-muted">{en.briefing.saveFailed}</p>}
            {result.saved && <p role="status" className="mt-2 text-sm text-success">{en.briefing.saved}</p>}
            <ul className="mt-3 space-y-2 text-sm">
              {result.map.nodes.map((n) => (
                <li key={n.id} className="rounded-lg border border-border bg-surface p-3">
                  <p className="font-medium">{n.title}</p>
                  <p className="text-xs text-muted">{n.keyterms.join(", ")}{n.candidate ? ` · ${n.candidate.component}` : ""}</p>
                  <p className="text-xs text-muted">{n.definition ? `${n.definition.simplified} (${n.definition.source?.book}, p. ${n.definition.source?.page})${n.definition.paraphrase ? ` · ${en.briefing.paraphrase}` : ""}` : en.briefing.noSource}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
        {problem && step < 2 && <p role="alert" className="text-sm text-danger">{en.common.error}</p>}
        <div className="flex justify-between">
          <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)} className="rounded-lg border border-border px-4 py-2 disabled:opacity-40">{en.briefing.back}</button>
          {step === 6 && result && !result.error ? (
            <button type="button" onClick={() => router.push(`/live/${lectureId}`)} className="rounded-lg bg-success px-4 py-2 font-medium text-white">{en.briefing.goLive}</button>
          ) : (
            <button className="rounded-lg bg-primary px-4 py-2 font-medium text-white">{step >= steps.length - 2 ? en.briefing.build : en.briefing.next}</button>
          )}
        </div>
      </form>
    </div>
  );
}
