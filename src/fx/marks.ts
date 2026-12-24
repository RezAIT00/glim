// Marks on floors and walls: shoe prints, scuffs, skids, blown dust. They multiply what is there, so light and shadow stay right. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { FX, LIGHT_V, MULTIPLY, Pool, depthUniforms, lightUniforms, texture } from './lib';

const VERT = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3; attribute vec4 a4;
// a0 middle, birth; a1 normal, life; a2 direction of texture U, cell; a3 half length U, half length V, pale 0..1, dark 0..1; a4 how much brighter dust is than the surface (rgb), fade in seconds
uniform float uNow; ${LIGHT_V} varying vec3 vP; varying vec4 vC; varying vec3 vN; varying vec3 vU; varying vec3 vV; varying vec4 vK; varying vec3 vR;
void main() {
  float t = uNow - a0.w, life = a1.w, u = t / max(life, 1e-3); if (t < 0. || u >= 1. || life <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 N = a1.xyz, X = normalize(a2.xyz - N * dot(N, a2.xyz)), Y = cross(N, X); vec3 p = a0.xyz + X * position.x * (a3.x + .06) + Y * position.y * (a3.y + .06) + N * .012; vP = p;
  vec4 mv = viewMatrix * vec4(p, 1.); mv.xyz *= 1. - min(.07 / max(.3, -mv.z), .12); gl_Position = projectionMatrix * mv;      // a little towards the eye: joints and gravel do not cut it
  float f = min(1., t / max(a4.w, .001)) * smoothstep(1., .55, u); vC = vec4(a0.xyz, a2.w); vN = N; vU = X / a3.x; vV = Y / a3.y; if (a2.w > 3.5) f *= fxSun(a0.xyz + gxSunDir * .5) * .85 + .15; vK = vec4(a3.zw * f, 0., 0.); vR = a4.rgb;
}`;
const FRAG = /* glsl */`
uniform sampler2D tM; uniform highp sampler2D uDepth; uniform mat4 uPrevVP; uniform mat4 uPrevInv; uniform vec4 uPrevCam; varying vec3 vP; varying vec4 vC; varying vec3 vN; varying vec3 vU; varying vec3 vV; varying vec4 vK; varying vec3 vR;
void main() {
  // the real surface at this pixel, from the depth of the frame before; the mark is laid onto that
  vec3 W = vP; float ok = 1.; vec4 q = uPrevVP * vec4(vP, 1.); vec2 u = q.xy / q.w * .5 + .5;
  if (q.w > .01 && all(greaterThan(u, vec2(0.))) && all(lessThan(u, vec2(1.)))) { float d = textureLod(uDepth, u * uPrevCam.zw, 0.).r; if (d > 0.) { vec4 w = uPrevInv * vec4(u * 2. - 1., d * 2. - 1., 1.); W = w.xyz / w.w; float h = dot(W - vC.xyz, vN); ok = smoothstep(.14, .07, abs(h)); } }
  vec3 r = W - vC.xyz; vec2 k = vec2(dot(r, vU), dot(r, vV)); if (ok < .01 || max(abs(k.x), abs(k.y)) > 1.) discard;
  vec2 c = vec2(mod(vC.w, 2.), floor(vC.w * .5)), uv = (c + clamp(vec2(k.x, -k.y) * .5 + .5, .004, .996)) * .5; vec2 g = fwidth(k) * 128.; vec3 m = vC.w > 3.5 ? vec3(0., pow(max(0., 1. - dot(k, k)), 1.6), 0.) : textureLod(tM, uv, clamp(log2(max(g.x, g.y) + 1e-4), 0., 6.)).rgb;
  float pale = m.r * vK.x * ok, dark = m.g * vK.y * ok; vec3 f = mix(vec3(1.), vR, pale) * (1. - .62 * dark); gl_FragColor = vec4(f, 1.);
}`;
export const CELL = { burst: 0, shoe: 1, scuff: 2, skid: 3, /** soft shade under a cloud of dust */ shade: 4 } as const;

export class Marks {
  pool: Pool;
  constructor(ctx: GameContext, cap: number) {
    const m = new THREE.ShaderMaterial({ name: 'fx_marks', vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...lightUniforms(), ...depthUniforms(), uPrevInv: FX.uPrevInv, uNow: FX.uNow, tM: { value: texture(ctx, 'marks.webp') } }, side: THREE.DoubleSide, ...MULTIPLY });
    this.pool = new Pool('marks', cap, 5, m, 2);
  }
  /** Returns the slot, so a skid can grow. */
  mark(now: number, cell: number, px: number, py: number, pz: number, n: THREE.Vector3, ux: number, uy: number, uz: number, halfU: number, halfV: number, pale: number, dark: number, r: number, g: number, b: number, life: number, fade = 0.03): number {
    const p = this.pool, i = p.next(now + life), d = p.data; d[i] = px; d[i + 1] = py; d[i + 2] = pz; d[i + 3] = now; d[i + 4] = n.x; d[i + 5] = n.y; d[i + 6] = n.z; d[i + 7] = life; d[i + 8] = ux; d[i + 9] = uy; d[i + 10] = uz; d[i + 11] = cell; d[i + 12] = halfU; d[i + 13] = halfV; d[i + 14] = pale; d[i + 15] = dark; d[i + 16] = r; d[i + 17] = g; d[i + 18] = b; d[i + 19] = fade; return i / p.stride;
  }
}
