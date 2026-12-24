// The last moment: the great lamp catches, its light runs along the Promenade as fast as the lamps there answer (GAME's stage.ts), and when the bridge is lit, windows in Manhattan follow. One pass over the picture, only during the finish. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { Birds } from './birds';
import type { Jets } from './jet';
import type { Shimmer } from './shimmer';
import type { Sparks } from './sparks';
import { FX, MULTIPLY, clamp, rnd, rr, ss } from './lib';

const VERT = `varying vec2 vU; void main() { vU = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;
const FRAG = /* glsl */`
uniform highp sampler2D uDepth; uniform mat4 uPrevInv; uniform vec4 uPrevCam; varying vec2 vU;
uniform vec4 uF;   // the flame, seconds since Manhattan answers
uniform vec4 uR;   // how far the light has come, how strong its front, how strong the light that stays, share of windows
float h1(vec2 p) { p = mod(p, 389.); return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float d = textureLod(uDepth, vU * uPrevCam.zw, 0.).r; vec4 w = uPrevInv * vec4(vU * 2. - 1., d * 2. - 1., 1.); vec3 P = w.xyz / w.w, D = uF.xyz - P, C = cross(dFdx(P), dFdy(P)); if (d <= 0. || d >= 1.) discard;
  float r = length(D.xz); vec3 f = vec3(0.);
  if (r < 240.) {
    float x = uR.x - r, l = .42 + .58 * max(dot(C / max(length(C), 1e-9), normalize(D)), 0.);
    f = vec3(1.30, .62, .17) * l * (smoothstep(-.6 - .04 * uR.x, 0., x) * exp(-max(x, 0.) / (2.2 + .15 * uR.x)) * uR.y + uR.z * exp(-r * .16) * smoothstep(0., 3., x));
  } else if (r > 650. && P.y > 9. && uF.w > 0.) {
    // seen from here every window keeps its place on the wall: angle round the lamp and height
    vec2 c = vec2(atan(D.x, D.z) * 260., P.y * .19), id = floor(c), q = c - id; float tower = floor(id.x / 8.), t = uF.w - distance(P.xz, vec2(1108., -690.)) / 760. - .8 * h1(vec2(tower, 5.)) - .0016 * P.y - .35 * h1(id + 31.);
    if (t > 0. && h1(id) < uR.w * (.4 + 1.2 * h1(vec2(tower, 3.)))) f = vec3(6., 2.1, -.25) * (.45 + .75 * h1(id + 11.)) * min(1., t * 8.) * (1. + 2.2 * exp(-t * 2.6)) * smoothstep(.02, .22, q.x) * smoothstep(.98, .78, q.x) * smoothstep(.10, .30, q.y) * smoothstep(.86, .66, q.y);
  }
  if (f.r < .004) discard; gl_FragColor = vec4(1. + f, 1.);
}`;

export class Finale {
  readonly mesh: THREE.Mesh; private F = new THREE.Vector4(0, -99, 0, -1); private R = new THREE.Vector4(); private t = -1; private at = new THREE.Vector3(); private more = 0; private wait = 0; private lick = 0; private up = new THREE.Vector3(0, 1, 0);
  constructor(private ctx: GameContext, private sparks: Sparks, private torch: Jets, private hot: Shimmer, private birds: Birds) {
    const m = new THREE.ShaderMaterial({ name: 'fx_finale', vertexShader: VERT, fragmentShader: FRAG, uniforms: { uDepth: FX.uDepth, uPrevInv: FX.uPrevInv, uPrevCam: FX.uPrevCam, uF: { value: this.F }, uR: { value: this.R } }, ...MULTIPLY, depthTest: false });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), m); this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = 3; this.mesh.name = 'fx_finale'; this.mesh.visible = false;
  }
  get on() { return this.t >= 0; }
  /** The fire is there (0.27 s after the lamp counted). */
  start(P: THREE.Vector3, now: number, flame: number) {
    this.t = 0; this.at.copy(P); this.more = this.lick = 0; this.F.set(P.x, P.y, P.z, -1); const T = this.torch, U = this.up;
    T.add(now, 0, P.x, P.y - 0.10, P.z, U, 0.26, 0.8, 0.17, 5 * flame); T.add(now + 0.10, 0, P.x + 0.02, P.y - 0.10, P.z, U, 0.40, 1.7, 0.30, 8 * flame); T.add(now + 0.30, 0, P.x - 0.02, P.y - 0.08, P.z + 0.02, U, 0.62, 2.5, 0.40, 7 * flame); T.add(now + 0.78, 0, P.x, P.y - 0.06, P.z, U, 0.50, 1.3, 0.26, 6 * flame);   // it climbs
  }
  /** The picture has jumped to the second shot: the frame before shows something else. */
  cut() { if (this.t < 0) return; this.wait = 2; if (this.t < 4) this.birds.lift(this.at, this.at.x + 47, 25, this.at.z - 50); }
  stop() { this.t = -1; this.mesh.visible = false; }
  update(dt: number, now: number, rich: number) {
    if (this.t < 0) return; const t = (this.t += dt), P = this.at, m = this.ctx.game.mode as string; if (t > 0.5 && m !== 'finish' && m !== 'results' && m !== 'pause') { this.stop(); return; }
    // the lamps answer 0.7 s + distance / 60 after the lamp counted; the fire came 0.267 s after it, the nearest lamp stands 12 m away
    const a = 0.633, r = t < a ? 12 * Math.pow(t / a, 1.35) : 12 + 60 * (t - a); this.R.set(r, r > 230 ? 0 : (1.7 * Math.exp(-r / 70) + 0.16) * ss(0, 0.08, t), 0.34 * ss(0.05, 0.5, t) * (0.55 + 0.45 * Math.exp(-t * 0.5)) * (0.96 + 0.04 * Math.sin(now * 11) * Math.sin(now * 7.3)), 0.17 * (rich < 1 ? 0.8 : 1)); this.F.w = t - 2.35;
    this.mesh.visible = this.wait <= 0; if (this.wait > 0) this.wait--;
    // a fountain while it catches, then single embers that sink past Glim
    if (t < 7) { this.more += dt * rich * (t < 1.3 ? 95 * (1 - t / 1.5) : 13); while (this.more > 1) { this.more--; const q = rnd() * 6.283, first = t < 1.3; if (first) { const v = rr(0.2, 1.3); this.sparks.spark(now, P.x + rr(-0.08, 0.08), P.y + rr(0, 0.35), P.z + rr(-0.08, 0.08), Math.cos(q) * v, rr(2.2, 6.2), Math.sin(q) * v, rr(1.1, 3), rr(0.008, 0.015), 1.05, rr(6, 13), 1.15, rr(-0.6, 0.7), rr(0.08, 0.3)); }
      else this.sparks.spark(now, P.x + rr(-0.15, 0.15), P.y + rr(0.2, 0.7), P.z + rr(-0.15, 0.15), rr(-1.5, 0.3), rr(0.1, 1.4), rr(-1, 0.5), rr(2.2, 4), rr(0.006, 0.011), 1, rr(5, 11), 0.7, rr(-0.75, 0.1), rr(0.15, 0.4)); } }
    if (t < 9 && (this.lick -= dt) < 0) { this.lick = 0.14; this.hot.heat(now, P.x + rr(-0.1, 0.1), P.y + 0.3, P.z + rr(-0.1, 0.1), 0.1, rr(1, 2), 0, 0.25, rr(0.7, 1.2), rr(0.8, 1.5), 1.2 * clamp(1.4 - t * 0.12)); }
  }
}
