// Glim's own sounds: contacts and moves from events, body, wind and flame from his state every frame. Owner: audio.
import * as THREE from 'three';
import type { EventMap, GameContext, Surface } from '../core/types';
import { Engine, Loop, between, clamp, db, rnd, smooth, type Voice } from './engine';
import { A } from './tuning';

/** Which footstep, landing debris, slide loop and hand sound belongs to a surface. */
const STEP: Record<Surface, string> = { brick: 'step_brick', brownstone: 'step_brownstone', stone: 'step_stone', concrete: 'step_concrete', asphalt: 'step_asphalt', tar: 'step_tar', gravel: 'step_gravel', metal: 'step_metal', wood: 'step_wood', glass: 'step_glass', foliage: 'step_foliage', grass: 'step_grass', water: 'step_water', fabric: 'step_fabric' };
const DEBRIS: Record<Surface, string> = { brick: 'debris_hard', brownstone: 'debris_hard', stone: 'debris_hard', concrete: 'debris_hard', asphalt: 'debris_hard', tar: 'debris_soft', gravel: 'debris_gravel', metal: 'debris_metal', wood: 'debris_wood', glass: 'debris_glass', foliage: 'debris_soft', grass: 'debris_soft', water: 'debris_soft', fabric: 'debris_soft' };
const SLIDE: Record<Surface, number> = { brick: 0, brownstone: 0, stone: 0, concrete: 0, asphalt: 0, tar: 4, gravel: 1, metal: 2, wood: 3, glass: 2, foliage: 4, grass: 4, water: 4, fabric: 4 };
const HAND: Record<Surface, string> = { brick: 'hand_hard', brownstone: 'hand_hard', stone: 'hand_hard', concrete: 'hand_hard', asphalt: 'hand_hard', tar: 'hand_soft', gravel: 'hand_hard', metal: 'hand_metal', wood: 'hand_hard', glass: 'hand_hard', foliage: 'hand_soft', grass: 'hand_soft', water: 'hand_soft', fabric: 'hand_soft' };
const SLIDES = ['slide_hard', 'slide_gravel', 'slide_metal', 'slide_wood', 'slide_soft'];
/** Joints whose turning is heard: heavy leg motors, light arm motors. */
const LEGS = ['thigh_L', 'thigh_R', 'shin_L', 'shin_R'], ARMS = ['upperarm_L', 'upperarm_R', 'forearm_L', 'forearm_R', 'head'];

export class Moves {
  private servoLeg!: Loop; private servoArm!: Loop; private flame!: Loop; private cloth!: Loop; private hold!: Loop; private wall!: Loop;
  private slides: Loop[] = []; private wind: Loop[] = []; private ready = false;
  private joints: { o: THREE.Object3D; q: THREE.Quaternion; leg: boolean }[] = []; private legW = 0; private armW = 0;
  private up: Voice | null = null; private lastCharge = 0; private still = 0; private waits = false; private touch = -9; private vx = 0; private vz = 0; private open = 0; private hops = 0; private hand1 = new THREE.Vector3(); private hand2 = new THREE.Vector3(); private charging = false; private full = false; private lastLand = -9; private lastStep = -9; private slideOn = false; private lastHand = -9;
  private leapY = 0; private leapP = 0; private hushed = 0; private windV = 0; private t = 0; private heldT = 0;
  constructor(private ctx: GameContext, private e: Engine) { this.listen(); }

  /** Start the loops once the core bank is decoded. */
  start() {
    const e = this.e, b = e.bus; this.ready = true;
    this.servoLeg = new Loop(e, 'servo_leg', b.body); this.servoArm = new Loop(e, 'servo_arm', b.body); this.flame = new Loop(e, 'flame_loop', b.body, { tc: 0.05 }); this.cloth = new Loop(e, 'cloth_loop', b.body);
    this.hold = new Loop(e, 'charge_hold', b.moves, { tc: 0.02, send: 0.1 }); this.wall = new Loop(e, 'wall_loop', b.moves, { tc: 0.03, send: 0.2 });
    this.slides = SLIDES.map((n) => new Loop(e, n, b.moves, { tc: 0.03, send: 0.2 }));
    this.wind = ['wind_low', 'wind_mid', 'wind_high', 'wind_whistle'].map((n) => new Loop(e, n, b.wind, { tc: 0.12 }));
  }

  // ---- contacts and moves, on the exact event
  private listen() {
    const { bus, player: p } = this.ctx, on = <K extends keyof EventMap>(k: K, f: (v: EventMap[K]) => void) => bus.on(k, (v) => { if (this.ready && this.audible()) f(v); });
    for (const t of ['handplant', 'land', 'bonk', 'vault', 'mantle', 'wallrunStart', 'slideStart', 'dash', 'bounce', 'respawn', 'jump'] as const) on(t, () => { this.touch = this.e.ac.currentTime; });
    on('footstep', (v) => this.step(v)); on('handplant', (v) => this.hand(v)); on('land', (v) => this.land(v)); on('jump', (v) => this.jump(v));
    on('chargeStart', () => { this.charging = true; this.full = this.waits = false; this.lastCharge = this.still = 0; this.up = this.e.play('charge_up', { send: 0.08, prio: 3 }); });
    on('chargeFull', () => { if (!this.charging) return; this.full = true; this.e.stop(this.up, 0.12); this.up = null; this.e.play('charge_full', { send: 0.25, prio: 3 }); if (p.state === 'roll') this.e.play('flare', { send: 0.25, prio: 3 }); }); // in a roll the flame flares up as well
    on('chargeCancel', () => { if (this.charging) { this.endCharge(0.07); if (p.charge > 0.12 || this.full) this.e.play('charge_cancel', { g: 0.5 + 0.5 * p.charge }); } this.full = false; });
    on('dash', () => { this.e.play('dash', { rate: between(0.96, 1.05), send: 0.3, prio: 3 }); this.rattle(0.8, 0.05); });
    on('wallrunStart', (v) => { this.e.play('step_' + (v.surface === 'metal' ? 'metal' : v.surface === 'wood' ? 'wood' : 'brick'), { g: 1.2, rate: 0.92, pan: v.side * 0.3, bus: 'steps', send: 0.3 }); });
    on('slideStart', () => { this.slideOn = true; this.e.play('slide_in', { lp: 7500, g: 0.55 + 0.45 * clamp(p.speed / 14), rate: between(0.95, 1.06), send: 0.25, prio: 2 }); });
    on('slideEnd', () => { this.slideOn = false; if (p.grounded) this.e.play('slide_out', { g: 0.7, rate: between(0.95, 1.08) }); });
    on('vault', () => { this.e.play('vault', { rate: between(0.95, 1.06) * (1 + 0.012 * (p.speed - 9)), send: 0.18, prio: 2 }); this.rattle(0.7, 0.12); });
    on('mantle', () => { this.e.play('mantle', { rate: between(0.95, 1.05), send: 0.15, prio: 2 }); this.rattle(0.6, 0.2); });
    on('land', () => { this.hops = 0; });
    on('bounce', (v) => { this.e.play('bounce', { g: 0.75 + 0.25 * smooth(v.power, 15, 28), rate: between(0.97, 1.03) * (1 + 0.06 * Math.min(4, this.hops++)), send: 0.3, prio: 3 }); this.rattle(1, 0.06); });
    on('bonk', (v) => { this.e.play('bonk', { g: 0.45 + 0.55 * smooth(v.impact, 8, 20), rate: between(0.96, 1.04), send: 0.35, prio: 3 }); this.rattle(1.2, 0.05); });
    on('state', (v) => { if (v.to === 'stumble') this.e.play('stumble', { send: 0.2, prio: 2 }); if (this.charging && v.to === 'leap') this.endCharge(0.03); });
    on('respawn', (v) => { this.endCharge(0.03); this.slideOn = false; if (v.reason !== 'teleport') this.e.play('respawn', { send: 0.2, prio: 3 }); });
  }
  private audible() { const m = this.ctx.game.mode; return m === 'play' || m === 'freeroam' || m === 'finish'; }
  private endCharge(fade: number) { this.charging = false; this.e.stop(this.up, fade); this.up = null; }

  private step(v: EventMap['footstep']) {
    const now = this.e.ac.currentTime, fast = clamp(v.speed / 15), pan = (v.foot ? 1 : -1) * 0.1 + (v.wall ? this.ctx.player.wallSide * 0.25 : 0), ps = this.ctx.player.state;
    // the first touch of a landing belongs to the landing sound
    const k = (now - this.lastLand < 0.07 ? 0.35 : 1) * (now - this.lastStep < 0.045 ? 0.6 : 1); this.lastStep = now;
    const g = db(-9 + 10 * Math.pow(fast, 0.8)) * k, send = 0.16 + 0.14 * fast, rate = between(0.94, 1.07) * (1.03 - 0.05 * fast);
    this.e.play(STEP[v.surface] ?? 'step_concrete', { g, rate, pan, bus: 'steps', send, lp: 3200 + 15000 * Math.pow(fast, 0.7) });
    this.e.play('tick', { g: (0.7 + 0.5 * fast) * k, rate: between(0.93, 1.1), pan, bus: 'steps', send: 0.05 });
    if (!v.wall && fast > 0.2) this.e.play('weight', { g: Math.pow(smooth(fast, 0.18, 1), 1.1) * k, rate: between(0.93, 1.07), pan: pan * 0.5, bus: 'steps', send: send * 0.6 });
    if (fast > 0.45 && ps === 'run') this.e.play('peel', { g: fast, rate: between(0.9, 1.15), at: 0.05 + 0.04 * (1 - fast), pan, bus: 'steps' });
    if (rnd() < 0.18 + 0.35 * fast) this.rattle(0.25 + 0.5 * fast, 0.012);
  }
  private hand(v: EventMap['handplant']) {
    const p = this.ctx.player, now = this.e.ac.currentTime, f = clamp((Math.abs(p.vel.y) + p.speed) / 16), two = now - this.lastHand < 0.05 ? 0.6 : 1; this.lastHand = now;
    this.e.play(HAND[v.surface] ?? 'hand_hard', { g: (0.45 + 0.65 * f) * two, rate: between(0.94, 1.07), pan: v.hand ? 0.16 : -0.16, bus: 'steps', send: 0.2 });
  }
  private land(v: EventMap['land']) {
    const now = this.e.ac.currentTime, i = v.impact; this.lastLand = now; if (i < 1.5) return;
    const m = smooth(i, 2, 16), h = smooth(i, 13, 30), soft = v.roll ? 0.55 + 0.3 * h : 1, send = 0.2 + 0.3 * h, surf = v.surface, cushion = surf === 'fabric' ? 0.45 : surf === 'foliage' || surf === 'grass' ? 0.7 : 1;
    if (surf === 'fabric' && m > 0.1) this.e.play('net', { g: 0.35 + 0.65 * m, rate: between(0.95, 1.05) - 0.08 * h, send: 0.2, prio: 3 });
    this.e.play(STEP[surf] ?? 'step_concrete', { g: db(-10 + 15 * m) * (v.roll ? 0.8 : 1), rate: between(0.84, 0.94) - 0.08 * h, bus: 'steps', send });
    this.e.play('land_mid', { g: (0.05 + 0.95 * Math.pow(m, 1.6)) * (1 - 0.45 * h) * soft * cushion, rate: between(0.96, 1.05), send: send * 0.8, prio: 2 });
    if (h > 0.02) this.e.play('land_big', { g: 1.75 * Math.pow(h, 0.9) * soft * cushion, rate: between(0.97, 1.04) - 0.05 * h, send, prio: 4 });
    if (m > 0.35) this.e.play(DEBRIS[surf] ?? 'debris_hard', { g: Math.pow(m, 1.5) * (0.35 + 0.65 * h) * (v.perfect ? 0.6 : v.roll ? 1.1 : 1), rate: between(0.93, 1.08), at: 0.004, send, bus: 'moves' });
    // in time: clean, two bright strings and the push of air that carries him on. Too late: grit and loose parts
    if (v.roll) { this.e.play('roll', { g: 0.6 + 0.4 * m, rate: v.perfect ? 1.08 : between(0.94, 1), at: 0.03, send: 0.2, prio: 3 }); if (v.perfect) { this.e.play('perfect', { g: 2.3, at: 0.05, send: 0.45, prio: 4 }); this.e.play('dash', { g: 0.3 + 0.3 * h, rate: between(1.1, 1.16), at: 0.15, send: 0.3, prio: 3 }); } }
    this.rattle((0.4 + 0.9 * m) * (v.perfect ? 0.5 : i > 11 && !v.roll ? 1.35 : 1), 0.015); if (m > 0.4) this.e.play('hood', { g: m, at: 0.05, rate: between(0.95, 1.06), bus: 'body', send: 0.1 });
    if (h > 0.15) this.e.duck(A.duckLeap.v * h * soft, 0.1 + 0.12 * h, 1, now);
  }
  private jump(v: EventMap['jump']) {
    const now = this.e.ac.currentTime, e = this.e;
    if (v.kind === 'leap') {
      const k = clamp(v.power, 0.15, 1); this.endCharge(0.03); this.leapY = this.ctx.player.pos.y; this.leapP = k;
      e.duck(A.duckLeap.v * k, 0.16 + 0.12 * k, 1.1, now);
      e.play('leap', { g: 1.3 * (0.25 + 0.75 * Math.pow(k, 1.3)), rate: (1.12 - 0.12 * k) * between(0.975, 1.025), lp: 2500 + 16000 * k, send: 0.25 + 0.25 * k, prio: 5 });
      e.play(DEBRIS[v.surface] ?? 'debris_hard', { g: 0.8 * k, at: 0.01, rate: between(0.95, 1.05), send: 0.3 });
      e.play('leap_air', { g: 1.35 * k, at: 0.05, rate: between(0.95, 1.03), send: 0.1, prio: 3 }); this.rattle(1.1, 0.03); this.full = false; return;
    }
    if (v.kind === 'air') { e.play('airhop', { rate: between(0.96, 1.05), send: 0.25, prio: 3 }); return; }
    if (v.kind === 'wall') { e.play('walljump', { rate: between(0.95, 1.05), send: 0.3, prio: 3 }); this.rattle(0.7, 0.04); return; }
    e.play('jump', { g: (v.kind === 'ledge' ? 0.8 : 1) * (0.85 + 0.15 * v.power), rate: between(0.95, 1.06), send: 0.2, prio: 2 });
  }
  private rattle(g: number, at = 0) { this.e.play('rattle', { g, at, rate: between(0.9, 1.12), pan: -0.08, bus: 'body', send: 0.06, prio: 0 }); }

  /** A net, a hedge or a blank wall takes his speed: these contacts have no event of their own. */
  private bump(lost: number) {
    const p = this.ctx.player, W = this.ctx.world; if (!W.ready) return; const from = this.hand1.copy(p.pos), dir = this.hand2.set(this.vx, 0, this.vz).normalize(); let hit: { surface: Surface } | null = null;
    for (const y of [0.9, 1.5, 0.35]) { from.y = p.pos.y + y; if ((hit = W.raycast(from, dir, 1.3))) break; } if (!hit) return; this.touch = this.e.ac.currentTime; const s = hit.surface, k = smooth(lost, 3, 14), grip = p.state !== 'air' && p.state !== 'run' && p.state !== 'idle' && p.state !== 'leap' && p.state !== 'charge';
    if (s === 'fabric') { this.e.play('net', { g: 0.4 + 0.6 * k, rate: between(0.95, 1.06), send: 0.2, prio: 3 }); this.rattle(0.9, 0.05); return; } if (grip) return;
    if (s === 'foliage' || s === 'grass') { this.e.play('debris_soft', { g: 0.5 + 0.6 * k, rate: between(0.9, 1.1), send: 0.15, prio: 2 }); return; }
    this.e.play(HAND[s] ?? 'hand_hard', { g: 0.6 + 0.6 * k, rate: between(0.86, 0.95), bus: 'steps', send: 0.25, prio: 2 }); this.e.play('bonk', { g: 0.12 + 0.3 * k, rate: between(0.88, 0.96), lp: 2600, send: 0.25, prio: 2 }); this.rattle(0.8, 0.03);
  }
  // ---- body, flame and wind, every frame
  private findJoints() {
    const m: THREE.Object3D | undefined = this.ctx.services.robot?.model; if (!m) return;
    for (const n of [...LEGS, ...ARMS]) { const o = m.getObjectByName(n); if (o) this.joints.push({ o, q: o.quaternion.clone(), leg: LEGS.includes(n) }); }
  }
  update(dt: number) {
    if (!this.ready) return; const { player: p, time, game } = this.ctx, now = this.e.ac.currentTime, gd = time.gameDt, on = this.audible() ? 1 : 0;
    this.t += gd; const slow = time.scale < 0.98 ? 0.55 + 0.45 * time.scale : 1, v = Math.min(90, p.vel.length()), run = p.state === 'run' || p.state === 'charge';
    if (gd > 0) { if (on && now - this.touch > 0.12 && Math.hypot(this.vx, this.vz) - Math.hypot(p.vel.x, p.vel.z) > 4 && !p.locked) this.bump(Math.hypot(this.vx - p.vel.x, this.vz - p.vel.z)); this.vx = p.vel.x; this.vz = p.vel.z; }
    // servos: how fast the joints really turn, rad/s
    if (!this.joints.length) this.findJoints();
    let lw = 0, aw = 0; if (gd > 0.001) { for (let i = 0; i < this.joints.length; i++) { const j = this.joints[i], d = Math.min(1, Math.abs(j.q.dot(j.o.quaternion))), w = (2 * Math.acos(d)) / gd; j.q.copy(j.o.quaternion); if (w < 60) { if (j.leg) lw += w; else aw += w; } } if (!this.joints.length) { lw = run ? p.speed * 2.4 : 2; aw = run ? p.speed * 1.4 : 1; } }
    const kj = 1 - Math.exp(-gd * 18); this.legW += (lw / 4 - this.legW) * kj; this.armW += (aw / 5 - this.armW) * kj;
    const load = clamp(0.55 + (p.state === 'charge' ? 0.7 * p.charge : 0) + (p.state === 'mantle' || p.state === 'ledge' ? 0.35 : 0) + (run ? 0.15 : 0), 0, 1.4);
    this.servoLeg.set(on * load * smooth(this.legW, 0.4, 9), now, (0.62 + 0.095 * Math.min(this.legW, 12)) * slow, 1500 + 260 * Math.min(this.legW, 12));
    this.servoArm.set(on * 0.8 * smooth(this.armW, 0.5, 9), now, (0.66 + 0.085 * Math.min(this.armW, 11)) * slow, 2600 + 320 * Math.min(this.armW, 12));
    // flame: a slow breath that grows and tightens with the charge, thin and unsteady when little is left
    const fl = game.mode === 'play' ? clamp(game.flame) : 1, low = fl < 0.25 ? (0.25 - fl) * 4 : 0, spit = low > 0 && Math.sin(this.t * 31) + Math.sin(this.t * 19.3) > 1.1 - low * 0.6 ? 0.25 : 1;
    this.flame.set(on * (0.55 + 0.45 * fl + 1.1 * p.charge * p.charge) * spit * (1 - 0.35 * low), now, (0.92 + 0.5 * p.charge + 0.12 * low) * slow, 900 + 1500 * fl + 9000 * p.charge * p.charge);
    // charge that has reached the top hums on
    // in the air the charge waits at 0.6: the rising sound hands over to the hum, which keeps its pitch and climbs with the charge as soon as there is a foothold
    if (this.charging && !this.full) { this.still = p.charge > this.lastCharge + 1e-4 ? 0 : this.still + gd; if (!this.waits && this.still > 0.05 && p.charge > 0.25) { this.waits = true; this.e.stop(this.up, 0.15); this.up = null; } } this.lastCharge = p.charge;
    const wait = this.charging && this.waits && !this.full, c14 = Math.pow(clamp(p.charge), 1.4);
    const held = this.charging && p.charge > 0.97; this.heldT = held ? this.heldT + gd : 0; this.hold.set(on * (wait ? 0.36 + 0.45 * p.charge * p.charge + 0.05 * Math.sin(this.t * 6.3) : held ? 0.42 + 0.2 * Math.exp(-this.heldT * 1.4) + 0.09 * Math.sin(this.heldT * (9 + 2.2 * Math.min(this.heldT, 3))) : 0), now, (wait ? Math.pow(2, (-7 / 12) * (1 - c14)) : 1) + 0.006 * Math.sin(this.t * 5.1) + 0.012 * Math.min(this.heldT, 2.5), wait ? 700 + 2400 * c14 : 1900 + 1300 * Math.exp(-this.heldT * 1.2) + 450 * Math.sin(this.heldT * 6.3));
    // cloth and wind follow the air that really passes him
    const air = v * slow, wv = smooth(air, 2.5, A.windSpeed.v); this.windV += (wv - this.windV) * (1 - Math.exp(-dt * (wv > this.windV ? 9 : 5)));
    // a deep drop with the arms wide open: shirt and scarf fill with air and beat slowly like a sail, the wind swells under him
    const bone = this.ctx.services.robot?.bone, fall = !p.grounded && p.vel.y < -4 && bone && bone('hand_L', this.hand1) && bone('hand_R', this.hand2) ? smooth(this.hand1.distanceTo(this.hand2), 1.2, 1.5) * smooth(-p.vel.y, 5, 14) : 0; this.open += (fall - this.open) * (1 - Math.exp(-gd * (fall > this.open ? 6 : 10))); const wide = this.open, swell = wide * (0.8 + 0.2 * Math.sin(this.t * 7.3));
    this.cloth.set(on * (Math.pow(smooth(air, 6, 24), 1.2) * 1.1 + 1.1 * swell), now, (0.72 + 0.04 * Math.min(air, 28)) * (1 - 0.3 * wide), 1800 + 260 * Math.min(air, 45));
    // gusts: the breeze swells and dies away over a few seconds, darker when it is weak
    const T = this.t, gust = clamp(0.5 + 0.34 * Math.sin(T * 0.47 + 1.5 * Math.sin(T * 0.171)) + 0.2 * Math.sin(T * 1.13 + 2.1) + 0.11 * Math.sin(T * 2.71 + Math.sin(T * 0.9)), 0.08, 1.1);
    const w = this.windV, high = smooth(p.renderPos.y, 4, A.windHeight.v), open = this.openness, breeze = (0.05 + 0.75 * high + 0.4 * smooth(p.renderPos.y, 22, 47)) * (0.35 + 0.65 * open) * (0.25 + 1.05 * gust) * (1 - 0.62 * smooth(air, 2, 9)), g1 = Math.max(breeze, w);
    this.wind[0].set(on * (0.75 * breeze + 1.5 * Math.pow(w, 1.3) + 0.7 * swell), now, 0.9 + 0.35 * w, 90 + 240 * w + 60 * high);
    this.wind[1].set(on * (0.62 * breeze + 1.6 * Math.pow(w, 1.6) + 0.6 * swell), now, 0.8 + 0.55 * w, 260 + 900 * g1 * (0.4 + gust) + 4300 * w * w);
    this.wind[2].set(on * 1.7 * Math.pow(w, 2.1), now, 0.85 + 0.45 * w, 1500 + 9500 * w);
    this.wind[3].set(on * (0.4 * breeze * gust * high + 0.75 * Math.pow(smooth(air, 15, 34), 1.4)), now, 0.85 + 0.4 * w, 3500);
    // slides and wall-runs
    const s = this.slideOn && p.state === 'slide' ? SLIDE[p.surface] ?? 0 : -1, sv = clamp(p.speed / 15);
    for (let i = 0; i < this.slides.length; i++) this.slides[i].set(i === s ? on * (0.3 + 0.75 * sv) : 0, now, 0.75 + 0.4 * sv, 1200 + 9000 * sv, i === s ? 0.02 : 0.045);
    const wr = p.state === 'wallrun' && p.wallSide !== 0, ws = p.state === 'wallslide';
    this.wall.set(on * (wr ? 0.35 + 0.55 * sv : ws ? 0.75 : 0), now, ws ? 0.72 : 0.85 + 0.35 * sv, ws ? 2600 : 2200 + 7000 * sv);
    // the top of a big leap: the world holds its breath
    const top = p.state === 'leap' ? smooth(p.renderPos.y - this.leapY, 5, 11) * (1 - smooth(Math.abs(p.vel.y), 2, 11)) * this.leapP : 0; this.hushed += (top - this.hushed) * (1 - Math.exp(-dt * 10)); this.e.hush(1 - A.apexHush.v * this.hushed, now);
  }
  /** 0 = between walls, 1 = open sky all around. Set by the city part from its rays. */
  openness = 0.5;
}
