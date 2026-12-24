// The camera and lights of the two staged moments: the title and the finish. Owner: game.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { aim, choose, drift, FAN, rest, type View } from './closing';
import { LightSet } from './lights';
import type { Rules } from './rules';

// Brooklyn Bridge, from data/skyline.json: the lamps on its main cables answer the great lamp.
const TOWERS = [[773.5, -12.1], [988.9, -447.8]], TOP = 66, MID = 27.5, DIR = [0.4429, -0.8966], SIDE = 270, HALF = 12, PEARL = new THREE.Color(1, 0.74, 0.42), LAMP = new THREE.Color(1, 0.56, 0.2);
const smooth = (x: number) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };

export class Stage {
  private set = new LightSet(420); private ctx: GameContext; private rules: Rules; private pearls: number[] = []; private shot = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 42, blendIn: 0, blendOut: 1.1 }; private t = 0; private cutT = -1; private d = new THREE.Vector3(); private v = new THREE.Vector3(); private on = '';
  constructor(ctx: GameContext, rules: Rules) { this.ctx = ctx; this.rules = rules; }
  build() {
    // x, y, z, moment 0..1 (from Brooklyn to Manhattan)
    const [a, b] = TOWERS, put = (x: number, z: number, y: number, k: number) => { for (const s of [-1, 1]) this.pearls.push(x - DIR[1] * HALF * s, y, z + DIR[0] * HALF * s, k); };
    for (let i = 0; i <= 26; i++) { const u = i / 26; put(a[0] - DIR[0] * SIDE * (1 - u), a[1] - DIR[1] * SIDE * (1 - u), 24 + (TOP - 24) * u * u, u * 0.25); }
    for (let i = 1; i < 54; i++) { const u = i / 54, q = (u - 0.5) * 2; put(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, MID + (TOP - MID) * q * q, 0.25 + u * 0.5); }
    for (let i = 0; i <= 26; i++) { const u = i / 26; put(b[0] + DIR[0] * SIDE * u, b[1] + DIR[1] * SIDE * u, 24 + (TOP - 24) * (1 - u) * (1 - u), 0.75 + u * 0.25); }
    this.ctx.scene.add(this.set.mesh);
  }
  /** Shorten the way from a to b when a wall is between. */
  private clear(a: THREE.Vector3, b: THREE.Vector3) { const l = this.d.subVectors(b, a).length(); if (l < 0.1 || !this.ctx.world.ready) return; this.d.multiplyScalar(1 / l); const h = this.ctx.world.raycast(a, this.d, l + 0.4, this.ctx.world.flagBit('nocam')); if (h) b.copy(a).addScaledVector(this.d, Math.max(0.6, h.distance - 0.4)); }

  update(gameDt: number) {
    const c = this.ctx, m = c.game.mode, R = this.rules, S = this.set, now = c.time.now + c.time.alpha / 120, want = m === 'title' ? 'title' : R.phase === 'done' && (m === 'finish' || m === 'results') ? 'finish' : ''; S.begin(now);
    if (want !== this.on) { this.on = want; this.t = 0; if (want === 'title') this.shot.blendIn = 0; if (want === 'finish') { this.shot.blendIn = 0.4; this.shot.blendOut = 0; this.cutT = -1; this.one = null; } }
    this.t += gameDt;
    if (want === 'title') this.title(); else if (want === 'finish') this.finish(S, gameDt);
    S.end();
  }
  private title() {
    this.shot.blendOut = this.rules.titleHigh || this.rules.route.title ? 0 : 1.1; // Glim starts far away from the title's roof: a cut, never a flight through the houses
    const c = this.ctx, p = c.player, s = this.shot, T = this.rules.route.title, t = this.t; if (T) { s.pos.set(...T.pos); s.target.set(...T.target); s.fov = T.fov; c.cam.override = s; return; }
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw), side = -0.74 - 0.18 * Math.sin(t * 0.13), back = 2.9 + 0.2 * Math.sin(t * 0.11); // low behind the left shoulder, slowly drifting: Glim stands at two thirds of the width, the menu is lower left
    s.pos.set(p.pos.x + sy * back + cy * side, p.pos.y + 0.75 + 0.12 * Math.sin(t * 0.17), p.pos.z + cy * back - sy * side); s.target.set(p.pos.x - sy * 9 - cy * 1.35, p.pos.y + (this.rules.titleHigh ? 1.15 : 2.5), p.pos.z - cy * 9 + sy * 1.35);
    this.v.set(p.pos.x, p.pos.y + 1.2, p.pos.z); this.clear(this.v, s.pos); s.fov = 46; c.cam.override = s;
  }
  /** The first closing shot (closing.ts): its place is chosen once, when the great lamp catches fire; it turns after Glim until he stands. */
  private one: View | null = null; private at = { x: 0, y: 0, z: 0 };
  private first(F: number[], dt: number) {
    const c = this.ctx, W = c.world, p = c.player, q = p.renderPos, s = this.shot, asp = c.camera.aspect, l = p.grounded ? null : p.landing, g = rest({ x: q.x - F[0], y: q.y - F[1], z: q.z - F[2] }, p.vel.x, p.vel.z, l ? p.landingTime : 0, (l ? l.y : q.y) - F[1]), a = this.at;
    if (!this.one) {
      Object.assign(a, g); const no = W.ready ? W.flagBit('nocam') : 0, from = new THREE.Vector3(), sees = (x: number, y: number, z: number) => { this.v.set(F[0] + x, F[1] + y, F[2] + z); const n = this.d.subVectors(this.v, from).length(); return !W.raycast(from, this.d.multiplyScalar(1 / n), n - 0.3, no); };
      this.one = choose(g, asp, (v) => { if (!W.ready) return true; from.set(F[0] + v.x, F[1] + v.y - 0.4, F[2] + v.z); if (W.overlapCapsule(from, 0.3, 0.8)) return false; from.y += 0.4; for (const a of FAN) { const y = v.yaw + a * Math.atan(Math.tan(v.fov * Math.PI / 360) * asp); if (W.raycast(from, this.d.set(Math.cos(y), 0, -Math.sin(y)), 3.2, no)) return false; } return sees(g.x, g.y + 1.3, g.z) && sees(-0.9, 3.5, 0); });
    }
    const k = 1 - Math.exp(-7 * dt); a.x += (g.x - a.x) * k; a.y += (g.y - a.y) * k; a.z += (g.z - a.z) * k;
    const m = drift(this.one, this.t), v = aim(m.x, m.y, m.z, a, asp, m.fov), h = Math.cos(v.pitch); s.pos.set(F[0] + v.x, F[1] + v.y, F[2] + v.z); s.target.set(s.pos.x + Math.cos(v.yaw) * h * 10, s.pos.y + Math.sin(v.pitch) * 10, s.pos.z - Math.sin(v.yaw) * h * 10); s.fov = v.fov;
  }
  private finish(S: LightSet, dt: number) {
    const c = this.ctx, s = this.shot, R = this.rules, L = R.beacons[R.beacons.length - 1], F = L.foot, t = this.t, p = c.player.renderPos;
    if (R.markAt < 0) {
      // One: low over the paving; the whole lamp while it catches fire, Manhattan behind it and the whole cheering Glim beside it.
      this.first([F.x, F.y, F.z], dt);
    } else {
      // Two, after a cut: Glim strolls the last steps to the railing and leans on it, big and right of the middle (the results stand lower left), the lamp beside him, Manhattan and the bridge behind. Slowly back and up.
      if (this.cutT < 0) this.cutT = t; const q = t - this.cutT, u = smooth(q / 5), w = Math.max(0, q - 3.5) * 0.1 / (1 + Math.max(0, q - 3.5) * 0.09), a = R.route.finale.look ?? -0.97, dx = -Math.sin(a), dz = -Math.cos(a), back = 4.1 + 1.5 * u + w, off = 0.85 + 0.35 * u + w * 0.2, tilt = 0.075 - 0.03 * u, m = this.v.copy(R.mark); m.z -= 1.3; // where he leans
      s.pos.set(m.x - dx * back + dz * off, m.y + 1.0 + 1.3 * u + w * 0.35, m.z - dz * back - dx * off); s.target.set(s.pos.x + dx * 50, s.pos.y + 50 * tilt, s.pos.z + dz * 50); s.fov = 50 + 4 * u;
    }
    this.v.set(F.x, F.y + 3, F.z); this.clear(this.v, s.pos); c.cam.override = s;
    // the answer: lamps along the Promenade, then the bridge
    const lamps = this.rules.route.finale.lamps; for (const q of lamps) { const d = Math.hypot(q[0] - F.x, q[2] - F.z), k = smooth((t - 0.7 - d / 60) / 0.25) * (1 + 1.5 * Math.exp(-Math.max(0, t - 0.7 - d / 60) * 3)); if (k > 0) { S.halo(q[0], q[1], q[2], 0.5, LAMP, 1.6 * k, 0.003); S.halo(q[0], q[1], q[2], 2.2, LAMP, 0.16 * k); } }
    const P = this.pearls; for (let i = 0; i < P.length; i += 4) { const e = t - 1.3 - P[i + 3] * 2.6; if (e <= 0) continue; const k = Math.min(1, e / 0.15) * (0.85 + 2.4 * Math.exp(-e * 2.4)) * (0.92 + 0.08 * Math.sin(t * 3 + i)); S.halo(P[i], P[i + 1], P[i + 2], 1.1, PEARL, 1.5 * k, 0.0021, 6); }
  }
}
