// Dust flakes, drawn with WebGL: no round dots. Each mote is a point sprite whose shader cuts an irregular flake from
// it: a jagged outline from a few seeded harmonics, flattened and turned by its own tumble; the bigger ones are
// clumps of two or three lobes; a grainy inside. As a flake turns it catches the light and dims again (the glint),
// fast ones smear along their path (motion blur), and the near ones are soft, out of focus. Used by the background
// dust (./Dust.tsx) and the chalk's own dust (./chalkGl.ts). One vertex is FLOATS numbers, written by `pack`.

export const FLOATS = 12;

const VS = `attribute vec2 aPos;attribute float aSize;attribute float aAlpha;attribute vec3 aCol;
attribute float aSeed;attribute float aRot;attribute float aDir;attribute float aStretch;attribute float aBlur;
uniform vec2 uRes;
varying float vA;varying vec3 vC;varying float vSeed;varying float vRot;varying float vDir;varying float vStretch;varying float vBlur;varying float vSize;
void main(){
  vec2 c=aPos/uRes*2.-1.;gl_Position=vec4(c.x,-c.y,0.,1.);
  // The sprite grows to hold the smear; the flake itself stays its size inside it.
  gl_PointSize=aSize*aStretch+2.;
  vA=aAlpha;vC=aCol;vSeed=aSeed;vRot=aRot;vDir=aDir;vStretch=aStretch;vBlur=aBlur;vSize=aSize;
}`;

const FS = `precision mediump float;
varying float vA;varying vec3 vC;varying float vSeed;varying float vRot;varying float vDir;varying float vStretch;varying float vBlur;varying float vSize;
float h(float n){return fract(sin(n)*43758.5453);}
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
mat2 R(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
// One jagged flake, radius 0..1 in its own frame.
float lobe(vec2 p,float s){
  p.y*=1.+h(s*7.1)*1.6;                       // flakes are flat, not balls
  float a=atan(p.y,p.x),r=length(p);
  float e=.62+.16*sin(a*3.+h(s)*6.3)+.11*sin(a*5.+h(s+1.)*6.3)+.07*sin(a*9.+h(s+2.)*6.3);
  float soft=mix(.05,.5,vBlur);
  return 1.-smoothstep(e-soft,e+soft*.25,r);
}
void main(){
  vec2 p=(gl_PointCoord-.5)*(vSize*vStretch+2.)/vSize*2.;   // back to the flake's own units
  // Motion blur: squeeze along the direction of travel.
  p=R(vDir)*p;p.x/=vStretch;p=R(-vDir)*p;
  p=R(vRot)*p;
  float m=lobe(p,vSeed);
  // A clump: more lobes beside the first, for the bigger motes only.
  float clump=smoothstep(3.,6.,vSize);
  if(clump>0.){
    vec2 o1=vec2(h(vSeed+3.)-.5,h(vSeed+4.)-.5)*1.1,o2=vec2(h(vSeed+5.)-.5,h(vSeed+6.)-.5)*1.2;
    m=max(m,lobe((p-o1)*1.7,vSeed+9.)*clump*.9);
    m=max(m,lobe((p-o2)*2.1,vSeed+13.)*clump*.75);
  }
  // Grain inside: chalk dust is crumbs, not a solid disc.
  float g=h2(floor((p+3.)*mix(5.,2.5,vBlur))+vSeed);
  m*=mix(.55,1.,g);
  // The glint as it tumbles through the light.
  float glint=.45+.55*pow(abs(sin(vRot*1.7+vSeed)),3.);
  float a=clamp(m*vA*glint,0.,1.);
  if(a<.004)discard;
  gl_FragColor=vec4(vC*a,a);
}`;

export function compile(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
  return p;
}

export interface Flake {
  /** Device px. */
  x: number; y: number;
  /** The flake's own size, device px. */
  size: number;
  alpha: number;
  rgb: readonly [number, number, number];
  seed: number;
  /** Tumble angle, radians. */
  rot: number;
  /** Velocity, device px per second (for the smear). */
  vx: number; vy: number;
  /** 0 sharp .. 1 out of focus. */
  blur: number;
}

/** Writes flake `f` at slot `n` of `arr`. The smear grows with speed, capped so a flake never becomes a line. */
export function pack(arr: Float32Array, n: number, f: Flake) {
  const speed = Math.hypot(f.vx, f.vy);
  const stretch = 1 + Math.min(2.2, speed / 260);
  arr.set([f.x, f.y, Math.max(1.2, f.size), f.alpha, f.rgb[0], f.rgb[1], f.rgb[2], f.seed, f.rot, Math.atan2(f.vy, f.vx), stretch, f.blur], n * FLOATS);
}

/** The flake program, bound to one GL context. */
export class Flakes {
  private prog: WebGLProgram;
  private buf: WebGLBuffer;
  private loc: Record<string, number>;
  constructor(private gl: WebGLRenderingContext) {
    this.prog = compile(gl, VS, FS);
    this.buf = gl.createBuffer()!;
    this.loc = Object.fromEntries(["aPos", "aSize", "aAlpha", "aCol", "aSeed", "aRot", "aDir", "aStretch", "aBlur"].map((k) => [k, gl.getAttribLocation(this.prog, k)]));
  }
  draw(arr: Float32Array, n: number, w: number, h: number) {
    if (n <= 0) return;
    const gl = this.gl, B = FLOATS * 4;
    gl.useProgram(this.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, arr.subarray(0, n * FLOATS), gl.DYNAMIC_DRAW);
    const at: [string, number, number][] = [["aPos", 2, 0], ["aSize", 1, 2], ["aAlpha", 1, 3], ["aCol", 3, 4], ["aSeed", 1, 7], ["aRot", 1, 8], ["aDir", 1, 9], ["aStretch", 1, 10], ["aBlur", 1, 11]];
    for (const [k, size, off] of at) {
      const l = this.loc[k]!;
      if (l < 0) continue;
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, B, off * 4);
    }
    gl.uniform2f(gl.getUniformLocation(this.prog, "uRes"), w, h);
    gl.drawArrays(gl.POINTS, 0, n);
    for (const [k] of at) { const l = this.loc[k]!; if (l >= 0) gl.disableVertexAttribArray(l); }
  }
  destroy() { this.gl.deleteProgram(this.prog); this.gl.deleteBuffer(this.buf); }
}
