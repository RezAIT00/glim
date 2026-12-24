// Puts a solved pose on a loaded model and moves everything soft or mechanical that follows from it:
// pistons, coil springs, hood, pull chain, scarf, flame, gauge, eyelids. Owner: animation.
import { Object3D, Quaternion, Vector3 } from 'three';
import type { EventBus } from '../core/types';
import type { Animator } from './animator';
import { RIG } from './rigdata';
import { B, type BoneName, NAMES } from './skeleton';
import { clamp, damp, DEG, lerp, noise } from './math';
import { T } from './tuning';

const V = (a: number[]) => new Vector3(a[0], a[1], a[2]);
const rest = (n: string) => V(RIG.bones[n].pos), rel = (n: string) => rest(n).sub(rest(RIG.bones[n].parent!));
const q = new Quaternion(), q2 = new Quaternion(), a = new Vector3(), b = new Vector3(), d = new Vector3(), Y = new Vector3(0, 1, 0);

interface Strut { a?: Object3D; b?: Object3D; spring?: Object3D; pa: number; pb: number; oa: Vector3; ob: Vector3; rest: number }
class Chain {
  p: Vector3[] = []; o: Vector3[] = []; len: number[] = []; dir: Vector3[] = []; bones: (Object3D | undefined)[]; D: Quaternion[];
  constructor(names: string[], find: (n: string) => Object3D | undefined, tip: Vector3) {
    this.bones = names.map(find); this.D = names.map(() => new Quaternion());
    names.forEach((n, i) => { const v = i + 1 < names.length ? rel(names[i + 1]) : tip; this.len.push(v.length()); this.dir.push(v.clone().normalize()); this.p.push(new Vector3()); this.o.push(new Vector3()); });
  }
}

export class Rig {
  private struts: Strut[]; private scarf: Chain[]; private chain: Chain; private by = new Map<string, Object3D>();
  private hoodP = new Vector3(); private hoodV = new Vector3(); private hoodT = new Vector3(); private flP = new Vector3(); private flV = new Vector3(); private flT = new Vector3(); private hoodQ = new Quaternion();
  private fresh = true; private yawQ = new Quaternion(); private lastStep = 1 / 120; private grow = 1; private time = 0; private size = 1; private anchor = new Map<Chain, Vector3>();
  readonly struck: { name: string; length: number; rest: number }[] = [];
  missing: string[]; readonly root: Object3D;
  constructor(root: Object3D, an: Animator) {
    this.root = root;
    root.traverse((o) => { if (o.name && !this.by.has(o.name)) this.by.set(o.name, o); });
    const f = (n: string) => this.by.get(n);
    this.missing = an.sk.bind(f);
    this.struts = RIG.struts.map((s) => ({ a: f(s.a), b: f(s.b), spring: s.spring ? f(s.spring) : undefined, pa: B[RIG.bones[s.a].parent as BoneName], pb: B[RIG.bones[s.b].parent as BoneName], oa: rel(s.a), ob: rel(s.b), rest: s.rest }));
    this.scarf = [new Chain(['scarf_1', 'scarf_2', 'scarf_3', 'scarf_4'], f, new Vector3(0, -0.1, 0)), new Chain(['scarf_b1', 'scarf_b2', 'scarf_b3'], f, new Vector3(0, -0.08, 0))];
    this.chain = new Chain(['chain_1', 'chain_2'], f, new Vector3(0, -0.05, 0));
    for (const s of [...this.scarf, this.chain]) this.anchor.set(s, new Vector3());
    void NAMES;
  }
  reset() { this.fresh = true; this.settle = 3; this.calm = 1; }
  private settle = 0; private calm = 0; private swing = 9;

  update(an: Animator, dt: number, flame: number, charge: number) {
    const { sk } = an, { P, D } = sk; sk.apply(); this.time += dt;
    this.root.position.copy(an.pos); this.root.quaternion.copy(this.yawQ.set(0, Math.sin(an.yaw / 2), 0, Math.cos(an.yaw / 2)));
    // pistons and coil springs: each half points at the other end
    this.struts.forEach((s, i) => {
      a.copy(s.oa).applyQuaternion(D[s.pa]).add(P[s.pa]); b.copy(s.ob).applyQuaternion(D[s.pb]).add(P[s.pb]);
      const l = a.distanceTo(b); d.subVectors(b, a).divideScalar(l || 1);
      if (s.a) { s.a.quaternion.setFromUnitVectors(Y, a.copy(d).negate().applyQuaternion(q.copy(D[s.pa]).invert())); if (s.spring) { s.spring.quaternion.copy(s.a.quaternion); s.spring.scale.y = l / s.rest; } }
      if (s.b) s.b.quaternion.setFromUnitVectors(Y, a.copy(d).negate().applyQuaternion(q.copy(D[s.pb]).invert()));
      (this.struck[i] ??= { name: RIG.struts[i].name, length: l, rest: s.rest }).length = l;
    });
    this.soft(an, dt, flame, charge);
    const f = this.by.get('eye_shutter'); if (f) f.rotation.x = lerp(lerp(-0.35 - 0.24 * an.squint, -0.04, an.wide), -1.25, an.blink); // calm, startled, shut
    const g = this.by.get('eye_shutter_low'); if (g) g.rotation.x = lerp(lerp(0.05 + 0.33 * an.squint, 0, an.wide), 0.78, an.blink);
    const ga = this.by.get('gauge'); if (ga) ga.scale.y = clamp(flame, 0.02, 1);
    this.calm = Math.max(0, this.calm - dt); this.fresh = --this.settle > 0; // the first frames after a teleport may still show the old place
  }

  private toWorld(l: Vector3, an: Animator, out: Vector3) { return out.copy(l).applyQuaternion(this.yawQ).add(an.pos); }

  private soft(an: Animator, dt: number, flame: number, charge: number) {
    const { P, D } = an.sk, head = B.head, chest = B.chest;
    // spring points: one above the head for the hood, one above the burner for the flame
    this.toWorld(a.set(0, 0.16, 0).applyQuaternion(D[head]).add(P[head]), an, this.hoodT); this.toWorld(b.set(0, 0.2, 0).applyQuaternion(D[chest]).add(P[chest]), an, this.flT);
    if (this.fresh) { this.hoodP.copy(this.hoodT); this.flP.copy(this.flT); this.hoodV.set(0, 0, 0); this.flV.set(0, 0, 0); this.lastH.copy(this.hoodT); this.lastF.copy(this.flT); }
    this.point(this.hoodP, this.hoodV, this.lastH, this.hoodT, dt, T.hoodFreq, T.hoodDamp); this.point(this.flP, this.flV, this.lastF, this.flT, dt, 2.6, 0.45);
    q.copy(this.yawQ).multiply(D[head]).invert(); d.subVectors(this.hoodP, this.hoodT).applyQuaternion(q);
    const k = T.hoodGain * (T.hoodFreq * 6.283) ** 2, soft = (x: number, m: number) => m * Math.tanh(x / m), hood = this.by.get('hood');
    const hx = soft(d.z * k, 0.19), hz = soft(-d.x * k, 0.19); this.hoodQ.set(hx / 2, 0, hz / 2, 1).normalize();
    if (hood) { hood.quaternion.copy(this.hoodQ); hood.position.copy(HOOD).y += clamp(soft(d.y * 0.35, 0.012), -0.012, 0.012); }
    // flame leans against the motion, flickers, grows with charge
    q.copy(this.yawQ).multiply(D[chest]).invert(); d.subVectors(this.flP, this.flT).applyQuaternion(q);
    const fl = this.by.get('flame'); if (fl) {
      const want = (0.42 + 0.68 * Math.sqrt(clamp(flame, 0, 1))) * (1 + 0.55 * charge) * (flame <= 0.001 ? 0.05 : 1); this.size = damp(this.size, want, 0.05, dt);
      const t = this.time, fk = noise(t * 11, 40) * 0.07 + noise(t * 23, 41) * 0.05 + an.flameKick * 0.35;
      fl.scale.set(this.size * (1 - fk * 0.5), this.size * (1 + fk), this.size * (1 - fk * 0.5)); fl.quaternion.set(soft(d.z * 5 - clamp(an.vf, -4, 16) * T.flameWind, 0.5) / 2 + noise(t * 7, 42) * 0.03, 0, soft(-d.x * 5, 0.5) / 2 + noise(t * 6, 43) * 0.03, 1).normalize();
    }
    // cloth and chain
    // even steps that fill the frame exactly: a changing number of fixed steps made the cloth shake
    const n = this.fresh ? 1 : dt > 0 ? Math.min(12, Math.max(1, Math.ceil(dt * 120 - 0.05))) : 0, h = this.fresh ? 1 / 120 : n ? Math.min(dt, 0.1) / n : 1 / 120; this.grow = h / this.lastStep; if (n) this.lastStep = h;
    q2.copy(this.yawQ).multiply(D[chest]); const chestP = this.toWorld(P[chest], an, this.chestP);
    this.scarf.forEach((c, i) => this.run(c, off.copy(this.offs[i]), chestP, q2, n, h, T.scarfStiff, T.scarfDrag, 7.5, an, true, i));
    q.copy(this.yawQ).multiply(D[head]).multiply(this.hoodQ); this.toWorld(b.copy(HOOD).applyQuaternion(D[head]).add(P[head]), an, b); this.run(this.chain, off.copy(this.offs[2]), this.hoodW.copy(b), this.hoodWQ.copy(q), n, h, 2, T.chainDrag, 9.8, an, false, 5);
  }
  private chestP = new Vector3(); private hoodW = new Vector3(); private hoodWQ = new Quaternion(); private offs = [rel('scarf_1'), rel('scarf_b1'), rel('chain_1')];
  private lastH = new Vector3(); private lastF = new Vector3();
  /** Damped spring from a moving target; damping is relative to the target, so steady speed does not lag. */
  private point(p: Vector3, v: Vector3, last: Vector3, target: Vector3, dt: number, freq: number, zeta: number) {
    if (dt <= 0) return; const w = freq * 6.283, n = Math.max(1, Math.ceil(dt * w * 1.4)), h = dt / n; d.subVectors(target, last).divideScalar(dt); if (d.lengthSq() > 3600) d.set(0, 0, 0);
    for (let i = 1; i <= n; i++) { const s = (i - 1) / n; for (const k of ['x', 'y', 'z'] as const) { const t = lerp(last[k], target[k], s); // where the target was when p was measured, else p runs ahead at speed
      v[k] += (w * w * (t - p[k]) - 2 * zeta * w * (v[k] - d[k])) * h; p[k] += v[k] * h; } }
    if (p.distanceToSquared(target) > 0.09) p.sub(target).setLength(0.3).add(target); last.copy(target);
  }
  private run(c: Chain, off: Vector3, base: Vector3, Q: Quaternion, n: number, h: number, stiff: number, drag: number, grav: number, an: Animator, back: boolean, seed: number) {
    const at = off.applyQuaternion(Q).add(base), from = this.anchor.get(c)!; if (this.fresh || from.distanceTo(at) > 0.25 + n * h * 45) { from.copy(at); const D0 = Q; let prev = at; c.p.forEach((p, i) => { p.copy(c.dir[i]).multiplyScalar(c.len[i]).applyQuaternion(D0).add(prev); c.o[i].copy(p); prev = p; }); }
    const rub = back ? 0 : 1 - Math.exp(-(T.chainRub + 25 * this.calm) * h), mx = (at.x - from.x) / Math.max(1, n), my = (at.y - from.y) / Math.max(1, n), mz = (at.z - from.z) / Math.max(1, n); // friction: relative to the head
    const m = c.p.length, sp = Math.hypot(an.vf, an.vr, an.vy), gust = Math.min(sp, 25); inv.copy(Q).invert();
    for (let s = 1; s <= n; s++) {
      top.lerpVectors(from, at, s / n); let prev = top;
      const keep = (1 - Math.min(0.5, drag * h)) * (s === 1 ? this.grow : 1); const t = this.time + s * h; const gq = q.copy(Q);
      for (let i = 0; i < m; i++) {
        const p = c.p[i], o = c.o[i]; let vx = (p.x - o.x) * keep, vy = (p.y - o.y) * keep, vz = (p.z - o.z) * keep; o.copy(p);
        if (rub > 0) { vx += (mx - vx) * rub; vy += (my - vy) * rub; vz += (mz - vz) * rub; }
        const f1 = noise(t * (3 + gust * 0.32) - i * 0.9, seed) * (0.5 + gust * 0.62), f2 = noise(t * (2.6 + gust * 0.3) - i * 0.8, seed + 9) * (0.4 + gust * 0.5);
        // side to side and up and down flutter
        dir.set(1, 0, 0).applyQuaternion(Q); p.x += vx + dir.x * f1 * h * h; p.y += vy + (f2 - grav) * h * h; p.z += vz + dir.z * f1 * h * h;
        dir.copy(c.dir[i]).applyQuaternion(gq); loc.copy(dir).multiplyScalar(c.len[i]).add(prev).sub(p); p.addScaledVector(loc, Math.min(0.5, (i && back ? T.scarfBend : stiff) * h * h * (1 + 2 / (i + 1))));
        if (back) { // keep the cloth out of the back shell and off the ground
          loc.copy(p).sub(base).applyQuaternion(inv); const lim = loc.y > -0.36 && loc.y < 0.32 && Math.abs(loc.x) < 0.24 ? 0.158 - Math.max(0, -loc.y - 0.02) * 0.22 : -9; if (loc.z < lim) { loc.z = lim; p.copy(loc.applyQuaternion(Q)).add(base); }
          if (p.y < an.pos.y + 0.03) p.y = an.pos.y + 0.03;
        }
        dir.subVectors(p, prev); let l = dir.length() || 1, hit = 0;
        if (back) { // never higher than this from hanging, so it cannot stand on end
          down.set(0, -1, 0).applyQuaternion(Q); const cm = Math.cos(T.scarfMax * DEG), u = dir.dot(down) / l;
          if (u < cm) { dir.addScaledVector(down, -u * l); loc.set(0, 0, 1).applyQuaternion(Q); dir.addScaledVector(loc, 0.3 * l).normalize().multiplyScalar(Math.sqrt(1 - cm * cm)).addScaledVector(down, cm); l = 1; hit = 0.5; }
        }
        if (!back) { // the chain hangs under the lamp shade and stops at its rim
          down.set(0, -1, 0).applyQuaternion(Q); const cm = Math.cos(T.chainMax * DEG), u = dir.dot(down) / l;
          if (u < cm) { dir.addScaledVector(down, -u * l); if (dir.lengthSq() < 1e-10) dir.set(1, 0, 0).applyQuaternion(Q); dir.normalize().multiplyScalar(Math.sqrt(1 - cm * cm)).addScaledVector(down, cm); l = 1; hit = 0.6; }
        }
        if (back && i === 0) { // the first link lies over the handle on his back: it swings backwards only, the short end never further than the long one
          loc.copy(dir).divideScalar(l).applyQuaternion(inv); if (loc.z < c.dir[0].z) { loc.z = c.dir[0].z; dir.copy(loc.normalize()).applyQuaternion(Q); l = 1; }
          const r0 = Math.atan2(c.dir[0].z, -c.dir[0].y), w = Math.atan2(loc.z, -loc.y) - r0;
          if (seed === 0) this.swing = w; else if (w > this.swing) { const r = Math.hypot(loc.y, loc.z), g = r0 + this.swing; loc.y = -r * Math.cos(g); loc.z = r * Math.sin(g); dir.copy(loc.applyQuaternion(Q)); l = dir.length() || 1; }
        }
        p.copy(prev).addScaledVector(dir, c.len[i] / l);
        if (hit) { o.x += (p.x - o.x - mx) * hit; o.y += (p.y - o.y - my) * hit; o.z += (p.z - o.z - mz) * hit; } // at its limit it loses speed, measured against his body
        gq.premultiply(q2b.setFromUnitVectors(loc.copy(c.dir[i]).applyQuaternion(gq), dir.divideScalar(l))); prev = p;
      }
    }
    from.copy(at);
    // write the bones
    let prev = at; const gq = q.copy(Q);
    for (let i = 0; i < m; i++) { dir.subVectors(c.p[i], prev).normalize().applyQuaternion(q2b.copy(gq).invert()); q2b.setFromUnitVectors(c.dir[i], dir); if (c.bones[i]) c.bones[i]!.quaternion.copy(q2b); gq.multiply(q2b); prev = c.p[i]; }
  }
}
const down = new Vector3(), off = new Vector3(), inv = new Quaternion(), top = new Vector3(), dir = new Vector3(), loc = new Vector3(), q2b = new Quaternion(), HOOD = rel('hood');

/** Pass the simulation's events to an animator. Returns a function that stops it. */
export function wire(bus: EventBus, an: Animator, rig?: Rig) {
  const off = [
    bus.on('jump', (e) => an.jump(e.kind, e.power)),
    bus.on('land', (e) => an.land(e.impact, e.roll)),
    bus.on('bounce', (e) => { an.land(12, false); an.jump('bounce', e.power); }),
    bus.on('bonk', (e) => an.bonk(e.impact)),
    bus.on('respawn', () => { an.reset(); rig?.reset(); an.dead = false; }),
    bus.on('beaconLit', () => an.gesture('cheer', 1.1)),
    bus.on('collect', () => an.gesture('cheer', 0.8)),
    bus.on('beaconFire', (e) => { if (!e.great) an.proud(e.pos); }), // he looks at the lamp that caught fire, and is proud of it when he stands
    bus.on('runFinish', () => an.gesture('cheer', T.finaleCheer + 0.1)),
    bus.on('runStart', () => { an.dead = false; }),
    bus.on('flameOut', () => { an.dead = true; an.idleT = 0; }),
  ];
  return () => off.forEach((f) => f());
}
