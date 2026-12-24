// The super leap in the world: a soft warm ring where Glim will land and a faint dotted arc. Owner: ui.
import * as THREE from 'three';
import type { GameContext } from '../core/types';

const N = 26, UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const RING_V = `varying vec2 q; void main() { q = position.xy * 2.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
// Dark soft edge under a warm line, so it reads on sunlit stone and in shade.
const RING_F = `varying vec2 q; uniform vec3 col; uniform float a; uniform float t; uniform float hot; uniform float no;
  float band(float r, float c, float w, float aa) { return smoothstep(w + aa, w, abs(r - c)); }
  void main() { float r = length(q), aa = fwidth(r) * 1.2; if (r > 1.) discard;
    // no = 1: something above him ends the leap. Broken, grey, nothing glows.
    float gap = mix(1., smoothstep(.30, .36, abs(fract(atan(q.y, q.x) * 1.2732395) - .5) * 2.), no);
    float line = band(r, .74, .026, aa) * gap, edge = smoothstep(.17, 0., abs(r - .74)) * .5, fill = (1. - smoothstep(0., .74, r)) * .10 + smoothstep(.40, .74, r) * step(r, .74) * .16;
    float p = fract(t * .55), wave = band(r, p * .74, .012, aa) * (1. - p) * smoothstep(0., .25, p) * .7 * (1. - no), dot_ = smoothstep(.055 + aa, .055, r) * (1. - no); edge *= mix(1., .6 * gap + .15, no); fill *= 1. - no;
    float w = max(max(line, wave), dot_); vec3 c = mix(mix(col, vec3(1., .93, .80) * 3.4, hot * .7), vec3(.62, .66, .72), no); float al = max(w, fill + edge * .55);
    vec3 o = mix(mix(col * .55, vec3(.02, .03, .045), edge * .9), c, clamp(w + fill * 1.4, 0., 1.)); gl_FragColor = vec4(o, al * a * (1. - .25 * no)); }`;
const DOT_V = `attribute float k; uniform float px; varying float o; void main() { vec4 v = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * v; gl_PointSize = clamp(px * .085 / -v.z, 3., 15.); o = k; }`;
const DOT_F = `varying float o; uniform vec3 col; uniform float a; uniform float no; void main() { float r = length(gl_PointCoord - .5) * 2., d = fwidth(r); float c = smoothstep(.66 + d, .66 - d, r), e = smoothstep(1., .5, r); gl_FragColor = vec4(mix(vec3(.02, .03, .045), mix(col, vec3(.62, .66, .72), no), c), max(c, e * .45) * o * a); }`;

export class Aim {
  readonly root = new THREE.Group(); private ring: THREE.Mesh[] = []; private dots: THREE.Points[] = []; private pos = new Float32Array(N * 3); private fade = new Float32Array(N); private arc = new Float32Array(32 * 3); private have = 0;
  private u = { col: { value: new THREE.Color(1, 0.456, 0.089).multiplyScalar(3) }, a: { value: 0 }, t: { value: 0 }, hot: { value: 0 }, no: { value: 0 }, px: { value: 1000 } };
  private spot = new THREE.Vector3(); private want = new THREE.Vector3(); private n = new THREE.Vector3(0, 1, 0); private wantN = new THREE.Vector3(0, 1, 0); private from = new THREE.Vector3(); private look = 0; private arcA = 0; /** 0 = a good leap, 1 = he would only bump his head. Goes over in 0.15 s, so a value that jumps to and fro never flickers. */ private no = 0; private flying = false; private q = new THREE.Quaternion();
  constructor(private ctx: GameContext) {
    const geo = new THREE.PlaneGeometry(1, 1), pts = new THREE.BufferGeometry(); pts.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); pts.setAttribute('k', new THREE.BufferAttribute(this.fade, 1).setUsage(THREE.DynamicDrawUsage));
    // Twice: once as part of the world, once faintly through it, because a roof edge often hides the spot from the street.
    for (const [test, k] of [[true, 1], [false, 0.34]] as const) {
      const a = { value: 0 }, mk = (vertexShader: string, fragmentShader: string) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...this.u, a }, transparent: true, depthWrite: false, depthTest: test, toneMapped: false, polygonOffset: test, polygonOffsetFactor: -4, polygonOffsetUnits: -8, side: THREE.DoubleSide });
      const m = new THREE.Mesh(geo, mk(RING_V, RING_F)), d = new THREE.Points(pts, mk(DOT_V, DOT_F)); m.userData.k = d.userData.k = k; m.renderOrder = test ? 60 : 59; d.renderOrder = test ? 62 : 61; m.frustumCulled = d.frustumCulled = false; this.ring.push(m); this.dots.push(d); this.root.add(m, d);
    }
    this.root.name = 'ui aim'; this.root.visible = false; ctx.scene.add(this.root); (ctx.services.noReflect ??= []).push(this.root);
    ctx.bus.on('jump', (e) => { if (e.kind === 'leap') this.flying = true; }); ctx.bus.on('land', () => (this.flying = false)); ctx.bus.on('respawn', () => { this.flying = false; this.look = this.arcA = 0; });
    ctx.bus.on('state', (e) => { if (this.flying && e.to !== 'leap' && e.to !== 'air' && e.to !== 'dash' && e.from === 'leap') this.flying = false; });
  }
  warm() { const was = this.root.visible; this.root.visible = true; const r = this.ctx.services.precompile?.(this.root); Promise.resolve(r).catch(() => {}).then(() => { if (this.look <= 0) this.root.visible = was; }); }
  colour(c: THREE.Color) { this.u.col.value.copy(c).multiplyScalar(3); }
  update(dt: number, on: boolean) {
    const { ctx } = this, aim = ctx.services.leapAim, p = ctx.player, aiming = on && !!aim?.valid && p.charge > 0.03 && !ctx.services.camera?.photoOn, air = !!(aim as { flying?: boolean } | undefined)?.flying, fly = on && this.flying && (air || !!p.landing);
    this.look += ((aiming || fly ? 1 : 0) - this.look) * (1 - Math.exp(-(aiming ? 16 : 9) * dt)); this.arcA += ((aiming ? 1 : 0) - this.arcA) * (1 - Math.exp(-(aiming ? 16 : 14) * dt));
    if (this.look < 0.01) { if (this.root.visible) this.root.visible = false; this.have = 0; return; }
    const fresh = !this.root.visible || !this.have; this.root.visible = true;
    if (aiming) {
      const s = fresh ? 1 : 1 - Math.exp(-28 * dt), c = Math.min(32, aim.count) * 3, src = aim.points as Float32Array; for (let i = 0; i < c; i++) this.arc[i] += (src[i] - this.arc[i]) * s; this.have = c / 3;
      if (fresh || this.want.distanceToSquared(aim.point) > 1e-4) { this.want.copy(aim.point); if (aim.wall) this.wantN.copy(aim.normal); else this.ground(); }
    } else if (fly) {
      // In the air the shown place stays while they follow the shown way (`flying`); only else the rough guess.
      const to = air ? aim!.point : p.landing!; if (this.want.distanceToSquared(to) > 0.04) { this.want.copy(to); if (air && aim!.wall) this.wantN.copy(aim!.normal); else this.ground(); }
    }
    if (fresh) { this.spot.copy(this.want); this.n.copy(this.wantN); } else { const s = 1 - Math.exp(-24 * dt); this.spot.lerp(this.want, s); this.n.lerp(this.wantN, s).normalize(); }
    if (aiming) { const b = (aim as { blocked?: boolean }).blocked ? 1 : 0; this.no = fresh ? b : Math.min(1, Math.max(0, this.no + (b ? dt : -dt) / 0.15)); } else if (fly) this.no = Math.max(0, this.no - dt / 0.15); // while it fades out it stays what it was
    const no = this.no * this.no * (3 - 2 * this.no); this.u.no.value = no;
    this.u.t.value = (this.u.t.value + dt) % 100; this.u.hot.value = aiming ? Math.max(0, (p.charge - 0.92) / 0.08) * (1 - no) : 0; this.u.px.value = ctx.renderer.domElement.height * ctx.camera.projectionMatrix.elements[5] * 0.5 * 2;
    this.q.setFromUnitVectors(this.from.set(0, 0, 1), this.n); const size = 2.3 * (0.8 + 0.2 * (aiming ? p.charge : 1)) * (1 - 0.42 * no) * Math.min(1.6, Math.max(1, this.spot.distanceTo(ctx.camera.position) / 16));
    for (const m of this.ring) { m.position.copy(this.spot).addScaledVector(this.n, 0.045); m.quaternion.copy(this.q); m.scale.setScalar(size); (m.material as THREE.ShaderMaterial).uniforms.a.value = this.look * m.userData.k; }
    const vis = this.arcA > 0.01 && this.have > 1; for (const d of this.dots) { d.visible = vis; (d.material as THREE.ShaderMaterial).uniforms.a.value = this.arcA * d.userData.k * 0.9; } if (!vis) return;
    // Dots wander slowly along the arc, so its direction is clear.
    const off = (this.u.t.value * 1.4) % 1, M = this.have - 1; for (let i = 0; i < N; i++) {
      const s = (i + off) / N, f = s * M, a = Math.min(M - 1, Math.floor(f)), k = f - a, A = a * 3, B = A + 3; this.pos[i * 3] = this.arc[A] + (this.arc[B] - this.arc[A]) * k; this.pos[i * 3 + 1] = this.arc[A + 1] + (this.arc[B + 1] - this.arc[A + 1]) * k + 0.9 * (1 - s); this.pos[i * 3 + 2] = this.arc[A + 2] + (this.arc[B + 2] - this.arc[A + 2]) * k; this.fade[i] = Math.min(1, s * 6) * Math.min(1, (1 - s) * 9) * 0.85 * (1 - no * (0.3 + 0.7 * s));
    }
    const g = this.dots[0].geometry; g.attributes.position.needsUpdate = true; g.attributes.k.needsUpdate = true;
  }
  private ground() { const w = this.ctx.world, f = this.from.copy(this.want); f.y += 0.7; const h = w.raycast(f, DOWN, 1.6); if (h && h.normal.y > 0.35) { this.want.y = h.point.y; this.wantN.copy(h.normal); } else this.wantN.copy(UP); }
}
