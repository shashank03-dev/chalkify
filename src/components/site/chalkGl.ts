// Chalk, drawn with WebGL. The words stay real text in the page (selectable, read aloud, laid out by CSS); this takes
// each word's box and font, paints a mask of the letters (sharp in red, a soft smear in green) and shades it as chalk
// on a board: the board's tooth breaks the stroke where chalk skips over it, streaks run along the hand's direction,
// pressure comes and goes along the line, the edges are ragged, and a faint smear sits around the letters. Writing
// moves a ragged front through the words in order. Dust is a particle system in the same GL context: motes knocked off
// at the writing front, a slow sprinkle off the letters, and more where the pointer rubs them; they fall with drag,
// sway, and settle on a floor (the chalk tray) when there is one. The particle maths is in
// src/site/chalk.ts.
import { clamp01, grainAlpha, spawnGrain, stepGrain, type Grain, type GrainKind } from "@/site/chalk";
import { seeded } from "@/site/dust";
import { compile, Flakes, FLOATS, pack } from "./dustGl";

const MAX_WORDS = 16;
const MAX_GRAINS = 1200;

const QUAD_VS = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

const TEXT_FS = `precision highp float;
uniform sampler2D uMask;uniform vec2 uRes;uniform float uDpr;uniform float uSeed;
uniform vec4 uRect[${MAX_WORDS}];uniform float uReveal[${MAX_WORDS}];uniform vec3 uCol[${MAX_WORDS}];uniform int uCount;
float h(vec2 p){p=fract(p*vec2(123.34,456.21)+uSeed);p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n(p);p*=2.03;a*=.5;}return s;}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  vec2 q=px/uDpr;
  // Ragged edges: the mask is read through a little noise.
  vec2 d=(vec2(n(q*.45),n(q*.45+31.7))-.5)*1.7*uDpr;
  vec4 m=texture2D(uMask,(px+d)/uRes);
  float halo=texture2D(uMask,px/uRes).g;
  // Which word this is, and how far its writing front has come (the front itself wobbles).
  // A pixel inside a word's box belongs to that word; one in the margin round a box (the smear) to the nearest.
  float shown=0.;vec3 col=vec3(.965,.973,.988);float best=1e9;
  for(int i=0;i<${MAX_WORDS};i++){
    if(i>=uCount)break;
    vec4 r=uRect[i];
    vec2 c=clamp(px,r.xy,r.xy+r.zw);
    float dist=length(px-c);
    if(dist<best&&dist<=14.*uDpr){
      best=dist;
      float front=r.x+uReveal[i]*(r.z+28.*uDpr)-14.*uDpr+(fbm(vec2(q.y*.06,float(i)))-.5)*r.w*.35;
      shown=uReveal[i]>=1.?1.:smoothstep(front+3.*uDpr,front-5.*uDpr,px.x);
      col=uCol[i];
    }
  }
  if(shown<=0.)discard;
  // The board's tooth (fine), streaks along the stroke (stretched along the hand's slant) and pressure (slow).
  float tooth=n(q*1.15)*.55+n(q*.52+7.)*.45;
  vec2 s=mat2(.94,-.34,.34,.94)*q;
  float streak=n(vec2(s.x*.045,s.y*1.1));
  float press=fbm(q*.011+3.);
  float g=tooth*.55+streak*.45;
  float body=smoothstep(.4,.6,g+(m.r-.6)*.5+(press-.5)*.45)*m.r;
  float a=clamp(body*.96+halo*.07*(.6+tooth*.8),0.,1.)*shown;
  vec3 c=col*(.86+.2*tooth);
  gl_FragColor=vec4(c*a,a);
}`;

const STRETCH: [number, string][] = [[56, "ultra-condensed"], [68, "extra-condensed"], [81, "condensed"], [94, "semi-condensed"], [106, "normal"], [119, "semi-expanded"], [200, "expanded"]];
const stretchOf = (pct: string) => { const v = parseFloat(pct) || 100; return STRETCH.find(([up]) => v <= up)?.[1] ?? "normal"; };
const hex = (c: string): [number, number, number] => {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(c.trim());
  return m ? [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255] : [0.965, 0.973, 0.988];
};

interface Word { x: number; y: number; w: number; h: number; weight: number; col: [number, number, number] }

let able: boolean | null = null;
/** True when this browser can draw the chalk (WebGL available). Asked once per page. */
export function canChalk(): boolean {
  if (able === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl");
      able = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext(); // the probe's context, not one we draw with
    } catch { able = false; }
  }
  return able;
}

export class ChalkGl {
  private gl: WebGLRenderingContext;
  private text: WebGLProgram;
  private flakes: Flakes;
  private quad: WebGLBuffer;
  private tex: WebGLTexture;
  private words: Word[] = [];
  private reveal: number[] = [];
  private maskData: Uint8ClampedArray | null = null;
  private mw = 0; private mh = 0;
  private dpr = 1; private cw = 0; private ch = 0;
  private grains: Grain[] = [];
  private rnd = seeded(11);
  private progress = 0;
  private dirty = true;
  private dustArr = new Float32Array(MAX_GRAINS * FLOATS);
  /** The floor dust settles on, in css px from the canvas top (Infinity: it falls away). */
  floor = Infinity;
  /** Dust off the letters while nothing happens, per second. */
  sprinkle = 5;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl || gl.isContextLost()) throw new Error("no webgl");
    this.gl = gl;
    this.text = compile(gl, QUAD_VS, TEXT_FS);
    this.flakes = new Flakes(gl);
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.tex = gl.createTexture()!;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Measure the words (elements in reading order) against the canvas and paint the letters' mask. */
  layout(els: HTMLElement[]) {
    const box = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, devicePixelRatio || 1);
    const max = 4096;
    this.cw = box.width; this.ch = box.height;
    const W = Math.max(1, Math.min(max, Math.round(box.width * this.dpr))), H = Math.max(1, Math.min(max, Math.round(box.height * this.dpr)));
    this.canvas.width = W; this.canvas.height = H;
    const sx = W / Math.max(1, box.width), sy = H / Math.max(1, box.height);
    const mask = document.createElement("canvas");
    mask.width = W; mask.height = H;
    const ctx = mask.getContext("2d", { willReadFrequently: true })!;
    this.words = [];
    for (const el of els.slice(0, MAX_WORDS)) {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (r.width < 1 || r.height < 1) continue;
      const size = parseFloat(cs.fontSize) * sy;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
      const c2 = ctx as Omit<CanvasRenderingContext2D, "fontStretch" | "letterSpacing"> & { fontStretch?: string; letterSpacing?: string };
      if ("fontStretch" in c2) c2.fontStretch = stretchOf(cs.fontStretch);
      if ("letterSpacing" in c2) c2.letterSpacing = cs.letterSpacing === "normal" ? "0px" : `${parseFloat(cs.letterSpacing) * sx}px`;
      const raw = el.textContent ?? "";
      const word = cs.textTransform === "uppercase" ? raw.toUpperCase() : raw;
      const mt = ctx.measureText(word);
      const asc = mt.fontBoundingBoxAscent ?? mt.actualBoundingBoxAscent, desc = mt.fontBoundingBoxDescent ?? mt.actualBoundingBoxDescent;
      const x = (r.left - box.left) * sx, y = (r.top - box.top) * sy, w = r.width * sx, h = r.height * sy;
      const base = y + (h - (asc + desc)) / 2 + asc;
      // Whatever the canvas makes of the font's width, the word fills the box the page gave it.
      const fit = mt.width > 0 ? w / mt.width : 1;
      const draw = (style: string, blur: number) => {
        ctx.save();
        ctx.fillStyle = style;
        if (blur) { ctx.shadowColor = style; ctx.shadowBlur = blur; ctx.shadowOffsetX = 20000; ctx.translate(-20000, 0); }
        ctx.translate(x, base); ctx.scale(fit, 1); ctx.fillText(word, 0, 0);
        ctx.restore();
      };
      ctx.globalCompositeOperation = "lighter";
      draw("rgb(0 255 0)", 14 * this.dpr);
      draw("rgb(255 0 0)", 0);
      this.words.push({ x, y, w, h, weight: Math.max(1, [...raw].length), col: hex(el.dataset.chalkWord || "") });
    }
    const img = ctx.getImageData(0, 0, W, H);
    this.maskData = img.data; this.mw = W; this.mh = H;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    // Premultiplied, so the smear's soft edge stays soft (unpremultiplied, every touched pixel reads as full green).
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.viewport(0, 0, W, H);
    this.setProgress(this.progress, false);
    this.dirty = true;
  }

  /** Overall writing progress, 0..1: the words are written in order, each in its share by length. */
  setProgress(p: number, dust = true) {
    const prev = this.reveal.slice();
    this.progress = p;
    const total = this.words.reduce((s, w) => s + w.weight, 0) || 1;
    let at = 0;
    this.reveal = this.words.map((w) => { const k = clamp01(p) * total - at; at += w.weight; return Math.min(1, Math.max(0, k / w.weight)); });
    // Dust off the writing front, as much as was written this step.
    if (dust) this.words.forEach((w, i) => {
      const was = prev[i] ?? 0, now = this.reveal[i]!;
      if (now <= was) return;
      const n = Math.min(40, Math.ceil((now - was) * w.weight * 6));
      for (let k = 0; k < n; k++) this.knock(w.x + (was + (now - was) * this.rnd()) * w.w, w, "write");
    });
    this.dirty = true;
  }

  /** A grain off the letters at column x (device px) of word `w`, if a letter is there. */
  private knock(x: number, w: Word, kind: GrainKind) {
    if (!this.maskData || this.grains.length >= MAX_GRAINS) return;
    for (let t = 0; t < 8; t++) {
      const y = w.y + this.rnd() * w.h, ix = Math.round(x), iy = Math.round(y);
      if (ix < 0 || iy < 0 || ix >= this.mw || iy >= this.mh) continue;
      if (this.maskData[(iy * this.mw + ix) * 4]! > 140) {
        this.grains.push(spawnGrain(this.rnd, ix / this.dpr, iy / this.dpr, kind, [w.col[0], w.col[1], w.col[2]]));
        return;
      }
    }
  }

  /** The pointer rubbing at (x, y) css px over the canvas, moving `speed` px. */
  rub(x: number, y: number, speed: number) {
    if (!this.maskData) return;
    const ix = Math.round(x * this.dpr), iy = Math.round(y * this.dpr);
    const w = this.words.find((w, i) => (this.reveal[i] ?? 0) > 0 && ix >= w.x && ix <= w.x + w.w && iy >= w.y && iy <= w.y + w.h);
    if (!w) return;
    const n = Math.min(10, Math.ceil(speed / 6));
    for (let k = 0; k < n; k++) this.knock(ix + (this.rnd() - 0.5) * 18 * this.dpr, w, "rub");
  }

  /** Advance the dust by dt seconds and draw. */
  frame(dt: number) {
    const gl = this.gl;
    // A slow sprinkle off whatever is written.
    if (this.sprinkle > 0 && this.words.length) {
      let budget = this.sprinkle * dt;
      while (budget > 0) {
        if (this.rnd() < budget) {
          const i = Math.floor(this.rnd() * this.words.length), w = this.words[i]!, k = this.reveal[i] ?? 0;
          if (k > 0) this.knock(w.x + this.rnd() * k * w.w, w, "idle");
        }
        budget -= 1;
      }
    }
    const next: Grain[] = [];
    for (const g of this.grains) { const s = stepGrain(g, dt, this.floor); if (s) next.push(s); }
    this.grains = next;
    if (!this.dirty && !this.grains.length) return;
    this.dirty = false;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // The letters.
    gl.useProgram(this.text);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const a = gl.getAttribLocation(this.text, "a");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(this.text, n);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(u("uMask"), 0);
    gl.uniform2f(u("uRes"), this.canvas.width, this.canvas.height);
    gl.uniform1f(u("uDpr"), this.dpr);
    gl.uniform1f(u("uSeed"), 0.37);
    gl.uniform1i(u("uCount"), this.words.length);
    const rects = new Float32Array(MAX_WORDS * 4), rev = new Float32Array(MAX_WORDS), cols = new Float32Array(MAX_WORDS * 3);
    this.words.forEach((w, i) => { rects.set([w.x, w.y, w.w, w.h], i * 4); rev[i] = this.reveal[i] ?? 0; cols.set(w.col, i * 3); });
    gl.uniform4fv(u("uRect"), rects);
    gl.uniform1fv(u("uReveal"), rev);
    gl.uniform3fv(u("uCol"), cols);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(a);
    // The dust.
    if (!this.grains.length) return;
    this.dirty = true; // keep drawing while dust moves
    const arr = this.dustArr, d = this.dpr;
    let n = 0;
    for (const g of this.grains) {
      const al = grainAlpha(g);
      if (al <= 0.003) continue;
      // Near the board the dust is in focus; the odd big clump is a little soft.
      pack(arr, n++, { x: g.x * d, y: g.y * d, size: g.size * d * 1.6, alpha: al, rgb: g.rgb, seed: g.seed, rot: g.rot ?? 0, vx: g.vx * d, vy: g.vy * d, blur: g.size > 3 ? 0.35 : 0.08 });
    }
    this.flakes.draw(arr, n, this.canvas.width, this.canvas.height);
  }

  /** Busy: dust still moving or a redraw pending. */
  get busy() { return this.dirty || this.grains.length > 0; }
  get layoutSize() { return { w: this.cw, h: this.ch }; }

  destroy() {
    const gl = this.gl;
    gl.deleteTexture(this.tex); gl.deleteBuffer(this.quad);
    gl.deleteProgram(this.text); this.flakes.destroy();
    // Not loseContext(): the canvas keeps its one context for life, and a remount (React's dev double run) reuses it.
  }
}
