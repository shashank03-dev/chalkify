// The public site's pure parts: old-link redirects (and the proxy that uses them), the scroll choreography maths, the
// headings' words, the springs, the chalk dust, the scroll story's steps, the chalk on the board, the bento's live tiles, the
// scroll-driven draw-on, the characters' eyes, the art files, the sign-in gate and Google sign-in.
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { signInWithGoogle, type SocialSignIn } from "@/auth/google";
import { authClient } from "@/auth/client";
import { proxy, config } from "@/proxy";
import { artFile, artNames, drawingSize } from "@/site/art";
import { artUrl, CAST, CHARACTER_IDS, HERO_IDS, lookAt, PUPIL, pupilReach } from "@/site/cast";
import { CHAR_SHARE, SLOPE, SLOPE_BOX, slopePath, standOn } from "@/site/slope";
import { DEPTHS, makeDust, moteAt, pushFrom, seeded } from "@/site/dust";
import { pose as pilePose, settle, turnOver } from "@/site/bento";
import { clamp01 as clamp01c, grainAlpha, spawnGrain, stepGrain, wordTokens, type Grain } from "@/site/chalk";
import { hash01, markAlpha, strands } from "@/site/erase";
import { clamp01, easeInOut, pose, poseTransform, span, type Box } from "@/site/flight";
import { APP_PAGES, oldBoardTarget, safeNext, signInFor, SITE_ROUTES } from "@/site/routes";
import { pieceShown, slotReveal } from "@/site/scrub";
import { BOUNCE, GLIDE, settled, stepSpring, type Spring, type SpringState } from "@/site/spring";
import { stepAt, typed } from "@/site/story";

describe("old board links", () => {
  it("send ?pack= and ?clean (with or without a value, with or without the ?) to the board with the query kept", () => {
    expect(oldBoardTarget("?pack=chalkify")).toBe("/board?pack=chalkify");
    expect(oldBoardTarget("?pack=chalkify&clean")).toBe("/board?pack=chalkify&clean");
    expect(oldBoardTarget("?clean")).toBe("/board?clean");
    expect(oldBoardTarget("clean=1")).toBe("/board?clean=1");
  });
  it("leave anything else on the landing page", () => {
    expect(oldBoardTarget("")).toBeNull();
    expect(oldBoardTarget("?")).toBeNull();
    expect(oldBoardTarget("?utm_source=x")).toBeNull();
    expect(oldBoardTarget("?packing=1&cleaner")).toBeNull();
  });
  it("the proxy redirects old links (307, query kept) and passes everything else at /", () => {
    const old = proxy(new NextRequest("http://localhost:3000/?pack=chalkify&clean"));
    expect(old.status).toBe(307);
    expect(old.headers.get("location")).toBe("http://localhost:3000/board?pack=chalkify&clean");
    const home = proxy(new NextRequest("http://localhost:3000/?utm_source=x"));
    expect(home.headers.get("location")).toBeNull();
    expect(home.headers.get("x-middleware-next")).toBe("1");
    expect(SITE_ROUTES).toEqual({ signIn: "/sign-in", start: "/start", account: "/account" });
  });
});

describe("sign-in gate (proxy)", () => {
  const cookie = { headers: { cookie: "better-auth.session_token=abc.sig" } };
  const secure = { headers: { cookie: "__Secure-better-auth.session_token=abc.sig" } };

  it("an app page without a session cookie goes to sign-in and comes back to the exact page", () => {
    const r = proxy(new NextRequest("http://localhost:3000/board?s=t1&clean"));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe("http://localhost:3000/sign-in?next=%2Fboard%3Fs%3Dt1%26clean");
  });

  it("the API without a session cookie answers 401, never a redirect", async () => {
    const r = proxy(new NextRequest("http://localhost:3000/api/board/decide", { method: "POST" }));
    expect([r.status, await r.json(), r.headers.get("location")]).toEqual([401, { error: "signed_out" }, null]);
  });

  it("with a cookie (plain or __Secure-) it passes and hands the page its own address", () => {
    for (const init of [cookie, secure]) {
      const r = proxy(new NextRequest("http://localhost:3000/start?x=1", init));
      expect(r.headers.get("x-middleware-next")).toBe("1");
      expect(r.headers.get("x-middleware-request-x-chalkify-path")).toBe("/start?x=1");
    }
  });

  it("covers every app page and API route, but not sign-in itself, the health check, the site, its art or share links", () => {
    const m = config.matcher.map((x) => new RegExp(`^${x.replace("/:path*", "(/.*)?").replace(/\(\(\?!/, "((?!")}$`));
    const hit = (p: string) => m.some((r) => r.test(p));
    for (const p of [...APP_PAGES, "/board/x", "/api/board/decide", "/api/asr/token", "/api/me", "/api/healthz", "/api/shares/t1", "/api/sx"]) expect(hit(p), p).toBe(true);
    // Share links are public: the page and what it reads through the token.
    for (const p of ["/sign-in", "/api/auth/sign-in/social", "/api/auth/callback/google", "/api/health", "/art/mic.svg", "/privacy", "/s/abc", "/api/s/abc/board"]) expect(hit(p), p).toBe(false);
  });
});

describe("where sign-in sends you", () => {
  it("back to the app page you came from, query kept", () => {
    expect(safeNext("/board?s=t1&clean")).toBe("/board?s=t1&clean");
    expect(safeNext("/playback")).toBe("/playback");
    expect(safeNext("/account")).toBe("/account");
    expect(signInFor("/board?s=1")).toBe("/sign-in?next=%2Fboard%3Fs%3D1");
  });
  it("anywhere off the site, or not an app page, goes to /start", () => {
    for (const bad of [null, undefined, "", "https://evil.example/board", "//evil.example/board", "/\\evil.example", "/\\/evil.example/board",
      "board", "javascript:alert(1)", "/sign-in", "/api/auth/x", "/", "/boardroom", "/%2F%2Fevil.example", "/\t/evil.example/board", "/\n/evil.example/board"]) expect(safeNext(bad), String(bad)).toBe("/start");
  });
});

describe("scroll maths", () => {
  it("clamp01 keeps 0..1 and turns NaN and infinities into 0", () => {
    expect([-1, 0, 0.3, 1, 2, NaN, Infinity, -Infinity].map(clamp01)).toEqual([0, 0, 0.3, 1, 1, 0, 0, 0]);
  });
  it("span is progress through a window; a window of no length is a step", () => {
    expect([0.1, 0.2, 0.3, 0.4, 0.5].map((p) => span(p, 0.2, 0.4))).toEqual([0, 0, expect.closeTo(0.5), 1, 1]);
    expect([span(0.49, 0.5, 0.5), span(0.5, 0.5, 0.5), span(0.6, 0.5, 0.2)]).toEqual([0, 1, 1]);
  });
  it("easeInOut starts at 0, crosses 0.5 at half, ends at 1, never goes back", () => {
    expect([easeInOut(0), easeInOut(0.5), easeInOut(1)]).toEqual([0, 0.5, 1]);
    const xs = Array.from({ length: 21 }, (_, i) => easeInOut(i / 20));
    xs.slice(1).forEach((x, i) => expect(x).toBeGreaterThanOrEqual(xs[i]!));
    expect(easeInOut(0.25)).toBeLessThan(0.25);
    expect(easeInOut(0.75)).toBeGreaterThan(0.75);
  });

  const home: Box = { x: 100, y: 500, w: 100, h: 110 };
  const from: Box = { x: 100, y: 300, w: 100, h: 110 };
  const to: Box = { x: 600, y: 300, w: 50, h: 55 };
  const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const at = (t: number, lift?: number, turn?: number) => {
    const p = pose(home, from, to, t, lift, turn);
    return { ...p, cx: centre(home).x + p.x, cy: centre(home).y + p.y };
  };
  it("a pose sits exactly on `from` at 0 and on `to` at 1, sized to each, flat and unsquashed", () => {
    const a = at(0), b = at(1);
    expect([a.cx, a.cy, a.scale, a.rotate, a.squash]).toEqual([centre(from).x, centre(from).y, 1, 0, 1]);
    expect(b.cx).toBeCloseTo(centre(to).x);
    expect(b.cy).toBeCloseTo(centre(to).y);
    expect(b.scale).toBeCloseTo(0.5);
    expect(b.rotate).toBeCloseTo(0);
    expect(b.squash).toBeCloseTo(1);
  });
  it("mid-flight it is lifted by `lift` and turned by `turn`; it squashes only while landing; t is clamped", () => {
    const m = at(0.5, 90, 12);
    expect(m.cx).toBeCloseTo((centre(from).x + centre(to).x) / 2);
    expect(m.cy).toBeCloseTo((centre(from).y + centre(to).y) / 2 - 90);
    expect(m.rotate).toBeCloseTo(12);
    expect(m.squash).toBe(1);
    expect(at(0.97).squash).toBeLessThan(1);
    expect(at(0.97).squash).toBeGreaterThanOrEqual(0.9);
    expect(at(2)).toEqual(at(1));
    expect(at(-1)).toEqual(at(0));
  });
  it("a pose from an element with no width keeps scale 1 instead of dividing by zero", () => {
    expect(pose({ x: 0, y: 0, w: 0, h: 0 }, from, to, 0.5).scale).toBe(1);
  });
  it("poseTransform writes translate, rotate and a squashed scale", () => {
    expect(poseTransform({ x: 1.234, y: -5, scale: 0.5, rotate: 3, squash: 0.9 })).toBe("translate3d(1.23px, -5.00px, 0) rotate(3.00deg) scale(0.5000, 0.4500)");
  });
});

describe("springs", () => {
  const run = (k: Spring, target = 100, seconds = 3) => {
    let s: SpringState = { x: 0, v: 0 }, peak = 0;
    for (let i = 0; i < seconds * 60; i++) { s = stepSpring(s, target, 1 / 60, k); peak = Math.max(peak, s.x); }
    return { s, peak };
  };
  it("the answers' spring overshoots a little, then settles on the target", () => {
    const { s, peak } = run(BOUNCE);
    expect(peak).toBeGreaterThan(103);
    expect(peak).toBeLessThan(110);
    expect(settled(s, 100)).toBe(true);
  });
  it("the nav lamp's glide barely overshoots and settles", () => {
    const { s, peak } = run(GLIDE, 100, 1);
    expect(peak).toBeLessThan(100.5);
    expect(settled(s, 100)).toBe(true);
  });
  it("a bad or empty frame changes nothing; a long one is capped at a quarter second", () => {
    const s = { x: 3, v: 1 };
    for (const dt of [0, -1, NaN, Infinity]) expect(stepSpring(s, 100, dt, BOUNCE), String(dt)).toBe(s);
    expect(stepSpring(s, 100, 10, BOUNCE)).toEqual(stepSpring(s, 100, 0.25, BOUNCE));
  });
  it("settled means near the target and nearly still", () => {
    expect(settled({ x: 100.2, v: 0.5 }, 100)).toBe(true);
    expect(settled({ x: 100.6, v: 0 }, 100)).toBe(false);
    expect(settled({ x: 100, v: 3 }, 100)).toBe(false);
  });
});

describe("chalk dust", () => {
  it("the random is seeded: same seed, same numbers; another seed, others; always 0 to under 1", () => {
    const a = seeded(7), b = seeded(7), c = seeded(8);
    const xs = Array.from({ length: 200 }, () => a());
    expect(Array.from({ length: 200 }, () => b())).toEqual(xs);
    expect(Array.from({ length: 200 }, () => c())).not.toEqual(xs);
    for (const x of xs) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); }
  });
  it("makes exactly the motes asked for, far ones first, each in its band; none for nothing or nonsense", () => {
    for (let n = 0; n <= 60; n++) expect(makeDust(n), String(n)).toHaveLength(n);
    for (const n of [150, 190, 90]) expect(makeDust(n)).toHaveLength(n);
    for (const n of [-5, NaN, Infinity]) expect(makeDust(n), String(n)).toEqual([]);
    expect(makeDust(4.9)).toHaveLength(4);
    const dust = makeDust(100);
    dust.slice(1).forEach((m, i) => expect(m.z).toBeGreaterThanOrEqual(dust[i]!.z - 0.1));
    for (const m of dust) {
      const band = DEPTHS.find((d) => Math.abs(d.z - m.z) <= 0.05)!;
      expect(band).toBeDefined();
      expect(m.r).toBeGreaterThanOrEqual(band.r[0]);
      expect(m.r).toBeLessThanOrEqual(band.r[1]);
      expect([m.x, m.y].every((v) => v >= 0 && v < 1)).toBe(true);
    }
    expect(makeDust(40, 3)).toEqual(makeDust(40, 3));
    expect(makeDust(40, 3)).not.toEqual(makeDust(40, 4));
  });
  const mote = (z: number) => ({ x: 0.5, y: 0.5, z, r: 1, phase: 0, speed: 0.01, tint: 0 });
  it("a mote is always on the field, wrapping at the edges, and the same input puts it in the same place", () => {
    for (const mode of ["drift", "fall"] as const) {
      for (const t of [0, 1, 17.5, 1e4]) {
        const p = moteAt(mote(0.5), t, mode, 300, 800);
        expect(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1, `${mode} ${t}`).toBe(true);
        expect(moteAt(mote(0.5), t, mode, 300, 800)).toEqual(p);
      }
      expect(moteAt(mote(0.5), NaN, mode)).toEqual(moteAt(mote(0.5), 0, mode));
    }
  });
  it("falling dust comes down; scrolling moves near dust more than far dust; no field height, no parallax", () => {
    expect(moteAt(mote(0.5), 2, "fall").y).toBeGreaterThan(moteAt(mote(0.5), 0, "fall").y);
    const shift = (z: number) => moteAt(mote(z), 0, "fall").y - moteAt(mote(z), 0, "fall", 100, 1000).y;
    expect(shift(0.9)).toBeGreaterThan(shift(0.15));
    expect(shift(0.15)).toBeGreaterThan(0);
    expect(moteAt(mote(0.5), 0, "drift", 100, 0)).toEqual(moteAt(mote(0.5), 0, "drift"));
  });
  it("the pointer pushes dust away, most when close, never past `reach`, not at all on top or out of range", () => {
    expect(pushFrom(100, 100, 100, 100)).toEqual({ dx: 0, dy: 0 });
    expect(pushFrom(220, 100, 100, 100)).toEqual({ dx: 0, dy: 0 });
    const half = pushFrom(160, 100, 100, 100);
    expect(half.dx).toBeCloseTo(4.5);
    expect(half.dy).toBeCloseTo(0);
    expect(pushFrom(40, 100, 100, 100).dx).toBeCloseTo(-4.5);
    const close = pushFrom(101, 100, 100, 100);
    expect(close.dx).toBeGreaterThan(half.dx);
    expect(close.dx).toBeLessThanOrEqual(18);
  });
});

describe("the scroll story's steps", () => {
  it("splits progress into equal steps, the end being the last step done; bad input is the start", () => {
    expect(stepAt(0, 4)).toEqual({ i: 0, t: 0 });
    expect(stepAt(0.5, 4)).toEqual({ i: 2, t: 0 });
    const s = stepAt(0.3, 4);
    expect(s.i).toBe(1);
    expect(s.t).toBeCloseTo(0.2);
    for (const p of [1, 2]) expect(stepAt(p, 4)).toEqual({ i: 3, t: 1 });
    for (const p of [-1, NaN]) expect(stepAt(p, 4)).toEqual({ i: 0, t: 0 });
    for (const n of [0, -2, NaN]) expect(stepAt(0.5, n)).toEqual({ i: 0, t: 0 });
  });
  it("a caption fills in by whole characters", () => {
    expect([0, 0.5, 1, 2, -1, NaN].map((k) => typed("Hello", k))).toEqual(["", "Hel", "Hello", "Hello", "", ""]);
    expect(typed("a😀b", 0.67)).toBe("a😀");
    expect(typed("", 0.5)).toBe("");
  });
});

describe("the chalkboard doodle", () => {
  it("the hash is seeded and stays in 0 to under 1", () => {
    expect(hash01(3, 4)).toBe(hash01(3, 4));
    expect(hash01(3, 4)).not.toBe(hash01(4, 3));
    for (let i = 0; i < 300; i++) { const h = hash01(i, i * 7); expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(1); }
  });
  it("chalk strands sit just off the line, the same for the same segment", () => {
    const a = strands(0, 0, 40, 10), b = strands(0, 0, 40, 10);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
    expect(strands(0, 0, 40, 10, 5)).toHaveLength(5);
    for (const s of a) { expect(Math.abs(s.dx)).toBeLessThanOrEqual(1.2); expect(Math.abs(s.dy)).toBeLessThanOrEqual(1.2); expect(s.a).toBeGreaterThanOrEqual(0.35); expect(s.a).toBeLessThan(0.75); }
  });
  it("a doodle mark holds, then fades out by its life", () => {
    expect([-5, 0, 1000, 1170, 2600, 9000].map((a) => markAlpha(a))).toEqual([1, 1, 1, 1, 0, 0]);
    expect(markAlpha(2600 * 0.725)).toBeCloseTo(0.5);
    expect([markAlpha(40, 100), markAlpha(100, 100)]).toEqual([1, 0]);
  });
});

describe("scroll-driven draw-on", () => {
  const slot = { start: 4, frames: 3 };
  it("a stroke shows nothing until just after its start, then whole frames, then all of it", () => {
    expect([0, 4, 4.01, 5, 5.5, 7, 9].map((f) => slotReveal(slot, f))).toEqual([0, 0, 1 / 3, 1 / 3, 2 / 3, 1, 1]);
    expect(slotReveal({ start: 0, frames: 0 }, 0.5)).toBe(1);
    expect(slotReveal(slot, NaN)).toBe(0);
  });
  it("piece j of a cut stroke shows in turn", () => {
    expect([0, 1, 2].map((j) => pieceShown(slot, j, 3, 4.5))).toEqual([true, false, false]);
    expect([0, 1, 2].map((j) => pieceShown(slot, j, 3, 6.5))).toEqual([true, true, true]);
    expect(pieceShown(slot, 0, 0, 4)).toBe(false);
    expect(pieceShown(slot, 0, 0, 4.1)).toBe(true);
  });
});

describe("the characters' eyes", () => {
  const eye = CAST.mic.eyes[0]!;
  it("every character has two eyes inside its box, and pupils that fit inside them", () => {
    for (const id of HERO_IDS) {
      expect(CAST[id].eyes).toHaveLength(2);
      for (const e of CAST[id].eyes) expect(pupilReach(e) + e.r * PUPIL.ratio).toBeLessThan(e.r);
    }
    expect(pupilReach({ cx: 0, cy: 0, r: 1 })).toBe(0);
  });
  it("look toward the pointer, a little when it is near, up to the rim when it is far, never further", () => {
    const near = lookAt(eye, 14, 0, 1), far = lookAt(eye, 0, -5000, 1);
    expect(near).toEqual({ x: 1, y: 0 });
    expect(far.x).toBeCloseTo(0);
    expect(far.y).toBeCloseTo(-pupilReach(eye));
    const diag = lookAt(eye, 3000, 4000, 2);
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(pupilReach(eye));
    expect(diag.x / diag.y).toBeCloseTo(3 / 4);
  });
  it("hold still with no distance or no size", () => {
    expect(lookAt(eye, 0, 0, 1)).toEqual({ x: 0, y: 0 });
    expect(lookAt(eye, 10, 10, 0)).toEqual({ x: 0, y: 0 });
    expect(lookAt(eye, NaN, 10, 1)).toEqual({ x: 0, y: 0 });
  });
  it("art URLs point at /art", () => expect(artUrl("char-mic")).toBe("/art/char-mic.svg"));
});

describe("the hero's cast", () => {
  it("is the five story helpers plus the deck, lens and pen, each once, in the order of a talk", () => {
    expect(new Set(HERO_IDS).size).toBe(HERO_IDS.length);
    for (const id of CHARACTER_IDS) expect(HERO_IDS).toContain(id);
    expect(HERO_IDS).toEqual(["deck", "mic", "marker", "arrow", "lens", "pen", "eraser", "clapper"]);
    expect(Object.keys(CAST).sort()).toEqual([...HERO_IDS].sort());
  });
});

describe("the hero's slope", () => {
  const feet = standOn(HERO_IDS.length);
  it("is one cubic bent into a smile, ends level and high, inside its box", () => {
    expect(slopePath()).toBe(`M${SLOPE[0].join(" ")} C${SLOPE[1].join(" ")} ${SLOPE[2].join(" ")} ${SLOPE[3].join(" ")}`);
    expect(SLOPE[0][1]).toBe(SLOPE[3][1]);
    for (const [x, y] of SLOPE) {
      expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(SLOPE_BOX.w);
      expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(SLOPE_BOX.h);
    }
  });
  it("stands everyone left to right: down into the middle, back up the other side, mirrored", () => {
    expect(feet).toHaveLength(8);
    for (let i = 1; i < feet.length; i++) expect(feet[i]!.x).toBeGreaterThan(feet[i - 1]!.x);
    for (let i = 1; i < 4; i++) expect(feet[i]!.y).toBeGreaterThan(feet[i - 1]!.y);
    for (let i = 5; i < 8; i++) expect(feet[i]!.y).toBeLessThan(feet[i - 1]!.y);
    for (let i = 0; i < 4; i++) {
      expect(feet[i]!.y).toBeCloseTo(feet[7 - i]!.y, 6);
      expect(feet[i]!.x + feet[7 - i]!.x).toBeCloseTo(100, 6);
    }
  });
  it("keeps a whole character inside the box: half a width in from each side, room above the highest", () => {
    const half = (CHAR_SHARE * 100) / 2, tall = ((CHAR_SHARE * SLOPE_BOX.w * 1.1 * 0.94) / SLOPE_BOX.h) * 100;
    expect(feet[0]!.x - half).toBeGreaterThanOrEqual(0);
    expect(feet.at(-1)!.x + half).toBeLessThanOrEqual(100);
    for (const f of feet) expect(f.y - tall).toBeGreaterThanOrEqual(0);
  });
  it("spaces them evenly along the line, never overlapping", () => {
    const gaps = feet.slice(1).map((f, i) => Math.hypot((f.x - feet[i]!.x) * SLOPE_BOX.w, (f.y - feet[i]!.y) * SLOPE_BOX.h) / 100);
    for (const g of gaps) {
      expect(g).toBeCloseTo(gaps[0]!, -0.5);
      expect(g).toBeGreaterThan(CHAR_SHARE * SLOPE_BOX.w);
    }
  });
  it("one stands in the middle of the line; none or a bad count stands no one", () => {
    const [one] = standOn(1);
    expect(one!.x).toBeGreaterThan(30);
    expect(one!.x).toBeLessThan(70);
    expect(standOn(0)).toEqual([]);
    expect(standOn(-2)).toEqual([]);
    expect(standOn(NaN)).toEqual([]);
  });
});

describe("art files", () => {
  const names = artNames();
  it("lists every layer of every character and every drawing, each once", () => {
    expect(new Set(names).size).toBe(names.length);
    for (const id of HERO_IDS) for (const n of [`char-${id}`, `char-${id}-still`, `char-${id}-eyes`, `char-${id}-act`]) expect(names).toContain(`${n}.svg`.replace("char-clapper-act", "char-clapper-limb"));
    expect(names).toContain("char-clapper-limb.svg");
    expect(names).not.toContain("char-clapper-act.svg");
    expect(names).not.toContain("char-mic-limb.svg");
    for (const k of ["heading", "rain", "point", "tree", "correct", "take", "brand", "lesson", "demo", "water"]) expect(names).toContain(`draw-${k}.svg`);
  });
  it("every listed file is a whole SVG with no NaN or undefined in it, drawn the same every time", () => {
    for (const n of names) {
      const svg = artFile(n);
      expect(svg, n).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"[\s\S]*<\/svg>$/);
      expect(svg, n).not.toMatch(/NaN|undefined|null/);
    }
    expect(artFile("draw-lesson.svg")).toBe(artFile("draw-lesson.svg"));
  });
  it("moving layers carry the boil; still copies and eyes do not", () => {
    const boils = (n: string) => /data-boil|@keyframes/.test(artFile(n)!.match(/<style>([\s\S]*?)<\/style>/)![1]!);
    expect(boils("char-mic.svg")).toBe(true);
    expect(boils("draw-rain.svg")).toBe(true);
    expect(boils("char-mic-still.svg")).toBe(false);
    expect(boils("char-mic-eyes.svg")).toBe(false);
  });
  it("anything that isn't one of them is null", () => {
    for (const n of ["nope.svg", "char-mic.png", "char-dog.svg", "draw-nope.svg", "draw-constructor.svg", "draw-rain-still.svg", "draw-rain-eyes.svg", "char-mic-eyes-still.svg", "char-clapper-act.svg", "char-mic-limb.svg", "../char-mic.svg"]) {
      expect(artFile(n), n).toBeNull();
    }
  });
  it("drawing sizes are known before loading; an unknown or inherited name has none", () => {
    for (const k of ["rain", "lesson", "demo", "heading", "water"]) {
      const s = drawingSize(k)!;
      expect(s.w).toBeGreaterThan(0);
      expect(s.h).toBeGreaterThan(0);
      expect(artFile(`draw-${k}.svg`)).toContain(`viewBox="0 0 ${s.w} ${s.h}"`);
    }
    expect(drawingSize("nope")).toBeNull();
    expect(drawingSize("toString")).toBeNull();
  });
});

describe("Google sign-in", () => {
  const client = (error: { status?: number; code?: string } | null) => {
    const calls: unknown[] = [];
    const c: SocialSignIn = { signIn: { social: async (o) => { calls.push(o); return { error }; } } };
    return { c, calls };
  };

  it("sends the browser to Google, coming back to a safe page of ours (or sign-in on error)", async () => {
    const { c, calls } = client(null);
    expect(await signInWithGoogle("/board?s=1", c)).toEqual({ ok: true });
    expect(calls).toEqual([{ provider: "google", callbackURL: "/board?s=1", errorCallbackURL: "/sign-in?next=%2Fboard%3Fs%3D1" }]);
    await signInWithGoogle("https://evil.example", c);
    expect(calls[1]).toMatchObject({ callbackURL: "/start" });
  });

  it("says when Google isn't set up on the server, and when anything else went wrong", async () => {
    expect(await signInWithGoogle(null, client({ status: 404 }).c)).toEqual({ ok: false, reason: "not_ready" });
    expect(await signInWithGoogle(null, client({ code: "PROVIDER_NOT_FOUND" }).c)).toEqual({ ok: false, reason: "not_ready" });
    expect(await signInWithGoogle(null, client({ status: 500 }).c)).toEqual({ ok: false, reason: "failed" });
  });

  it("the default client is Better Auth's", () => {
    expect(typeof authClient.signIn.social).toBe("function");
  });
});

describe("headings split into words", () => {
  it("each word is a token, punctuation is its own, spaces are remembered", () => {
    expect(wordTokens("Just talk, it does the rest.")).toEqual([
      { text: "Just", space: false }, { text: "talk", space: true }, { text: ",", space: false },
      { text: "it", space: true }, { text: "does", space: true }, { text: "the", space: true }, { text: "rest", space: true }, { text: ".", space: false },
    ]);
  });
  it("apostrophes and hyphens stay inside a word; a curly quote alone is a word; extra spaces collapse", () => {
    expect(wordTokens("we're  early")).toEqual([{ text: "we're", space: false }, { text: "early", space: true }]);
    expect(wordTokens("“Let me put it”").map((t) => t.text)).toEqual(["“", "Let", "me", "put", "it", "”"]);
    expect(wordTokens("drawn-live H₂O")).toEqual([{ text: "drawn-live", space: false }, { text: "H₂O", space: true }]);
  });
  it("empty or blank text is no tokens; leading space is not a space before the first word", () => {
    expect(wordTokens("")).toEqual([]);
    expect(wordTokens("   ")).toEqual([]);
    expect(wordTokens(" a")).toEqual([{ text: "a", space: false }]);
    expect(wordTokens(undefined as unknown as string)).toEqual([]);
  });
});

describe("chalk dust", () => {
  const rnd = seeded(5);
  const white: [number, number, number] = [1, 1, 1];
  it("clamps to 0..1 and treats non-numbers as 0", () => {
    expect([-1, 0, 0.4, 1, 3, NaN, Infinity].map(clamp01c)).toEqual([0, 0, 0.4, 1, 1, 0, 0]);
  });
  it("a grain starts where it was knocked off, young, in its colour, with a life of a couple of seconds", () => {
    for (const kind of ["write", "idle", "rub"] as const) {
      const g = spawnGrain(rnd, 100, 50, kind, white);
      expect(Math.abs(g.x - 100)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(g.y - 50)).toBeLessThanOrEqual(1.5);
      expect(g.age).toBe(0);
      expect(g.life).toBeGreaterThanOrEqual(1.6);
      expect(g.life).toBeLessThanOrEqual(4);
      expect(g.rgb).toEqual(white);
      if (kind === "idle") expect(g.vy).toBeGreaterThanOrEqual(0);
    }
  });
  it("a big clump is fainter than a fine crumb (every size, whatever the shared seed has reached)", () => {
    const fixed = (v: number) => () => v;
    const clump = spawnGrain(fixed(0.99), 0, 0, "write", white), crumb = spawnGrain(fixed(0.2), 0, 0, "write", white);
    expect(clump.size).toBeGreaterThan(2.5);
    expect(clump.alpha).toBeLessThanOrEqual(0.65);
    expect(crumb.size).toBeLessThanOrEqual(2.5);
    expect(crumb.alpha).toBeGreaterThanOrEqual(0.55);
  });
  it("falls, slows in the air, and is gone at the end of its life", () => {
    let g: Grain | null = { x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, size: 1, alpha: 1, seed: 0, rgb: white };
    const ys: number[] = [];
    for (let i = 0; i < 59 && g; i++) { g = stepGrain(g, 1 / 60); if (g) ys.push(g.y); }
    ys.slice(1).forEach((y, i) => expect(y).toBeGreaterThan(ys[i]!));
    expect(stepGrain({ x: 0, y: 0, vx: 0, vy: 0, age: 0.99, life: 1, size: 1, alpha: 1, seed: 0, rgb: white }, 0.02)).toBeNull();
  });
  it("settles on the floor and stays there; a bad step changes nothing and returns the same grain", () => {
    let g: Grain | null = { x: 10, y: 95, vx: 20, vy: 200, age: 0, life: 5, size: 2, alpha: 1, seed: 1, rgb: white };
    for (let i = 0; i < 30 && g; i++) g = stepGrain(g, 1 / 60, 100);
    expect(g!.y).toBe(100);
    expect([g!.vx, g!.vy]).toEqual([0, 0]);
    const same = { ...g! };
    for (const dt of [0, -1, NaN, Infinity]) expect(stepGrain(same, dt)).toBe(same);
  });
  it("a long frame is cut to a short step, so a stall doesn't throw dust across the screen", () => {
    const g: Grain = { x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 5, size: 1, alpha: 1, seed: 0, rgb: white };
    expect(stepGrain(g, 5)!.age).toBeCloseTo(0.05);
  });
  it("fades in fast and out slowly; never above its own alpha", () => {
    const g = (age: number): Grain => ({ x: 0, y: 0, vx: 0, vy: 0, age, life: 2, size: 1, alpha: 0.8, seed: 0, rgb: white });
    expect(grainAlpha(g(0))).toBe(0);
    expect(grainAlpha(g(2))).toBe(0);
    const mid = [0.2, 0.6, 1, 1.4, 1.8].map((a) => grainAlpha(g(a)));
    mid.forEach((a) => { expect(a).toBeGreaterThan(0); expect(a).toBeLessThanOrEqual(0.8); });
    mid.slice(1).forEach((a, i) => expect(a).toBeLessThan(mid[i]!));
  });
});

describe("the bento's live tiles", () => {
  it("a line goes to the lane it belongs in; dropping it on the other lane says it was moved; no lane, no change", () => {
    expect(settle("draw", "draw")).toEqual({ lane: "draw", moved: false });
    expect(settle("skip", "draw")).toEqual({ lane: "draw", moved: true });
    expect(settle("draw", "skip")).toEqual({ lane: "skip", moved: true });
    expect(settle(null, "skip")).toEqual({ lane: null, moved: false });
  });
  it("the pile turns over front to back and keeps every paper", () => {
    expect(turnOver(["a", "b", "c", "d"])).toEqual(["b", "c", "d", "a"]);
    expect(turnOver(turnOver(turnOver(turnOver(["a", "b", "c", "d"]))))).toEqual(["a", "b", "c", "d"]);
    expect(turnOver([])).toEqual([]);
    expect(turnOver(["a"])).toEqual(["a"]);
    const p = ["a", "b"] as const;
    turnOver(p);
    expect(p).toEqual(["a", "b"]);
  });
  it("further back in the pile is higher, smaller and stacked lower; bad places are the front", () => {
    const ps = [0, 1, 2, 3].map(pilePose);
    ps.slice(1).forEach((p, i) => { expect(p.y).toBeLessThan(ps[i]!.y); expect(p.scale).toBeLessThan(ps[i]!.scale); expect(p.z).toBeLessThan(ps[i]!.z); });
    expect(pilePose(0)).toEqual({ x: 0, y: -0, rotate: -2, scale: 1, z: 10 });
    expect(pilePose(-3)).toEqual(pilePose(0));
    expect(pilePose(NaN)).toEqual(pilePose(0));
    expect(pilePose(9).scale).toBeCloseTo(1 - 3 * 0.045);
  });
});
