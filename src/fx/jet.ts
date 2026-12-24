// The flame jet at the feet: a small volume of burning gas, followed along the view ray, so it is right from every side. It stays at the foot, licks backwards, then tears off. Look development on the processor: pipeline/fx/jet_preview.py. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { DEPTH_F, FX, HEAT, PREMULT, Pool, blueUniform, depthUniforms, rnd } from './lib';

const VERT = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3;
// a0 nozzle (or distance from the foot), birth; a1 direction, seconds of gas; a2 length, radius, light, seed; a3 place (0 world, 2 left foot, 3 right foot)
uniform float uNow; uniform vec3 uFootL; uniform vec3 uFootR; varying vec3 vP; varying vec3 vO; varying vec3 vX; varying vec3 vY; varying vec3 vD; varying vec4 vK; varying float vT; varying float vDur;
void main() {
  float t = uNow - a0.w; if (t < 0. || t >= a1.w + .16 || a2.x <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 o = a0.xyz + (a3.x < 1. ? vec3(0.) : a3.x < 2.5 ? uFootL : uFootR), D = a1.xyz, X = normalize(cross(abs(D.y) > .9 ? vec3(1., 0., 0.) : vec3(0., 1., 0.), D)), Y = cross(D, X);
  vP = o + (X * position.x + Y * position.y) * 1.35 * a2.y + D * (position.z * .5 + .5) * a2.x; vO = o; vX = X; vY = Y; vD = D; vK = a2; vT = t; vDur = a1.w; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`;
const FRAG = /* glsl */`
uniform highp sampler3D tN; uniform highp sampler2D gxBlueT; uniform int uSteps; ${DEPTH_F}${HEAT} varying vec3 vP; varying vec3 vO; varying vec3 vX; varying vec3 vY; varying vec3 vD; varying vec4 vK; varying float vT; varying float vDur;
void main() {
  vec3 w = vP - cameraPosition, rd = normalize(w), o = cameraPosition - vO; float L = vK.x, R = vK.y; vec3 a = vec3(dot(o, vX) / R, dot(o, vY) / R, dot(o, vD) / L), b = vec3(dot(rd, vX) / R, dot(rd, vY) / R, dot(rd, vD) / L);
  vec3 iv = 1. / (b + sign(b) * 1e-5 + step(abs(b), vec3(0.)) * 1e-5), p0 = (vec3(-1.35, -1.35, 0.) - a) * iv, p1 = (vec3(1.35, 1.35, 1.) - a) * iv, lo = min(p0, p1), hi = max(p0, p1); float t0 = max(max(lo.x, lo.y), max(lo.z, .12)), t1 = min(hi.x, min(hi.y, hi.z));
  t1 = min(t1, length(w) + fxBehind(vP) * length(w) / max(.05, dot(w, -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])))); if (t1 <= t0) discard;   // walls and Glim himself hide it
  float dz = (t1 - t0) / float(uSteps), j = texelFetch(gxBlueT, (ivec2(gl_FragCoord.xy) + ivec2(vK.w * 64., vK.w * 911.)) & 63, 0).r, s1 = clamp(vT / .05, 0., 1.), s0 = clamp((vT - vDur) / .13, 0., 1.) * 1.15, sd = vK.w; vec3 col = vec3(0.); float sum = 0.;
  for (int i = 0; i < uSteps; i++) {
    vec3 q = a + b * (t0 + (float(i) + j) * dz); vec2 p = q.xy; float s = clamp(q.z, 0., 1.), z = s * L / R * .22 - vT * .69 / R + sd, amt = 1.25 * pow(s, .8);
    p += (vec2(textureLod(tN, vec3(p.x * .16 + sd, p.y * .16, z), 0.).r, textureLod(tN, vec3(p.x * .16 + .37, p.y * .16 + sd, z + .51), 0.).r) - .5) * amt;
    float n = textureLod(tN, vec3(p.x * .42, p.y * .42 + sd, z * 1.7), 0.).r * .68 + textureLod(tN, vec3(p * .9, z * 3.1 + .3), 0.).r * .32, wd = .16 + .62 * pow(s, .75), e = 1.15 * (1. - dot(p, p) / (wd * wd)) - .95 * pow(s, 1.2) - (n - .42) * (.5 + 2.3 * sqrt(s));
    float d = clamp(e * 1.5, 0., 1.) * smoothstep(s0 - .12, s0 + .03, s) * smoothstep(s1 + .02, s1 - .25, s); if (d > 0.) { col += heat(clamp(.26 + .55 * clamp(e, 0., 1.) + .20 * (1. - s) - .35 * s0, 0., 1.05)) * d; sum += d; }
  }
  if (vK.x < .56) col = mix(col, vec3(.10, .30, 1.15) * sum, .72 * clamp(1.15 - 2.6 * length(cameraPosition + rd * (t0 + t1) * .5 - vO) / vK.x, 0., 1.));   // small pilot flames are blue at the root
  if (sum < .01) discard; float al = 1. - exp(-sum * dz * 2.6); gl_FragColor = vec4(col * dz * vK.z, al * .55);
}`;

/** Smooth random numbers in a cube that repeats in all directions. */
function noise() {
  const N = 32, n3 = N * N * N, at = (x: number, y: number, z: number) => ((z + N) % N) * N * N + ((y + N) % N) * N + ((x + N) % N); let a = new Float32Array(n3), b = new Float32Array(n3), seed = 77; for (let i = 0; i < n3; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed / 2147483647; }
  for (let k = 0; k < 6; k++) { const ax = k % 3; for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) b[at(x, y, z)] = 0.5 * a[at(x, y, z)] + 0.25 * (ax === 0 ? a[at(x - 1, y, z)] + a[at(x + 1, y, z)] : ax === 1 ? a[at(x, y - 1, z)] + a[at(x, y + 1, z)] : a[at(x, y, z - 1)] + a[at(x, y, z + 1)]); const t = a; a = b; b = t; }
  let lo = 1, hi = 0; for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v); } const o = new Uint8Array(n3); for (let i = 0; i < n3; i++) o[i] = Math.max(0, Math.min(255, (((a[i] - lo) / (hi - lo) - 0.5) * 1.25 + 0.5) * 255));
  const t = new THREE.Data3DTexture(o, N, N, N); t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}
export class Jets {
  pool: Pool; /** samples along the ray. Not a constant: the Direct3D compiler would unroll the loop and take many times longer */ readonly steps = { value: 22 };
  constructor(ctx: GameContext, cap: number) {
    const g = new THREE.BoxGeometry(2, 2, 2); g.deleteAttribute('uv'); g.deleteAttribute('normal'); const n = noise(); ctx.renderer.initTexture(n);
    this.pool = new Pool('jet', cap, 4, new THREE.ShaderMaterial({ name: 'fx_jet', vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...depthUniforms(), uNow: FX.uNow, uTint: FX.uTint, uFootL: FX.uFootL, uFootR: FX.uFootR, tN: { value: n }, uSteps: this.steps, ...blueUniform() }, side: THREE.BackSide, ...PREMULT, depthTest: false }), 22, g);
  }
  /** place 0 = x y z in the world, 2 / 3 = distance from the left / right foot. d must have length 1. */
  add(now: number, place: number, x: number, y: number, z: number, d: THREE.Vector3, dur: number, length: number, radius: number, light: number) {
    const p = this.pool, i = p.next(now + dur + 0.16), a = p.data; a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = now; a[i + 4] = d.x; a[i + 5] = d.y; a[i + 6] = d.z; a[i + 7] = dur; a[i + 8] = length; a[i + 9] = radius; a[i + 10] = light; a[i + 11] = rnd(); a[i + 12] = place;
  }
}
