// Small solid things: stone crumbs, gravel, splinters, leaves, grass, feathers. They bounce on the real collision world:
// the processor only computes each bounce once, the graphics card does the flying in between. Two draw calls. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { FX, HASH, LIGHT_V, Pool, lightUniforms, rnd, rr, texture } from './lib';

const ATTR = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3; attribute vec4 a4;
// a0 start of this hop, time; a1 speed, gravity (or falling speed when it flutters); a2 end of this hop, turns, gone at, born; a3 colour, size m; a4 cell, seed, flutter m, narrow
uniform float uNow; uniform vec3 uWind; ${LIGHT_V}${HASH}
mat3 turn(vec3 k, float a) { float c = cos(a), s = sin(a); vec3 q = k * (1. - c); return mat3(q.x * k + vec3(c, k.z * s, -k.y * s), q.y * k + vec3(-k.z * s, c, k.x * s), q.z * k + vec3(k.y * s, -k.x * s, c)); }
bool place(out vec3 P, out mat3 M, out float S) {
  if (uNow < a2.w || uNow >= a2.z || a2.z <= 0.) return false;
  float T = max(a2.x - a0.w, 1e-3), t = clamp(uNow - a0.w, 0., T), left = 1. - t / T; vec3 h = h31(a4.y); S = a3.w * smoothstep(0., .5, a2.z - uNow); float yaw = h.y * 6.2832;
  if (a4.z > 0.) { // leaf or feather: rocks from side to side while it sinks
    float w = 3.2 + 2.2 * h.x, ph = h.z * 6.28, near = min(1., left * T * 1.2), sw = sin(t * w + ph); vec2 d = vec2(cos(yaw), sin(yaw));
    P = a0.xyz + a1.xyz * (1. - exp(-2.2 * t)) / 2.2 - vec3(0., a1.w * (t - (1. - exp(-2.2 * t)) / 2.2), 0.); P.xz += d * (sw - sin(ph)) * a4.z * near; P.y += a4.z * .22 * cos(t * w * 2. + ph * 2.) * near;
    M = turn(vec3(-d.y, 0., d.x), -cos(t * w + ph) * .9 * near) * turn(vec3(0., 1., 0.), yaw + t * a2.y * near) * turn(vec3(1., 0., 0.), .5 * near * sin(t * 1.7 + ph));
  } else { P = a0.xyz + a1.xyz * t + vec3(0., .5 * a1.w * t * t, 0.); vec3 ax = normalize(vec3(h.x - .5, .25 * (h.z - .5), h.y - .5) + 1e-3); M = turn(ax, a2.y * 6.2832 * left) * turn(vec3(0., 1., 0.), yaw); }
  return true;
}`;
const CHIP_V = /* glsl */`${ATTR}
varying vec3 vC;
void main() {
  vec3 P; mat3 M; float S; if (!place(P, M, S)) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 h = h31(a4.y + 3.), k = vec3(.55 + .6 * h.x, .40 + .35 * h.y, .55 + .6 * h.z); k = mix(k, vec3(.22, .16, 1.7), a4.w); vec3 p = P + M * (position * k) * S, N = normalize(M * (normal / k));
  vec3 D0, Dr, Dg, Db; fxSky(P + vec3(0., .1, 0.), D0, Dr, Dg, Db); float n = max(dot(N, gxSunDir), 0.); vC = a3.rgb * (gxSunCol * .3183 * n * fxSun(P) + fxAmb(D0, Dr, Dg, Db, N) + fxGlows(P) * .16) * (.8 + .4 * h.x); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;
const CHIP_F = `varying vec3 vC; void main() { gl_FragColor = vec4(vC, .6); }`;
const CARD_V = /* glsl */`${ATTR}
varying vec3 vC; varying vec2 vUv2;
void main() {
  vec3 P; mat3 M; float S; if (!place(P, M, S)) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 h = h31(a4.y + 3.); vec3 q = vec3(position.x, 0., position.z); float curl = (.10 + .35 * h.x) * (h.y > .5 ? 1. : -.4); q.y = curl * (q.x * q.x * .9 + q.z * q.z * .5) + .03; vec3 n = normalize(vec3(-1.8 * curl * q.x, 1., -curl * q.z));
  vec3 p = P + M * q * S, N = M * n, V = cameraPosition - p; if (dot(N, V) < 0.) N = -N; vec3 D0, Dr, Dg, Db; fxSky(P + vec3(0., .12, 0.), D0, Dr, Dg, Db); float l = dot(N, gxSunDir), s = fxSun(P);
  vC = a3.rgb * 1.6 * (gxSunCol * .3183 * s * (max(l, 0.) + max(-l, 0.) * vec3(.62, .70, .25)) + fxAmb(D0, Dr, Dg, Db, N) + fxGlows(P) * .16); vec2 c = vec2(mod(a4.x, 4.), floor(a4.x * .25)); vUv2 = (c + vec2(position.x * .5 + .5, position.z * .5 + .5)) / 4.; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;
const CARD_F = `uniform sampler2D tB; varying vec3 vC; varying vec2 vUv2; void main() { vec4 t = texture2D(tB, vUv2); if (t.a < .42) discard; gl_FragColor = vec4(vC * t.rgb, .6); }`;
export const CARD = { plane: 0, oval: 1, heart: 2, long: 3, feather: 4, down: 5, grass: 6, splinter: 7, /** real fallen leaves, in colour (linear x 2) */ fallen: 8 } as const;

function chip() {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 0.72 + 0.28 * Math.sin(v.x * 5.1 + 1.3) * Math.sin(v.y * 4.3 + 0.4) + 0.2 * Math.sin(v.z * 6.7 + 2.1); v.multiplyScalar(k); p.setXYZ(i, v.x, v.y, v.z); }
  g.deleteAttribute('uv'); g.computeVertexNormals(); return g;
}
function card() { const g = new THREE.PlaneGeometry(2, 2, 2, 3); g.rotateX(-Math.PI / 2); g.deleteAttribute('uv'); g.deleteAttribute('normal'); return g; }

/** One kind of solid bits: flight on the card, bounces here. */
class Set1 {
  pool: Pool; private n: Float32Array; private bounce: Uint8Array; private list: Int32Array; private count = 0; private queue: Int32Array; private qh = 0; private qt = 0; private on: Uint8Array;
  private ctx: GameContext; private hit = { point: new THREE.Vector3(), normal: new THREE.Vector3(), face: new THREE.Vector3(), distance: 0, surface: 'concrete', flags: 0, back: false };
  constructor(ctx: GameContext, name: string, cap: number, mat: THREE.Material, geo: THREE.BufferGeometry) { this.ctx = ctx; this.pool = new Pool(name, cap, 5, mat, 0, geo); this.n = new Float32Array(cap * 4); this.bounce = new Uint8Array(cap); this.list = new Int32Array(cap); this.queue = new Int32Array(cap * 4); this.on = new Uint8Array(cap); }
  add(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, r: number, g: number, b: number, life: number, floor: number, cell: number, narrow: number, flutter: number, fall: number, bounces: number) {
    const p = this.pool, o = p.next(now + life), i = o / p.stride, d = p.data; if (!this.on[i]) { this.on[i] = 1; this.list[this.count++] = i; }
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = now; d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = flutter > 0 ? fall : -9.81; d[o + 9] = flutter > 0 ? rr(-1.5, 1.5) : rr(1, 5); d[o + 10] = now + life; d[o + 11] = now; d[o + 12] = r; d[o + 13] = g; d[o + 14] = b; d[o + 15] = size; d[o + 16] = cell; d[o + 17] = 1 + rnd() * 900; d[o + 18] = flutter; d[o + 19] = narrow;
    this.bounce[i] = bounces; this.floor(i, floor); this.ask(i);
  }
  private ask(i: number) { const L = this.queue.length; if ((this.qt + 1) % L === this.qh) return; this.queue[this.qt] = i; this.qt = (this.qt + 1) % L; }
  /** When does it reach a floor at height y? */
  private floor(i: number, y: number) {
    const d = this.pool.data, o = i * this.pool.stride, h = d[o + 1] - y - d[o + 15] * 0.3, v = d[o + 5]; let T: number;
    if (d[o + 18] > 0) { const e = d[o + 7]; T = Math.max(0.1, (h + (v + e) / 2.2) / Math.max(e, 0.1)); } else T = h <= 0 && v <= 0 ? 0.001 : (v + Math.sqrt(Math.max(0, v * v + 19.62 * Math.max(h, 0)))) / 9.81;
    d[o + 8] = d[o + 3] + T; const k = i * 4; this.n[k] = 0; this.n[k + 1] = 1; this.n[k + 2] = 0; this.pool.touch(i);
  }
  private ray(x: number, y: number, z: number, dx: number, dy: number, dz: number, l: number) { const w = this.ctx.world as any; return w.ready && w.ray ? (w.ray(this.hit, x, y, z, dx, dy, dz, l, 8) as boolean) : false; }
  /** Is the floor really there, is a wall in the way? A few questions per frame. */
  private check(i: number, now: number) {
    const d = this.pool.data, o = i * this.pool.stride; if (!this.on[i] || now >= d[o + 10]) return; const T = d[o + 8] - d[o + 3], fl = d[o + 18] > 0, f = fl ? (1 - Math.exp(-2.2 * T)) / 2.2 : T, dx = d[o + 4] * f, dz = d[o + 6] * f, dy = fl ? d[o + 5] * f - d[o + 7] * (T - f) : d[o + 5] * T - 4.905 * T * T, y0 = d[o + 1] + 0.05, l = Math.hypot(dx, dy - 0.3, dz); if (l < 1e-3) return;
    if (this.ray(d[o], y0, d[o + 2], dx / l, (dy - 0.3) / l, dz / l, l)) {
      const h = this.hit; if (h.normal.y > 0.5) { if (Math.abs(h.point.y - (d[o + 1] + dy)) > 0.04) this.floor(i, h.point.y); } else { const k = i * 4; d[o + 8] = d[o + 3] + Math.max(0.01, (T * h.distance) / l); this.n[k] = h.normal.x; this.n[k + 1] = h.normal.y; this.n[k + 2] = h.normal.z; this.pool.touch(i); }
    } else if (this.ray(d[o] + dx, d[o + 1] + Math.max(dy, 0) + 0.2, d[o + 2] + dz, 0, -1, 0, 40)) this.floor(i, this.hit.point.y); else this.floor(i, d[o + 1] - 40);
  }
  update(now: number, asks: number) {
    while (asks-- > 0 && this.qh !== this.qt) { const i = this.queue[this.qh]; this.qh = (this.qh + 1) % this.queue.length; this.check(i, now); }
    const d = this.pool.data, S = this.pool.stride;
    for (let q = this.count - 1; q >= 0; q--) {
      const i = this.list[q], o = i * S; if (now >= d[o + 10]) { this.on[i] = 0; this.list[q] = this.list[--this.count]; continue; }
      if (now < d[o + 8] || d[o + 7] === 0) continue;
      // arrived: where, how fast, and off again
      const T = d[o + 8] - d[o + 3], fl = d[o + 18] > 0, k = i * 4, nx = this.n[k], ny = this.n[k + 1], nz = this.n[k + 2]; let vx = d[o + 4], vy = d[o + 5], vz = d[o + 6];
      if (fl) { const f = (1 - Math.exp(-2.2 * T)) / 2.2; d[o] += vx * f; d[o + 1] += vy * f - d[o + 7] * (T - f); d[o + 2] += vz * f; } else { d[o] += vx * T; d[o + 1] += vy * T - 4.905 * T * T; d[o + 2] += vz * T; vy -= 9.81 * T; }
      d[o + 3] = d[o + 8]; const vn = vx * nx + vy * ny + vz * nz, floor = ny > 0.5;
      if (!fl && this.bounce[i] > 0 && (vn < -0.7 || !floor)) {
        this.bounce[i]--; const e = 1.32 + rnd() * 0.16, t = 0.62, a = 0.35 * -vn; vx = (vx - vn * nx) * t - vn * nx * (e - 1) + rr(-a, a); vy = (vy - vn * ny) * t - vn * ny * (e - 1); vz = (vz - vn * nz) * t - vn * nz * (e - 1) + rr(-a, a); d[o] += nx * 0.02; d[o + 2] += nz * 0.02; d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 9] = 1 + ((rnd() * 3) | 0);
        if (floor) { this.floor(i, d[o + 1] - d[o + 15] * 0.3); if (vx * vx + vz * vz > 0.5) this.ask(i); } else { this.floor(i, d[o + 1] - 3); this.ask(i); }
      } else if (!floor) { d[o + 4] = nx * 0.3; d[o + 5] = 0; d[o + 6] = nz * 0.3; this.floor(i, d[o + 1] - 3); this.ask(i); }
      else { d[o + 4] = d[o + 5] = d[o + 6] = d[o + 7] = 0; d[o + 9] = 0; d[o + 18] = 0; d[o + 8] = d[o + 3] + 0.001; this.pool.touch(i); }   // lies still
    }
    this.pool.flush(now);
  }
}
export class Bits {
  chips: Set1; cards: Set1;
  constructor(ctx: GameContext, chips: number, cards: number) {
    const u = () => ({ ...lightUniforms(), uNow: FX.uNow, uWind: FX.uWind }), base = { toneMapped: false, fog: false } as const;
    this.chips = new Set1(ctx, 'chips', chips, new THREE.ShaderMaterial({ name: 'fx_chips', vertexShader: CHIP_V, fragmentShader: CHIP_F, uniforms: u(), ...base }), chip());
    this.cards = new Set1(ctx, 'cards', cards, new THREE.ShaderMaterial({ name: 'fx_cards', vertexShader: CARD_V, fragmentShader: CARD_F, uniforms: { ...u(), tB: { value: texture(ctx, 'bits.webp') } }, side: THREE.DoubleSide, ...base }), card());
  }
  update(now: number, asks: number) { this.chips.update(now, asks); this.cards.update(now, 6); }
}
