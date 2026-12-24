// What floats in the air: pollen and dust that light up in sunbeams, streaked by your own speed, and thin lines of rushing air at the edge of the view. Nothing here is computed on the processor. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { DEPTH_F, FX, HASH, LIGHT_V, PREMULT, depthUniforms, lightUniforms } from './lib';

const MOTE_V = /* glsl */`
attribute vec4 a0; uniform float uNow; uniform vec3 uWind; uniform vec4 uPx; uniform vec3 uCamVel; uniform vec4 uAir; ${LIGHT_V}${HASH}
varying vec2 vQ; varying vec3 vC; varying float vA; varying vec3 vP;
void main() {
  // uAir: box m, share of pollen shown, share of debris shown, line strength
  bool debris = a0.w > .72; float id = debris ? (a0.w - .72) / .28 : a0.w / .72; if (id > (debris ? uAir.z : uAir.y)) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 h = h31(a0.w * 913. + 1.), L = vec3(uAir.x, uAir.x * .6, uAir.x); vec3 dr = uWind * uNow * (.5 + h.x * .6) + vec3(sin(uNow * (.31 + .4 * h.x) + h.y * 6.28), .7 * sin(uNow * (.23 + .3 * h.y) + h.z * 6.28) - uNow * .03, cos(uNow * (.27 + .35 * h.z) + h.x * 6.28)) * .45;
  vec3 r = mod(a0.xyz * L + dr - cameraPosition, L) - L * .5, P = cameraPosition + r, Q = P + uCamVel * .010;                 // where it was, seen from the moving camera
  vec4 a = projectionMatrix * viewMatrix * vec4(P, 1.), b = projectionMatrix * viewMatrix * vec4(Q, 1.); if (a.w < .35 || b.w < .35) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 s = (a.xy / a.w - b.xy / b.w) * uPx.xy * .5; float l = min(length(s), uPx.y * .09); vec2 d = l > .01 ? normalize(s) : vec2(0., 1.), n = vec2(-d.y, d.x);
  float m = debris ? .0035 + .004 * h.y : .0022 + .0035 * h.y * h.y, w = m * uPx.w * uPx.y * .5 / a.w, W = max(w, debris ? 1.3 : 2.1), len = l * .5; vec4 c = mix(b, a, .5); c.xy += (n * position.x * W * 1.5 + d * position.y * (len + W * 1.5)) / uPx.xy * 2. * c.w; gl_Position = c; vQ = position.xy; vP = P;
  vec3 e = abs(r) / (L * .5); float edge = smoothstep(1., .75, max(e.x, max(e.y, e.z))) * smoothstep(.5, 1.8, a.w); vec3 V = normalize(P - cameraPosition); float f = max(dot(V, gxSunDir), 0.), sun = fxSun(P); vec3 D0, Dr, Dg, Db; fxSky(P, D0, Dr, Dg, Db);
  float phase = debris ? .7 + 1.2 * pow(f, 3.) : .10 + 2.6 * pow(f, 5.); vC = (debris ? vec3(.38, .33, .26) : vec3(.80, .74, .56)) * (gxSunCol * .3183 * sun * phase + D0 * .45);
  vA = edge * min(1., w * w * 3. / (W * W)) * (debris ? .85 : .75) * W * 2.2 / (W * 2.2 + len) * (debris ? 1. : (.10 + .90 * sun * smoothstep(.0, .75, f)) * smoothstep(L.x * .5, 2.5, a.w));   // pollen shows against the light, and only close by
}`;
const MOTE_F = /* glsl */`${DEPTH_F} varying vec2 vQ; varying vec3 vC; varying float vA; varying vec3 vP; void main() { float r = dot(vQ, vQ); float a = exp(-r * 2.6) * smoothstep(1., .7, max(abs(vQ.x), abs(vQ.y))) * vA; if (a < .004 || fxBehind(vP) < 0.) discard; gl_FragColor = vec4(vC * a, a); }`;
const LINE_V = /* glsl */`
attribute vec4 a0; uniform float uNow; uniform vec4 uPx; uniform vec3 uDir; uniform vec3 uSide; uniform vec4 uAir; uniform float uTravel; ${LIGHT_V}
varying vec2 vQ; varying vec3 vC; varying float vA;
void main() {
  if (uAir.w < .01) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float S = 26., s = mod(a0.x * S - uTravel * (.85 + .3 * a0.y), S) - 7., an = a0.z * 6.2832, r = 2.1 + 4.2 * a0.w, len = 1.1 + 2.4 * a0.y; vec3 up = cross(uSide, uDir), o = cameraPosition + (uSide * cos(an) + up * sin(an)) * r;
  vec3 P = o + uDir * (s + len), Q = o + uDir * (s - len); vec4 a = projectionMatrix * viewMatrix * vec4(P, 1.), b = projectionMatrix * viewMatrix * vec4(Q, 1.); if (a.w < .4 && b.w < .4) { gl_Position = vec4(2., 2., 2., 1.); return; }
  if (b.w < .4) b = mix(a, b, (a.w - .4) / (a.w - b.w)); if (a.w < .4) a = mix(b, a, (b.w - .4) / (b.w - a.w));
  vec2 A = a.xy / a.w, B = b.xy / b.w, d = (A - B) * uPx.xy; float l = length(d); d = l > .01 ? d / l : vec2(0., 1.); vec4 c = position.y > 0. ? a : b; float w = max(.0045 * uPx.w * uPx.y * .5 / c.w, 1.3); c.xy += vec2(-d.y, d.x) * position.x * w / uPx.xy * 2. * c.w; gl_Position = c; vQ = position.xy;
  vec2 m = (position.y > 0. ? A : B) * vec2(.9, 1.); float rim = smoothstep(.50, 1.05, length(m)); vec3 D0, Dr, Dg, Db; fxSky(o + uDir * s, D0, Dr, Dg, Db); vC = D0 * 2.6 + gxSunCol * .10 * fxSun(o + uDir * s); vA = uAir.w * rim * (.4 + .6 * fract(a0.x * 7.3)) * smoothstep(-7., -2., s) * smoothstep(19., 11., s);
}`;
const LINE_F = `varying vec2 vQ; varying vec3 vC; varying float vA; void main() { float y = abs(vQ.y), a = exp(-vQ.x * vQ.x * 3.5) * (1. - y * y) * vA; if (a < .003) discard; gl_FragColor = vec4(vC * a, a * .9); }`;

export class Air {
  readonly motes: THREE.Mesh; readonly lines: THREE.Mesh; private u = { uAir: { value: new THREE.Vector4(24, 1, 0, 0) }, uDir: { value: new THREE.Vector3(0, 0, -1) }, uSide: { value: new THREE.Vector3(1, 0, 0) }, uTravel: { value: 0 } }; private mg: THREE.InstancedBufferGeometry; private v = new THREE.Vector3();
  constructor(_ctx: GameContext, private count: number, lines: number) {
    const quad = (n: number, seed: number) => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); const a = new Float32Array(n * 4); let s = seed; for (let i = 0; i < a.length; i++) { s = (s * 16807) % 2147483647; a[i] = s / 2147483647; } g.setAttribute('a0', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n; return g; };
    const mesh = (g: THREE.BufferGeometry, v: string, f: string, extra: object, order: number, name: string) => { const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ name, vertexShader: v, fragmentShader: f, uniforms: { ...lightUniforms(), uNow: FX.uNow, uWind: FX.uWind, uPx: FX.uPx, uCamVel: FX.uCamVel, ...this.u, ...extra }, side: THREE.DoubleSide, ...PREMULT })); m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = order; m.name = name; return m; };
    this.motes = mesh((this.mg = quad(count, 4711)), MOTE_V, MOTE_F, depthUniforms(), 19, 'fx_motes'); this.lines = mesh(quad(lines, 99), LINE_V, LINE_F, {}, 24, 'fx_lines');
  }
  setCount(n: number) { this.mg.instanceCount = Math.min(this.count, n); }
  /** vel = where the camera is going, m/s. */
  update(dt: number, vel: THREE.Vector3, speed: number, pollen: number, debris: number, line: number) {
    const u = this.u, a = u.uAir.value; a.y = pollen; a.z = debris; a.w = line; u.uTravel.value = (u.uTravel.value + speed * dt) % 2600;
    if (speed > 2) { this.v.copy(vel).normalize(); const d = u.uDir.value; d.lerp(this.v, 1 - Math.exp(-10 * dt)).normalize(); const s = u.uSide.value; s.crossVectors(d, Math.abs(d.y) > 0.92 ? this.v.set(1, 0, 0) : this.v.set(0, 1, 0)).normalize(); }
    this.motes.visible = pollen > 0 || debris > 0; this.lines.visible = line > 0.01;
  }
}
