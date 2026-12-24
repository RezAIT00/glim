// Sparks and embers: thin glowing streaks, as long as they move while a camera shutter is open. One draw call. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { DEPTH_F, FX, HASH, HEAT, PREMULT, Pool, depthUniforms, rnd } from './lib';

const VERT = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3;
// a0 start, birth; a1 speed, life; a2 width m, drag, gravity (+ = up), goal (0 free, 1 chest, 2 left foot, 3 right foot); a3 heat, light, seed, swirl
uniform float uNow; uniform vec3 uWind; uniform vec4 uPx; uniform vec3 uChest; uniform vec3 uFootL; uniform vec3 uFootR; ${HASH}
varying vec2 vQ; varying float vH; varying float vI; varying vec3 vP; varying float vT;
vec3 at(float t, float u, vec3 h) {
  float k = a2.y, e = (1. - exp(-k * t)) / k; vec3 s = sin(t * (3. + 5. * h) + h.yzx * 6.28) + .6 * sin(t * (9. + 7. * h.zxy) + h * 6.28), p;
  if (a2.w > .5) { // drawn to a part of the body: circles in, faster and faster. a0 is measured from the goal
    vec3 g = a2.w < 1.5 ? uChest : a2.w < 2.5 ? uFootL : uFootR; float w = u * u * (3. - 2. * u), a = a3.w * w * w * 5.; vec3 o = a0.xyz * (1. - w); o.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * o.xz; return g + o + s * .02 * (1. - u);
  }
  p = a0.xyz + a1.xyz * e + vec3(0., a2.z, 0.) * (t - e) / k + uWind * max(0., t - e) + s * a3.w * min(1., t * 3.); return p;
}
void main() {
  float t = uNow - a0.w, life = a1.w, u = t / max(life, 1e-3); if (t < 0. || u >= 1. || life <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 h = h31(a3.z), p = at(t, u, h), q = at(max(0., t - .011), max(0., u - .011 / life), h);
  vec4 a = projectionMatrix * viewMatrix * vec4(p, 1.), b = projectionMatrix * viewMatrix * vec4(q, 1.); if (a.w < .15 || b.w < .15) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 s = (a.xy / a.w - b.xy / b.w) * uPx.xy * .5; float l = length(s); vec2 d = l > .01 ? s / l : vec2(0., 1.), n = vec2(-d.y, d.x);
  float w = a2.x * uPx.w * uPx.y * .5 / a.w, W = max(w, 1.0), len = l * .5;                     // half width in pixels, never thinner than the picture can hold
  float y = position.y; vec2 o = n * position.x * W * 1.7 + d * y * (len + W * 1.7); vec4 c = mix(b, a, .5); c.xy += o / uPx.xy * 2. * c.w; gl_Position = c;
  vQ = vec2(position.x, y * (len + W * 1.7) / (W * 1.7)); vP = p; vT = y; float fl = .75 + .25 * sin(t * (24. + 30. * h.x) + h.y * 6.28);
  float born = a2.w > .5 ? smoothstep(0., .25, u) * smoothstep(1., .92, u) : smoothstep(0., .02, t); vH = a3.x * (a2.w > .5 ? .55 + .45 * u : pow(1. - u, .55)); vI = a3.y * fl * born * min(1., w * w / (W * W) * 1.6 + .10) * (a2.w > .5 ? 1. : smoothstep(1., .55, u)) * W * 3. / (W * 3. + len);
  if (a2.w < .5) { vH *= .76; vI *= .72; } vH = clamp(vH, 0., 1.1);   // flying sparks stay orange in the picture instead of clipping to white
  vQ.y = abs(position.y) > 0. ? vQ.y : 0.; vI *= smoothstep(.15, .8, a.w);
}`;
const FRAG = /* glsl */`
${DEPTH_F}${HEAT} varying vec2 vQ; varying float vH; varying float vI; varying vec3 vP; varying float vT;
void main() { float T = max(0., 1. - vT * vT), r = abs(vQ.x) / max(.12, sqrt(T)); float e = exp(-r * r * 5.) * max(0., 1. - r) * T * (.65 + .35 * vT); if (e * vI < .002) discard;
  e *= smoothstep(0., .03, fxBehind(vP) + .03); gl_FragColor = vec4(heat(vH) * e * vI, 0.); }`;

export class Sparks {
  pool: Pool;
  constructor(_ctx: GameContext, cap: number) {
    const m = new THREE.ShaderMaterial({ name: 'fx_sparks', vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...depthUniforms(), uNow: FX.uNow, uTint: FX.uTint, uWind: FX.uWind, uPx: FX.uPx, uChest: FX.uChest, uFootL: FX.uFootL, uFootR: FX.uFootR }, side: THREE.DoubleSide, ...PREMULT });
    this.pool = new Pool('sparks', cap, 4, m, 23);
  }
  /** width in metres, gravity negative = falls, heat 0..1.1, light = brightness (4 blooms). */
  spark(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, width: number, heat: number, light: number, drag: number, gravity: number, swirl = 0.02, delay = 0, goal = 0) {
    const p = this.pool, i = p.next(now + delay + life), d = p.data;
    d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = now + delay; d[i + 4] = vx; d[i + 5] = vy; d[i + 6] = vz; d[i + 7] = life; d[i + 8] = width; d[i + 9] = drag; d[i + 10] = gravity; d[i + 11] = goal; d[i + 12] = heat; d[i + 13] = light; d[i + 14] = 1 + rnd() * 900; d[i + 15] = swirl;
  }
}
