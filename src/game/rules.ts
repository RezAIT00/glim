// The rules of the game: modes, beacons, flame, clock, retry, medals, hints, fireflies. No drawing here, so it also runs in Node (tests/). Owner: game.
import * as THREE from 'three';
import type { GameContext, GameMode } from '../core/types';
import { FALLBACK_FIREFLIES, FALLBACK_ROUTE } from './fallback';
import { DECK } from './closing';
import { readFireflies, readRoute, WICK, type BeaconSpec, type FireflySpec, type MedalTimes, type Route, type Spot } from './route';
import { MEDALS, readGhost, Save, SAVE_VERSION, type GhostData, type Medal } from './save';
import { GAME as G } from './tuning';

/** none: title. opening: learning, no clock. ready: at the start, the clock waits for the first move. failed: the flame is out. */
export type Phase = 'none' | 'opening' | 'ready' | 'run' | 'failed' | 'done' | 'free';
export interface Beacon { pos: THREE.Vector3; lit: boolean; name: string; foot: THREE.Vector3; kind: BeaconSpec['kind']; opening: boolean; index: number; spec: BeaconSpec }
export interface Results {
  time: number; medal: Medal; best: number | null; prevBest: number | null; newBest: boolean; splits: number[]; bestSplits: number[] | null; names: string[];
  nextMedal: { name: Medal; time: number } | null; relights: number; retries: number; falls: number; topSpeed: number; foundThisRun: number; collected: number; collectTotal: number; counted: boolean;
  /** One thing to aim at next, in plain words, never empty. */ goal: { kind: 'medal' | 'leg' | 'fireflies' | 'ghost'; title: string; detail: string | null };
}
export interface FlameColor { id: string; name: string; color: string; need: number; unlocked: boolean }
export const FLAMES: Omit<FlameColor, 'unlocked'>[] = [
  { id: 'amber', name: 'Lamplight', color: '#FFB454', need: 0 }, { id: 'rose', name: 'Rose Window', color: '#FF7A6B', need: 5 },
  { id: 'gas', name: 'Gaslight', color: '#6FB7FF', need: 10 }, { id: 'copper', name: 'Copper Green', color: '#7FE0A0', need: 15 }, { id: 'white', name: 'Firefly White', color: '#FFF1D6', need: 20 },
];
export const GHOST_RATE = 20;
const GHOST_EVERY = 6, clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
/** Longer runs keep no ghost: ten minutes are 1.4 MB, and the browser stores 5 MB at most. */
export const GHOST_MAX = 600;
const MASTER = 2;
/** Actions that bring a burnt-out Glim back. */
const WAKE = ['jump', 'interact', 'dash', 'charge', 'slide'];

export class Rules {
  route!: Route; fireflies: FireflySpec[] = []; save: Save; phase: Phase = 'none';
  beacons: Beacon[] = []; next = 0; time = 0; flame = 1; found = new Set<string>();
  /** Not a real run (test start, teleport): the flame never goes out and nothing is saved. */
  sandbox = false; assist = false;
  splits: number[] = []; results: Results | null = null; hint: string | null = null;
  relights = 0; retries = 0; falls = 0; topSpeed = 0; foundThisRun = 0; mercy: number[] = [];
  /** Real seconds since the present phase began. */
  phaseT = 0;
  /** Samples of this run for the ghost. */
  track: number[] = []; private trackTick = 0; bestGhost: GhostData | null = null;
  slowT = -1; private slow: readonly [scale: number, hold: number, out: number] = [1, 0, 0];
  trial: { index: number; from: number; to: number; time: number; name: string; par: number; best: number | null } | null = null;
  private fires: { t: number; b: Beacon }[] = []; private check: { spot: Spot; index: number } = { spot: { pos: [0, 0, 0], yaw: 0 }, index: -1 };
  private low = false; private tick = 0; private own = false; private resume: GameMode = 'play'; private hintsDone = new Set<number>(); private hintAt = -1; private idleT = 0; private finishSent = false;
  /** Deep falls on the way to each lamp, how often each signal came in this run, height of the ground he last stood on, start of the super leap in the air. */
  /** Failed tries on the way to each lamp: deep falls and climbs that led nowhere. climb = the super leap under way at a lamp high above: which lamp, how far above, how far away in all. */
  private tries: number[] = []; private triedAt = -999; private climb: { next: number; up: number; far: number; steep: boolean } | null = null;
  private drops: number[] = []; private told: Record<string, number> = {}; private standY = 0; private standT = 0; private leapAt: THREE.Vector3 | null = null; private leapV = new THREE.Vector3(); private again = false;
  /** The opening was finished before this run: its lessons do not come back. */
  private taught = false;
  private tickEv = { time: 0, flame: 0 }; private v = new THREE.Vector3(); private d = new THREE.Vector3(); private startYaw = 0;
  readonly fromFile: boolean; private ctx: GameContext;

  constructor(ctx: GameContext, routeFile: unknown, collectFile: unknown) {
    this.ctx = ctx; this.save = new Save(ctx.store);
    const warn = (m: string) => ctx.warn('route', m), r = readRoute(routeFile, warn); this.fromFile = !!r;
    this.setRoute(r ?? readRoute(FALLBACK_ROUTE, warn)!, readFireflies(r ? collectFile : (collectFile ?? FALLBACK_FIREFLIES)));
    const bus = ctx.bus;
    bus.on('respawn', (e) => { if (this.own) return; if (e.reason === 'fell') this.fell(false); this.standY = (e.pos ?? ctx.player.pos).y; this.leapAt = null; this.climb = null; if (e.reason === 'teleport') { this.sandbox = true; if (this.check.index < 0) this.check.spot = this.here(); } else if (e.reason === 'fell' && this.phase !== 'done') this.falls++; });
    bus.on('jump', (e) => this.did(e.kind === 'tap' ? 'jump' : e.kind === 'air' ? 'hop' : e.kind === 'leap' ? ((e.power ?? 1) > 0.45 ? 'leap' : '') : e.kind === 'wall' ? 'walljump' : ''));
    bus.on('vault', () => this.did('vault')); bus.on('mantle', () => this.did('climb')); bus.on('slideStart', () => this.did('slide')); bus.on('wallrunStart', () => this.did('wallrun'));
    bus.on('dash', () => this.did('dash')); bus.on('bounce', () => this.did('bounce')); bus.on('land', (e) => { if (e.roll) this.did('roll'); this.landed(e.pos ?? ctx.player.pos); });
    bus.on('jump', (e) => { this.leapAt = e.kind === 'leap' && (e.power ?? 1) > 0.45 ? this.leapV.copy(e.pos ?? ctx.player.pos) : null; if (this.leapAt && !this.climb) this.startClimb(this.leapAt); }); bus.on('mantle', () => (this.leapAt = null)); bus.on('bounce', () => (this.leapAt = null)); bus.on('dash', () => (this.leapAt = null));
    bus.on('settings', () => { if (!ctx.store.settings.hints) this.setHint(-1); });
  }

  setRoute(route: Route, flies: FireflySpec[]) {
    this.route = route; this.fireflies = flies;
    this.beacons = route.beacons.map((s, index) => ({ pos: new THREE.Vector3(s.pos[0], s.pos[1] + WICK[s.kind], s.pos[2]), foot: new THREE.Vector3(...s.pos), lit: false, name: s.name, kind: s.kind, opening: index < route.opening, index, spec: s }));
    this.mercy = route.beacons.map(() => 0);
    this.found = new Set(this.save.data.fireflies.filter((id) => flies.some((f) => f.id === id)));
  }
  /** A test level without the city: only free moving. */
  noCourse() { this.beacons = []; this.fireflies = []; this.route.hints = []; this.route.opening = 0; }
  /** Read the ghost of the best run, if it was run on this course. */
  loadGhost(stride: number) { this.bestGhost = this.save.ghost(this.route.id, stride); }
  get best() { const b = this.save.data.best; return b && b.route === this.route.id && b.splits.length === this.beacons.length - this.route.opening ? b : null; }
  get medals(): MedalTimes { return this.route.medals; }
  get playing() { return this.ctx.game.mode === 'play' || this.ctx.game.mode === 'freeroam'; }
  /** Bronze is for everyone who reaches the great lamp. */
  medalFor(t: number): Medal { const m = this.route.medals; return t <= m.glim ? 'glim' : t <= m.gold ? 'gold' : t <= m.silver ? 'silver' : 'bronze'; }

  // ------------------------------------------------------------------ modes
  private mode(m: GameMode) { const g = this.ctx.game, from = g.mode; if (from === m) return; g.mode = m; this.ctx.bus.emit('mode', { from, to: m }); }
  setMode(m: GameMode) {
    const from = this.ctx.game.mode; if (from === m) return;
    if (m === 'paused') { if (this.playing) { this.resume = from; this.mode('paused'); } return; }
    if (from === 'paused' && (m === 'play' || m === 'freeroam')) { this.mode(this.resume); return; }
    if (m === 'title') { const s = this.ctx.params.get('start'); if (from === 'boot' && s) { if (s === 'free') this.startFreeRoam(); else if (s === 'opening') this.startOpening(); else this.startTimed(); } else this.toTitle(); return; }
    if (m === 'play') { if (from === 'boot') this.startSandbox(); else this.startRun(); return; }
    if (m === 'freeroam') { this.startFreeRoam(); return; }
    this.mode(m);
  }
  togglePause() { if (this.playing) this.setMode('paused'); else if (this.ctx.game.mode === 'paused') this.mode(this.resume); }

  // ------------------------------------------------------------------ starting
  private clear() {
    this.beacons.forEach((b) => (b.lit = false)); this.next = 0; this.time = 0; this.flame = 1; this.splits = []; this.results = null; this.relights = this.retries = this.falls = this.topSpeed = this.foundThisRun = 0;
    this.track = []; this.trackTick = 0; this.fires.length = 0; this.low = false; this.sandbox = false; this.trial = null; this.offer = null; this.againT = 0; this.hintsDone.clear(); this.setHint(-1); this.markAt = -1; this.finishSent = false; this.drops = this.beacons.map(() => 0); this.tries = this.drops.slice(); this.climb = null; this.triedAt = -999; this.told = {}; this.again = false; this.assist = this.save.data.finishes === 0; this.taught = this.save.data.opening;
    this.ctx.time.scale = 1; this.slowT = -1; this.ctx.cam.override = null;
  }
  private enter(p: Phase) { this.phase = p; this.phaseT = 0; }
  private sayNext() { const b = this.beacons[this.next]; if (b) this.ctx.bus.emit('beaconNext', { index: this.next, pos: b.pos }); }

  /** First visit: the opening. Later: straight to the timed run. */
  startRun() { if (this.save.data.opening || !this.route.opening) this.startTimed(); else this.startOpening(); }
  startOpening() {
    this.clear(); this.check = { spot: this.route.start, index: -1 }; this.enter('opening'); this.mode('play'); this.place(this.route.start, false); this.sayNext();
  }
  startTimed() {
    this.clear(); const o = this.route.opening; for (let i = 0; i < o; i++) this.beacons[i].lit = true; this.next = o;
    this.check = { spot: o ? this.spotAt(o - 1) : this.route.start, index: o - 1 }; this.enter('ready'); this.mode('play'); this.place(this.check.spot, true); this.sayNext();
  }
  /** ?skip=1: for tests and pictures. Everything works, but the flame never goes out and nothing is saved. */
  private startSandbox() {
    this.clear(); this.sandbox = true; this.enter('opening');
    if (!this.ctx.params.has('tp') && this.beacons.length) this.place({ pos: [0, 0.2, 51], yaw: Math.PI / 2 }, false);
    this.check = { spot: this.here(), index: -1 };
    this.mode('play'); this.sayNext();
  }
  private here(): Spot { const p = this.ctx.player; return { pos: [p.pos.x, p.pos.y, p.pos.z], yaw: p.yaw }; }
  startFreeRoam() {
    const p = this.ctx.player.pos, here: Spot | null = this.phase === 'done' ? { pos: [p.x, p.y + 0.02, p.z], yaw: this.route.finale.look ?? -0.97 } : null; // from the results: he has just arrived at the most beautiful place, so he stays there
    this.clear(); this.assist = false; const o = this.route.opening; this.check = { spot: here ?? (o ? this.spotAt(o - 1) : this.route.start), index: here ? this.beacons.length - 1 : o - 1 }; this.enter('free'); this.mode('freeroam'); this.place(this.check.spot, false);
  }
  toTitle() {
    this.clear(); this.enter('none'); const o = this.route.opening; this.place(this.lookout() ?? (this.save.data.opening && o ? this.spotAt(o - 1) : this.route.start), false); this.ctx.player.locked = true; this.mode('title');
  }
  /** The high place of the title, if its floor is really there. */
  titleHigh = false;
  private lookout(): Spot | null {
    const s = this.route.stand, w = this.ctx.world; this.titleHigh = false; if (!s || !w.ready) return null; const h = w.raycast(this.v.set(s.pos[0], s.pos[1] + 1, s.pos[2]), this.d.set(0, -1, 0), 1.6);
    if (!h || h.normal.y < 0.9 || Math.abs(h.point.y - s.pos[1]) > 0.3) return null; this.titleHigh = true; return s;
  }

  // ------------------------------------------------------------------ retry
  /** The whole run again, at once. */
  retry() {
    if (this.phase === 'free') { this.startFreeRoam(); return; }
    if (this.sandbox && this.phase === 'opening') { this.place(this.check.spot, true); return; }
    if (this.phase === 'opening') this.startOpening(); else this.startTimed();
  }
  /** Back to the last beacon. */
  retryFromBeacon() {
    const m = this.ctx.game.mode; if (m === 'finish' || m === 'results' || this.phase === 'done') { this.startTimed(); return; }
    if (m === 'title' || m === 'boot') return;
    if (this.phase === 'free') { this.mode('freeroam'); if (this.trial) this.startTrial(this.trial.index); else if (this.againT > 0) this.startTrial(this.againOf); else this.place(this.check.spot, true); return; }
    // Nothing gained yet: a clean new run costs nothing and is what the player means.
    if (this.phase === 'ready' || (this.next === this.route.opening && (this.phase === 'run' || this.phase === 'failed') && !this.sandbox)) { const mercy = this.mercy[this.next]; this.startTimed(); this.mercy[this.next] = mercy; return; }
    if (this.phase === 'run' && !this.ctx.player.grounded && this.ctx.player.pos.y < this.standY - G.deepFall.v) this.fell(false); else if (this.phase === 'run' && this.climb?.next === this.next) this.missed(); // given up in the air
    const cost = this.phase === 'run' ? G.retryCost.v : 0; if (this.phase === 'failed') { this.relights++; this.enter('run'); } else this.retries++;
    this.flame = Math.max(this.flame, G.retryFlame.v); this.low = false; this.mode('play'); this.place(this.check.spot, true);
    // R costs a second on the clock: a lamp lights from far beside and above, so a free R would be a teleport and the fastest way to play. The ghost waits that second at the lamp.
    if (cost > 0) { if (this.time < GHOST_MAX) for (let i = Math.round(cost * GHOST_RATE); i > 0; i--) this.ctx.services.robotGhost?.capture(this.track); this.time += cost; (this.ctx.bus.emit as any)('retryCost', { seconds: cost }); }
  }
  /** Put Glim somewhere, facing the way on. With `go`, a player who is already pushing forward starts running at once. */
  private place(s: Spot, go: boolean) {
    const c = this.ctx, p = c.player; this.zone = -1; this.standY = s.pos[1]; this.leapAt = null; this.climb = null; p.pos.set(s.pos[0], s.pos[1], s.pos[2]); p.prevPos.copy(p.pos); p.renderPos.copy(p.pos); p.yaw = p.renderYaw = s.yaw; p.locked = false; p.vel.set(0, 0, 0);
    if (go && (c.input.move.y > 0.3 || c.services.input?.held('forward'))) p.vel.set(-Math.sin(s.yaw) * G.retrySpeed.v, 0, -Math.cos(s.yaw) * G.retrySpeed.v);
    c.cam.yaw = this.startYaw = s.yaw; c.cam.pitch = -0.17; c.cam.override = null; c.time.scale = 1; this.slowT = -1; c.render.post.vignette = 0; c.render.post.exposure = 1;
    this.own = true; c.bus.emit('respawn', { reason: 'restart', pos: p.pos }); this.own = false; if (go) p.flow = G.retryFlow.v;
  }
  /** The lamp after the next one, and how strongly to hint at it (0 to 1): from 30 m before the next lamp on, so that nobody runs off the roof at full speed not knowing where it goes on. */
  get after(): { index: number; k: number } | null {
    const b = this.beacons[this.next], n = this.beacons[this.next + 1]; if (!b || !n || (this.phase !== 'run' && this.phase !== 'opening')) return null; const p = this.ctx.player.pos, k = Math.min(1, (30 - Math.hypot(b.foot.x - p.x, b.foot.y - p.y, b.foot.z - p.z)) / 10);
    if (k <= 0) return null; this.afterO.index = n.index; this.afterO.k = k; return this.afterO;
  }
  private afterO = { index: 0, k: 0 };
  private spots = new Map<number, Spot>();
  /** Where R puts the player at beacon i: as given, or a free place on the floor beside the lamp, towards the next one. */
  spotAt(i: number): Spot {
    const b = this.beacons[i]; let s = this.spots.get(i); if (s) return s; const n = this.beacons[i + 1] ?? this.beacons[i], w = this.ctx.world;
    if (b.spec.respawn) { // as given; but when the lamp stands right behind him, between him and the camera, a step to the side
      s = b.spec.respawn; const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), x = b.foot.x - s.pos[0], z = b.foot.z - s.pos[2], back = -(x * fx + z * fz), side = z * fx - x * fz; if (back < 0.3 || back > 6 || Math.abs(side) > 1.1) return s; if (!w.ready) return s;
      const to = (n.foot.z - s.pos[2]) * fx - (n.foot.x - s.pos[0]) * fz > 0 ? 1 : -1; // first towards the next lamp
      for (const q of [to * 1.7, -to * 1.7]) {
        this.v.set(s.pos[0] - fz * (side + q), s.pos[1] + 1, s.pos[2] + fx * (side + q)); const h = w.raycast(this.v, this.d.set(0, -1, 0), 1.6); if (!h || h.normal.y < 0.9 || Math.abs(h.point.y - s.pos[1]) > 0.3) continue;
        this.v.y = h.point.y + 0.04; if (w.overlapCapsule(this.v, 0.4, 1.7)) continue; s = { pos: [this.v.x, this.v.y, this.v.z], yaw: s.yaw }; break;
      }
      this.spots.set(i, s); return s;
    }
    const a0 = Math.atan2(-(n.foot.x - b.foot.x), -(n.foot.z - b.foot.z)), yaw = n === b ? b.spec.yaw : a0; s = { pos: [b.foot.x, b.foot.y + 0.05, b.foot.z], yaw };
    if (w.ready) search: for (const r of [1.5, 2.2, 3]) for (const da of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, 3.1]) {
      this.v.set(b.foot.x - Math.sin(a0 + da) * r, b.foot.y + 1, b.foot.z - Math.cos(a0 + da) * r); const h = w.raycast(this.v, this.d.set(0, -1, 0), 1.6); if (!h || h.normal.y < 0.9 || Math.abs(h.point.y - b.foot.y) > 0.5) continue;
      this.v.y = h.point.y + 0.04; if (w.overlapCapsule(this.v, 0.4, 1.7)) continue; s = { pos: [this.v.x, this.v.y, this.v.z], yaw }; break search;
    }
    this.spots.set(i, s); return s;
  }

  // ------------------------------------------------------------------ each step
  fixedUpdate(dt: number) {
    const c = this.ctx, inp = c.input, p = c.player, m = c.game.mode; this.tick++;
    if (inp.restartPressed && (this.playing || m === 'finish' || m === 'results')) { this.retryFromBeacon(); return; }
    for (let i = this.fires.length - 1; i >= 0; i--) { const f = this.fires[i]; if ((f.t -= dt) <= 0) { this.fires.splice(i, 1); (c.bus.emit as any)('beaconFire', { index: f.b.index, pos: f.b.pos, great: f.b.kind === 'great' }); this.breath(f.b); } }
    if (this.phase === 'done') { // roll out gently and never over the railing
      const k = Math.exp(-2.6 * dt); p.vel.x *= k; p.vel.z *= k; const wall = this.beacons[this.beacons.length - 1].foot; if (p.pos.y < wall.y + 6 && p.pos.z < 1.4 && p.vel.z < 0 && Math.abs(wall.z) < 9) p.vel.z = 0;
      const deep = p.pos.z - wall.z - DECK; if (this.markAt < 0 && deep > 0 && deep < 8 && Math.abs(p.pos.x - wall.x) < 14) p.vel.z = Math.min(p.vel.z, -Math.min(8, deep * 3.6)); // out of the flower bed: he cheers on the paving, where one can see him (the clock has stopped already)
      const lx = p.pos.x - wall.x, lz = p.pos.z - wall.z, lr = Math.hypot(lx, lz); if (this.markAt < 0 && p.grounded && lr < 1.5) { const a = lr > 0.1 ? Math.atan2(lz, lx) : 1, s = (1.6 - lr) * 4; p.vel.x += (Math.cos(a) * s - p.vel.x) * 0.2; p.vel.z += (Math.sin(a) * s - p.vel.z) * 0.2; } // and not in the lamp itself
    }
    if (!this.playing) return;
    if (this.phase === 'ready' && (inp.move.lengthSq() > 0.04 || inp.jump || inp.charge || inp.dashPressed)) this.beginClock();
    if (p.speed > this.topSpeed) this.topSpeed = p.speed;
    if (this.phase === 'run') {
      if (this.trackTick++ % GHOST_EVERY === 0 && this.time < GHOST_MAX) c.services.robotGhost?.capture(this.track);
      this.time += dt;
    }
    if (this.phase === 'run' || this.phase === 'opening') { this.burn(dt); this.watchFall(dt); }
    if (this.againT > 0) this.againT -= dt;
    if (this.trial) { if (this.trial.time > 0 || inp.move.lengthSq() > 0.04 || inp.jump || inp.charge) this.trial.time += dt; }
    else if (this.phase === 'free') { if (this.tick % 12 === 0) this.offerTrial(); if (inp.interactPressed && this.offer) { this.startTrial(this.offer.index); return; } }
    if (this.phase === 'run' || this.phase === 'opening' || this.phase === 'free' || this.phase === 'ready') { this.touch(dt); if (this.tick % 2 === 0) this.catchFlies(); }
    if (this.tick % 6 === 0) this.watchHints(6 * dt);
    if (this.tick % 12 === 0) { this.tickEv.time = this.time; this.tickEv.flame = this.flame; c.bus.emit('runTick', this.tickEv); }
  }
  private beginClock() { this.time = 0; this.track = []; this.trackTick = 0; this.enter('run'); this.save.data.runs++; this.save.write(); this.ctx.bus.emit('runStart', {}); }

  // ------------------------------------------------------------------ signals for the interface: bus event 'coach' { id, count, first }
  get firstRun() { return this.save.data.finishes === 0; }
  private coach(id: 'flameLow' | 'deepFall' | 'shortLeap') {
    if (this.sandbox || !this.playing || (this.phase !== 'run' && this.phase !== 'opening')) return; const k = this.save.data.mastered, key = 'told-' + id, first = !k[key]; if (first) { k[key] = 1; this.save.write(); }
    (this.ctx.bus.emit as any)('coach', { id, count: (this.told[id] = (this.told[id] ?? 0) + 1), first });
  }
  /** A super leap has come down where it began. */
  private landed(at: THREE.Vector3) { const a = this.leapAt; this.leapAt = null; if (a && Math.hypot(at.x - a.x, at.z - a.z) < G.shortLeap.v && at.y < a.y + 1.5 && at.y > a.y - 3) this.coach('shortLeap'); }
  /** He has fallen down beside the way: far below the ground he last stood on, and the next lamp is now high above him. */
  private watchFall(dt: number) {
    const p = this.ctx.player; if (!p.grounded) { this.standT = 0; return; } if ((this.standT += dt) < 0.1) return;
    const c = this.climb, b = this.beacons[this.next]; this.climb = null; if (p.pos.y < this.standY - G.deepFall.v) this.fell(true); else if (c && b && c.next === this.next && b.foot.y - p.pos.y > 4.5 && ((c.steep && b.foot.y - p.pos.y > c.up - G.climbGain.v) || b.foot.distanceTo(p.pos) > c.far - G.climbGain.v)) this.missed(); this.standY = p.pos.y;
  }
  /** A super leap on the way to a lamp high above. Steep = more above him than away: he wants to climb, so only height counts; otherwise he must at least come nearer. */
  private startClimb(at: THREE.Vector3) { const b = this.beacons[this.next]; if (b && (this.phase === 'run' || this.phase === 'opening') && b.foot.y - at.y > 10) this.climb = { next: this.next, up: b.foot.y - at.y, far: b.foot.distanceTo(at), steep: b.foot.y - at.y > Math.hypot(b.foot.x - at.x, b.foot.z - at.z) }; }
  /** One more try that led nowhere: from the second one on the card of the super leap comes again. Landing and then falling off the edge within 3 s is one try. */
  private missed() { const again = this.tick - this.triedAt < 360; this.triedAt = this.tick; if (again) return; if (++this.tries[this.next] >= 2) this.again = true; }
  private fell(landed: boolean) {
    const b = this.beacons[this.next], p = this.ctx.player; if (!b || (this.phase !== 'run' && this.phase !== 'opening') || (landed && b.foot.y - p.pos.y < 4.5)) return;
    this.drops[this.next]++; this.missed(); if (landed) this.coach('deepFall');
  }

  /** Seconds a full flame lasts on the way to beacon i. */
  burnTime(i: number) { const b = this.beacons[i]; return (G.burnBase.v + G.burnPar.v * (b?.spec.par ?? 10)) / (this.assist ? G.assist.v : 1) / Math.pow(G.mercy.v, Math.min(4, (this.mercy[i] ?? 0) + (this.assist ? Math.max(0, (this.drops[i] ?? 0) - G.mercyFalls.v) : 0))); }
  private burn(dt: number) {
    const floor = this.sandbox ? 0.3 : this.phase === 'opening' ? G.openingFloor.v : 0;
    if (this.flame > floor) this.flame = Math.max(floor, this.flame - dt / this.burnTime(this.next));
    if (this.flame < G.lowAt.v && !this.low) { this.low = true; this.ctx.bus.emit('flameLow', { flame: this.flame }); this.coach('flameLow'); } else if (this.flame > G.lowAt.v + 0.05) this.low = false;
    if (this.flame <= 0) { this.mercy[this.next]++; this.setHint(-1); this.enter('failed'); this.ctx.player.locked = true; this.ctx.bus.emit('flameOut', {}); }
  }
  private zone = -1; private zoneAt = 0; private zoneT = 0; private u = new THREE.Vector3(); private w = new THREE.Vector3();
  /** No wall between his chest and the flame. */
  private sees(b: Beacon) {
    const w = this.ctx.world; if (!w.ready) return true; const p = this.ctx.player.pos, l = this.w.subVectors(b.pos, this.u.set(p.x, p.y + 1.2, p.z)).length(); return l < 0.7 || !w.raycast(this.u, this.w.divideScalar(l), l - 0.6, w.flagBit('nocam'));
  }
  private touch(dt: number) {
    const p = this.ctx.player.pos, all = this.phase === 'free', wide = Math.min(2.5, Math.max(0, this.ctx.player.speed - 8) * G.reachSpeed.v); // the faster, the wider: a lamp flown past must not stay dark behind you
    for (let i = all ? 0 : this.next; i < (all ? this.beacons.length : this.next + 1); i++) {
      const b = this.beacons[i]; if (!b) return; if (b.lit && !(this.trial && i === this.trial.to)) continue; const s = b.spec, great = b.kind === 'great', r = (great ? s.radius ?? G.reach.v + 1 : Math.max(s.radius ?? 0, G.reach.v)) + wide, dx = p.x - b.foot.x, dz = p.z - b.foot.z, dy = p.y - b.foot.y;
      if (dx * dx + dz * dz > r * r || dy > (great ? s.above ?? 9 : Math.max(s.above ?? 0, G.reachAbove.v))) continue;
      if (dy < -(s.below ?? G.reachBelow.v)) { if (great || dy < -G.reachUnder.v || !this.sees(b)) continue; this.light(b); this.zone = -1; return; } // beside the roof, already falling: near is near, only a wall counts
      // he is in reach: let him come nearer first, as long as he runs straight at it. Not at full speed, there the lamp would catch fire behind his back
      const v = this.ctx.player.vel, d = Math.hypot(dx, dz), sp = Math.hypot(v.x, v.z); if (this.zone !== i) { this.zone = i; this.zoneAt = this.time; this.zoneT = 0; }
      if (!great && this.phase !== 'ready' && d > G.near.v && sp > 3 && -(dx * v.x + dz * v.z) > 0.8 * d * sp && (this.zoneT += dt) < G.nearWait.v * Math.min(1, (14 - sp) / 5)) return;
      this.light(b); this.zone = -1; return;
    }
    const z = this.zone, b = this.beacons[z]; this.zone = -1; if (b && this.zoneT > 0 && !b.lit && (all || z === this.next)) this.light(b); // he left the reach while the flame still waited for him: he was there, so it is his
  }
  /** The world holds its breath while a lamp catches fire; longer at the very first lamp of a new player. The great lamp has its own closing shot. */
  private breath(b: Beacon) {
    if (b.kind === 'great') return; const first = this.phase === 'opening' && b.index === 0 && !this.save.data.opening;
    this.slowT = 0; this.slow = [G.fireScale.v, G.fireHold.v + (first ? G.firstHold.v : 0), G.fireOut.v * (first ? 2 : 1)];
  }
  private light(b: Beacon) {
    if (this.phase === 'ready') this.beginClock(); // a lamp always has a split
    const c = this.ctx, i = b.index, free = this.phase === 'free', first = this.route.opening, wasLit = b.lit; b.lit = true;
    this.flame = Math.min(1, this.flame + G.refill.v); this.low = false; this.fires.push({ t: G.flyTime.v, b }); this.slowT = 0; this.slow = [G.slowScale.v, G.slowHold.v, G.slowOut.v]; this.check = { spot: this.spotAt(i), index: i };
    if (free) { c.bus.emit('beaconLit', { index: i, total: this.beacons.length, pos: b.pos, split: this.trial?.time ?? 0, delta: null }); if (this.trial && i === this.trial.to) this.endTrial(); else if (wasLit) this.fires.pop(); return; }
    this.next = i + 1; this.again = false; let delta: number | null = null;
    if (this.phase === 'run') { this.splits.push(this.zone === i && b.kind !== 'great' ? this.zoneAt : this.time); const ref = (this.ctx.store.settings.ghost && this.rival?.length === this.beacons.length - first ? this.rival : null) ?? this.best?.splits; if (ref) delta = this.splits[this.splits.length - 1] - ref[this.splits.length - 1]; }
    c.bus.emit('beaconLit', { index: i, total: this.beacons.length, pos: b.pos, split: this.phase === 'run' ? this.splits[this.splits.length - 1] : 0, delta });
    if (this.phase === 'opening' && this.next >= first) { if (!this.sandbox) { this.save.data.opening = true; } this.flame = 1; this.beginClock(); if (this.sandbox) this.save.data.runs--; }
    if (this.next >= this.beacons.length) this.finish(); else this.sayNext();
  }

  // ------------------------------------------------------------------ finish
  private finish() {
    this.save.sync(); const c = this.ctx, D = this.save.data, time = this.time, medal = this.medalFor(time), old = this.best, prevBest = old?.time ?? null, counted = !this.sandbox, newBest = counted && (prevBest === null || time < prevBest), M = this.route.medals;
    const order: Medal[] = ['bronze', 'silver', 'gold'], up = order[MEDALS.indexOf(medal)];
    this.results = { time, medal, best: newBest ? time : prevBest, prevBest, newBest, splits: this.splits.slice(), bestSplits: old?.splits.slice() ?? null, names: this.beacons.slice(this.route.opening).map((b) => b.name),
      nextMedal: up ? { name: up, time: M[up as keyof MedalTimes] } : null, relights: this.relights, retries: this.retries, falls: this.falls, topSpeed: this.topSpeed, foundThisRun: this.foundThisRun, collected: this.found.size, collectTotal: this.fireflies.length, counted, goal: this.goal(medal, time, newBest ? time : prevBest ?? time) };
    c.services.robotGhost?.capture(this.track);
    if (counted) {
      D.finishes++; if (MEDALS.indexOf(medal) > MEDALS.indexOf(D.medal)) D.medal = medal;
      if (newBest) D.best = { route: this.route.id, time, splits: this.splits.slice(), medal };
      this.save.write();
      if (newBest && time >= GHOST_MAX) { this.bestGhost = null; this.save.writeGhost(null); } else if (newBest && this.track.length) { const stride = c.services.robotGhost?.stride ?? 1, g: GhostData = { v: SAVE_VERSION, route: this.route.id, time, rate: GHOST_RATE, stride, track: this.track }; this.bestGhost = g; this.ghostDirty = 0.4; }
    }
    this.setHint(-1); this.enter('done'); c.player.locked = true; this.mode('finish'); c.bus.emit('runFinish', { time, medal, best: this.results.best, newBest });
  }
  /** Split times of the maker's gold run, once they are loaded (ghost.ts). */
  makerSplits: number[] | null = null;
  /** Time of the fastest ghost, "The Lamplighter", 0 = there is none. */
  lightTime = 0;
  /** Split times of the maker's ghost the player has chosen to race: the plus and minus at each lamp then counts against it. Null = against his own best. */
  rival: number[] | null = null;
  /** One next goal after a run: a medal that is near, or the way where most time is lost, or what is left to find. */
  private goal(medal: Medal, time: number, best: number): Results['goal'] {
    const M = this.route.medals, up = (['bronze', 'silver', 'gold', 'glim'] as const)[MEDALS.indexOf(medal)] ?? null, gap = up ? time - M[up] : 0, left = this.fireflies.length - this.found.size, B = this.beacons.slice(this.route.opening), sec = (x: number) => (x < 10 ? Math.max(0.1, Math.ceil(x * 10) / 10).toFixed(1) : String(Math.ceil(x)));
    // against the maker's run, or without one against an even share of the times a beginner needs
    const S = B.reduce((t, b) => t + b.spec.par, 0) || 1; let sum = 0; const ref = this.makerSplits?.length === B.length ? this.makerSplits : B.map((b) => ((sum += b.spec.par) / S) * M.gold); let worst = -1, lost = 0;
    this.splits.forEach((s, i) => { const d = s - (this.splits[i - 1] ?? 0) - (ref[i] - (ref[i - 1] ?? 0)); if (d > lost) { lost = d; worst = i; } });
    const to = worst >= 0 ? B[worst].name || 'the next lamp' : '';
    if (up && gap <= 20) return { kind: 'medal', title: `${sec(gap)} s to ${up}`, detail: lost > 1 ? `Most to win on the way to ${to}` : null };
    if (lost >= 3) return { kind: 'leg', title: `Run faster to ${to}`, detail: `You can save ${sec(lost)} s there` };
    if (up) return { kind: 'medal', title: `${sec(gap)} s to ${up}`, detail: null };
    if (medal === 'glim' && this.lightTime > 0 && time > this.lightTime) return { kind: 'ghost', title: 'Race the Lamplighter', detail: `${clock(this.lightTime)}, choose him in Settings` };
    if (left > 0) return { kind: 'fireflies', title: `${left} ${left === 1 ? 'firefly' : 'fireflies'} to find`, detail: 'They blink in yards and on roofs' };
    return { kind: 'ghost', title: 'Race your ghost', detail: `Best ${clock(best)}` };
  }
  /** The closing picture has a cut in it, and at the cut Glim takes his place at the railing beside the great lamp, wherever he came down. markAt: when (phaseT), -1 = not yet. */
  readonly mark = new THREE.Vector3(); markAt = -1;
  private takeMark() {
    const c = this.ctx, p = c.player, F = this.beacons[this.beacons.length - 1].foot; this.markAt = this.phaseT; this.mark.set(F.x - 3.7, F.y, F.z + 0.2); // from here the robot module lets him stroll to the railing and lean on it
    const w = c.world, h = w.ready ? w.raycast(this.v.set(this.mark.x, F.y + 1.2, this.mark.z), this.d.set(0, -1, 0), 2) : null;
    if (!h || h.normal.y < 0.9 || w.overlapCapsule(this.v.set(this.mark.x, h.point.y + 0.04, this.mark.z), 0.36, 1.7)) { this.mark.copy(p.pos); return; } // no free floor there: he stays where he is
    this.mark.y = h.point.y; p.pos.copy(this.mark); p.pos.y += 0.02; p.prevPos.copy(p.pos); p.renderPos.copy(p.pos); p.vel.set(0, 0, 0); p.yaw = p.renderYaw = -0.35; this.own = true; c.bus.emit('respawn', { reason: 'teleport', pos: p.pos }); this.own = false; p.locked = true;
  }
  /** Writing a ghost takes a few ms, so it waits for a quiet moment in the closing shot. */
  private ghostDirty = 0;
  flushGhost() { if (this.ghostDirty > 0 && this.bestGhost) { this.ghostDirty = 0; this.save.writeGhost(this.bestGhost); } }

  // ------------------------------------------------------------------ free roam trials
  /** Standing at a beacon where a trial begins: F starts it. */
  offer: { index: number; name: string; par: number; best: number | null } | null = null;
  private offerTrial() {
    const p = this.ctx.player.pos, i = this.route.trials.findIndex((t) => { const f = this.beacons[t.from].foot; return (p.x - f.x) ** 2 + (p.z - f.z) ** 2 < 36 && Math.abs(p.y - f.y) < 4; });
    if ((this.offer?.index ?? -1) !== i) { const t = this.route.trials[i]; this.offer = t ? { index: i, name: t.name, par: t.par, best: this.save.data.trials[this.trialKey(i)] ?? null } : null; }
  }
  startTrial(index: number) {
    const t = this.route.trials[index]; if (!t || this.phase !== 'free') return false; this.offer = null;
    for (const b of this.beacons) b.lit = b.index <= t.from; this.next = t.to; this.check = { spot: this.spotAt(t.from), index: t.from };
    this.trial = { index, from: t.from, to: t.to, time: 0, name: t.name, par: t.par, best: this.save.data.trials[this.trialKey(index)] ?? null }; this.place(this.check.spot, true); this.sayNext(); return true;
  }
  private trialKey(i: number) { const t = this.route.trials[i]; return `${this.route.id}:${t.from}-${t.to}`; }
  /** The trials, each with the player's best time or null. */
  get trialList() { this.route.trials.forEach((t, i) => (t.best = this.save.data.trials[this.trialKey(i)] ?? null)); return this.route.trials; }
  lastTrial: { name: string; time: number; best: number; newBest: boolean; beat: boolean } | null = null;
  /** For some seconds after a trial R means: once more. */
  againT = 0; private againOf = 0;
  private endTrial() { const t = this.trial!; this.trial = null; this.againT = G.trialAgain.v; this.againOf = t.index; const nb = t.best === null || t.time < t.best, best = nb ? t.time : t.best!; if (nb) { this.save.data.trials[this.trialKey(t.index)] = t.time; this.save.write(); } this.lastTrial = { name: t.name, time: t.time, best, newBest: nb, beat: t.time <= t.par }; }

  // ------------------------------------------------------------------ fireflies
  private catchFlies() {
    const p = this.ctx.player.pos, r2 = G.fireflyReach.v * G.fireflyReach.v;
    for (const f of this.fireflies) {
      if (this.found.has(f.id)) continue; const dx = p.x - f.pos[0], dz = p.z - f.pos[2]; if (dx * dx + dz * dz > r2) continue; const dy = f.pos[1] - Math.max(p.y, Math.min(p.y + 1.7, f.pos[1])); if (dx * dx + dz * dz + dy * dy > r2) continue;
      this.found.add(f.id); this.foundThisRun++; if (!this.sandbox) { this.save.data.fireflies = [...new Set([...this.save.data.fireflies, f.id])]; this.save.write(); }
      this.ctx.bus.emit('collect', { id: f.id, found: this.found.size, total: this.fireflies.length, pos: this.v.set(...f.pos).clone() });
    }
  }
  get flames(): FlameColor[] { const n = this.found.size, all = this.fireflies.length > 0 && n >= this.fireflies.length; return FLAMES.map((f) => ({ ...f, need: Math.min(f.need, this.fireflies.length || f.need), unlocked: n >= f.need || all })); }
  get flameColor() { const f = this.flames.find((x) => x.id === this.save.data.color && x.unlocked); return f?.id ?? 'amber'; }
  setFlameColor(id: string) { if (!this.flames.some((f) => f.id === id && f.unlocked)) return false; this.save.data.color = id; this.save.write(); return true; }

  // ------------------------------------------------------------------ hints
  private did(id: string) {
    if (!id || !this.playing) return; const k = this.save.data.mastered, active = this.hint === id; if ((k[id] ?? 0) < MASTER) { k[id] = active ? MASTER : (k[id] ?? 0) + 1; if (!this.sandbox) this.save.write(); }
    if (id === 'leap') { this.needT = 0; this.again = false; }
    if (active) { this.hintsDone.add(this.hintAt); if (this.hintT >= this.readTime) this.setHint(-1); else this.hintOver = true; }
  }
  /** Wherever the player is: the card of the move he needs now. The next lamp stands high above him and he has never leapt, or he has and still gets no nearer; or he has never jumped and is stuck. Only until the first finished run. */
  private hintT = 0; private rolls = 0; private needT = 0; private needFor = -1; private nearest = 0; private stuckT = 0;
  private need(dt: number): string | null {
    const b = this.beacons[this.next], p = this.ctx.player, k = this.save.data.mastered, inp = this.ctx.input; if (!b || this.sandbox || this.save.data.finishes > 0 || (this.phase !== 'opening' && this.phase !== 'run')) { this.needFor = -1; return null; }
    const up = b.foot.y - p.pos.y, far = Math.hypot(b.foot.x - p.pos.x, up, b.foot.z - p.pos.z), closer = this.nearest - far, jumped = (k.jump ?? 0) > 0; if (this.needFor !== this.next) { this.needFor = this.next; this.needT = 0; this.nearest = far; }
    this.stuckT = !jumped && p.grounded && inp.move.lengthSq() > 0.1 && p.speed < 1.5 ? this.stuckT + dt : 0;
    if (p.charge > 0 && this.hint === 'leap') return 'leap'; // he is doing it
    if (!(k.roll! > 0) && !p.grounded && p.vel.y < -G.needRoll.v && this.rolls < 5 && (this.hint === 'roll' ? !this.rollLanded : this.rollGap > 10 && (this.rollAt !== this.next || this.rollLeg < 2))) return 'roll'; // the ground comes fast
    if (this.again && up > 4.5 && p.grounded) return 'leap'; // two tries on the way to the same lamp have failed
    if (up < 4.5 || p.state === 'leap') { this.needT = 0; this.nearest = far; }
    else if (!(k.leap! > 0)) { this.needT += closer > 3 * dt ? 0.6 * dt : dt; this.nearest = far; if (this.needT > G.needLeap.v) return 'leap'; if (!jumped && this.needT > G.needLeap.v * 0.35) return 'jump'; }
    else { if (closer > 2) { this.nearest = far; this.needT = 0; } else this.needT += dt; if (this.needT > G.needAgain.v) return 'leap'; }
    return this.stuckT > 0.5 ? 'jump' : null;
  }
  private setHint(i: number, need: string | null = null) { const id = i < 0 ? need : this.route.hints[i].id; if (i === this.hintAt && id === this.hint) return; this.hintAt = i; if (id === this.hint) return; this.hint = id; this.hintT = 0; this.hintOver = false; if (id === 'roll') { this.rolls++; this.rollLeg = this.rollAt === this.next ? this.rollLeg + 1 : 1; this.rollAt = this.next; this.rollLanded = false; } this.ctx.bus.emit('hint', { id }); }
  /** The card of the roll: twice on the way to one lamp is enough, then not before the next. */
  private rollAt = -1; private rollLeg = 0;
  /** One card belongs to one fall: after the landing it goes when it has been read, and the next one comes 10 s later at the earliest (three lamps close together kept it up for 7 s without a break). */
  private rollLanded = false; private rollGap = 99;
  /** Done, but the card stays until it could be read. */
  private hintOver = false;
  /** How long a card stays at least, even when the player does the right thing by chance at once: one that flashes up teaches nothing. Whoever walks or looks round needs no card for it. The roll stays past the landing. */
  private get readTime() { const h = this.hint; return h === 'move' || h === 'look' ? 0.5 : h === 'roll' ? 2.4 : h === 'bounce' ? 2.6 : G.readTime.v; }
  private watchHints(dt: number) {
    if (this.hint !== 'roll') this.rollGap += dt; else { this.rollGap = 0; if (this.ctx.player.grounded) this.rollLanded = true; }
    const H = this.route.hints, need = this.need(dt); if (!this.ctx.store.settings.hints || this.phase === 'failed' || this.phase === 'done') return; const p = this.ctx.player, k = this.save.data.mastered;
    if (this.hint === 'move' && p.speed > 5) { if ((this.idleT += dt) > 0.5) this.did('move'); } else this.idleT = 0;
    if (this.hint === 'look' && Math.abs(Math.atan2(Math.sin(this.ctx.cam.yaw - this.startYaw), Math.cos(this.ctx.cam.yaw - this.startYaw))) > 0.5) this.did('look');
    const sail = (i: number) => { const h = H[i], x = h.pos[0] - p.pos.x, z = h.pos[2] - p.pos.z, d = Math.hypot(x, z), up = p.pos.y - h.pos[1]; return d < 24 && up > -4 && up < 6 && (d < 2 || (p.vel.x * x + p.vel.z * z) / d > Math.max(2, p.speed * 0.6)); }; // something to bounce on: only while it still lies ahead and not far below
    const inside = (i: number, more = 0) => { if (H[i].id === 'bounce') return sail(i); const h = H[i], dx = p.pos.x - h.pos[0], dz = p.pos.z - h.pos[2], dy = p.pos.y - h.pos[1]; return dx * dx + dz * dz < (h.radius + more) ** 2 && dy > -1.5 - more && dy < h.height + more; };
    this.hintT += dt; const fresh = this.hint !== null && this.hintT < this.readTime;
    if (this.hintAt >= 0 && !this.hintOver && inside(this.hintAt, 1)) return; if (fresh && this.hint === 'roll' && (!p.grounded || this.hintT < 1.8)) return; if (fresh && this.hint !== 'roll' && (this.hintT < (this.hint === 'move' || this.hint === 'look' ? 0.4 : 1.4))) return;
    for (let i = 0; i < H.length; i++) if (!this.hintsDone.has(i) && ((k[H[i].id] ?? 0) < MASTER || (H[i].repeat && !this.taught)) && inside(i)) { if (fresh && (H[i].id !== 'leap' || (k.leap ?? 0) > 0)) return; this.setHint(i); return; } // only the first super leap may cut in
    if (need && (!fresh || need === 'roll' || (need === 'leap' && !(k.leap! > 0)))) this.setHint(-2, need); else if (this.hint && !fresh) this.setHint(-1);
  }

  // ------------------------------------------------------------------ each frame, real seconds
  /** Set by the module when any other key or button went down in this frame. */
  anyKey = false;
  update(dt: number) {
    const c = this.ctx, key = c.services.input, m = c.game.mode, photo = !!c.services.camera?.photoOn, still = photo || m === 'paused'; this.phaseT += still ? 0 : dt;
    const page = photo || !!c.services.uiPage || !!c.services.holdPause; // a settings page is open on top or was closed by this very key, or the photo camera flies: keys belong to them
    if (key) {
      if (key.pressed('pause') && !page) this.togglePause();
      if (page) { /* wait */ } else if (m === 'paused' && key.pressed('restart')) this.retryFromBeacon();
      else if (key.restartFull && (this.playing || m === 'results')) this.retry();
      if (this.phase === 'failed' && m === 'play' && !page && this.phaseT > G.failDelay.v && (this.anyKey || WAKE.some((a) => key.pressed(a)))) this.retryFromBeacon();
    }
    const any = this.anyKey; this.anyKey = false;
    if (this.slowT >= 0 && !still) {
      this.slowT += dt; const [a, hold, out] = this.slow, t = this.slowT - hold; if (t < 0) c.time.scale = a; else if (t < out) c.time.scale = a + (1 - a) * (t / out); else { c.time.scale = 1; this.slowT = -1; }
    }
    if (this.ghostDirty > 0 && (this.ghostDirty -= dt) <= 0) { this.ghostDirty = 1; this.flushGhost(); }
    if (this.phase === 'done' && m === 'finish' && !page && this.phaseT > G.finishSkip.v && (any || (key && WAKE.some((a) => key.pressed(a))))) this.phaseT = Math.max(this.phaseT, G.finishTime.v - 0.1); // any key goes on, a moment later, so that the same key does not press a button there
    if (this.phase === 'done' && m === 'finish' && !photo) { if (this.markAt < 0 && this.phaseT > G.finishCut.v) this.takeMark(); if (this.phaseT > G.finishTime.v) this.mode('results'); }
  }
  resetProgress() { this.save.reset(); this.found.clear(); this.bestGhost = null; this.mercy.fill(0); }
}
export { readGhost };
