// The ghost of the best run: a second, see-through Glim driven by recorded samples. Owner: animation.
// The game keeps the samples (plain numbers) and says which two to draw between. See docs/ANIMATION.md.
import { Color, Group, MeshBasicMaterial, Object3D, SkinnedMesh, Vector3, type Mesh } from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MoveState, PlayerState } from '../core/types';
import { Animator, type JumpKind, type Motion } from './animator';
import { clamp, lerp, wrapPi } from './math';
import { Rig } from './rig';

const STATES: MoveState[] = ['idle', 'run', 'air', 'charge', 'leap', 'wallrun', 'wallslide', 'vault', 'mantle', 'ledge', 'slide', 'roll', 'dash', 'stumble', 'scripted'];
const KINDS: JumpKind[] = ['tap', 'leap', 'wall', 'air', 'ledge', 'fall', 'bounce', 'dash', 'vault'];
/** Numbers per sample. */
export const STRIDE = 26;
const r2 = (x: number) => Math.round(x * 100) / 100, r3 = (x: number) => Math.round(x * 1000) / 1000;

export class GhostSource {
  jumps = 0; kind = 0; power = 0; lands = 0; impact = 0; rolled = 0;
  capture(p: PlayerState, an: Animator | null, out: number[] = [], at = out.length): number[] {
    const L = p.landing, v = [r3(p.pos.x), r3(p.pos.y), r3(p.pos.z), r3(p.yaw), r2(p.vel.x), r2(p.vel.y), r2(p.vel.z), STATES.indexOf(p.state), r3(p.stateTime), r3(p.moveT), r2(p.charge),
      r3(p.wallNormal.x), r3(p.wallNormal.z), p.wallSide, r2(p.ledge.x), r2(p.ledge.y), r2(p.ledge.z), (p.grounded ? 1 : 0) + this.rolled * 2, r2(p.turnRate), L ? r2(L.y) : -999, L ? r3(p.landingTime) : 9, this.jumps * 16 + this.kind, this.lands * 64 + Math.min(63, Math.round(this.impact)), r3(Math.atan2(p.ledgeNormal.x, p.ledgeNormal.z)), an ? r3(an.ph) : 0, an ? an.code : 0];
    for (let i = 0; i < STRIDE; i++) out[at + i] = v[i]; return out;
  }
}

export class Ghost {
  readonly group = new Group(); private an = new Animator({}); private rig: Rig | null = null; private on = false; private jumps = -1; private lands = -1;
  readonly mat: MeshBasicMaterial; private opacity = 0;
  private m: Motion = { renderPos: new Vector3(), vel: new Vector3(), speed: 0, renderYaw: 0, state: 'idle', stateTime: 0, grounded: true, airTime: 0, groundNormal: new Vector3(0, 1, 0), surface: 'stone', wallNormal: new Vector3(), wallSide: 0, ledge: new Vector3(), ledgeNormal: new Vector3(), moveT: 0, charge: 0, flow: 0, turnRate: 0, landing: null, landingTime: 9 };
  private landV = new Vector3();
  constructor() {
    this.mat = new MeshBasicMaterial({ color: new Color('#FFB454'), transparent: true, opacity: 0.5, depthWrite: false, name: 'robot_ghost' });
    this.mat.onBeforeCompile = (s) => {
      s.vertexShader = 'varying float vRim;\n' + s.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n vRim = 1.0 - abs(dot(normalize(transformedNormal), normalize(-mvPosition.xyz)));');
      s.fragmentShader = 'varying float vRim;\n' + s.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= 0.10 + 0.90 * vRim * vRim;\n#include <opaque_fragment>');
    };
    this.group.visible = false; this.group.name = 'ghost';
  }
  private eye = new Vector3();
  /** He may run through the camera: from 4 m on he thins out, at 1.7 m nothing is left of him. */
  private veil = (_r: unknown, _s: unknown, cam: Object3D) => { const e = this.eye.setFromMatrixPosition(cam.matrixWorld), q = this.m.renderPos, d = Math.hypot(e.x - q.x, Math.max(0, Math.abs(e.y - q.y - 0.95) - 0.6), e.z - q.z); this.mat.opacity = this.opacity * clamp((d - 1.7) / 2.3, 0, 1); };
  /** Take a copy of the loaded model (its lightest version). */
  setModel(source: Object3D) {
    const c = clone(source); let best: Object3D | null = null;
    c.traverse((o) => { if ((o as Mesh).isMesh || (o as SkinnedMesh).isSkinnedMesh) { const l = /_L(\d)/.exec(o.name) ?? /_L(\d)/.exec(o.parent?.name ?? ''); const n = l ? +l[1] : 0, b = best ? +(/_L(\d)/.exec(best.name)?.[1] ?? 0) : -1; if (n > b) best = o; } });
    const level = /_L(\d)/.exec((best as Object3D | null)?.name ?? '')?.[1];
    const meshes: Mesh[] = []; c.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
    for (const o of meshes) { const mine = /_L(\d)/.exec(o.name)?.[1] ?? /_L(\d)/.exec(o.parent?.name ?? '')?.[1]; const name = String((o.material as any)?.name ?? ''); if ((level && mine && mine !== level) || name.includes('glass')) { o.visible = false; continue; } o.visible = true; o.material = this.mat; o.onBeforeRender = this.veil; o.castShadow = o.receiveShadow = false; o.frustumCulled = false; o.renderOrder = 5; }
    this.group.clear(); this.group.add(c); this.rig = new Rig(c, this.an);
  }
  /** Draw the ghost k (0..1) of the way from sample a to sample b. Arrays may be long; ai and bi are where the samples start. */
  show(a: ArrayLike<number>, b: ArrayLike<number>, k: number, dt: number, ai = 0, bi = 0, near = 99) {
    if (!this.rig) return; const m = this.m, L = (i: number) => lerp(a[ai + i], b[bi + i], k), jump = Math.hypot(a[ai] - b[bi], a[ai + 1] - b[bi + 1], a[ai + 2] - b[bi + 2]) > 6, s = jump && k < 0.5 ? a : k < 0.5 ? a : b, si = s === a ? ai : bi, A = (i: number) => s[si + i];
    if (jump) m.renderPos.set(A(0), A(1), A(2)); else m.renderPos.set(L(0), L(1), L(2));
    m.renderYaw = a[ai + 3] + wrapPi(b[bi + 3] - a[ai + 3]) * k; m.vel.set(L(4), L(5), L(6)); m.speed = Math.hypot(m.vel.x, m.vel.z);
    const same = a[ai + 7] === b[bi + 7]; m.state = STATES[A(7)] ?? 'idle'; m.stateTime = same ? L(8) : A(8); m.moveT = same && b[bi + 9] >= a[ai + 9] ? L(9) : A(9); m.charge = L(10);
    m.wallNormal.set(A(11), 0, A(12)); m.wallSide = A(13); m.ledge.set(A(14), A(15), A(16)); m.grounded = (A(17) & 1) === 1; m.turnRate = L(18);
    if (A(19) > -900) { m.landing = this.landV.set(m.renderPos.x + m.vel.x * A(20), A(19), m.renderPos.z + m.vel.z * A(20)); m.landingTime = same ? Math.max(0, L(20)) : A(20); } else { m.landing = null; m.landingTime = 9; }
    m.ledgeNormal.set(Math.sin(A(23)), 0, Math.cos(A(23)));
    if (!this.on || jump) { this.an.reset(); this.rig.reset(); this.jumps = A(21) >> 4; this.lands = A(22) >> 6; }
    // same feet, same variants as in the recording
    this.an.count = a[ai + 25] >> 4; const pa = a[ai + 24], dp = b[bi + 24] - pa, ph = pa + (dp - Math.round(dp)) * k;
    if (A(21) >> 4 !== this.jumps) { this.jumps = A(21) >> 4; this.an.jump(KINDS[A(21) & 15] ?? 'tap', 1); }
    if (A(22) >> 6 !== this.lands) { this.lands = A(22) >> 6; this.an.land(A(22) & 63, (A(17) & 2) !== 0); }
    this.on = true; this.group.visible = true; this.an.update(dt, m); this.an.follow(A(25), ph, dt); this.rig.update(this.an, dt, 0.7, m.charge);
    // fade out when the player runs inside the ghost
    this.opacity = lerp(this.opacity, 0.62 * clamp((near - 0.7) / 2.2, 0, 1), Math.min(1, dt * 8)); this.mat.opacity = this.opacity; if (this.opacity < 0.01) this.group.visible = false;
  }
  hide() { this.on = false; this.group.visible = false; this.opacity = 0; }
}
