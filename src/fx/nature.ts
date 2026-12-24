// Quiet life around the route: leaves that let go, litter that jumps up behind Glim, warm air from flues and manholes, gnats and butterflies over gardens. Places come from the city's own layers. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { Bits } from './bits';
import type { Dust } from './dust';
import { FX, HASH, LIGHT_V, PREMULT, clamp, lightUniforms, rnd, rr } from './lib';

const PATH = /* glsl */`
uniform vec4 uSwarm[4]; uniform float uNow; ${HASH}
vec3 gnat(float id, float t, out vec4 S) { vec3 h = h31(id * 7.31 + 1.7), g = h31(id * 3.17 + 9.1); S = uSwarm[int(mod(id, 4.))]; float a = t * (1.1 + 2.3 * h.x) + h.y * 6.28, b = t * (1.4 + 2.9 * h.z) + g.x * 6.28, c = t * (1.0 + 2.1 * g.y) + g.z * 6.28;
  return S.xyz + vec3(sin(a) * .55 + .16 * sin(b * 2.3 + a), sin(c) * .42 + .14 * sin(a * 3.1), cos(b) * .55 + .16 * cos(c * 2.7)) + vec3(.5 * sin(t * .21 + S.x), .3 * sin(t * .33), .5 * cos(t * .17 + S.z)); }
/** Butterflies wander from flower to flower; the path never repeats while you look. */
vec3 flutter(float id, float t, out vec4 S) { vec3 h = h31(id * 5.77 + 2.3); S = uSwarm[int(mod(id, 4.))]; float a = t * (.16 + .1 * h.x) + h.y * 6.28; return S.xyz + vec3(4.2 * sin(a) + 1.3 * sin(a * 3.7 + h.z * 9.) + .22 * sin(t * 3.1 + h.x * 9.), .25 + .55 * sin(a * 2.9 + h.x * 5.) + .20 * sin(t * 4.3 + h.y * 7.) + .10 * sin(t * 7.7), 4.2 * cos(a * 1.23) + 1.3 * cos(a * 4.1 + h.y * 9.) + .22 * cos(t * 2.7)); }`;
const GNAT_V = /* glsl */`
attribute float id; uniform vec4 uPx; ${PATH}${LIGHT_V} varying vec2 vQ; varying vec4 vC;
void main() {
  vec4 S; vec3 P = gnat(id, uNow, S); vec4 c = projectionMatrix * viewMatrix * vec4(P, 1.); if (S.w < .01 || c.w < .3) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float w = .0022 * uPx.w * uPx.y * .5 / c.w, W = max(w, .95); c.xy += position.xy * W * 1.6 / uPx.xy * 2. * c.w; gl_Position = c; vQ = position.xy; float f = max(dot(normalize(P - cameraPosition), gxSunDir), 0.); vec3 D0, Dr, Dg, Db; fxSky(P, D0, Dr, Dg, Db);
  vC = vec4(vec3(.10, .085, .06) * (D0 + gxSunCol * .3 * fxSun(P) * (.4 + 9. * pow(f, 6.))), S.w * min(1., w * w / (W * W) * 2.2) * .85);
}`;
const GNAT_F = `varying vec2 vQ; varying vec4 vC; void main() { float a = exp(-dot(vQ, vQ) * 2.2) * vC.a; if (a < .01) discard; gl_FragColor = vec4(vC.rgb * a, a); }`;
const FLY_V = /* glsl */`
attribute float id; ${PATH}${LIGHT_V} varying vec3 vC; varying vec2 vW; varying float vK;
void main() {
  vec4 S; vec3 P = flutter(id, uNow, S), Q = flutter(id, uNow + .06, S); if (S.w < .01) { gl_Position = vec4(2., 2., 2., 1.); return; } vec3 h = h31(id * 5.77 + 2.3), d = Q - P; float yaw = atan(-d.x, -d.z), c = cos(yaw), s = sin(yaw);
  float side = sign(position.x), beat = sin(uNow * (52. + 14. * h.x) + h.y * 6.28), glide = smoothstep(.55, .8, sin(uNow * (1.3 + h.z) + h.x * 20.)), an = mix(.55 + .85 * beat, .35, glide); vec3 p = vec3(abs(position.x) * cos(an) * side, abs(position.x) * sin(an), position.z), n = vec3(-side * sin(an), cos(an), 0.); float z = (.024 + .006 * h.z);
  p.y -= .12 * beat * (1. - glide); mat3 M = mat3(c, 0., -s, 0., 1., 0., s, 0., c); P += M * p * z; vec3 N = M * n, V = cameraPosition - P; if (dot(N, V) < 0.) N = -N; float l = dot(N, gxSunDir); vec3 D0, Dr, Dg, Db; fxSky(P, D0, Dr, Dg, Db); float k = mod(id, 5.); vK = k;
  vec3 col = k < 2.5 ? vec3(.72, .72, .66) : k < 3.5 ? vec3(.70, .60, .16) : vec3(.62, .22, .035); vC = col * (gxSunCol * .3183 * fxSun(P) * (max(l, 0.) + .5 * max(-l, 0.)) + fxAmb(D0, Dr, Dg, Db, N)); vW = vec2(abs(position.x), position.z); gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
}`;
const FLY_F = `varying vec3 vC; varying vec2 vW; varying float vK; void main() { float r = length(vW - vec2(.15, 0.)), e = smoothstep(.80, .95, r), v = vK > 3.5 ? smoothstep(.10, .04, abs(fract(atan(vW.y, vW.x) * 2.2) - .5)) * .8 : 0.; if (vK < 3.5) e *= step(vW.y, -.35) * .8; gl_FragColor = vec4(vC * mix(1., .05, max(e, v)), .6); }`;

interface Tree { x: number; y: number; z: number; r: number; h: number; cells: number[] }
/** Which of the eight real leaves in bits.webp fall from which tree. */
const KIND: Record<string, number[]> = { plane: [8, 9], pinoak: [13], locust: [14], pear: [10], ginkgo: [12], linden: [11], elm: [15], young: [10, 15] }, SIZE = [0.075, 0.08, 0.05, 0.05, 0.045, 0.07, 0.07, 0.045];

export class Nature {
  private trees: Tree[] = []; private near: Tree[] = []; private litter = new Map<number, number[]>(); private flues: number[][] = []; private hot: number[][] = []; private green: number[][] = []; /** where sparrows feed */ readonly pits: number[][] = []; private swarm = [0, 1, 2, 3].map(() => new THREE.Vector4(0, -99, 0, 0)); private at = [0, 0, 0, 0].map(() => -1);
  private look = 0; private fall = 0; private smoke = 0; private kick = 0; private walked = 0; readonly gnats: THREE.Mesh; readonly flies: THREE.Mesh; amount = 1; private got = new Set<string>();
  constructor(private ctx: GameContext, private bits: Bits, private dust: Dust, root: THREE.Object3D) {
    const inst = (g: THREE.BufferGeometry, n: number) => { const o = new THREE.InstancedBufferGeometry(); o.index = g.index; o.setAttribute('position', g.attributes.position); o.setAttribute('id', new THREE.InstancedBufferAttribute(Float32Array.from({ length: n }, (_, i) => i), 1)); o.instanceCount = n; return o; }, u = { ...lightUniforms(), uNow: FX.uNow, uPx: FX.uPx, uSwarm: { value: this.swarm } };
    const quad = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
    // wings: front and rear lobe as a fan around the body
    const out: number[] = [], ix: number[] = []; for (const s of [-1, 1]) { const o = out.length / 3; out.push(s * 0.02, 0, 0); const E = [[0.05, -0.55], [0.35, -0.86], [0.78, -0.92], [0.98, -0.72], [0.88, -0.35], [0.62, -0.05], [0.74, 0.22], [0.70, 0.55], [0.42, 0.74], [0.14, 0.60], [0.03, 0.30]]; for (const [x, z] of E) out.push(s * x, 0, z); for (let i = 1; i < E.length; i++) ix.push(o, o + i, o + i + 1); }
    const wing = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3)); wing.setIndex(ix);
    this.gnats = new THREE.Mesh(inst(quad, 112), new THREE.ShaderMaterial({ name: 'fx_gnats', vertexShader: GNAT_V, fragmentShader: GNAT_F, uniforms: u, ...PREMULT })); this.flies = new THREE.Mesh(inst(wing, 10), new THREE.ShaderMaterial({ name: 'fx_butterflies', vertexShader: FLY_V, fragmentShader: FLY_F, uniforms: u, side: THREE.DoubleSide, toneMapped: false, fog: false }));
    for (const m of [this.gnats, this.flies]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = m === this.gnats ? 18 : 0; m.name = m.material instanceof THREE.ShaderMaterial ? m.material.name : ''; root.add(m); }
    this.collect(); ctx.bus.on('layerLoaded', () => this.collect());
  }
  private xf(layer: string) { return Object.entries((this.ctx.services.layers?.[layer]?.instances ?? {}) as Record<string, { xf?: ArrayLike<number> }>); }
  /** Reads where things stand, once per layer. */
  private collect() {
    const each = (v: { xf?: ArrayLike<number> }, f: (x: number, y: number, z: number, s: number, i: number) => void) => { const a = v.xf; if (a) for (let i = 0; i + 9 < a.length; i += 10) f(a[i], a[i + 1], a[i + 2], a[i + 7], i / 10); }, L = this.ctx.services.layers ?? {};
    if (L.trees && !this.got.has('trees')) { this.got.add('trees'); for (const [n, v] of this.xf('trees')) { const k = KIND[n.split('_')[0]]; if (k) each(v, (x, y, z, s) => this.trees.push({ x, y, z, r: 3.2 * s, h: 6.2 * s, cells: k })); } }
    const lay = (x: number, y: number, z: number, cell: number) => { const k = this.key(x, z); let c = this.litter.get(k); if (!c) this.litter.set(k, (c = [])); c.push(x, y, z, cell); };
    if (L.ground && !this.got.has('ground')) { this.got.add('ground'); for (const [n, v] of this.xf('ground')) { if (/^(lv|ldr)_/.test(n)) each(v, (x, y, z) => lay(x, y, z, n.includes('plane') ? 8 : n.includes('pear') ? 10 : -1)); else if (/^manhole/.test(n)) each(v, (x, y, z, _s, i) => { if (Math.hypot(x + 60.2, z - 222.4) < 1) this.flues.unshift([x, y + 0.02, z, 0.30, 0.30]); /* in the first picture of the game */ else if (i % 4 === 1) this.flues.push([x, y + 0.02, z, 0.28, 0.12]); }); else if (n.startsWith('pit_cobble') || n.startsWith('pit_brick')) each(v, (x, _y, z) => this.pits.push([x, 0.15, z])); else if (n === 'shrub' || n === 'raisedbed' || n === 'birdbath') each(v, (x, y, z, _s, i) => { if (n !== 'shrub' || i % 7 === 0) this.green.push([x, y + 1.25, z]); }); } }
    if (L.roofs && !this.got.has('roofs')) { this.got.add('roofs'); for (const [n, v] of this.xf('roofs')) { if (n === 'leaves') each(v, (x, y, z) => lay(x, y, z, -1)); else if (n === 'vent_d') each(v, (x, y, z, s, i) => { if (i % 3 === 0) this.flues.push([x, y + 1.6 * s, z, 0.10, 0.11]); }); else if (n.startsWith('chim_')) each(v, () => {}); } }
  }
  private key(x: number, z: number) { return (Math.floor(x / 2) + 4096) * 8192 + Math.floor(z / 2) + 4096; }
  /** Roof seats of the pigeons, x y z each. */
  async seats(): Promise<number[][]> { const L = this.ctx.services.layers?.roofs; if (!L) return []; let a = (L.instances as any)?.pigeon?.xf as ArrayLike<number> | undefined; if (!a) a = (await this.ctx.services.assets?.json?.('world/roofs/pigeons.json').catch(() => null))?.xf; const o: number[][] = []; if (a) for (let i = 0; i + 9 < a.length; i += 10) o.push([a[i], a[i + 1], a[i + 2]]); return o; }
  leaf(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, cell: number, floor: number, life: number) { if (cell < 0) cell = 8 + ((rnd() * 8) | 0); const q = 0.31 * (0.75 + 0.5 * rnd()), w = rnd() * 0.25; this.bits.cards.add(now, x, y, z, vx, vy, vz, (SIZE[cell - 8] ?? 0.05) * rr(0.7, 1.15), q * (0.95 + w), q, q * (1.05 - w), life, floor, cell, 0, rr(0.10, 0.30), rr(0.75, 1.35), 0); }
  update(dt: number, now: number, pollen: number) {
    const c = this.ctx.camera.position, p = this.ctx.player, A = this.amount, P = p.renderPos;
    if ((this.look -= dt) < 0) {
      this.look = 0.7; this.near.length = 0; for (const t of this.trees) if ((t.x - c.x) ** 2 + (t.z - c.z) ** 2 < 42 * 42) this.near.push(t);
      this.hot.length = 0; for (const f of this.flues) if ((f[0] - c.x) ** 2 + (f[2] - c.z) ** 2 < 52 * 52 && this.hot.length < 5) this.hot.push(f);
      for (let i = 0; i < 4; i++) { const s = this.swarm[i], g = this.at[i] >= 0 ? this.green[this.at[i]] : null; if (g && (g[0] - c.x) ** 2 + (g[2] - c.z) ** 2 < 38 * 38) continue; if (s.w > 0.02) continue; this.at[i] = -1; for (let k = 0; k < 24 && this.green.length; k++) { const j = (rnd() * this.green.length) | 0, q = this.green[j]; const d = (q[0] - c.x) ** 2 + (q[2] - c.z) ** 2; if (d < 34 * 34 && d > 16 && Math.abs(q[1] - c.y) < 16 && !this.at.includes(j)) { this.at[i] = j; s.set(q[0], q[1], q[2], 0); break; } } }
    }
    for (let i = 0; i < 4; i++) { const s = this.swarm[i], g = this.at[i] >= 0 ? this.green[this.at[i]] : null, on = g && (g[0] - c.x) ** 2 + (g[2] - c.z) ** 2 < 38 * 38 ? pollen : 0; s.w += (on - s.w) * Math.min(1, dt * 1.5); } const any = this.swarm.some((s) => s.w > 0.02); this.gnats.visible = this.flies.visible = any;
    // leaves let go one by one, more in a gust
    if (this.near.length) { const gust = 0.55 + 0.45 * Math.sin(now * 0.37) * Math.sin(now * 0.113 + 2); this.fall += dt * A * Math.min(5, 0.5 * this.near.length) * gust; while (this.fall > 1) { this.fall--; const t = this.pick(), a = rnd() * 6.283, r = Math.sqrt(rnd()) * t.r, w = FX.uWind.value; this.leaf(now, t.x + Math.cos(a) * r, t.y + t.h * rr(0.75, 1.35), t.z + Math.sin(a) * r, w.x * 2.2 + rr(-0.3, 0.3), -0.2, w.z * 2.2 + rr(-0.3, 0.3), t.cells[(rnd() * t.cells.length) | 0], t.y, 13); } }
    // litter: the wake of a fast body picks it up
    const v = p.speed; if (v > 6.5 && this.litter.size) { this.walked += v * dt; if (this.walked > 0.7) { this.walked = 0; const list = this.litter.get(this.key(P.x, P.z)); if (list) for (let i = 0; i < list.length; i += 4) { const dx = list[i] - P.x, dy = list[i + 1] - P.y, dz = list[i + 2] - P.z; if (dx * dx + dz * dz > 1.7 || dy > 0.7 || dy < -1.6) continue; const k = clamp((v - 6) / 12), n = Math.floor((1 + 4 * k) * A + rnd()); for (let j = 0; j < n; j++) this.leaf(now, list[i] + rr(-0.35, 0.35), list[i + 1] + 0.04, list[i + 2] + rr(-0.35, 0.35), p.vel.x * rr(0.15, 0.5) + rr(-1.4, 1.4), rr(1.2, 3.4) * (0.5 + 0.7 * k), p.vel.z * rr(0.15, 0.5) + rr(-1.4, 1.4), list[i + 3], list[i + 1], 6); break; } } }
    // warm damp air, thin enough to see the wall through it
    if (this.hot.length) { this.smoke += dt * 3.4 * A * this.hot.length; while (this.smoke > 1) { this.smoke--; const f = this.hot[(this.kick = (this.kick + 1) % this.hot.length)], r = f[3]; this.dust.puff(now, f[0] + rr(-r, r), f[1], f[2] + rr(-r, r), rr(-0.08, 0.08), rr(0.45, 0.95), rr(-0.08, 0.08), 0.08 + r * 0.5, rr(0.75, 1.35), rr(2, 3.4), 0.80, 0.82, 0.84, f[4] * rr(0.6, 1.3), 0.55, 0.34, 1.2, 0.05); } }
  }
  /** A tree nearby, rather one you can see. */
  private pick() { const N = this.near, c = this.ctx.camera, e = c.matrixWorld.elements; let best = N[0], v = -1e9; for (let i = 0; i < 3; i++) { const t = N[(rnd() * N.length) | 0], x = t.x - e[12], z = t.z - e[14], q = -Math.hypot(x, z) + (x * e[8] + z * e[10] < 3 ? 14 : 0); if (q > v) { v = q; best = t; } } return best; }
  /** Something hit a tree or a bush: leaves come down. */
  shake(now: number, p: THREE.Vector3, k: number) { for (const t of this.near) if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 < 16) for (let i = 0; i < 9 * k * this.amount; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * t.r; this.leaf(now, t.x + Math.cos(a) * r, t.y + t.h * rr(0.8, 1.3), t.z + Math.sin(a) * r, rr(-0.5, 0.5), -0.3, rr(-0.5, 0.5), t.cells[(rnd() * t.cells.length) | 0], t.y, 11); } }
}
