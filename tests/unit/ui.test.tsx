// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SyncMessage } from "@contracts/types";
import { ConfidenceRing } from "@/canvas/ghost/ConfidenceRing";
import { CandidateTray } from "@/canvas/ghost/CandidateTray";
import { AnimateHint } from "@/canvas/ghost/AnimateHint";
import { LibraryPanel, LIBRARY_MIME, handleLibraryDrop } from "@/components/library/LibraryPanel";
import { shapeForAction, stickerRef, libraryCreateAction, SHAPE_TYPES } from "@/canvas/shapes/mapping";
import { WatchPage } from "@/components/pages/WatchPage";
import { TeachMePanel } from "@/components/pages/TeachMePanel";
import { ReplayPage } from "@/components/pages/ReplayPage";
import { SandboxPage } from "@/components/pages/SandboxPage";
import { PreflightCard } from "@/modes/preflight/PreflightCard";
import { Teleprompter } from "@/modes/rehearsal/Teleprompter";
import { HandwritingText } from "@/canvas/handwriting/HandwritingText";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { DEFAULT_STYLE } from "@/ai/style/profile";
import { DEFAULT_PROJECTOR, safeFrameFor } from "@/canvas/safeFrame";
import { ghost, node, seg } from "./fixtures";

afterEach(cleanup);
const tie = ghost({ confidence: 0.7, candidates: [{ node_id: "a", score: 0.7 }, { node_id: "b", score: 0.65 }] });
const base = { viewer: "teacher" as const, gateLatencyMs: 100, now: 10 };

describe("F1 components", () => {
  it("ring renders for the teacher with no number anywhere", () => {
    const { container } = render(<ConfidenceRing ghost={tie} {...base} width={100} height={50} />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-label")).toMatch(/fairly sure|unsure|almost sure/);
    expect(container.textContent).toBe("");
    expect(svg.getAttribute("aria-label")).not.toMatch(/\d/);
  });
  it("ring and tray render nothing for students or after a gate timeout", () => {
    expect(render(<ConfidenceRing ghost={tie} {...base} viewer="student" width={1} height={1} />).container.innerHTML).toBe("");
    expect(render(<ConfidenceRing ghost={tie} {...base} gateLatencyMs={900} width={1} height={1} />).container.innerHTML).toBe("");
    expect(render(<CandidateTray ghost={tie} {...base} viewer="student" titleFor={(x) => x} thumbnailFor={() => null} onPick={() => {}} />).container.innerHTML).toBe("");
  });
  it("tray lists candidates with 1–3 keys and picks on click", () => {
    const onPick = vi.fn();
    render(<CandidateTray ghost={tie} {...base} titleFor={(x) => `Node ${x}`} thumbnailFor={() => "<svg></svg>"} onPick={onPick} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(onPick).toHaveBeenCalledWith(1, "b");
    expect(screen.getByRole("group").textContent).not.toMatch(/0\.\d/);
  });
  it("animate hint is dismissible and hidden when not shown", () => {
    const onDismiss = vi.fn();
    const { rerender, container } = render(<AnimateHint show onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onDismiss).toHaveBeenCalled();
    rerender(<AnimateHint show={false} onDismiss={onDismiss} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("library panel: same create path as the AI", () => {
  it("click adds via createShape with a planner create action, not a ghost", () => {
    const createShape = vi.fn();
    render(<LibraryPanel adapter={{ createShape }} centre={() => ({ x: 5, y: 6 })} />);
    fireEvent.click(screen.getByRole("button", { name: /free-body diagram/ }));
    const [action, opts] = createShape.mock.calls[0];
    expect(action).toMatchObject({ type: "create", ref: { component: "cmp_free_body_block", version: "1.0.0" } });
    expect(opts).toEqual({ ghost: false, at: { x: 5, y: 6 } });
    expect(shapeForAction(action, "teacher")).toMatchObject({ type: SHAPE_TYPES.component, props: { mode: "static", ai: false } });
  });
  it("search filters, sticker tab works, and empty state shows", () => {
    const createShape = vi.fn();
    render(<LibraryPanel adapter={{ createShape }} centre={() => ({ x: 0, y: 0 })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Stickers" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fractions" } });
    fireEvent.click(screen.getByRole("button", { name: /Pizza slice/ }));
    expect(shapeForAction(createShape.mock.calls[0][0], "teacher")).toEqual({ type: SHAPE_TYPES.sticker, props: { sticker: "pizza-slice", w: 120, h: 120 } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzzzqqq" } });
    expect(screen.getByRole("status").textContent).toMatch(/Nothing matches/);
  });
  it("drop handler creates at the drop point, ignores foreign or broken payloads", () => {
    const createShape = vi.fn();
    const ev = (data: string) => ({ dataTransfer: { getData: (t: string) => (t === LIBRARY_MIME ? data : "") }, clientX: 10, clientY: 20, preventDefault: vi.fn() }) as never;
    expect(handleLibraryDrop(ev(JSON.stringify({ component: "cmp_bohr_atom", version: "1.0.0" })), { createShape }, (p) => ({ x: p.x * 2, y: p.y * 2 }))).toBe(true);
    expect(createShape.mock.calls[0][1]).toEqual({ ghost: false, at: { x: 20, y: 40 } });
    expect(createShape.mock.calls[0][0].ref.params).toEqual({});
    expect(handleLibraryDrop(ev(""), { createShape }, (p) => p)).toBe(false);
    expect(handleLibraryDrop(ev("{bad"), { createShape }, (p) => p)).toBe(false);
    expect(handleLibraryDrop(ev('{"component":1}'), { createShape }, (p) => p)).toBe(false);
    expect(createShape).toHaveBeenCalledTimes(1);
  });
  it("shape mapping rejects unknowns and handles library-miss freeform", () => {
    expect(shapeForAction(libraryCreateAction({ component: "cmp_nope", version: "1.0.0", params: {} }, "s"), "ai")).toBeNull();
    expect(shapeForAction(libraryCreateAction({ component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 999 } }, "s"), "ai")).toBeNull();
    expect(shapeForAction(libraryCreateAction(stickerRef("nope"), "s"), "ai")).toBeNull();
    expect(shapeForAction({ type: "delete" } as never, "ai")).toBeNull();
    expect(shapeForAction({ type: "create", shape_id: "s", ref: null, segment_id: "x" }, "ai")).toBeNull();
    const ff = shapeForAction({ type: "create", shape_id: "s", ref: null, segment_id: "x", freeform: { nodes: [{ id: "a", label: "A" }], edges: [] } }, "ai");
    expect(ff).toMatchObject({ type: SHAPE_TYPES.freeform, props: { ai: true } });
  });
});

describe("formula shape payload", () => {
  it("stores cards and arrows relative to the group", () => {
    const frame = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
    const p = placeFormula({ tex: "F = m a", variables: [{ symbol: "m", meaning: "how much stuff" }] }, { bounds: [], lastStroke: { x: 500, y: 500 }, safeFrame: frame });
    const s = toFormulaShape(p);
    const payload = JSON.parse(s.payload);
    expect(s.x).toBe(p.group.x);
    expect(payload.cards[0].x).toBeCloseTo(p.cards[0].rect.x - p.group.x);
    expect(payload.arrows[0].y2).toBeCloseTo(p.arrows[0].to.y - p.group.y);
  });
});

describe("WatchPage (F5)", () => {
  it("follows the lock, blocks pan during a lock, never blocks a11y zoom, shows Back to class", () => {
    let push: (m: SyncMessage) => void = () => {};
    let onUserMove: ((k: "pan" | "zoom" | "a11y_zoom", v: never) => boolean) | null = null;
    render(<WatchPage subscribe={(cb) => { push = cb; return () => {}; }} online screen={{ width: 800, height: 600 }} applyOp={() => {}} activeDiagramId={null} renderBoard={(p) => { onUserMove = p.onUserMove as never; return <div data-testid="board" />; }} />);
    act(() => push({ type: "focus_state", state: "locked", viewport: { x: 0, y: 0, zoom: 1, target_shape_id: null }, ts: 1 }));
    expect(screen.getByText(/drawing/)).toBeTruthy();
    expect(onUserMove!("pan", { x: 9, y: 9, zoom: 1, target_shape_id: null } as never)).toBe(false);
    let ok = false;
    act(() => { ok = onUserMove!("a11y_zoom", { x: 0, y: 0, zoom: 2, target_shape_id: null } as never); });
    expect(ok).toBe(true);
    const pill = screen.getByRole("button", { name: "Back to class" });
    act(() => { fireEvent.click(pill); });
    expect(screen.queryByRole("button", { name: "Back to class" })).toBeNull();
  });
  it("offline banner, catch-up replay and the I'm lost tap (once per diagram)", () => {
    vi.useFakeTimers();
    let push: (m: SyncMessage) => void = () => {};
    const applyOp = vi.fn();
    const onLost = vi.fn();
    const { rerender } = render(<WatchPage subscribe={(cb) => { push = cb; return () => {}; }} online screen={{ width: 800, height: 600 }} applyOp={applyOp} activeDiagramId="d1" onLostTap={onLost} renderBoard={() => null} />);
    const op = { id: "o", lecture_id: "L", origin: "ai" as const, segment_id: null, ai_action_id: null, op: { type: "delete" as const, shape_id: "x" }, ts: 5 };
    act(() => push({ type: "catchup", ops: [op], from_ts: 0, to_ts: 10 }));
    expect(screen.getByText(/Catching up/)).toBeTruthy();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(applyOp).toHaveBeenCalledWith(op);
    expect(screen.queryByText(/Catching up/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "I'm lost" }));
    expect(onLost).toHaveBeenCalledWith("d1");
    expect((screen.getByRole("button", { name: /class total/ }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<WatchPage subscribe={(cb) => { push = cb; return () => {}; }} online={false} screen={{ width: 800, height: 600 }} applyOp={applyOp} activeDiagramId="d1" renderBoard={() => null} />);
    expect(screen.getByText(/offline/)).toBeTruthy();
    vi.useRealTimers();
  });
});

describe("TeachMePanel (read-only)", () => {
  it("walks the steps and asks the LLM with the style prompt; no adapter is involved", async () => {
    const explain = vi.fn(async (p: string) => (p.includes("Match this teacher's style") ? "Because gravity." : "?"));
    render(<TeachMePanel diagram={{ component: "cmp_free_body_block", version: "1.0.0", params: {} }} node={node()} style={DEFAULT_STYLE} examples={[]} explain={explain} onClose={() => {}} />);
    expect(screen.getByText(/Step 1 of 4/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(screen.getByText("Gravity")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "why down?" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    expect(await screen.findByText("Because gravity.")).toBeTruthy();
  });
  it("shows an error when the LLM fails, and handles unknown diagrams", async () => {
    render(<TeachMePanel diagram={{ component: "cmp_free_body_block", version: "1.0.0", params: {} }} node={null} style={DEFAULT_STYLE} examples={[]} explain={() => Promise.reject(new Error("x"))} onClose={() => {}} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "q" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't/);
    cleanup();
    render(<TeachMePanel diagram={{ component: "cmp_nope", version: "1.0.0", params: {} }} node={null} style={DEFAULT_STYLE} examples={[]} onClose={() => {}} />);
    expect(screen.getByRole("status").textContent).toMatch(/can't be explained/);
  });
});

describe("Replay, Sandbox, Preflight, Teleprompter, Handwriting render", () => {
  it("replay scrubs, jumps and exports", async () => {
    const onExport = vi.fn(async () => {});
    render(<ReplayPage segments={[seg({ id: "a", t_start: 0, t_end: 2000, text: "hello class" }), seg({ id: "b", t_start: 5000, t_end: 7000, text: "gravity" })]} ops={[]} renderBoard={(s) => <div data-testid="b">{s.appliedOps}</div>} onExportPdf={onExport} />);
    fireEvent.click(screen.getByRole("button", { name: /Jump to 0:05/ }));
    expect(screen.getAllByText("gravity").length).toBeGreaterThan(0);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Export PDF" })); });
    expect(onExport).toHaveBeenCalled();
    cleanup();
    render(<ReplayPage segments={[]} ops={[]} renderBoard={() => null} />);
    expect(screen.getByRole("status").textContent).toMatch(/no recording/);
  });
  it("sandbox shows the banner, heard speech and the student-question hint", () => {
    let push: (e: never) => void = () => {};
    const onExit = vi.fn();
    render(<SandboxPage subscribe={(cb) => { push = cb as never; return () => {}; }} renderBoard={() => null} onExit={onExit} />);
    expect(screen.getByText(/Nothing here is shown to students/)).toBeTruthy();
    act(() => push({ type: "transcript", segment: seg({ id: "q", text: "Why is it blue?", voice_score: 0.2 }) } as never));
    expect(screen.getByText(/Press D/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Leave sandbox" }));
    expect(onExit).toHaveBeenCalled();
  });
  it("preflight card runs checks and shows a red summary with fixes", async () => {
    const deps = {
      lectureId: "l", voiceThreshold: 0.7, measureMicSnrDb: async () => 5, scoreVoice10s: async () => 0.9, asrRoundTrip: async () => ({ ok: true, heardKeyterms: [] }),
      measureLatency: async () => ({ gateMs: 1, plannerFirstActionMs: 1 }), safeFrame: async () => safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 }),
      syncRoundTrip: async () => true, sessionExpiresAt: async () => 0, classEndsAt: 1000, topicMap: null, degradeModeFor: () => "whiteboard",
    };
    const onDone = vi.fn();
    render(<PreflightCard deps={deps} onDone={onDone} onSkip={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run check" })); });
    expect(onDone).toHaveBeenCalled();
    expect(screen.getByText(/Move the mic closer/)).toBeTruthy();
    expect(screen.getByText(/Sign in again now/)).toBeTruthy();
    expect(screen.getByText(/Fix the red items/)).toBeTruthy();
  });
  it("teleprompter highlights the current line", () => {
    render(<Teleprompter lines={[{ id: "1", text: "a", diagram: null }, { id: "2", text: "b", diagram: null }]} index={1} offScript preload={{ ready: 2, failed: 1 }} />);
    expect(screen.getByText("b").getAttribute("aria-current")).toBe("true");
    expect(screen.getByText(/Off script/)).toBeTruthy();
    expect(screen.getByText(/could not be prepared/)).toBeTruthy();
  });
  it("handwriting renders one tinted glyph per character", () => {
    const { container } = render(<HandwritingText text="F=ma" fontPx={30} fontUrl={null} ink="#000000" ai />);
    expect(container.querySelectorAll("text")).toHaveLength(4);
    expect(container.querySelector("g")!.getAttribute("fill")).toBe("#090920");
  });
});
