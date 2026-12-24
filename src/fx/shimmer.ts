// Hot air: bends the picture behind it a little. Draws offsets into a small target that the post chain reads (`post.distort`). Costs nothing while nothing is hot. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { DEPTH_F, FX, HASH, Pool, clamp, depthUniforms, rnd } from './lib';

const VERT = /* glsl */`
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2;
// a0 middle, birth; a1 speed, life; a2 size at start, size at end, strength, seed
uniform float uNow; uniform vec4 uPx; varying vec2 vQ; varying vec2 vN; varying float vA; varying vec3 vP;
void main() {
  float t = uNow - a0.w, life = a1.w, u = t / max(life, 1e-3); if (t < 0. || u >= 1. || life <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float e = (1. - exp(-2.5 * t)) / 2.5, S = mix(a2.x, a2.y, sqrt(u)); vec3 P = a0.xyz + a1.xyz * e + vec3(0., .9 * (t - e), 0.); vec4 mv = viewMatrix * vec4(P, 1.); mv.xy += position.xy * S; mv.z += .15; gl_Position = projectionMatrix * mv; vQ = position.xy; vP = P;
  vN = position.xy * S * 5.5 + vec2(a2.w * 17.3, a2.w * 7.1 - uNow * 4.2); float px = uPx.w / max(-mv.z, .4); vA = a2.z * smoothstep(0., .12, u) * (1. - u) * min(px * .0085, .007) * smoothstep(.3, .9, -mv.z);   // the bend is an angle: far away it is small
}`;
const FRAG = /* glsl */`
${DEPTH_F}${HASH} varying vec2 vQ; varying vec2 vN; varying float vA; varying vec3 vP; uniform vec4 uPx;
vec2 g2(vec2 p) { float h = h11(dot(mod(p, 251.), vec2(1., 57.31))) * 6.2832; return vec2(cos(h), sin(h)); }
float gn(vec2 p) { vec2 i = floor(p), f = p - i, w = f * f * (3. - 2. * f); return mix(mix(dot(g2(i), f), dot(g2(i + vec2(1., 0.)), f - vec2(1., 0.)), w.x), mix(dot(g2(i + vec2(0., 1.)), f - vec2(0., 1.)), dot(g2(i + 1.), f - 1.), w.x), w.y); }
void main() { float r = dot(vQ, vQ); if (r > 1. || fxBehind(vP) < -.1) discard; float m = (1. - r) * (1. - r); vec2 n = vec2(gn(vN) + .5 * gn(vN * 2.3 + 9.), gn(vN * .9 + 31.) + .5 * gn(vN * 2.1 + 47.)); gl_FragColor = vec4(n * vec2(uPx.y / uPx.x, .7) * m * vA * 1.6, 0., 0.); }`;

export class Shimmer {
  readonly pool: Pool; private rt: THREE.WebGLRenderTarget | null = null; private scene = new THREE.Scene(); on = false; private clear = new THREE.Color();
  constructor(ctx: GameContext, cap: number) {
    this.pool = new Pool('shimmer', cap, 3, new THREE.ShaderMaterial({ name: 'fx_shimmer', vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...depthUniforms(), uNow: FX.uNow, uPx: FX.uPx }, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }), 0);
    this.scene.matrixWorldAutoUpdate = false; this.scene.add(this.pool.mesh); void ctx;
  }
  heat(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, strength: number) { if (strength < 0.02) return; const p = this.pool, i = p.next(now + life), d = p.data; d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = now; d[i + 4] = vx; d[i + 5] = vy; d[i + 6] = vz; d[i + 7] = life; d[i + 8] = size0; d[i + 9] = size1; d[i + 10] = clamp(strength, 0, 3); d[i + 11] = rnd(); this.on = true; }
  /** Compiled while loading, not at the first charged leap. */
  async warm(r: THREE.WebGLRenderer, cam: THREE.Camera) { const old = r.getRenderTarget(), rt = new THREE.WebGLRenderTarget(4, 4, { format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false }); let p: Promise<unknown>; r.setRenderTarget(rt); try { p = r.compileAsync(this.scene, cam); } finally { r.setRenderTarget(old); } await p; rt.dispose(); }
  /** Called by the renderer before the main picture. Returns the offsets, or null while all is cool. */
  draw(r: THREE.WebGLRenderer, cam: THREE.Camera, w: number, h: number): THREE.Texture | null {
    if (!this.pool.mesh.visible || this.pool.live < 1) { this.on = false; return null; }
    const W = Math.max(8, w >> 1), H = Math.max(8, h >> 1); this.rt ??= new THREE.WebGLRenderTarget(W, H, { format: THREE.RGFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false }); if (this.rt.width !== W || this.rt.height !== H) this.rt.setSize(W, H);
    const old = r.getRenderTarget(), ac = r.autoClear, al = r.getClearAlpha(); r.getClearColor(this.clear); r.autoClear = true; r.setClearColor(0, 0); r.setRenderTarget(this.rt); r.render(this.scene, cam); r.setRenderTarget(old); r.setClearColor(this.clear, al); r.autoClear = ac; return this.rt.texture;
  }
}
