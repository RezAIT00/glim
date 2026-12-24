// Fireflies: small wandering lights to find. A caught one flies into the chest. Owner: game.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { LightSet } from './lights';
import type { Rules } from './rules';

const C = new THREE.Color(0.72, 1, 0.22), H = new THREE.Color(0.95, 1, 0.62), D = new THREE.Color(0.42, 0.95, 0.02);
export class FireflyViews {
  private set = new LightSet(150); private caught: { at: THREE.Vector3; t: number }[] = []; private v = new THREE.Vector3(); private glow: ReturnType<GameContext['render']['addGlow']> | null = null; private ctx: GameContext; private rules: Rules;
  /** The nearest one not yet found, within 25 m of Glim: for its sound. on = how bright it is right now. */
  near: { pos: THREE.Vector3; distance: number; on: number } | null = null; private nearest = { pos: new THREE.Vector3(), distance: 0, on: 0 };
  constructor(ctx: GameContext, rules: Rules) { this.ctx = ctx; this.rules = rules; }
  build() { this.ctx.scene.add(this.set.mesh); this.ctx.bus.on('collect', (e) => { this.caught.push({ at: e.pos.clone(), t: 0 }); }); }
  update(gameDt: number) {
    const c = this.ctx, R = this.rules, S = this.set, t = c.time.now + c.time.alpha / 120, p = c.player.renderPos, eye = c.camera.position; let best = 60 * 60, bx = 0, by = 0, bz = 0, bk = 0; this.near = null; S.begin(t);
    if (!R.fireflies.length && !this.caught.length) { S.end(); return; }
    for (let i = 0; i < R.fireflies.length; i++) {
      const f = R.fireflies[i]; if (R.found.has(f.id)) continue; const s = i * 2.399, x = f.pos[0] + 0.34 * Math.sin(t * 1.1 + s) + 0.1 * Math.sin(t * 3.7 + s), y = f.pos[1] + 0.2 * Math.sin(t * 1.7 + s * 2), z = f.pos[2] + 0.34 * Math.cos(t * 0.9 + s * 1.3) + 0.1 * Math.cos(t * 4.1 + s);
      const dc = Math.hypot(x - eye.x, y - eye.y, z - eye.z), far = dc > 75 ? 0 : dc < 45 ? 1 : (75 - dc) / 30; if (far <= 0) continue; // seen from about 40 m, but no clutter over the whole city
      const b = 0.5 + 0.5 * Math.sin(t * 2.4 + s), on = b * b * (3 - 2 * b), pulse = 0.22 + 0.78 * on; // a slow blink, like the real ones
      const n = Math.min(1, Math.max(0, (dc - 3) / 13)), calm = 0.3 + 0.7 * n; // an insect from near by, a signal from far away
      S.halo(x, y, z, 0.15 + 0.13 * n * on, D, 1.5 * pulse * far * calm, 0.0085, 0.02, 0.85 * far * (0.35 + 0.65 * on)); S.halo(x, y, z, 0.055 + 0.045 * n, H, 3.2 * pulse * far * (0.5 + 0.5 * n), 0.0036, 0.03); S.halo(x, y, z, 0.42 + 0.13 * n + 0.45 * on * n, C, 0.95 * pulse * far * calm, 0.02, 0.02);
      for (let k = 1; k < 4; k++) { const u = t - k * 0.09; S.halo(f.pos[0] + 0.34 * Math.sin(u * 1.1 + s) + 0.1 * Math.sin(u * 3.7 + s), f.pos[1] + 0.2 * Math.sin(u * 1.7 + s * 2), f.pos[2] + 0.34 * Math.cos(u * 0.9 + s * 1.3) + 0.1 * Math.cos(u * 4.1 + s), 0.06 - k * 0.01, C, 1.2 * pulse / k, 0, 0.02); }
      const d = (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2; if (d < best) { best = d; bx = x; by = y; bz = z; bk = pulse; }
    }
    if (best < 625) { const n = this.nearest; n.pos.set(bx, by, bz); n.distance = Math.sqrt(best); n.on = (bk - 0.22) / 0.78; this.near = n; }
    if (best < 625 && Math.abs(by - p.y) < 9) { // it calls: a little stream of sparks towards the place where Glim is about to be, because nobody sees a small light by day at 15 m/s
      const d = Math.sqrt(best), a = Math.min(1, (25 - d) / 6) * Math.min(1, Math.max(0, d - 1.5) / 2), v = c.player.vel, tx = p.x + v.x * 0.35, ty = p.y + 1.35, tz = p.z + v.z * 0.35;
      for (let k = 0; k < 9; k++) { const q = t * 0.8 + k / 9, u = q - Math.floor(q), e = u * 0.84, r = 0.4 * Math.sin(u * Math.PI), w = u * 8 + k * 2.1, s = a * Math.sin(u * Math.PI); S.halo(bx + (tx - bx) * e + Math.sin(w) * r, by + (ty - by) * e + Math.cos(w * 1.2) * r * 0.6 + 0.5 * Math.sin(u * Math.PI), bz + (tz - bz) * e + Math.cos(w) * r, 0.11, C, 2.2 * s, 0.0075, 0.02, 0.8 * s); }
    }
    if (!this.glow) this.glow = c.render.addGlow(p, C, 0, 6); this.glow.pos.set(bx, by, bz); this.glow.intensity = best < 1600 ? 1.6 * bk : 0;
    for (let i = this.caught.length - 1; i >= 0; i--) {
      const q = this.caught[i]; q.t += gameDt; const u = Math.min(1, q.t / 0.55), e = u * u; if (!c.services.robot?.bone?.('flame', this.v)) this.v.copy(p).setY(p.y + 1.15);
      for (let k = 0; k < 7; k++) { const a = u * 9 + (k / 7) * Math.PI * 2, r = (0.15 + 0.85 * Math.sin(u * Math.PI)) * (1 - e * 0.7); S.halo(q.at.x + (this.v.x - q.at.x) * e + Math.sin(a) * r, q.at.y + (this.v.y - q.at.y) * e + Math.sin(a * 1.3 + k) * r * 0.4, q.at.z + (this.v.z - q.at.z) * e + Math.cos(a) * r, 0.13, H, 2.6 * (1 - u * 0.4)); }
      S.halo(q.at.x, q.at.y, q.at.z, 0.5 + 2 * u, C, 1.6 * (1 - u) * (1 - u)); if (u >= 1) this.caught.splice(i, 1);
    }
    S.end();
  }
}
