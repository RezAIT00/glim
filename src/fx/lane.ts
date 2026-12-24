// Love Lane, the first picture of the game. The hotel on the left is up to 50 m high: the sun itself never gets down here. What such lanes get is sun thrown back by the windows opposite: warm, a little crooked window shapes on cobbles, walls and Glim, and thin shafts in the air.
// With it: warm light under the strings of bulbs, a few leaves that scurry over the cobbles, warm air at the first lamp. Pigeons: birds.ts. Steam: nature.ts. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { Nature } from './nature';
import type { Shimmer } from './shimmer';
import { DEPTH_F, FX, MULTIPLY, PREMULT, depthUniforms, rnd, rr } from './lib';

/** The air of the lane, metres. The right wall stands at x = -56.2. */
const LO = new THREE.Vector3(-66.6, 0.02, 212), HI = new THREE.Vector3(-56.15, 14.5, 243), LAMP = new THREE.Vector3(-63.4, 5.93, 213.4);
/** Under the bulbs: middle of each stretch of string (public/world/level, lights.json). */
const BULBS = [[-62.9, 4.0, 237.6], [-59.0, 4.0, 234.6], [-62.6, 4.0, 231.2]], WARM = new THREE.Color(1, 0.60, 0.27);

/** The windows of the right-hand house that throw light: middle along the lane, sill, how much, own number (places: public/world/facades, x = -56.2). */
const PANES = /* glsl */`
#define PANES 8
uniform vec4 uW[PANES]; const vec3 TO = vec3(-.6010, -.6980, .3890);   // the way the light goes
/** Where the light at P left the wall: along the lane, height, metres of way. */
vec3 back(vec3 P) { float s = (-56.2 - P.x) / -TO.x; return vec3(P.z - TO.z * s, P.y - TO.y * s, s); }`;
const VERT = `varying vec3 vP; uniform vec3 uLo; uniform vec3 uHi; void main() { vP = mix(uLo, uHi, position + .5); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`;
const PATCH_F = /* glsl */`
uniform highp sampler2D uDepth; uniform mat4 uPrevVP; uniform mat4 uPrevInv; uniform vec4 uPrevCam; uniform vec3 uLo; uniform vec3 uHi; uniform vec4 uB; uniform float uNow; uniform vec3 uGlim; ${PANES} varying vec3 vP;
void main() {
  vec4 k = uPrevVP * vec4(vP, 1.); vec2 u = k.xy / k.w * .5 + .5; float d = textureLod(uDepth, u * uPrevCam.zw, 0.).r; vec4 w = uPrevInv * vec4(u * 2. - 1., d * 2. - 1., 1.); vec3 P = w.xyz / w.w, C = cross(dFdx(P), dFdy(P));
  if (k.w < .01 || d <= 0. || d >= 1. || any(lessThan(P, uLo - .15)) || any(greaterThan(P, uHi))) discard;
  float n = max(dot(C / max(length(C), 1e-9), -TO), 0.); vec3 b = back(P); if (n <= 0. || b.z < .25) discard;
  // old glass is never flat: the picture of the window bends
  b.xy += .09 * vec2(sin(b.y * 2.3 + b.x * 1.1 + uNow * .21), sin(b.x * 2.9 - b.y * .8 - uNow * .17)) + .045 * vec2(sin(b.y * 6.1 - b.x * 3.), sin(b.x * 7.3 + b.y * 2.));
  float soft = .035 + .006 * b.z, sum = 0.;
  for (int i = 0; i < PANES; i++) {
    vec4 q = uW[i]; vec2 c = vec2(b.x - q.x, b.y - q.y); if (abs(c.x) > 1.1 || c.y < -.5 || c.y > 2.4) continue; float top = step(.92, c.y); c += vec2(.10 * sin(q.w * 7. + top * 2.), .08 * sin(q.w * 5. + top * 4.));   // two sashes, each hangs its own way
    float v = c.y - top * .95; sum += q.z * smoothstep(.46 + soft, .46 - soft, abs(c.x)) * smoothstep(-soft, soft, v - .07) * smoothstep(-soft, soft, .88 - v) * (.80 + .35 * sin(c.x * 5. + q.w * 3.) * sin(v * 4.4 + q.w)) * (1. - .75 * smoothstep(soft + .035, .01, abs(c.x)));
  }
  if (sum < .01) discard;
  // Glim stands in it
  vec3 o = uGlim - P; float s = 1.; for (int i = 0; i < 5; i++) { float h = float(i); vec3 e = o + vec3(0., .25 + .37 * h, 0.); float a = dot(e, -TO), r = i == 3 ? .30 : i == 4 ? .19 : .17; if (a > .35) s *= smoothstep(r - .03, r + .05 + a * .02, length(e + TO * a)); }
  gl_FragColor = vec4(1. + vec3(3.7, 2.25, 1.0) * sum * s * (.35 + .65 * n) * uB.x, 1.);
}`;
const SHAFT_F = /* glsl */`
uniform vec3 uLo; uniform vec3 uHi; uniform vec4 uB; uniform float uNow; ${DEPTH_F}${PANES} varying vec3 vP;
void main() {
  vec3 w = vP - cameraPosition; float far = length(w); vec3 rd = w / far, iv = 1. / (rd + sign(rd) * 1e-5 + step(abs(rd), vec3(0.)) * 1e-5), p0 = (uLo - cameraPosition) * iv, p1 = (uHi - cameraPosition) * iv, lo = min(p0, p1); float t0 = max(max(lo.x, lo.y), max(lo.z, .4)), t1 = far;
  t1 = min(t1, far + fxBehind(vP) * far / max(.05, dot(w, -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])))); if (t1 <= t0) discard;
  // seen from the wall the view ray is a straight line: how long it runs inside each window's shaft is exact, no steps needed
  vec3 A = back(cameraPosition), B = back(cameraPosition + rd) - A; vec2 ib = 1. / (B.xy + sign(B.xy) * 1e-4 + step(abs(B.xy), vec2(0.)) * 1e-4); float sum = 0.;
  for (int i = 0; i < PANES; i++) { vec4 q = uW[i]; vec2 a = (q.xy + vec2(-.45, .06) - A.xy) * ib, b = (q.xy + vec2(.45, 1.84) - A.xy) * ib, l = min(a, b), h = max(a, b); float s0 = max(max(l.x, l.y), t0), s1 = min(min(h.x, h.y), t1); if (s1 > s0) { float m = (s0 + s1) * .5; vec3 P = cameraPosition + rd * m; vec2 e = A.xy + B.xy * m - q.xy - vec2(0., .95); sum += q.z * (s1 - s0) * smoothstep(.45, .12, abs(e.x)) * smoothstep(.89, .45, abs(e.y)) * smoothstep(1.5, 7., m) * (.45 + .55 * smoothstep(-66., -57., P.x)) * (.75 + .25 * sin(P.x * 1.7 + uNow * .23 + q.w) * sin(P.y * 2.1 - uNow * .19)) * smoothstep(13.5, 9., P.y); } }
  if (sum < .002) discard; gl_FragColor = vec4(vec3(1., .70, .38) * (1. - exp(-sum * uB.y)) * uB.z, 0.);
}`;

export class Lane {
  readonly root = new THREE.Group(); /** patches, thickness of the air, brightness of the shafts */ readonly beam = new THREE.Vector4(1, 0.085, 0.42, 0); light = 7; private glim = { value: new THREE.Vector3() }; private shafts: THREE.Mesh; private glows: { intensity: number; remove(): void }[] = []; private gust = 1; private drop = 0.5; private breath = 0; private k = 0;
  constructor(private ctx: GameContext, private hot: Shimmer, private nature: Nature) {
    // z of the window, sill, how much, number. The lowest row ends on the cobbles, the next at the left, the third on the stone wall
    const W = [[232, 5.5, 1, 1], [228.9, 5.5, 0.8, 2], [219.7, 5.5, 0.9, 3], [232, 9, 0.75, 4], [225.9, 9, 1, 5], [228.9, 12.6, 0.9, 6], [232, 12.6, 0.55, 7], [219.7, 12.6, 0.8, 8]].map((a) => new THREE.Vector4(a[0], a[1], a[2], a[3]));
    const u = { ...depthUniforms(), uPrevInv: FX.uPrevInv, uLo: { value: LO }, uHi: { value: HI }, uB: { value: this.beam }, uNow: FX.uNow, uW: { value: W }, uGlim: this.glim }, box = new THREE.BoxGeometry(1, 1, 1);
    const mesh = (name: string, f: string, order: number, blend: object) => { const m = new THREE.Mesh(box, new THREE.ShaderMaterial({ name, vertexShader: VERT, fragmentShader: f, uniforms: u, side: THREE.BackSide, ...blend, depthTest: false })); m.name = name; m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = order; this.root.add(m); return m; };
    mesh('fx_panes', PATCH_F, 3, MULTIPLY); this.shafts = mesh('fx_shafts', SHAFT_F, 18, PREMULT); this.root.name = 'fx_lane'; this.root.matrixAutoUpdate = false; this.root.visible = false;
  }
  update(dt: number, now: number, rich: number) {
    const c = this.ctx.camera.position, d = Math.hypot(Math.max(0, Math.abs(c.x + 61) - 6), Math.max(0, Math.abs(c.z - 226) - 18)), near = d < 34 && c.y < 26; this.root.visible = near; this.shafts.visible = rich >= 1; this.glim.value.copy(this.ctx.player.renderPos);
    if (!near) { if (this.glows.length) { for (const g of this.glows) g.remove(); this.glows.length = 0; this.k = 0; } return; }
    if (!this.glows.length) for (const b of BULBS) this.glows.push(this.ctx.render.addGlow(new THREE.Vector3(b[0], b[1], b[2]), WARM, 0.001, 8.5));
    this.k = Math.min(1, this.k + dt * 1.2); this.glows.forEach((g, i) => { g.intensity = this.light * this.k * (0.97 + 0.03 * Math.sin(now * (1.1 + i * 0.3) + i * 2)); });
    // leaves: a breath of wind takes two or three along, a single one sinks from above
    if ((this.gust -= dt * rich) < 0) { this.gust = rr(1.3, 2.8); const x = rr(-65, -59), z = rr(228.5, 236.5), n = 2 + ((rnd() * 2) | 0); for (let i = 0; i < n; i++) this.nature.leaf(now + i * 0.09, x + rr(-0.9, 0.9), 0.10, z + rr(-0.9, 0.9), rr(1.6, 3.4), rr(0.35, 1.0), rr(-0.1, 1.1), 8 + ((rnd() * 8) | 0), 0.06, rr(5, 8)); }
    if ((this.drop -= dt * rich) < 0) { this.drop = rr(1.4, 2.6); this.nature.leaf(now, rr(-65.5, -58), rr(5, 8.5), rr(224, 236), 0.5, -0.1, 0.1, 8 + ((rnd() * 8) | 0), 0.06, 14); }
    // warm air over the first lamp
    if ((this.breath -= dt) < 0 && c.distanceToSquared(LAMP) < 26 * 26) { this.breath = 0.16; this.hot.heat(now, LAMP.x + rr(-0.06, 0.06), LAMP.y + 0.35, LAMP.z + rr(-0.06, 0.06), 0.08, rr(0.6, 1.1), 0.03, 0.16, rr(0.4, 0.7), rr(0.8, 1.4), 0.9); }
  }
}
