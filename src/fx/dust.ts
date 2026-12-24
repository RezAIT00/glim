// Soft dust, smoke and steam: puffs lit from six sides by the real sun, its shadows and the baked sky light. One draw call. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { DEPTH_F, FX, HASH, LIGHT_V, PREMULT, Pool, depthUniforms, lightUniforms, rnd, texture } from './lib';

const VERT = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3; attribute vec4 a4;
// a0 start, birth; a1 speed, life; a2 size at start, size at end, drag, rise (m/s2); a3 colour, opacity; a4 seed, turn, wind, age at start 0..1
uniform float uNow; uniform vec3 uWind; ${LIGHT_V}${HASH}
varying vec2 vUv0; varying vec2 vUv1; varying float vMix; varying float vA; varying vec3 vP; varying vec3 vLit; varying vec3 vL; varying vec3 vR0; varying vec3 vAx; varying vec3 vAy; varying vec3 vAz; varying vec3 vC; varying float vSoft;
void main() {
  float t = uNow - a0.w, life = a1.w, u = t / max(life, 1e-3);
  if (t < 0. || u >= 1. || life <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float k = a2.z, e = (1. - exp(-k * t)) / k; vec3 h = h31(a4.x);
  vec3 P = a0.xyz + a1.xyz * e + vec3(0., a2.w, 0.) * (t - e) / k + uWind * a4.z * max(0., t - e);
  P += .16 * a2.y * (h - .5) * sin(t * (1.3 + h.yzx * 1.7) + h.zxy * 6.28) * min(1., t * 2.);           // slow eddies
  float grow = 1. - exp(-t * (1.6 + k * .6)), size = mix(a2.x, a2.y, grow) * (1. + .25 * u);
  float ang = a4.x * 6.2832 + a4.y * (1. - exp(-t * 2.)) , ca = cos(ang), sa = sin(ang);
  vec3 X = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), Y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), Z = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 R = X * ca + Y * sa, T = Y * ca - X * sa; vec2 c = position.xy; if (h.x > .5) { c.x = -c.x; R = -R; }
  vP = P + (R * position.x * (h.x > .5 ? -1. : 1.) + T * position.y) * size; vec4 mv = viewMatrix * vec4(vP, 1.); gl_Position = projectionMatrix * mv;
  // which picture: row = one of four puffs, column = age
  float age = mix(a4.w, 1., pow(u, .8)) * 5., f = floor(min(age, 4.)); vMix = min(age - f, 1.); float row = floor(h.y * 3.999); vec2 q = vec2(position.x * .5 + .5, .5 - position.y * .5);
  vUv0 = (vec2(f, row) + q) / vec2(6., 4.); vUv1 = (vec2(f + 1., row) + q) / vec2(6., 4.);
  float d = -(viewMatrix * vec4(P, 1.)).z; vA = a3.w * smoothstep(0., .06, t) * pow(1. - u, 1.35) * smoothstep(size * .35 + .12, size * 1.1 + .7, d); vSoft = .10 + size * .45;
  // light: at each corner, so a shadow edge can cross a puff
  vec3 L = gxSunDir, D0, Dr, Dg, Db; vL = vec3(dot(L, R), dot(L, T), dot(L, Z)); float sun = fxSun(mix(P, vP, .8)); vA *= 1. - .42 * sun;   // in full sun a thin veil shows already, in the shade it takes more
  fxSky(P + vec3(0., .1, 0.), D0, Dr, Dg, Db); D0 = mix(vec3(dot(D0, vec3(.25, .6, .15))), D0, .55);   // light from many bounces inside the cloud loses its tint
 
  float fwd = pow(max(0., -vL.z), 4.); vLit = gxSunCol * .3183 * sun * (.85 + 1.5 * fwd);          // dust glows when the sun is behind it
  vR0 = D0 + fxGlows(P) * .10; vAx = D0 * 1.35 * vec3(dot(Dr, R), dot(Dg, R), dot(Db, R)); vAy = D0 * 1.35 * vec3(dot(Dr, T), dot(Dg, T), dot(Db, T)); vAz = D0 * 1.35 * vec3(dot(Dr, Z), dot(Dg, Z), dot(Db, Z)); vC = a3.rgb;
}`;
const FRAG = /* glsl */`
uniform sampler2D tA; uniform sampler2D tB; ${DEPTH_F}
varying vec2 vUv0; varying vec2 vUv1; varying float vMix; varying float vA; varying vec3 vP; varying vec3 vLit; varying vec3 vL; varying vec3 vR0; varying vec3 vAx; varying vec3 vAy; varying vec3 vAz; varying vec3 vC; varying float vSoft;
void main() {
  vec4 a = mix(texture2D(tA, vUv0), texture2D(tA, vUv1), vMix); float al = a.a * (.35 + .65 * a.a) * vA; if (al < .0025) discard;
  al *= clamp(fxBehind(vP) / vSoft, 0., 1.); if (al < .0025) discard;
  vec4 b = mix(texture2D(tB, vUv0), texture2D(tB, vUv1), vMix); vec3 L = vL, q = L * L;
  float s = (L.x > 0. ? a.r : b.r) * q.x + (L.y > 0. ? a.g : b.g) * q.y + (L.z > 0. ? b.b : a.b) * q.z;
  vec3 amb = (vR0 * (a.r + b.r + a.g + b.g + a.b + b.b) + vAx * (a.r - b.r) + vAy * (a.g - b.g) + vAz * (b.b - a.b)) * .1667;
  gl_FragColor = vec4(vC * (vLit * s + max(amb, vec3(0.)) * 1.5) * al, al);
}`;

export class Dust {
  pool: Pool; private n = 0;
  constructor(ctx: GameContext, cap: number) {
    const m = new THREE.ShaderMaterial({ name: 'fx_dust', vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...lightUniforms(), ...depthUniforms(), uNow: FX.uNow, uWind: FX.uWind, tA: { value: texture(ctx, 'dust_a.webp') }, tB: { value: texture(ctx, 'dust_b.webp') } }, ...PREMULT });
    this.pool = new Pool('dust', cap, 5, m, 20);
  }
  /** One puff. drag 1/s, rise m/s2 (warm air), wind = how much it drifts, age = how torn it is at the start. */
  puff(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, r: number, g: number, b: number, alpha: number, drag: number, rise = 0, wind = 1, age = 0.1, delay = 0) {
    if (alpha < 0.004) return; const p = this.pool, i = p.next(now + delay + life), d = p.data;
    d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = now + delay; d[i + 4] = vx; d[i + 5] = vy; d[i + 6] = vz; d[i + 7] = life; d[i + 8] = size0; d[i + 9] = size1; d[i + 10] = drag; d[i + 11] = rise;
    d[i + 12] = r; d[i + 13] = g; d[i + 14] = b; d[i + 15] = alpha; d[i + 16] = (this.n = (this.n + 1) % 4096) * 0.6180339 % 1 * 97 + 1; d[i + 17] = (rnd() - 0.5) * 1.8; d[i + 18] = wind; d[i + 19] = age;
  }
}
