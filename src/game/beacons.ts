// The beacons you see: lamps, their fire, glow and light column, and the small flame that flies from the chest into the lamp. Owner: game.
import * as THREE from 'three';
import { RL, type GameContext } from '../core/types';
import { LampKit, type Mat } from './lampkit';
import { LightSet } from './lights';
import type { Beacon, Rules } from './rules';
import { GAME as G } from './tuning';

const WARM = new THREE.Color(1, 0.44, 0.1), HOT = new THREE.Color(1, 0.62, 0.26), NEXT = new THREE.Color(1, 0.5, 0.13);
interface View { b: Beacon; flame: THREE.Object3D; levels: THREE.Object3D[]; level: number; glow: ReturnType<GameContext['render']['addGlow']>; /** seconds since it caught fire, -1 = dark */ t: number; size: number; seed: number; heat: number }
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => { x = clamp(x); return x * x * (3 - 2 * x); };

export class BeaconViews {
  readonly root = new THREE.Group(); private views: View[] = []; private set = new LightSet(120); private marks = new LightSet(4, { through: true, order: 9 });
  private orbs: { from: THREE.Vector3; to: THREE.Vector3; t: number; T: number; pts: Float32Array; n: number }[] = []; private v = new THREE.Vector3(); private ctx: GameContext; private rules: Rules; private solid: THREE.Mesh[] = []; private finale = 0;
  orbColor = new THREE.Color(1, 0.55, 0.18);
  constructor(ctx: GameContext, rules: Rules) { this.ctx = ctx; this.rules = rules; this.root.name = 'beacons'; }

  static colliders(rules: Rules) {
    const boxes: any[] = [], f = ['nowall', 'noledge', 'nocam'];
    for (const b of rules.beacons) {
      const { x, y, z } = b.foot, ry = b.spec.yaw;
      if (b.kind === 'great') boxes.push({ c: [x, y + 0.09, z], h: [0.98, 0.09, 0.98], ry, s: 'stone' }, { c: [x, y + 0.18, z], h: [0.74, 0.18, 0.74], ry, s: 'stone' }, { c: [x, y + 2.9, z], h: [0.4, 2.9, 0.4], ry, s: 'metal', f });
      else { const top = b.pos.y - y + 0.7; boxes.push({ c: [x, y + top / 2, z], h: [0.14, top / 2, 0.14], ry, s: 'metal', f }); }
    }
    return { boxes };
  }
  build() {
    const c = this.ctx, R = c.render;
    for (const b of this.rules.beacons) this.views.push({ b, flame: new THREE.Group(), levels: [], level: -1, glow: R.addGlow(b.pos, WARM, 0, b.kind === 'great' ? 14 : 8), t: b.lit ? 9 : -1, size: b.kind === 'great' ? 1.9 : 1, seed: b.index * 1.37 + 0.3, heat: 0 });
    this.root.add(this.set.mesh, this.marks.mesh); c.scene.add(this.root);
    // The lamps come from PROPS. Simple ones built here stand in if that layer is missing.
    Promise.resolve(c.services.worldReady).then(() => { try { if (!this.fromProps()) this.ownLamps(); } catch (e) { c.warn('beacon lamps', e); this.ownLamps(); } });

    this.listen();
  }
  private fromProps(): boolean {
    const L = this.ctx.services.layers?.['props/beacons']; if (!L || !this.views.every((w) => L.node(`beacon_${w.b.kind}`) && L.node(`beacon_${w.b.kind}_flame`))) return false; const cast: THREE.Object3D[] = [];
    for (const w of this.views) {
      const b = w.b, k = `beacon_${b.kind}`, g = new THREE.Group(); g.name = `beacon_${b.index}`; g.position.copy(b.foot); g.rotation.y = b.spec.yaw;
      for (const lv of ['', '_L1', '_L2']) { const o = L.node(k + lv) as THREE.Object3D | null; if (!o) continue; o.visible = false; w.levels.push(o); g.add(o); }
      const last = w.levels[w.levels.length - 1]; for (const o of w.levels) o.traverse((x) => { x.castShadow = o === last; if (o === last) x.layers.enable(RL.staticCaster); });
      for (const part of ['_glass', '_wick']) { const o = L.node(k + part) as THREE.Object3D | null; if (o) { o.traverse((x) => { x.castShadow = false; if (part === '_glass') x.renderOrder = 6; }); g.add(o); } }
      const f = L.node(k + '_flame') as THREE.Object3D; f.traverse((x) => { x.castShadow = x.receiveShadow = false; }); f.visible = false; w.flame = f; g.add(f); this.root.add(g); g.updateMatrixWorld(true); cast.push(g);
    }
    this.props = true; this.ctx.render.refreshStaticShadow(cast as any); return true;
  }
  private props = false;
  private ownLamps() {
    const c = this.ctx, R = c.render, kit = new LampKit(); for (const b of this.rules.beacons) kit.lamp(b.kind, b.foot, b.spec.yaw);
    const brass = new THREE.MeshStandardMaterial({ name: 'X_game_brass', color: new THREE.Color(0.62, 0.36, 0.12), metalness: 1, roughness: 0.36 });
    const mats: Record<Mat, THREE.Material> = { iron: R.material('iron_black'), brass: R.applyLighting(brass), copper: R.material('copper_patina'), stone: R.material('limestone'), glass: R.material('glass_clear') };
    for (const k of Object.keys(kit.bufs) as Mat[]) {
      if (!kit.bufs[k].idx.length) continue; const m = new THREE.Mesh(kit.bufs[k].geometry(), mats[k]); m.name = `beacon_${k}`; m.receiveShadow = true; m.castShadow = k !== 'glass'; if (m.castShadow) m.layers.enable(RL.staticCaster); m.matrixAutoUpdate = false; if (k === 'glass') m.renderOrder = 6; this.solid.push(m); this.root.add(m);
    }
    const geo = LampKit.flame(), fm = R.material('flame');
    for (const w of this.views) { const flame = new THREE.Mesh(geo, fm); flame.visible = false; flame.name = `beacon_flame_${w.b.index}`; this.root.add(flame); w.flame = flame; }
    R.refreshStaticShadow(this.solid as any);
  }
  private listen() {
    const bus = this.ctx.bus;
    bus.on('beaconLit', (e) => this.send(e.index));
    (bus.on as any)('beaconFire', (e: { index: number }) => this.ignite(e.index));
    bus.on('respawn', (e) => { if (e.reason === 'restart') this.orbs.length = 0; });
    bus.on('runFinish', () => { this.finale = 0.001; }); bus.on('mode', (e) => { if (e.to !== 'finish' && e.to !== 'results' && e.to !== 'paused') this.finale = 0; });
  }
  /** The flame leaves the chest. */
  private send(i: number) {
    const w = this.views[i]; if (!w) return; const from = new THREE.Vector3(); if (!this.ctx.services.robot?.bone?.('flame', from)) from.copy(this.ctx.player.renderPos).setY(this.ctx.player.renderPos.y + 1.15);
    this.orbs.push({ from, to: w.b.pos, t: 0, T: G.flyTime.v, pts: new Float32Array(3 * 14), n: 0 }); if (this.orbs.length > 3) this.orbs.shift();
  }
  private ignite(i: number) {
    const w = this.views[i]; if (!w) return; w.t = 0; const d = w.b.pos.distanceTo(this.ctx.player.renderPos), near = clamp(1 - d / 30);
    this.ctx.cam.shake((w.b.kind === 'great' ? 0.35 : 0.16) * near); this.flash = (w.b.kind === 'great' ? 0.16 : 0.07) * near;
  }
  private flash = 0;

  update(gameDt: number, dt: number) {
    const c = this.ctx, R = this.rules, S = this.set, now = c.time.now + c.time.alpha / 120, cam = c.camera.position, bright = G.columnGlow.v; S.begin(now); this.marks.begin(now);
    if (this.flash > 0.001 || c.render.post.flash > 0) { this.flash *= Math.exp(-dt * 11); c.render.post.flash = this.flash < 0.002 ? 0 : this.flash; }
    if (this.finale > 0) this.finale += gameDt;
    for (const w of this.views) {
      const b = w.b, P = b.pos, great = b.kind === 'great'; if (!b.lit) w.t = -1; else if (w.t < 0 && !this.flying(b)) w.t = 9; if (w.t >= 0) w.t += gameDt;
      const next = !b.lit && ((R.next === b.index && (R.phase === 'run' || R.phase === 'opening' || R.phase === 'ready' || R.phase === 'failed')) || (R.phase === 'free' && !R.trial)) || (!!R.trial && b.index === R.trial.to && !b.lit);
      const fl = 0.9 + 0.1 * Math.sin(now * 9.1 + w.seed * 9) * Math.sin(now * 5.3 + w.seed), t = w.t, k = great ? 1.55 : 1;
      let fire = 0, burst = 0;
      if (t >= 0) { const q = Math.min(1, t / 0.12); fire = q * (1 + 1.1 * Math.exp(-t * 5) * Math.cos(t * 9)); burst = Math.exp(-t * 4.2); }
      const ember = next ? 0.3 + 0.08 * Math.sin(now * 3.1) : 0, f = Math.max(fire, ember);
      if (w.levels.length) { const d = P.distanceTo(cam), lv = Math.min(w.levels.length - 1, d < 12 * k ? 0 : d < 38 * k ? 1 : 2); if (lv !== w.level) { w.level = lv; w.levels.forEach((o, i) => { o.visible = i === lv; }); } }
      // fire
      w.flame.visible = f > 0.02; if (w.flame.visible) {
        const live = f * (0.94 + 0.09 * Math.sin(now * 12.7 + w.seed * 5)), wide = 0.55 + 0.45 * f;
        if (this.props) w.flame.scale.set(wide, live, wide); else { w.flame.position.set(P.x, P.y - 0.16 * w.size, P.z); w.flame.scale.set(w.size * wide * 0.95, 0.4 * w.size * live, w.size * wide * 0.95); }
        w.flame.rotation.set(Math.sin(now * 2.3 + w.seed) * 0.07, now * 0.8 + w.seed * 3, Math.cos(now * 1.9 + w.seed * 2) * 0.07);
      }
      w.glow.intensity = (t >= 0 ? (great ? 16 : 9) * fl * Math.min(1, t / 0.08) + burst * (great ? 40 : 17) : ember * 4);
      if (f > 0.02) { S.halo(P.x, P.y, P.z, (0.75 + 0.9 * burst) * k * (t >= 0 ? 1 : 0.6), HOT, (t >= 0 ? 0.9 * fl + 2.2 * burst : 0.5 + ember), 0.0035, great ? 0.6 : 0.3); if (t >= 0) S.halo(P.x, P.y, P.z, (2.6 + 3 * burst) * k, WARM, (0.12 * fl + 0.42 * burst) * smooth((P.distanceTo(cam) - 1.2) / 5), 0, great ? 1 : 0.6); } // the large halo fades near the lens, or the whole picture turns orange
      // column: the next one breathes and stands taller; a fresh one shoots up
      if (t >= 0) { const g = smooth(t / 0.55), end = this.finale > 0 ? 0.92 * smooth((this.finale - 0.5 - (this.views.length - b.index) * 0.13) / 0.5) : 0, beam = end + 2.2 * Math.exp(-t * 2.6); if (beam > 0.02) S.column(P.x, P.y + 0.25 * w.size, P.z, 0.55 * k, (great ? 70 : 34) * g + 2, WARM, bright * beam, w.seed, 0.0028); } // a burning lamp keeps its glow but no beam: the only beam in the city is the way on. All of them come back for the finish
      else if (next) { const br = (0.82 + 0.18 * Math.sin(now * 2.4)) * (R.phase === 'free' && !R.trial ? 0.45 : 1); S.column(P.x, P.y + 0.1, P.z, 0.8 * k, great ? 95 : 62, NEXT, bright * 1.05 * br, w.seed, 0.0048); this.marks.halo(P.x, P.y, P.z, 0.3, NEXT, 0.5 * br * smooth((P.distanceTo(cam) - 6) / 14), 0.011, 0); }
    }
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i]; o.t += gameDt; const u = Math.min(1, o.t / o.T), e = u * u * (2.2 - 1.2 * u), arc = Math.sin(u * Math.PI) * Math.min(1.6, o.from.distanceTo(o.to) * 0.22); this.v.lerpVectors(o.from, o.to, e); this.v.y += arc;
      if (u < 1) { for (let j = Math.min(o.n, 13); j > 0; j--) { o.pts[j * 3] = o.pts[j * 3 - 3]; o.pts[j * 3 + 1] = o.pts[j * 3 - 2]; o.pts[j * 3 + 2] = o.pts[j * 3 - 1]; } o.pts[0] = this.v.x; o.pts[1] = this.v.y; o.pts[2] = this.v.z; o.n = Math.min(14, o.n + 1); }
      else o.n -= 2; // the tail runs into the lamp
      for (let j = 0; j < o.n; j++) { const q = 1 - j / 14; S.halo(o.pts[j * 3], o.pts[j * 3 + 1], o.pts[j * 3 + 2], 0.12 + 0.3 * q, this.orbColor, 2.6 * q * q); }
      if (u >= 1 && o.n <= 0) this.orbs.splice(i, 1);
    }
    S.end(); this.marks.end();
  }
  private flying(b: Beacon) { for (const o of this.orbs) if (o.to === b.pos && o.t < o.T + 0.3) return true; return false; }
}
