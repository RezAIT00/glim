// Washing on the lines: sways in the wind, swings when Glim rushes past, wraps for a moment around him when he runs through. One draw call. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { FX, LIGHT_V, clamp, lightUniforms, ss } from './lib';

export interface Line { /** Middle between the posts, on the floor. */ x: number; y: number; z: number; /** Distance and height of the posts. */ L: number; h: number; items: [kind: 'sheet' | 'towel' | 'shirt', x: number, z: number, colour: number[], w: number, d: number][] }
const C = { white: [0.72, 0.71, 0.67], cream: [0.66, 0.60, 0.47], sand: [0.50, 0.41, 0.28], grey: [0.40, 0.42, 0.42], sage: [0.24, 0.29, 0.19], blue: [0.085, 0.14, 0.22], ox: [0.25, 0.045, 0.045], stripe: [-0.70, 0.69, 0.66] };
/** The same washing the roof makers hung between their posts. */
export const LINES: Line[] = [
  { x: 34, y: 13.4, z: 185, L: 8, h: 2.4, items: [['sheet', -3.1, 0, C.white, 1.5, 1.35], ['towel', -1.75, 0, C.blue, 0.6, 0.95], ['towel', -1.05, 0, C.ox, 0.55, 0.85], ['shirt', -0.2, 0, C.white, 0.62, 0.74], ['shirt', 0.65, 0, C.sage, 0.62, 0.74], ['sheet', 2.3, 0, C.cream, 1.7, 1.25], ['towel', -2.5, 0.38, C.sand, 0.6, 0.9], ['sheet', 0.4, 0.38, C.stripe, 1.5, 1.2], ['shirt', 2.0, -0.38, C.blue, 0.6, 0.72], ['towel', -0.9, -0.38, C.cream, 0.6, 0.9]] },
  // across the garden strip: short things only, everything stays above 2.3 m
  { x: 20.5, y: 0.15, z: 160.5, L: 15, h: 3.2, items: [['shirt', -5.9, 0, C.blue, 0.56, 0.62], ['shirt', -5.1, 0, C.white, 0.56, 0.62], ['towel', -4.2, 0, C.ox, 0.48, 0.46], ['towel', -3.5, 0, C.cream, 0.5, 0.45], ['towel', -1.6, 0, C.white, 0.46, 0.40], ['towel', -1.0, 0, C.white, 0.46, 0.40], ['towel', 0.9, 0, C.sage, 0.5, 0.42], ['towel', 1.6, 0, C.stripe, 0.52, 0.42], ['towel', 3.6, 0, C.sand, 0.5, 0.45], ['shirt', 4.7, 0, C.stripe, 0.56, 0.58], ['shirt', 5.6, 0, C.sage, 0.56, 0.62]] },
];
const POSE = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3; uniform float uNow; uniform vec3 uChest; uniform vec3 uFlow;
// a0 hook middle, width; a1 drop, sag of the line under it left and right, seed; a2 swing angle, billow, flutter, kind; a3 colour
vec3 cloth(vec2 q) { // q.x -.5 .. .5 across, q.y 0 .. 1 down
  float u = q.x, v = q.y, W = a0.w, D = a1.x, s = a1.w, k = a2.w > 1.5 ? (v < .28 ? 1. : .74) : 1., x = u * W * k, hang = v * D, t = uNow;
  float pinch = -.03 * pow(sin((u + .5) * 6.2832), 2.) * (1. - v), fold = (.030 + .05 * v) * sin(u * W * 13. + s) * (.35 + v) * (1. - .4 * a2.y);
  float wave = a2.z * v * (.055 * sin(u * W * 5. + t * 5.3 + s) + .045 * sin(v * 5. - t * 7.1 + s * 1.7) + .025 * sin(u * W * 11. - v * 7. + t * 11.3)), an = a2.x * (.55 + .45 * v) + a2.x * .25 * u * sin(s);
  float z = hang * sin(an) + a2.y * .22 * W * (1. - 4. * u * u) * sin(v * 2.6) + fold + wave, y = -hang * cos(an) + pinch + mix(a1.y, a1.z, u + .5); vec3 P = a0.xyz + vec3(x, y, z);
  vec3 b = uChest - vec3(0., .25, 0.); vec2 d = vec2(P.x - b.x, (P.y - b.y) * .62); float r = length(d), near = smoothstep(.62, .12, r) * smoothstep(1.0, .25, abs(a0.z - b.z)) * v; P.z = mix(P.z, b.z + sign(uFlow.z + 1e-4) * .34, near * clamp(abs(uFlow.z) * .4, 0., 1.)); return P;   // over his head and shoulders
}`;
const VERT = /* glsl */`${POSE}${LIGHT_V}
varying vec3 vP; varying vec3 vN; varying vec3 vK; varying vec3 vSky; varying vec3 vBack; varying vec2 vQ; varying float vSun; varying float vKind;
void main() {
  vec2 q = position.xy; if (a2.w > 1.5 && q.y < .28) q.x *= 1.; vec3 P = cloth(q), T = cloth(q + vec2(.02, 0.)) - cloth(q - vec2(.02, 0.)), B = cloth(q + vec2(0., .02)) - cloth(q - vec2(0., .02)), N = normalize(cross(B, T));
  if (a0.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; } vec3 D0, Dr, Dg, Db; fxSky(P, D0, Dr, Dg, Db); vSky = fxAmb(D0, Dr, Dg, Db, N) + fxGlows(P) * .16; vBack = fxAmb(D0, Dr, Dg, Db, -N) + fxGlows(P) * .16; vSun = fxSun(P); vP = P; vN = N; vK = a3.rgb; vQ = q * vec2(a0.w, a1.x); vKind = a2.w; gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
}`;
const FRAG = /* glsl */`
uniform vec3 gxSunDir; uniform vec3 gxSunCol; varying vec3 vP; varying vec3 vN; varying vec3 vK; varying vec3 vSky; varying vec3 vBack; varying vec2 vQ; varying float vSun; varying float vKind;
void main() {
  vec3 c = abs(vK); if (vK.x < 0.) c = mix(c, vec3(.12, .19, .30), smoothstep(.45, .55, abs(fract(vQ.x * 9.) - .5) * 2.) * .85); if (vKind > .5 && vKind < 1.5) c *= 1. - .45 * smoothstep(.012, .004, abs(fract(vQ.y * 1.05 + .06) - .86) * .5); // border of a towel
  vec3 N = normalize(vN), V = normalize(cameraPosition - vP); float f = gl_FrontFacing ? 1. : -1.; N *= sign(dot(N, V)); vec3 a = dot(N, normalize(vN)) > 0. ? vSky : vBack, b = dot(N, normalize(vN)) > 0. ? vBack : vSky; float l = dot(N, gxSunDir), weave = .96 + .04 * sin(vQ.x * 900.) * sin(vQ.y * 900.);
  gl_FragColor = vec4(c * weave * (gxSunCol * .3183 * vSun * (max(l, 0.) + max(-l, 0.) * .55 * sqrt(c)) + a * .82 + b * .22 * sqrt(c)), .75);
}`;

export class Washing {
  mesh: THREE.Mesh | null = null; private A!: Float32Array; private buf!: THREE.InstancedInterleavedBuffer; private s: { x: number; y: number; z: number; w: number; d: number; a: number; v: number; b: number; f: number; seed: number }[] = []; private flow = { value: new THREE.Vector3() }; private at: { x: number; y: number; z: number; from: number; to: number }[] = [];
  constructor(private ctx: GameContext) {}
  /** All lines: the two above and those the roof makers spread over the city. */
  async lines(): Promise<Line[]> { const L = this.ctx.services.layers ?? {}; if (!L.roofs) return LINES; const more = await this.ctx.services.assets?.json?.('world/roofs/washing.json').catch(() => null); return Array.isArray(more) ? LINES.concat(more as Line[]) : LINES; }
  build(root: THREE.Object3D, lines: Line[] = LINES) {
    if (this.mesh) return; const n = lines.reduce((k, l) => k + l.items.length, 0); if (!n) return; this.A = new Float32Array(n * 16); let i = 0;
    for (const l of lines) { this.at.push({ x: l.x, y: l.y + l.h, z: l.z, from: i, to: i + l.items.length }); for (const [kind, x, z, c, w, d] of l.items) { const y = (q: number) => l.h - 0.18 - 0.22 * (1 - (2 * q / l.L) ** 2), o = i * 16, A = this.A, y0 = y(x), seed = (i * 2.399) % 6.283; A[o] = l.x + x; A[o + 1] = l.y + y0; A[o + 2] = l.z + z; A[o + 3] = w; A[o + 4] = d; A[o + 5] = y(x - w / 2) - y0; A[o + 6] = y(x + w / 2) - y0; A[o + 7] = seed; A[o + 11] = kind === 'sheet' ? 0 : kind === 'towel' ? 1 : 2; A[o + 12] = c[0]; A[o + 13] = c[1]; A[o + 14] = c[2]; this.s.push({ x: A[o], y: A[o + 1], z: A[o + 2], w, d, a: 0, v: 0, b: 0, f: 0.5, seed }); i++; } }
    const g = new THREE.InstancedBufferGeometry(), NU = 18, NV = 14, pos: number[] = [], ix: number[] = []; for (let j = 0; j <= NV; j++) for (let k = 0; k <= NU; k++) pos.push(k / NU - 0.5, j / NV, 0); for (let j = 0; j < NV; j++) for (let k = 0; k < NU; k++) { const a = j * (NU + 1) + k; ix.push(a, a + NU + 1, a + NU + 2, a, a + NU + 2, a + 1); }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(ix); this.buf = new THREE.InstancedInterleavedBuffer(this.A, 16, 1); this.buf.setUsage(THREE.DynamicDrawUsage); for (let k = 0; k < 4; k++) g.setAttribute('a' + k, new THREE.InterleavedBufferAttribute(this.buf, 4, k * 4)); g.instanceCount = n;
    const u = { ...lightUniforms(), uNow: FX.uNow, uChest: FX.uChest, uFlow: this.flow }, m = new THREE.ShaderMaterial({ name: 'fx_washing', vertexShader: VERT, fragmentShader: FRAG, uniforms: u, side: THREE.DoubleSide, toneMapped: false, fog: false });
    m.userData.gxDepth = new THREE.ShaderMaterial({ vertexShader: `${POSE} void main() { if (distance(a0.xyz, uChest) > 45.) { gl_Position = vec4(2., 2., 2., 1.); return; } gl_Position = projectionMatrix * viewMatrix * vec4(cloth(position.xy), 1.); }`, fragmentShader: 'void main() { gl_FragColor = vec4(1.); }', uniforms: u, side: THREE.DoubleSide, colorWrite: false });
    this.mesh = new THREE.Mesh(g, m); this.mesh.name = 'fx_washing'; this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.castShadow = true; root.add(this.mesh); this.ctx.render.addDynamicCaster(this.mesh);
  }
  update(dt: number, now: number) {
    const m = this.mesh; if (!m) return; const c = this.ctx.camera.position; let any = false, moved = false;
    const p = this.ctx.player, P = p.renderPos, w = FX.uWind.value, fl = this.flow.value; fl.lerp(p.vel, Math.min(1, dt * 8));
    for (const l of this.at) { const D = (c.x - l.x) ** 2 + (c.y - l.y) ** 2 + (c.z - l.z) ** 2; if (D < 190 * 190) any = true; if (D > 45 * 45 || dt <= 0) continue; moved = true; for (let i = l.from; i < l.to; i++) {   // far ones only flutter in the shader
      const s = this.s[i], g = 0.5 + 0.35 * Math.sin(now * 0.9 + s.x * 0.35) + 0.25 * Math.sin(now * 2.3 + s.x * 0.8 + s.seed) + 0.3 * Math.sin(now * 0.31), dx = Math.max(0, Math.abs(s.x - P.x) - s.w / 2), dy = Math.max(0, Math.abs(s.y - s.d / 2 - P.y - 0.9) - 1), dz = s.z - P.z, r = Math.sqrt(dx * dx + dy * dy + dz * dz), k = 1 / (1 + (r / 0.8) ** 3);
      const air = (w.z + 0.35 * w.x) * 1.9 * g + p.vel.z * k + (dz >= 0 ? 1 : -1) * Math.abs(p.vel.x) * 0.28 * k, acc = -(9.81 / s.d) * 1.35 * Math.sin(s.a) + (1.9 / s.d) * (air - s.v * s.d * 0.5) * Math.abs(air - s.v * s.d * 0.5) * 0.35 - s.v * 1.1;
      const h = Math.min(dt, 0.033); s.v = clamp(s.v + acc * h, -14, 14); s.a = clamp(s.a + s.v * h, -1.45, 1.45); s.b += (clamp(air * 0.16, -1, 1) - s.b) * Math.min(1, h * 6); s.f += (0.45 + 0.35 * g + 1.6 * ss(1.5, 9, Math.abs(air)) - s.f) * Math.min(1, h * 5); const o = i * 16; this.A[o + 8] = s.a; this.A[o + 9] = s.b; this.A[o + 10] = s.f;
    } }
    m.visible = any; if (moved) this.buf.needsUpdate = true;
  }
}
