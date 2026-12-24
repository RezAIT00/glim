// The city by place: beds that cross-fade with the position, things that sound where they stand, rare far sounds, echo of the space. Owner: audio.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { Engine, Glide, Loop, between, clamp, db, rnd, smooth } from './engine';
import type { Moves } from './moves';

/** Centre lines of the three long streets (z) and the two cross streets (x), from data/streets.json. */
const LONG = [51.3, 128, 204.6], CROSS = [-117.5, 113.5];
interface Slot { loop: Loop; pan: PannerNode; at: number; block: number; level: Glide }
interface Kind { name: string; level: number; reach: number; ref: number; list: Float32Array; slots: Slot[]; rate: number }
/** Far sounds: how often (s), where they fit. */
interface Rare { name: string; every: [number, number]; next: number; g: number }

export class City {
  private beds: Loop[] = []; private kinds: Kind[] = []; private ready = false; private tick = 0; private slotTick = 0; private ray = 0; private dist = new Float32Array(9).fill(40);
  /** Weights of the place under his feet, 0..1. */
  readonly at = { street: 1, roof: 0, garden: 0, prom: 0 };
  private rare: Rare[] = [
    { name: 'sparrow', every: [2.5, 8], next: 2, g: 1 }, { name: 'robin', every: [11, 26], next: 6, g: 0.9 }, { name: 'starling', every: [16, 38], next: 14, g: 0.8 }, { name: 'pigeon', every: [9, 22], next: 5, g: 1 },
    { name: 'gull', every: [6, 17], next: 4, g: 1 }, { name: 'car', every: [11, 27], next: 9, g: 1 }, { name: 'siren', every: [80, 190], next: 45, g: 1 }, { name: 'ferry', every: [75, 170], next: 25, g: 1 }, { name: 'bell', every: [150, 320], next: 70, g: 1 }, { name: 'halyard', every: [9, 24], next: 7, g: 0.8 },
  ];
  private v = new THREE.Vector3(); private o = new THREE.Vector3(); private d = new THREE.Vector3(); private fwd = new THREE.Vector3(); private p = new THREE.Vector3(); private seen = ''; private wingT = -9; private wingD = 99; private birds: unknown = null;
  constructor(private ctx: GameContext, private e: Engine, private moves: Moves) {
    ctx.bus.on('land', (l) => { if (this.ready && !this.birds && l.impact > 9 && ctx.player.pos.y > 7 && rnd() < 0.14) this.around('wings', 0.9, 5, 9, -0.5, 1); });
    ctx.bus.on('beaconFire', () => { this.seen = ''; });
  }
  start() {
    const e = this.e, b = e.bus.city; this.ready = true; this.beds = ['c_hum', 'c_leaves', 'c_water', 'c_highway'].map((n) => new Loop(e, n, b, { tc: 0.5 }));
    const kind = (name: string, n: number, level: number, reach: number, ref: number, rate = 1): Kind => ({ name, level, reach, ref, rate, list: new Float32Array(0), slots: Array.from({ length: n }, () => {
      const pan = e.ac.createPanner(); pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = ref; pan.rolloffFactor = 1.3; pan.connect(b); const loop = new Loop(e, name, pan, { tc: 0.12 }); return { loop, pan, at: -1, block: 0, level: new Glide(loop.gain.gain) };
    }) });
    this.kinds = [kind('e_vent', 2, 0.42, 32, 2.6), kind('e_flag', 2, 0.72, 38, 4), kind('e_tree', 3, 0.85, 30, 5), kind('e_lamp', 2, 1.1, 30, 3), kind('e_radio', 1, 1, 15, 1.8)];
  }
  /** Positions of things that make a sound, from the loaded layers. Looked up again when a layer arrives or a lamp is lit. */
  private collect() {
    const L = this.ctx.services.layers as Record<string, { instances?: Record<string, { xf: ArrayLike<number> }> }> | undefined, key = Object.entries(L ?? {}).map(([n, l]) => n + (l.instances ? Object.keys(l.instances).length : 0)).join() + this.ctx.game.beacons.filter((b) => b.lit).length; if (key === this.seen) return; this.seen = key;
    const out: number[][] = [[], [], [], [], []], put = (k: number, xf: ArrayLike<number>, up: number, every = 1) => { for (let i = 0; i + 9 < xf.length; i += 10 * every) out[k].push(xf[i], xf[i + 1] + up, xf[i + 2]); };
    for (const n in L ?? {}) { const I = L![n].instances; if (I) for (const m in I) { if (/_L\d$/.test(m)) continue; if (/^(fan|ac_|turbine|exhaust|hvac|condens)/i.test(m)) put(0, I[m].xf, 0.8); else if (/^flagpole/i.test(m)) put(1, I[m].xf, 8); else if (/^radio/.test(m)) put(4, I[m].xf, 0.15); else if (/^(wash_|tarp|banner)|_net(_|$)/i.test(m)) put(1, I[m].xf, 1.2); else if (n === 'trees') { if (/^young/.test(m)) put(2, I[m].xf, 3.6); else if (/^(locust|plane|pear|ginkgo|linden|pinoak|elm)/.test(m)) put(2, I[m].xf, 7); } } }
    for (const b of this.ctx.game.beacons) if (b.lit) out[3].push(b.pos.x, b.pos.y + 1.6, b.pos.z);
    out.forEach((a, i) => { this.kinds[i].list = Float32Array.from(a); for (const s of this.kinds[i].slots) s.at = -1; });
  }
  /** 0..1: how near an old radio plays. The score steps back for it, outside a run. */
  radio = 0;
  /** For tests. */
  get info() { return { at: Object.fromEntries(Object.entries(this.at).map(([k, v]) => [k, +v.toFixed(2)])), open: +this.moves.openness.toFixed(2), places: this.kinds.map((k) => k.name + ' ' + k.list.length / 3 + ': ' + k.slots.map((s) => (s.at < 0 ? '-' : Math.hypot(k.list[s.at] - this.v.x, k.list[s.at + 1] - this.v.y, k.list[s.at + 2] - this.v.z).toFixed(0) + ' m' + (s.block ? ' behind a wall' : ''))).join(', ')) }; }
  private around(name: string, g: number, r0: number, r1: number, y0: number, y1: number, ref = 6, lp = 20000) {
    const a = rnd() * 6.283, r = between(r0, r1), c = this.ctx.player.renderPos; this.p.set(c.x + Math.cos(a) * r, c.y + between(y0, y1), c.z + Math.sin(a) * r); this.e.play(name, { g, rate: between(0.95, 1.06), pos: this.p, ref, lp, bus: 'city', send: 0.35, prio: 0 });
  }
  update(dt: number, live: boolean) {
    if (!this.ready) return; const { player, camera, game, time } = this.ctx, now = this.e.ac.currentTime, c = player.renderPos;
    // the ear: turned like the camera, close to the robot
    camera.getWorldDirection(this.fwd); this.v.copy(camera.position).lerp(c, 0.5); const l = this.e.ac.listener;
    if (l.positionX) { l.positionX.value = this.v.x; l.positionY.value = this.v.y; l.positionZ.value = this.v.z; l.forwardX.value = this.fwd.x; l.forwardY.value = this.fwd.y; l.forwardZ.value = this.fwd.z; } else { (l as any).setPosition(this.v.x, this.v.y, this.v.z); (l as any).setOrientation(this.fwd.x, this.fwd.y, this.fwd.z, 0, 1, 0); }
    const birds = this.ctx.services.fx?.birds; if (birds && birds !== this.birds) { this.birds = birds; birds.onFlock = (x: number, y: number, z: number, n: number) => {
      // one flock reports in several groups: they make one clatter of wings, and the next flock right after it is softer
      const now = this.e.ac.currentTime, d = this.p.set(x, y, z).distanceTo(this.ctx.player.renderPos), gap = now - this.wingT; if (!this.ready || d > 45 || gap < (d < this.wingD * 0.4 ? 0.7 : 1.7)) return; const soft = 0.55 + 0.45 * Math.min(1, Math.max(0, gap - 1.7) / 5); this.wingT = now; this.wingD = d;
      this.e.play('wings', { g: (0.45 + 0.6 * Math.min(1, n / 8)) * soft, rate: between(0.9, 1.1), pos: this.p.set(x, y, z), ref: 5, bus: 'city', send: 0.3, prio: 1 });
    }; }
    if ((this.tick -= dt) <= 0) { this.tick = 0.1; this.probe(now); }
    if ((this.slotTick -= dt) <= 0) { this.slotTick = 0.35; this.collect(); for (const k of this.kinds) this.assign(k); const R = this.kinds[4], i = R.slots[0].at; this.radio = i < 0 ? 0 : 1 - smooth(Math.hypot(R.list[i] - this.v.x, R.list[i + 1] - this.v.y, R.list[i + 2] - this.v.z), 4, 13); }
    if (!live) return;
    // now and then
    const { street, roof, garden, prom } = this.at;
    for (const r of this.rare) {
      if ((r.next -= dt * (time.scale || 1)) > 0) continue; r.next = between(r.every[0], r.every[1]);
      switch (r.name) {
        case 'sparrow': { const w = street + garden * 1.2 + roof * 0.35; if (rnd() < w) { const n = rnd() < 0.4 ? 2 : 1; for (let i = 0; i < n; i++) this.around('sparrow', r.g, 8, 24, 3, 9, 8); } break; }
        case 'robin': if (rnd() < garden + street * 0.4 + prom * 0.4) this.around('robin', r.g, 14, 32, 4, 9, 11); break;
        case 'starling': if (rnd() < roof * 0.8 + street * 0.3) this.around('starling', r.g, 12, 26, 2, 6, 10); break;
        case 'pigeon': if (rnd() < roof * 0.9 + street * 0.35) this.around('pigeon', r.g, 6, 16, 0, 4, 6); break;
        case 'gull': if (rnd() < prom + roof * 0.35 * (1 - smooth(c.z, 40, 170))) { this.p.set(c.x + between(-50, 50), 24, Math.min(c.z - 15, -20) + between(-30, 15)); this.e.play('gull', { g: r.g, rate: between(0.95, 1.05), pos: this.p, ref: 26, bus: 'city', send: 0.3, prio: 0 }); } break;
        case 'car': if (rnd() < street + garden * 0.6 + roof * 0.4) { const z = LONG.reduce((a, b) => (Math.abs(b - c.z) > 22 && Math.abs(b - c.z) < Math.abs(a - c.z) ? b : a), 400); this.p.set(c.x + between(-40, 40), 0.5, z > 300 ? c.z + 70 : z); this.e.play('car', { g: r.g, rate: between(0.9, 1.1), pos: this.p, ref: 30, lp: 1500, bus: 'city', prio: 0 }); } break;
        case 'siren': this.p.set(c.x + (rnd() < 0.5 ? -160 : 160), 10, c.z + between(60, 160)); this.e.play('siren', { g: r.g * (0.7 + 0.3 * roof), pos: this.p, ref: 160, bus: 'city', prio: 0 }); break;
        case 'ferry': this.p.set(c.x * 0.3 - 60, -10, -230); this.e.play('ferry', { g: r.g * (0.4 + 0.6 * Math.max(prom, roof * (1 - smooth(c.z, 60, 220)))), pos: this.p, ref: 190, bus: 'city', prio: 0 }); break;
        case 'bell': this.p.set(80, 30, 330); this.e.play('bell', { g: r.g * (0.55 + 0.45 * roof), pos: this.p, ref: 200, bus: 'city', prio: 0 }); break;
        case 'halyard': if (rnd() < prom * 0.7) this.around('halyard', r.g, 14, 30, 3, 8, 9); break;
      }
    }
  }
  /** One ray per call: eight around, one up. From them: how closed the space is, which echo, how much each bed. */
  private probe(now: number) {
    const { player, world, game } = this.ctx, c = player.renderPos, i = (this.ray = (this.ray + 1) % 9), a = (i / 8) * Math.PI * 2, title = game.mode === 'title' || game.mode === 'boot';
    if (title) { this.ctx.camera.getWorldPosition(this.o); } else this.o.set(c.x, c.y + 1.3, c.z);
    if (world.ready !== false) { this.d.set(i < 8 ? Math.cos(a) : 0, i < 8 ? 0.06 : 1, i < 8 ? Math.sin(a) : 0).normalize(); const h = world.raycast(this.o, this.d, 40); this.dist[i] = h ? h.distance : 40; }
    let open = 0, pair = 0; for (let k = 0; k < 8; k++) open += this.dist[k] / 320; for (let k = 0; k < 4; k++) pair = Math.max(pair, 1 - Math.max(this.dist[k], this.dist[k + 4]) / 40);
    this.moves.openness += (open - this.moves.openness) * 0.12;
    const x = this.o.x, y = this.o.y, z = this.o.z, w = this.at; let s = 99; for (const l of LONG) s = Math.min(s, Math.abs(z - l)); for (const l of CROSS) s = Math.min(s, Math.abs(x - l));
    const roof = smooth(y, 5, 12), garden = (1 - roof) * smooth(s, 10, 19) * smooth(z, 14, 22), prom = 1 - smooth(z, 6, 40); w.roof = roof; w.garden = garden; w.prom = prom; w.street = clamp((1 - roof) * (1 - garden) * (1 - prom * 0.8));
    const river = Math.exp(-Math.max(0, z) / 26), k = title ? 0.8 : 1;
    this.beds[0].set(k * (0.8 * w.street + 0.52 * roof + 0.38 * garden + 0.35 * prom), now, 1, 420 + 700 * w.street + 750 * roof, 0.6);
    this.beds[1].set(k * (0.7 * w.street + 0.95 * garden + 0.2 * roof + 0.55 * prom), now, 1, 3500 + 9000 * (1 - roof), 0.6);
    this.beds[2].set(k * 0.95 * Math.exp(-Math.max(0, z) / 13), now, 1, 7000, 0.6);
    this.beds[3].set(k * river * (0.75 + 0.35 * roof), now, 1, 350 + 1500 * Math.exp(-Math.max(0, z - 2) / 14), 0.6);
    // echo: brownstone canyon, garden, open roof
    const closed = 1 - open; this.e.setRoom(0, (1 - roof) * (1 - garden) * (0.25 + 0.75 * pair) * smooth(closed, 0.1, 0.6) * 0.75, now); this.e.setRoom(1, garden * (0.3 + 0.5 * closed), now); this.e.setRoom(2, Math.max(roof, prom * 0.6) * 0.5, now);
  }
  /** Give the few loops of a kind to the nearest places. */
  private assign(k: Kind) {
    const now = this.e.ac.currentTime, c = this.v, P = k.list, S = k.slots, mask = this.ctx.world.flagBit('nocam');
    for (let j = 0; j < S.length; j++) {
      // nearest place not used by the slots before this one
      let best = -1, bd = k.reach * k.reach; for (let i = 0; i < P.length; i += 3) { const d = (P[i] - c.x) ** 2 + (P[i + 1] - c.y) ** 2 + (P[i + 2] - c.z) ** 2; if (d < bd) { let used = false; for (let q = 0; q < j; q++) if (S[q].at === i) used = true; if (!used) { bd = d; best = i; } } }
      const s = S[j];
      if (best !== s.at) { // fade out where it was, move once it is silent
        if (s.at >= 0 && s.block >= 0) { s.block = -1; s.loop.set(0, now, 1, 20000, 0.1); continue; } s.at = best; if (best >= 0) { s.pan.positionX.value = P[best]; s.pan.positionY.value = P[best + 1]; s.pan.positionZ.value = P[best + 2]; }
      }
      if (best < 0) { s.loop.set(0, now); s.block = 0; continue; }
      // walls in between make it dull
      const dist = Math.sqrt(bd); this.o.set(P[best], P[best + 1], P[best + 2]); this.d.copy(this.o).sub(c).multiplyScalar(1 / Math.max(dist, 0.01)); s.block = dist > 2 && this.ctx.world.ready !== false && this.ctx.world.raycast(c, this.d, dist - 1, mask) ? 1 : 0;
      const rush = k.name === 'e_flag' ? (1 - smooth(dist, 2.5, 7)) * smooth(this.ctx.player.speed, 4, 13) : 0;   // cloth he runs past flaps harder
      s.loop.set(k.level * (1 + 1.6 * rush) * (1 - smooth(dist, k.reach * 0.6, k.reach)) * (s.block ? 0.5 : 1), now, k.name === 'e_radio' ? 1 : k.rate * (1 + 0.35 * rush) * (0.94 + 0.12 * ((best * 0.37) % 1)), s.block ? 900 : k.name === 'e_vent' ? 1300 + 5200 / (1 + dist * 0.35) : 9000, 0.25);   // a fan hisses only close by
    }
  }
}
