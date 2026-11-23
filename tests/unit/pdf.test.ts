// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { exportBoardPdf } from "@/export/pdf";
import { renderComponentSvg, getComponent } from "@/library/registry";
import { createPlacedDiagram, cycleMode, finalStateForExport } from "@/canvas/animation/timeline";
import { seg } from "./fixtures";

// jsdom has no layout engine; browsers implement getBBox. Only text measurement depends on it.
beforeAll(() => {
  (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = () => ({ x: 0, y: 0, width: 40, height: 12 }) as DOMRect;
});

const labels = { transcript: "Transcript", notes: "Notes", page: (n: number, of: number) => `Page ${n} of ${of}` };
const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

describe("PDF export", () => {
  it("produces PDF bytes with a vector board page and transcript appendix", async () => {
    const def = getComponent("cmp_free_body_block", "1.0.0")!;
    const placed = finalStateForExport(cycleMode(createPlacedDiagram({ id: "d", lecture_id: "L", component_version_id: "cv", ai_controlled: true }), "hotkey"), def);
    expect(placed.current_step).toBe(2);
    const svg = renderComponentSvg({ component: def.id, version: def.version, params: {} }, placed.current_step)!;
    const transcript = Array.from({ length: 120 }, (_, i) => seg({ id: `s${i}`, t_start: i * 5000, t_end: i * 5000 + 4000, text: `Line ${i} about gravity, the normal force and friction on the block.` }));
    const bytes = await exportBoardPdf({ title: "Forces", boardSvg: svg, transcript: [...transcript, seg({ text: "partial", is_final: false })], notes: "Remember F = ma.", labels });
    expect(bytes.byteLength).toBeGreaterThan(2000);
    const t = text(bytes);
    expect(t.startsWith("%PDF-")).toBe(true);
    expect(t.trimEnd().endsWith("%%EOF")).toBe(true);
    const pages = (t.match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBeGreaterThanOrEqual(4); // board + notes + multi-page transcript
  });
  it("works with an empty transcript and no notes (board only)", async () => {
    const bytes = await exportBoardPdf({ title: "Empty", boardSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>', transcript: [], labels });
    expect((text(bytes).match(/\/Type \/Page\b/g) ?? []).length).toBe(1);
  });
  it("rejects invalid SVG", async () => {
    await expect(exportBoardPdf({ title: "x", boardSvg: "<div>nope</div>", transcript: [], labels })).rejects.toThrow(/not valid/);
  });
});

import { formulaExportSvg, freeformExportSvg, handExportSvg, pdfSafeSvg } from "@/export/shapeSvg";
import { layoutFreeform, renderFreeformSvg } from "@/library/miss";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { DEFAULT_PROJECTOR, safeFrameFor } from "@/canvas/safeFrame";

describe("PDF-safe export markup", () => {
  it("resolves CSS variables (nested) and maps non-WinAnsi characters", () => {
    expect(pdfSafeSvg('<rect fill="var(--color-paper, #FCFBF7)"/><text>3 Ω ∅</text>')).toBe('<rect fill="#FCFBF7"/><text>3 ohm null</text>');
    expect(pdfSafeSvg('<g color="var(--a, var(--b, #123456))" fill="var(--c)"/>')).toBe('<g color="#123456" fill="#1C1D22"/>');
  });
  it("formula, handwriting and freeform shapes export as plain SVG (no foreignObject)", () => {
    const frame = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
    const p = placeFormula({ tex: "F = m a", variables: [{ symbol: "m", meaning: "how much stuff" }] }, { bounds: [], lastStroke: null, safeFrame: frame });
    const f = formulaExportSvg(JSON.parse(toFormulaShape(p).payload), true);
    expect(f).toMatch(/<svg x="[\d.]+" y="[\d.]+"/);
    expect(f).toContain("how much stuff");
    expect(f).not.toContain("foreignObject");
    expect(handExportSvg("Hi", 30, 300, true, "s")).toMatch(/fill="#[0-9a-f]{6}"/);
    expect(freeformExportSvg(renderFreeformSvg(layoutFreeform({ nodes: [{ id: "a", label: "A" }], edges: [] })), 100, 50, false)).toMatch(/<svg x="0" y="0" width="100" height="50"/);
  });
  it("every seed component and the shape markup convert to PDF without throwing", async () => {
    const { SEED_COMPONENTS } = await import("@/library/components");
    const body = SEED_COMPONENTS.map((c, i) => `<g transform="translate(0 ${i * 700})">${renderComponentSvg({ component: c.definition.id, version: c.definition.version, params: {} })}</g>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="${SEED_COMPONENTS.length * 700}">${body}${handExportSvg("answer", 30, 300, true, "x")}</svg>`;
    const bytes = await exportBoardPdf({ title: "All", boardSvg: svg, transcript: [], labels });
    expect(text(bytes).startsWith("%PDF-")).toBe(true);
  });
});
