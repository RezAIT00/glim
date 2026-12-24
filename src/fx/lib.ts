// Shared parts of all effects: pools of instanced quads that move on the graphics card, and light for them. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';

/** Uniforms every effect shares. Times are effect seconds (stand still in the pause menu). */
export const FX = {
  uNow: { value: 0 },
  uPx: { value: new THREE.Vector4(1920, 1080, 1, 1) },       // picture size in pixels, projection scale x, y
  uDepth: { value: null as THREE.Texture | null },            // depth of the frame before
  uPrevVP: { value: new THREE.Matrix4() }, uPrevInv: { value: new THREE.Matrix4() }, uPrevCam: { value: new THREE.Vector4(.1, 6000, 1, 1) },
  uWind: { value: new THREE.Vector3(.45, 0, .14) },
  uChest: { value: new THREE.Vector3() }, uFootL: { value: new THREE.Vector3() }, uFootR: { value: new THREE.Vector3() },
  uCamVel: { value: new THREE.Vector3() },
  uTint: { value: new THREE.Vector4(1, 1, 1, 0) },
};

/** Sun and sky for a point in the air, cheap enough for the vertex shader. Same data as every wall. */
export const LIGHT_V = /* glsl */`
uniform vec3 gxSunDir; uniform vec3 gxSunCol; uniform highp sampler2D gxShB; uniform mat4 gxShSM; uniform vec4 gxShSP;
uniform highp sampler2D gxData; uniform highp sampler3D gxVol; uniform vec4 gxVolO; uniform vec4 gxVolS; uniform vec4 gxVolN; uniform vec4 gxFill; uniform int gxGlowN;
float fxSun(vec3 P) {
  if (gxShSP.w <= 0.) return 1.;
  vec3 c = (gxShSM * vec4(P + gxSunDir * .16, 1.)).xyz; if (any(lessThan(c, vec3(.001))) || any(greaterThan(c, vec3(.999)))) return 1.;
  float s = 0.; for (int i = 0; i < 4; i++) { vec2 o = vec2(i == 0 ? .09 : i == 1 ? -.09 : 0., i == 2 ? .09 : i == 3 ? -.09 : 0.); s += step(c.z, textureLod(gxShB, c.xy + o * gxShSP.xy, 0.).r); }   // the plain copy: comparing samplers do not exist in Direct3D vertex shaders
  return s * .25;
}
/** R0 = mean light from all sides, D* = where it comes from, per colour. */
void fxSky(vec3 P, out vec3 R0, out vec3 Dr, out vec3 Dg, out vec3 Db) {
  R0 = texelFetch(gxData, ivec2(0, 0), 0).rgb; vec3 x = texelFetch(gxData, ivec2(1, 0), 0).rgb, y = texelFetch(gxData, ivec2(2, 0), 0).rgb, z = texelFetch(gxData, ivec2(3, 0), 0).rgb, i = 1. / max(R0, vec3(1e-4));
  Dr = vec3(x.r, y.r, z.r) * i.r; Dg = vec3(x.g, y.g, z.g) * i.g; Db = vec3(x.b, y.b, z.b) * i.b;
  if (gxVolO.w > .5) {
    vec3 g = (P - gxVolO.xyz) * gxVolS.xyz, e = max(-g, g - (gxVolN.xyz - 1.)); float o = clamp(max(max(e.x, e.z) * .12, e.y * .2), 0., 1.);
    if (o < 1.) {
      g = clamp(g, vec3(0.), gxVolN.xyz - 1.); vec2 uv = vec2((g.x + .5) / gxVolN.x, (g.z + .5) / gxVolN.z); float d = 1. / (gxVolN.y * 4.), h = g.y + .5;
      vec3 a = textureLod(gxVol, vec3(uv, h * d), 0.).rgb; R0 = mix(a * a * gxVolS.w, R0, o);
      Dr = mix(textureLod(gxVol, vec3(uv, (h + gxVolN.y) * d), 0.).xyz * 2. - 1., Dr, o); Dg = mix(textureLod(gxVol, vec3(uv, (h + gxVolN.y * 2.) * d), 0.).xyz * 2. - 1., Dg, o); Db = mix(textureLod(gxVol, vec3(uv, (h + gxVolN.y * 3.) * d), 0.).xyz * 2. - 1., Db, o);
      float l = dot(R0, vec3(.2126, .7152, .0722)); R0 = mix(R0, vec3(l), gxFill.w * (1. - o)) * mix(clamp(gxFill.x * pow(gxFill.y / max(l, .002), gxFill.z), 1., 5.), 1., o);   // shade opened up exactly like gxProbe in render/glsl.ts does it for every wall; without it, things in a street are 3 to 4 times too dark
    }
  }
}
/** Light on a small thing with normal n. */
vec3 fxAmb(vec3 R0, vec3 Dr, vec3 Dg, vec3 Db, vec3 n) { return R0 * max(vec3(.12), 1. + 1.35 * vec3(dot(Dr, n), dot(Dg, n), dot(Db, n))); }
/** The small warm lights (chest flame, lamps). */
vec3 fxGlows(vec3 P) {
  vec3 s = vec3(0.); for (int i = 0; i < gxGlowN; i++) { vec4 g = texelFetch(gxData, ivec2(52 + i * 2, 0), 0); vec3 d = g.xyz - P; float l = dot(d, d), r2 = g.w * g.w; if (l < r2) { float f = clamp(1. - l * l / (r2 * r2), 0., 1.); s += texelFetch(gxData, ivec2(53 + i * 2, 0), 0).rgb * f * f / (l + .3); } }
  return s;
}
`;
/** Distance to what stands behind, from the frame before. */
export const DEPTH_F = /* glsl */`
uniform highp sampler2D uDepth; uniform mat4 uPrevVP; uniform vec4 uPrevCam;
float fxBehind(vec3 P) {
  vec4 q = uPrevVP * vec4(P, 1.); if (q.w <= .01) return 9.; vec2 u = q.xy / q.w * .5 + .5; if (any(lessThan(u, vec2(0.))) || any(greaterThan(u, vec2(1.)))) return 9.;
  float d = textureLod(uDepth, u * uPrevCam.zw, 0.).r; return uPrevCam.x * uPrevCam.y / (uPrevCam.y - d * (uPrevCam.y - uPrevCam.x)) - q.w;
}`;
export const HASH = /* glsl */`
float h11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
vec3 h31(float p) { vec3 q = fract(vec3(p) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }`;
/** Colour of glowing gas or a spark: 0 dark red .. 1 yellow white. Linear light. */
export const HEAT = /* glsl */`
uniform vec4 uTint; // colour of the flame the player chose, how much of it
vec3 heat(float t) { t = clamp(t, 0., 1.2); vec3 c = vec3(1., .10 + .52 * pow(t, 1.35), .008 + .30 * pow(t, 3.2)) * (.35 + 1.1 * t * t); float l = dot(c, vec3(.45, .45, .10)); return mix(c, (uTint.rgb * 1.7 + .25 * t * t) * l, uTint.w); }`;

let U: Record<string, THREE.IUniform> = {};
export function useLight(ctx: GameContext) { U = ctx.services.light?.uniforms ?? {}; }
export function lightUniforms(): Record<string, THREE.IUniform> { const o: Record<string, THREE.IUniform> = {}; for (const k of ['gxSunDir', 'gxSunCol', 'gxShB', 'gxShSM', 'gxShSP', 'gxData', 'gxVol', 'gxVolO', 'gxVolS', 'gxVolN', 'gxFill', 'gxGlowN']) if (U[k]) o[k] = U[k]; return o; }
/** Fine even noise for ray marching. */
export const blueUniform = (): Record<string, THREE.IUniform> => ({ gxBlueT: U.gxBlueT ?? { value: null } });
export const depthUniforms = () => ({ uDepth: FX.uDepth, uPrevVP: FX.uPrevVP, uPrevCam: FX.uPrevCam });

/** See-through things that also take light away: colour already multiplied by opacity. Contact shadows leave them alone. */
export const PREMULT = { transparent: true, depthWrite: false, toneMapped: false, fog: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor } as const;
/** Multiplies what is there: marks keep the light and shadow of their surface. */
export const MULTIPLY = { transparent: true, depthWrite: false, toneMapped: false, fog: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;

const QUAD = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
/** A ring of instances. Written once when something starts; the vertex shader moves them. No garbage. */
export class Pool {
  readonly data: Float32Array; readonly mesh: THREE.Mesh; readonly stride: number;
  private buf: THREE.InstancedInterleavedBuffer; private geo: THREE.InstancedBufferGeometry; private head = 0; private high = 0; private lo = 1e9; private hi = -1; private until = -1; cap: number; private limit: number; private warm = 3;
  constructor(name: string, cap: number, vec4s: number, mat: THREE.Material, order: number, base?: THREE.BufferGeometry) {
    this.cap = this.limit = cap; this.stride = vec4s * 4; this.data = new Float32Array(cap * this.stride); const g = (this.geo = new THREE.InstancedBufferGeometry());
    if (base) { g.index = base.index; for (const k in base.attributes) g.setAttribute(k, base.attributes[k]); } else { g.setAttribute('position', new THREE.BufferAttribute(QUAD, 3)); g.setIndex([0, 1, 2, 0, 2, 3]); }
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, this.stride, 1); this.buf.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < vec4s; i++) g.setAttribute('a' + i, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)); g.instanceCount = 1;
    this.mesh = new THREE.Mesh(g, mat); this.mesh.name = 'fx_' + name; this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = order; this.mesh.castShadow = false;
  }
  /** Fewer at once for the light preset. */
  setLimit(n: number) { this.limit = Math.max(1, Math.min(this.cap, n)); if (this.head >= this.limit) this.head = 0; }
  /** Room for one more: returns where to write. `end` = when it is over. */
  next(end: number): number { const i = this.head; this.head = (i + 1) % this.limit; if (i + 1 > this.high) this.high = i + 1; this.touch(i); if (end > this.until) this.until = end; return i * this.stride; }
  /** Slot i was changed. */
  touch(i: number) { if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i; }
  keep(end: number) { if (end > this.until) this.until = end; }
  clear() { this.data.fill(0); this.lo = 0; this.hi = this.cap - 1; this.until = -1; this.head = this.high = 0; }
  flush(now: number) {
    if (now > this.until) { this.head = 0; this.high = 0; }
    if (this.hi >= 0) { this.buf.clearUpdateRanges(); this.buf.addUpdateRange(this.lo * this.stride, (this.hi - this.lo + 1) * this.stride); this.buf.needsUpdate = true; this.lo = 1e9; this.hi = -1; }
    if (this.warm > 0) { this.warm--; this.mesh.visible = true; this.geo.instanceCount = 1; if (this.high < 1) return; }   // drawn empty a few times, so nothing has to load at the first jump
    this.geo.instanceCount = Math.max(1, this.high); this.mesh.visible = this.warm > 0 || now <= this.until;
  }
  get live() { return this.high; }
}

/** Own random numbers: the simulation's must not change because of dust. */
let seed = 97; export const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const rr = (a: number, b: number) => a + (b - a) * rnd();
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const ss = (a: number, b: number, x: number) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function texture(ctx: GameContext, file: string, o: { mips?: boolean; alpha?: boolean } = {}): THREE.Texture {
  const t = new THREE.Texture(); t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.premultiplyAlpha = false; t.generateMipmaps = o.mips !== false; t.minFilter = o.mips !== false ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 2;
  const url = ctx.services.assets?.url('fx/' + file) ?? new URL('fx/' + file, document.baseURI).href;
  fetch(url).then((r) => { if (!r.ok) throw new Error(file + ' HTTP ' + r.status); return r.blob(); }).then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })).then((b) => { t.image = b; t.needsUpdate = true; ctx.renderer.initTexture(t); }).catch((e) => ctx.warn('fx texture', e));
  return t;
}
