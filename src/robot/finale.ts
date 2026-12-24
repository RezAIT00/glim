// After the last lamp the drawn Glim cheers, strolls to the railing and leans on it, looking at Manhattan. Owner: animation.
// Only the picture moves: the player stays locked where he is (the game puts him somewhere new before he can move again).
import { Vector3 } from 'three';
import type { Env, Motion } from './animator';
import { clamp, damp, wrapPi } from './math';
import { T } from './tuning';

const from = new Vector3(), dir = new Vector3(), n = new Vector3();

export class Stroll {
  on = false; /** after the cut the player still falls 2 cm for three pictures: he is drawn standing from the first one */ private cut = false; private t = 0; private step: 'wait' | 'walk' | 'there' | 'no' = 'wait'; private goal = new Vector3(); private v = 0;
  private hit = { y: 0, n: new Vector3(0, 1, 0), s: 'stone' as const };
  readonly m: Motion = { renderPos: new Vector3(), vel: new Vector3(), speed: 0, renderYaw: 0, state: 'idle', stateTime: 0, grounded: true, airTime: 0, groundNormal: new Vector3(0, 1, 0), surface: 'stone', wallNormal: new Vector3(), wallSide: 0, ledge: new Vector3(), ledgeNormal: new Vector3(), moveT: 0, charge: 0, flow: 0, turnRate: 0, landing: null, landingTime: 9 };
  /** now: he has cheered already (the closing picture cuts and puts him near the railing), so he walks off at once. */
  begin(now = false) { this.on = true; this.cut = now; this.t = now ? T.finaleCheer : 0; this.step = 'wait'; }
  end() { this.on = false; }
  get arrived() { return this.step === 'there'; }

  /** One drawn frame. Returns what the animator should show, or null for the player himself. `lamp` = foot of the great lamp, the river is at -Z. */
  update(dt: number, p: Motion, lamp: Vector3, env: Env): Motion | null {
    this.t += dt; const m = this.m;
    if (this.step === 'wait') {
      if (this.t < T.finaleCheer || (!this.cut && (!p.grounded || p.speed > 0.3 || p.state !== 'idle'))) { if (this.t > T.finaleCheer + 7) this.step = 'no'; return null; }
      this.step = this.plan(p, lamp, env) ? 'walk' : 'no'; if (this.step === 'no') return null;
      m.renderPos.copy(p.renderPos); m.renderYaw = p.renderYaw; m.surface = p.surface; m.stateTime = 0; this.v = 0;
    }
    if (this.step === 'no') return null;
    dir.copy(this.goal).sub(m.renderPos); dir.y = 0; const left = dir.length(), top = clamp(left / 2.6 + 0.5, T.finaleWalk, 3.4), yaw0 = m.renderYaw;
    // looks where he goes, and out over the river for the last steps
    const want = left > 0.75 ? Math.atan2(-dir.x, -dir.z) : 0, off = wrapPi(want - m.renderYaw), turn = clamp(off * 6, -4.2, 4.2) * Math.min(1, dt * 60) ; m.renderYaw = wrapPi(m.renderYaw + clamp(turn * dt, -Math.abs(off), Math.abs(off)));
    m.turnRate = damp(m.turnRate, wrapPi(m.renderYaw - yaw0) / dt, 0.05, dt);
    const go = left < 0.02 ? 0 : Math.min(top * (left > 0.75 ? Math.max(0, Math.cos(off)) ** 2 : 1), Math.sqrt(2 * 2.2 * left)); this.v += clamp(go - this.v, -7 * dt, 3.2 * dt);
    const s = Math.min(this.v * dt, left); if (left > 1e-4) dir.divideScalar(left); m.vel.copy(dir).multiplyScalar(this.v); m.speed = this.v; m.renderPos.addScaledVector(dir, s);
    if (env.ground?.(m.renderPos.x, m.renderPos.y + 0.5, m.renderPos.z, 1.2, this.hit)) m.renderPos.y = damp(m.renderPos.y, this.hit.y, 0.03, dt);
    const st = this.v > 0.12 ? 'run' : 'idle'; m.stateTime = st === m.state ? m.stateTime + dt : 0; m.state = st;
    if (left < 0.03 && Math.abs(off) < 0.05) { this.step = 'there'; this.v = 0; m.vel.set(0, 0, 0); m.speed = 0; }
    return m;
  }
  /** A free spot at the railing beside the lamp, on his side of it. */
  private plan(p: Motion, lamp: Vector3, env: Env) {
    if (!env.wall || p.renderPos.y > lamp.y + 0.7 || p.renderPos.y < lamp.y - 0.7) return false; const dx = p.renderPos.x - lamp.x, x = lamp.x + (dx > -0.6 ? clamp(dx, 2.5, 4.6) : clamp(dx, -4.2, -1.9));
    from.set(x, p.renderPos.y + 0.6, Math.max(p.renderPos.z, lamp.z + 0.4)); const d = env.wall(from, dir.set(0, 0, -1), 14, n); if (d < 0.3 || n.z < 0.8) return false;
    this.goal.set(x, p.renderPos.y, from.z - d + 0.5);
    // the way there must be free
    from.copy(p.renderPos); from.y += 0.6; dir.copy(this.goal).sub(p.renderPos).setY(0); const l = dir.length(); if (l < 0.05) return true; dir.divideScalar(l); const block = env.wall(from, dir, l, n); return block < 0 || block > l - 0.1;
  }
}
