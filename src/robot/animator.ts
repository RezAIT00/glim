// Turns the simulation state into a living pose, every rendered frame. Owner: animation.
// Pose = target pose of the current move + fading offsets (inertialisation, so nothing ever pops) + springs (weight, lean)
// + feet locked to the ground or wall while they carry weight + hands on edges + a head that looks where it matters.
import { Quaternion, Vector3 } from 'three';
import type { MoveState, Surface } from '../core/types';
import { K } from './keys';
import { bobAt, brief, footAt, gaitAt, newFoot, newGait } from './gait';
import { ARMMAX, B, BALL, HEEL, HIP_Y, HIPW, LEGMAX, LEGMIN, Skeleton } from './skeleton';
import { bump, clamp, damp, DEG, easeInOut, expQ, frac, frameQ, hash, lerp, logQ, mulX, mulY, mulZ, noise, sat, Spring, ss, TAU, wrapPi, basisQ } from './math';
import { AA, AE, AF, AP, ARM, AS, AT, BP, BR, BY, CP, CR, CY, DP, DR, DY, FC, FL, HX, HY, HZ, KO, LEG, mirror, mix, mixRange, N, newPose, NP, NR, NY, type Pose, SP, SQ, SR, SY, TI, TO, TW, WF, WT } from './pose';
import { T } from './tuning';

/** What the animator reads. PlayerState fits; the ghost fills its own. */
export interface Motion {
  renderPos: Vector3; vel: Vector3; speed: number; renderYaw: number; state: MoveState; stateTime: number;
  grounded: boolean; airTime: number; groundNormal: Vector3; surface: Surface;
  wallNormal: Vector3; wallSide: number; ledge: Vector3; ledgeNormal: Vector3; moveT: number; charge: number; flow: number; turnRate: number;
  landing: Vector3 | null; landingTime: number;
}
export interface GroundHit { y: number; n: Vector3; s: Surface }
export interface Env {
  /** Ground below a point. Returns false when there is none within `down`. */
  ground?(x: number, y: number, z: number, down: number, out: GroundHit): boolean;
  /** Distance from a point to a wall along a direction, or -1. */
  wall?(p: Vector3, dir: Vector3, max: number, normal?: Vector3): number;
  footstep?(foot: 0 | 1, pos: Vector3, normal: Vector3, surface: Surface, speed: number, wall: boolean): void;
  handplant?(hand: 0 | 1, pos: Vector3, surface: Surface): void;
  /** Something worth looking at (next beacon), or null. */
  interest?(): Vector3 | null;
  /** The nearest firefly or bird that he can see (`sees`), a live position, or null. */
  curious?(sees: (p: { x: number; y: number; z: number }) => boolean): { x: number; y: number; z: number } | null;
  /** True when standing where the view is worth a look. */
  view?(): boolean;
  /** Nothing to see in the way from a point along a direction (what the camera ignores does not count). */
  open?(p: Vector3, dir: Vector3, max: number): boolean;
}
export type JumpKind = 'tap' | 'leap' | 'wall' | 'air' | 'ledge' | 'fall' | 'bounce' | 'dash' | 'vault';
type Mode = 'stance' | 'loco' | 'skid' | 'air' | 'wallrun' | 'climb' | 'cling' | 'vault' | 'mantle' | 'ledge' | 'slide' | 'roll' | 'dash';

class Leg {
  /** 0 = in the air, 1 = planted (locked), 2 = touching but sliding */ contact: 0 | 1 | 2 = 1;
  ankle = new Vector3(); q = new Quaternion(); toe = 0; pitch = 0; base = new Vector3(); F = new Quaternion();
  off = new Vector3(); offV = new Vector3(); rot = new Vector3(); rotV = new Vector3();
  A = new Vector3(); Q = new Quaternion(); vA = new Vector3(); rate = new Vector3(); toeNow = 0; gr = 0;
  /** target taken from the key pose, not from the ground */ fk = false; locked = false; skip = false; /** how far the limits of a foot in the air apply, 0..1 */ loose = 1; /** a surface close under this foot during a vault */ floor = 0; lockP = new Vector3(); lockF = new Quaternion(); res = 0; told = true; wall = false; surf: Surface = 'concrete';
  /** how far a thing below lifts this foot in a roll or a vault */ lift = 0; step = 0; /** height the ground gave the ankle on top of its target while rolling, and how far in front of it the foot stands */ dy = 0; dz = 0; gy = 0; gOk = true; inX = 0; inZ = 0; gn = new Vector3(0, 1, 0); heel = 0; planted = 0;
  i: 0 | 1; s: -1 | 1;
  constructor(i: 0 | 1, s: -1 | 1) { this.i = i; this.s = s; this.A.set(s * HIPW, 0.09, 0); }
}
const FEET = [BALL, HEEL];
class Hand {
  /** touching right now, and let go for the rest of this move */ touch = false; done = false; over = 0; q = new Quaternion(); d = new Vector3(); live = false;
  /** last grip in the world and seen from the body, and the way still to go after a change of grip */ last = new Vector3(); lastL = new Vector3(); shift = new Vector3();
  on = false; w = 0; p = new Vector3(); n = new Vector3(0, 1, 0); f = new Vector3(0, 0, -1); hook = false; told = false; slide = false; /** touches himself or only gestures: no sound */ quiet = false; /** > 1 = moves there calmly */ ease = 1; /** finger curl on the thing it holds, degrees */ curl = 6;
  i: 0 | 1; s: -1 | 1;
  constructor(i: 0 | 1, s: -1 | 1) { this.i = i; this.s = s; }
}

const FOOT_AT = [0.115, -0.065], k0 = (x: number, z: number) => x !== 0 || z !== 0;
const ARMS_HEAD = new Uint8Array(N); // which numbers may overshoot like servos
for (let i = NP; i <= DR; i++) ARMS_HEAD[i] = 1; for (let i = ARM; i < LEG; i++) ARMS_HEAD[i] = 1;
const tq = new Quaternion(), tq2 = new Quaternion(), tq3 = new Quaternion(), a = new Vector3(), b = new Vector3(), c = new Vector3(), n0 = new Vector3(), e = new Vector3(), UP = new Vector3(0, 1, 0);
const tmp = newPose(), tmp2 = newPose();
const wn = new Vector3(), wt = new Vector3(), wf = new Vector3(), hp = new Vector3(), wF = new Quaternion(), ed = new Vector3();

export class Animator {
  readonly sk = new Skeleton();
  mode: Mode = 'stance';
  yaw = 0; readonly pos = new Vector3(); private cy = 1; private sy = 0;
  /** target, fading offsets, result before springs, final */
  readonly t = newPose(); readonly off = newPose(); readonly offV = newPose(); readonly cur = newPose(); readonly curV = newPose(); readonly fin = newPose(); private tPrev = newPose();
  readonly leg = [new Leg(0, -1), new Leg(1, 1)]; readonly hand = [new Hand(0, -1), new Hand(1, 1)];
  private halfArm = [0.05, 0.05]; private armC = new Float64Array(8);
  private half = 0.05; private pendV = false; private fresh = true; private kick = -1;
  private g = newGait(); private ft = newFoot(); ph = 0; private steps = 0; private vs = 0;
  // local motion
  /** climb per metre travelled: + upstairs, - downstairs */ grade = 0;
  vf = 0; vr = 0; vy = 0; af = 0; ar = 0; dist = 0; private lastVel = new Vector3(); private lastPos = new Vector3(); private dirX = 0; private dirZ = -1;
  private leanP = new Spring(3, 0.8); private leanR = new Spring(3, 0.8); private susp = new Spring(2.6, 0.7); private nod = new Spring(3, 0.5);
  private crouch = new Spring(5, 0.75); private lookY = new Spring(2.4, 0.8); private lookP = new Spring(2.4, 0.8);
  private stepOff = 0; private riseV = 0; private reach = 0; private lift = 0; private hipG = 0;
  // moves
  lead: 0 | 1 = 1; private kind: JumpKind = 'fall'; private airT = 0; private variant = 0; /** counts moves, chooses their variant */ count = 0; private airSeed = 0; private power = 0; private launchSpeed = 0;
  private flipT = -1; private flipDur = 0.7; private flipDir = 1; private twist = 0; private landT = 9; private landImpact = 0; private vaultH = 1; private bonkT = 9; private modeT = 0; private wd = 0.34;
  private coiled = false; private give = 0; private hard = 0; private wallN = new Vector3(1, 0, 0);
  // idle life
  idleT = 0; private act = ''; private actT = 0; private actDur = 0; private actN = 0; private actWait = 0; private gest = ''; private gestT = 0; private gestDur = 1;
  /** 0..1 how much the lids are closed, extra flame, for the face and lights. */
  blink = 0; squint = 0; flameKick = 0; time = 0; private blinkAt = 2; dead = false;
  tick = 0;
  env: Env;
  constructor(env: Env = {}) { this.env = env; }

  // ---------------------------------------------------------------- events from the simulation
  jump(kind: JumpKind, power: number) {
    this.unhitch(); const going = this.flipT >= 0 && this.flipT < this.flipDur * 0.85 && Math.abs(this.fin[FL]) > 0.5, at = this.flipT; // a somersault already under way is finished, not undone
    this.airSeed = this.count++; this.kind = kind; this.power = power; this.airT = 0; this.kick = kind === 'leap' ? 0.03 : T.blendFast; this.launchSpeed = this.vs; this.flipT = -1; this.plunge = 0; this.twist = 0;
    if (this.mode === 'loco') this.lead = this.pushFoot() === 0 ? 1 : 0;
    else if (kind === 'wall') this.lead = this.wallSideNow() > 0 ? 1 : 0;
    else if (hash(this.count) > 0.5) this.lead = this.lead ? 0 : 1;
    const r = hash(this.count * 31 + 7); this.variant = r < 0.34 ? 0 : r < 0.67 ? 1 : 2;
    if (kind === 'leap') { if (this.variant === this.lastLeap) this.variant = (this.variant + 1 + (this.count & 1)) % 3; this.lastLeap = this.variant; } // never the same show twice in a row
    if (kind === 'air') { this.flipT = this.count % 2 && this.meet > 0.6 ? 0 : -1; this.flipDur = 0.46; } // no room for a somersault right at a wall
    if (kind === 'bounce') { this.flipDur = 0.62; }
    if (going) { this.flipT = at; if (kind === 'leap' && this.variant === 2) this.variant = 0; }
  }
  private lastLeap = -1;
  land(impact: number, roll: boolean) {
    this.landT = 0; this.landImpact = impact;
    const v = Math.min(impact, 40) * T.landSquash * (roll ? 0.45 : 1);
    this.susp.v = Math.max(this.susp.v, 0) + v; this.nod.v += Math.min(impact, 30) * 0.32;
    this.hard = roll ? 0 : ss(13, 26, impact); this.shaken = this.hard > 0.55 ? 2.6 : roll ? 0 : this.shaken; // a roll, a late one too, takes the knock out
  }
  bonk(impact: number) { this.bonkT = 0; this.shaken = 1.8; this.nod.v -= Math.min(impact, 15) * 0.5; }
  /** What he does about a lamp he lit on the run: arm up, a touch of the hat, a fist, arms like wings. */ private cheers = 0; private joy = 0;
  gesture(name: string, dur = 1.2) { if (name === 'cheer') this.joy = this.cheers++ % 4; this.gest = name; this.gestT = 0; this.gestDur = dur; }
  /** A lamp he lit has caught fire there: a glance over, and a proud moment if he stands still soon. */
  proud(p: Vector3) { this.glanceP.copy(p); this.glanceT = 0; this.pride = 2.5; }
  private glanceP = new Vector3(); private glanceT = 9; private pride = 0; /** a hard knock that he shakes off when he comes to rest, seconds left */ private shaken = 0; private shakeT = 9;
  /** 0..1, the flame is nearly out: one hand shields it. */ worry = 0; /** lean on the railing in front until told otherwise (the end of the game) */ stay = false;
  private hot = 0; private teeterT = 9; private nerves = 0;
  /** Forget everything that moves (teleport, respawn). */
  reset() { this.pride = this.shaken = this.hot = 0; this.shakeT = this.teeterT = this.glanceT = 9; this.stay = false; this.act = ''; this.fresh = true; this.hitch = 0; this.rest = 0; this.restK.set(1); this.overX.set(0); this.overZ.set(0); }

  private pushFoot(): 0 | 1 { const d = this.g.d / 2; const l = Math.abs(wrapPi((this.ph - d) * TAU)), r = Math.abs(wrapPi((this.ph + 0.5 - d) * TAU)); return l < r ? 0 : 1; }
  private wallSideNow() { return this.toLocalDir(this.wallN, e).x < 0 ? 1 : -1; }

  // ---------------------------------------------------------------- spaces
  toLocal(w: Vector3, o: Vector3) { const x = w.x - this.pos.x, z = w.z - this.pos.z; return o.set(x * this.cy - z * this.sy, w.y - this.pos.y, x * this.sy + z * this.cy); }
  toWorld(l: Vector3, o: Vector3) { const { x, z } = l; return o.set(x * this.cy + z * this.sy + this.pos.x, l.y + this.pos.y, -x * this.sy + z * this.cy + this.pos.z); }
  toLocalDir(w: Vector3, o: Vector3) { const { x, z } = w; return o.set(x * this.cy - z * this.sy, w.y, x * this.sy + z * this.cy); }
  toWorldDir(l: Vector3, o: Vector3) { const { x, z } = l; return o.set(x * this.cy + z * this.sy, l.y, -x * this.sy + z * this.cy); }

  // ---------------------------------------------------------------- main
  update(dt: number, m: Motion) {
    if (dt <= 0) return; if (dt > 0.1) dt = 0.1; this.dtNow = dt;
    this.tick++; this.time += dt; this.airT += dt; this.landT += dt; this.bonkT += dt; this.glanceT += dt; this.pride -= dt; this.shaken -= dt; this.shakeT += dt; this.teeterT += dt;
    if (this.fresh) { this.yaw = m.renderYaw; this.lastPos.copy(m.renderPos); this.lastVel.copy(m.vel); }
    // Facing: a hair of smoothing, more for a full turn-around so the body swings through it.
    let yawT = m.renderYaw;
    if (m.state === 'wallslide') yawT = Math.atan2(m.wallNormal.x, m.wallNormal.z);
    const dy = wrapPi(yawT - this.yaw); this.yaw = wrapPi(this.yaw + dy * (1 - Math.pow(2, -dt / Math.max(T.yawHalf, 0.001) / (1 + 0.6 * ss(1.2, 2.8, Math.abs(dy))))));
    this.cy = Math.cos(this.yaw); this.sy = Math.sin(this.yaw);
    this.pos.copy(m.renderPos);
    if (m.wallNormal.lengthSq() > 0.5) this.wallN.copy(m.wallNormal);
    this.motion(dt, m);
    const ch = m.state === 'charge'; if (ch !== this.coiled) { this.coiled = ch; if (this.kick < 0 && !this.fresh) this.kick = ch ? 0.05 : T.blendMove; } // crouching to charge is a movement too, not a switch
    const mode = this.pick(m), changed = mode !== this.mode;
    if (changed) { this.enter(mode, m); this.modeT = 0; } else this.modeT += dt;
    for (const h of this.hand) h.on = false;
    this.wallAhead(m); this.seeVault(m);
    this.sampleGround(dt, m); this.beside(dt, m);
    this.t.fill(0); for (const l of this.leg) { l.contact = 0; l.toe = 0; l.wall = false; l.fk = false; }
    this.late = damp(this.late, 0, 0.03, dt); this.target(dt, m);
    for (const l of this.leg) if (l.contact === 1) l.pitch -= l.heel; // heel comes up when the ankle cannot bend further
    this.blend(dt, changed);
    this.springs(dt, m);
    if (!m.grounded && (this.mode === 'vault' || this.mode === 'mantle' || (this.mode === 'air' && this.kind === 'vault'))) for (const l of this.leg) if (!l.contact) l.ankle.y += this.stepOff - this.late; // the feet lag with the body, else the legs would fold
    this.legs(dt, m);
    this.look(dt, m);
    this.shakeOff();
    this.finish(dt, m);
    this.fresh = false; this.kick = -1;
  }

  private motion(dt: number, m: Motion) {
    a.copy(m.vel).sub(this.lastVel).divideScalar(dt); this.lastVel.copy(m.vel);
    const l = this.toLocalDir(m.vel, b); this.vf = -l.z; this.vr = l.x; this.vy = m.vel.y;
    const acc = this.toLocalDir(a, c); const k = 0.028;
    this.af = damp(this.af, clamp(-acc.z, -90, 90), k, dt); this.ar = damp(this.ar, clamp(acc.x, -90, 90), k, dt);
    if (this.fresh) { this.af = this.ar = 0; }
    a.copy(this.pos).sub(this.lastPos); this.dist = a.length(); if (this.dist > 3) { this.dist = 0; a.set(0, 0, 0); }
    this.dist = Math.min(this.dist, m.vel.length() * dt * 1.6 + 0.06); // pushed out of something: not a stride
    // A kerb or stair the capsule steps over in one go: let the hips follow a little later.
    if (m.grounded && !this.fresh && this.landT > 0.1 && (this.mode === 'loco' || this.mode === 'stance' || this.mode === 'skid')) {
      const n = m.groundNormal, up = Math.abs(m.vel.y) > 0.01 ? m.vel.y : -(m.vel.x * n.x + m.vel.z * n.z) / Math.max(0.5, n.y), jump = a.y - up * dt; if (Math.abs(jump) > 0.035 && Math.abs(jump) < 0.75) this.stepOff -= jump; // (on a ramp the capsule climbs without any speed upwards)
    }
    // A vault or pull-up lifts the capsule at full speed from its first moment: the weight of the body follows a little later.
    const climb = m.state === 'vault' || m.state === 'mantle' || m.state === 'ledge';
    if (climb && !this.fresh && this.dist > 0) { const inn = this.mode === 'vault' || this.mode === 'mantle' || this.mode === 'ledge' ? this.modeT + dt : 0, late = 1 - ss(0, T.climbLag, inn); if (late > 0) this.stepOff -= clamp(a.y - this.riseV * dt, -0.05, 0.6) * late * (m.state === 'ledge' ? 1 : m.state === 'mantle' ? 0 : 1); }
    else {
      this.riseV = clamp(m.vel.y, -9, 9);
      if (!m.grounded && !this.fresh && this.dist > 0 && (this.mode === 'vault' || this.mode === 'mantle')) { const jump = a.y - m.vel.y * dt; if (jump > 0.05 && jump < 0.6) this.stepOff -= jump; } // set down on top of something at the end of a vault
    }
    this.grade = m.grounded && this.dist > 0.004 ? damp(this.grade, clamp(a.y / this.dist, -0.8, 0.8), 0.07, dt) : damp(this.grade, 0, 0.05, dt);
    this.stepOff = damp(clamp(this.stepOff, m.state === 'ledge' ? -0.45 : climb ? -0.3 : -0.24, 0.4), 0, 0.045, dt);
    this.wasY = this.lastPos.y; this.lastPos.copy(this.pos);
    const sp = Math.hypot(this.vf, this.vr);
    this.vs = this.fresh ? sp : damp(this.vs, sp, 0.03, dt);
    if (sp > 0.4) { const kx = this.vr / sp, kz = -this.vf / sp; this.dirX = damp(this.dirX, kx, 0.02, dt); this.dirZ = damp(this.dirZ, kz, 0.02, dt); const q = Math.hypot(this.dirX, this.dirZ) || 1; this.dirX /= q; this.dirZ /= q; } else { this.dirX = damp(this.dirX, 0, 0.05, dt); this.dirZ = damp(this.dirZ, -1, 0.05, dt); }
  }

  /** Distance to a wall straight ahead while on the ground (9 = none), so hands and feet stop at it. */
  front = 9; private frontN = new Vector3(0, 0, 1);
  private wallAhead(m: Motion) {
    this.front = 9; if (!this.env.wall || !m.grounded || (this.vs < 1.5 && this.bonkT > 0.7) || !(this.mode === 'loco' || this.mode === 'stance' || this.mode === 'skid' || this.mode === 'roll')) return;
    a.copy(this.pos); a.y += this.mode === 'roll' ? 0.35 : 0.95; b.set(-this.sy, 0, -this.cy); const d = this.env.wall(a, b, 1.1, c); if (d <= 0 || Math.abs(c.y) > 0.4) return;
    c.y = 0; c.normalize(); this.toLocalDir(c, this.frontN); if (this.frontN.z > 0.3) this.front = d;
  }
  /** Something low ahead that the next step will vault (that starts by itself): kind and leading hand are chosen now, and the hand is on its way before he is there. */
  private soon = { on: false, t: 9, y: 0, p: new Vector3(), n: new Vector3(), v: 0, lead: 0 as 0 | 1, at: -9 };
  private seeVault(m: Motion) {
    const S = this.soon, was = S.on; S.on = false; const v = Math.hypot(m.vel.x, m.vel.z); if (this.mode !== 'loco' || !m.grounded || this.low || v < 5 || m.state === 'charge' || !this.env.wall || !this.env.ground) return;
    const dx = m.vel.x / v, dz = m.vel.z / v, near = 0.47 + v * 0.095; a.copy(this.pos); a.y += 0.5; b.set(dx, 0, dz); const d = this.env.wall(a, b, near + v * T.seeAhead, c); if (d <= 0 || Math.abs(c.y) > 0.4 || -(dx * c.x + dz * c.z) < 0.55) return;
    e.copy(a); e.y = this.pos.y + 0.07; const low = this.env.wall(e, b, d); if (low > 0 && low < d - 0.18) return; // stairs are run up
    if (!this.env.ground(a.x + dx * (d + 0.12), this.pos.y + 1.65, a.z + dz * (d + 0.12), 1.2, this.gh)) return; const h = this.gh.y - this.pos.y; if (h < 0.47 || h > 1.6) return;
    S.on = true; S.at = this.tick; S.t = Math.max(0, (d - near) / v); S.p.copy(a).addScaledVector(b, d); S.p.y = this.gh.y; S.n.set(c.x, 0, c.z).normalize();
    if (!was) { this.onFoot = true; S.v = this.vaultKind(h); const ph = this.ph; this.ph = frac(ph + (v * S.t) / this.g.S); S.lead = this.pushFoot() === 0 ? 1 : 0; this.ph = ph; }
  }
  /** 0 one hand, 1 both hands, 2 hurdle */
  private vaultKind(h: number) { this.count++; const r = hash(this.count * 13 + 5); return h < 0.9 && !this.onFoot ? 2 : h < 0.8 ? (r < 0.75 ? 2 : 0) : r < 0.55 ? 0 : 1; }
  private onFoot = true;
  private reachOut() {
    const S = this.soon, t = this.t; if (!S.on) return; const w = ss(T.seeAhead, 0, S.t); t[HY] -= 0.035 * w; t[BP] += 5 * DEG * w; if (S.v === 2 || S.t > T.reachEarly) return;
    const f = wf.copy(S.n).negate(); for (const h of this.hand) if (S.v === 1 || h.i === S.lead) { const x = h.s * (S.v === 1 ? 0.21 : 0.26), inn = S.v === 1 ? 0.12 : 0.14; hp.copy(S.p); hp.x += S.n.z * x + f.x * inn; hp.z += -S.n.x * x + f.z * inn; this.setHand(h, hp, UP, f); }
  }
  /** 0..1: nothing beside the feet, a wall top or a beam. Arms go out, feet come onto one line. */
  narrow = 0;
  private beside(dt: number, m: Motion) {
    let on = 0; if (m.grounded && this.env.ground && (this.mode === 'loco' || this.mode === 'stance')) { on = 1; for (const s of [-0.35, 0.35]) if (this.env.ground(this.pos.x + this.cy * s, this.pos.y + 0.3, this.pos.z - this.sy * s, 1.3, this.gh)) on = 0; }
    this.narrow = this.fresh ? on : damp(this.narrow, on, on ? 0.1 : 0.16, dt);
  }
  private balance() {
    const t = this.t, w = this.narrow; if (w < 0.01) return; const s = Math.sin(this.time * 2.6) + 0.5 * Math.sin(this.time * 4.3 + 1); t[SR] += s * 2.2 * DEG * w; t[BR] -= s * 1.2 * DEG * w;
    for (const i of [0, 1]) { const o = ARM + i * 10; t[o + AA] = lerp(t[o + AA], (66 + (i ? -1 : 1) * s * 7) * DEG, w * 0.85); t[o + AP] = lerp(t[o + AP], 4 * DEG, w * 0.6); t[o + AE] = lerp(t[o + AE], 26 * DEG, w * 0.8); t[o + AT] = lerp(t[o + AT], 0, w * 0.7); t[o + FC] = lerp(t[o + FC], 16 * DEG, w); }
  }
  /** Keeps a point (with some room) on this side of the wall ahead. */
  private before(p: Vector3, room: number) {
    const n = this.frontN, s = p.x * n.x + (p.z + this.front) * n.z - room; if (s < 0) { p.x -= n.x * s; p.z -= n.z * s; }
  }

  /** Under something low, too slow for a slide: a crouched scurry (`loco` with `duck`). */
  private low = false; private fold = 9; private duck = new Spring(6, 0.9);
  private pick(m: Motion): Mode {
    if (m.state !== 'slide') this.low = false;
    const sp = m.speed, was = this.mode;
    switch (m.state) {
      case 'wallrun': return m.wallSide === 0 ? 'climb' : 'wallrun';
      case 'wallslide': return 'cling';
      case 'vault': return 'vault'; case 'mantle': return 'mantle'; case 'ledge': return 'ledge'; case 'slide': this.low = this.low ? sp < 7 : sp < 5.2 && (was !== 'slide' || this.modeT > 0.14); return this.low ? 'loco' : 'slide'; case 'roll': return 'roll'; case 'dash': return 'dash';
      case 'air': case 'leap': return 'air';
      default: break;
    }
    if (!m.grounded) return 'air';
    // braking hard, or thrown around against the direction of travel
    const brake = -(this.af * this.vf + this.ar * this.vr) / Math.max(sp, 0.5);
    const back = this.vf < -0.35 * sp; // once in or out of it, stay a moment: no flicker between the two
    if (was === 'skid' ? sp > 0.9 && (brake > 3 || back || this.modeT < 0.08) && this.modeT < 0.7 : (was !== 'loco' || this.modeT > 0.15) && ((was === 'loco' && sp > 2.6 && brake > T.skidDecel) || (sp > 3 && back))) return 'skid';
    return sp > (was === 'loco' ? 0.35 : 0.6) ? 'loco' : 'stance';
  }

  private enter(mode: Mode, m: Motion) {
    this.unhitch();
    const was = this.mode; this.mode = mode; if (was === 'roll') for (const l of this.leg) { l.A.y += l.dy; l.A.z += l.dz; l.dy = l.dz = 0; }
    let h: number = T.blendMove;
    if (mode === 'air') {
      h = T.blendFast;
      if (this.kick < 0) { // left the ground without a jump
        this.kind = was === 'dash' ? 'dash' : was === 'vault' ? 'vault' : was === 'mantle' ? 'vault' : 'fall'; this.airT = 0; this.flipT = -1; this.plunge = 0; this.count++; this.variant = this.count % 3; this.power = 0; h = T.blendMove; this.launchSpeed = this.vs;
        if (was === 'loco') this.lead = this.pushFoot() === 0 ? 1 : 0;
      }
    } else if (mode === 'loco') {
      if (was === 'air' || was === 'roll' || was === 'vault' || was === 'dash') this.ph = this.lead ? 0.52 : 0.02;
      else if (was === 'mantle') { gaitAt(this.g, Math.max(this.vs, 3)); this.ph = frac(this.g.d * 0.6 + (this.lead ? 0.5 : 0)); }
      else if (was === 'slide') { this.ph = this.lead ? 0.52 : 0.02; if (this.low) { this.duck.x = 1; this.duck.v = 0; this.fold = 0; } } // up over the outstretched leg, the folded one swings through
      else if (was === 'wallrun' || was === 'skid') { /* keep the rhythm */ } else { gaitAt(this.g, Math.max(this.vs, 3)); this.ph = this.count & 1 ? this.g.d * 0.45 : this.g.d * 0.45 + 0.5; this.count++; }
      if (was === 'stance') h = 0.045;
    } else if (mode === 'stance') h = was === 'air' ? T.blendMove : T.blendSlow * 0.8;
    else if (mode === 'skid') { this.lead = this.pushFoot() === 0 ? 1 : 0; h = 0.045; }
    else if (mode === 'wallrun' || mode === 'climb') { if (was !== 'loco') this.ph = m.wallSide > 0 ? 0.02 : 0.52; h = 0.045; this.wd = 0.36; }
    else if (mode === 'vault') {
      this.vaultH = clamp(m.ledge.y - m.renderPos.y, 0.2, 2); this.onFoot = was === 'loco'; const S = this.soon, seen = was === 'loco' && this.tick - S.at < 4 && Math.abs(S.p.y - m.ledge.y) < 0.12; this.variant = seen ? S.v : this.vaultKind(this.vaultH);
      if (seen) this.lead = S.lead; else if (was === 'loco') this.lead = this.pushFoot() === 0 ? 1 : 0; else if (hash(this.count) > 0.5) this.lead = this.lead ? 0 : 1; h = 0.032;
    } else if (mode === 'mantle') { h = 0.035; this.vaultH = m.ledge.y - m.renderPos.y; }
    else if (mode === 'slide') { this.count++; this.lead = hash(this.count) > 0.5 ? 1 : 0; h = 0.05; }
    else if (mode === 'roll') { this.count++; h = 0.035; }
    else if (mode === 'dash') { h = 0.022; this.count++; this.lead = this.count & 1 ? 1 : 0; }
    else if (mode === 'cling' || mode === 'ledge') h = 0.045;
    this.half = this.kick > 0 ? this.kick : h; if (mode === 'air') this.half = Math.max(this.half, was === 'roll' ? 0.05 : was === 'vault' ? 0.038 : 0); // out of a ball or a crouch: the body needs a moment to unfold
    if (mode !== 'stance') { this.act = ''; this.idleT = 0; }
    for (const h of this.hand) { h.done = false; h.touch = false; }
  }

  // ---------------------------------------------------------------- ground
  private gh: GroundHit = { y: 0, n: new Vector3(0, 1, 0), s: 'concrete' };
  private plN = new Vector3(0, 1, 0); private plL = new Vector3(0, 1, 0);
  /** Height of the ground under a point of character space, for this foot. */
  private under(l: Leg, x: number, z: number) { return l.gr - (this.plL.x * x + this.plL.z * z) / this.plL.y; }
  private sampleGround(dt: number, m: Motion) {
    // the plane he stands on carries both feet exactly; only what differs from it (kerbs, stairs, edges) is followed softly
    const pn = m.grounded && m.groundNormal.y > 0.5 ? m.groundNormal : UP, plane = (n: Vector3, x: number, z: number) => -(n.x * (x - this.pos.x) + n.z * (z - this.pos.z)) / n.y, turned = this.plN.distanceToSquared(pn) > 1e-6;
    for (const l of this.leg) {
      let y = 0, gx = 0, gz = 0; const foot = this.toWorld(l.A, hp), px = foot.x, pz = foot.z; if (turned) l.gr += plane(this.plN, px, pz) - plane(pn, px, pz); y = plane(pn, px, pz); gx = px; gz = pz; l.surf = m.surface; this.gh.n.copy(m.grounded ? m.groundNormal : UP); l.gOk = false;
      const over = this.mode === 'vault' && m.moveT > 0.5; if ((m.grounded || over) && this.env.ground) {
        // look where the foot is, a little ahead of it, never further out than there is something to stand on
        const w = this.toWorld(l.A, a), lead = l.locked || over ? 0 : 0.017, vx = (m.vel.x + l.vA.x * this.cy + l.vA.z * this.sy) * lead, vz = (m.vel.z - l.vA.x * this.sy + l.vA.z * this.cy) * lead /* the foot itself flies faster than the body and stands still when it lands */, fx = -this.sy, fz = -this.cy; let ix = 0, iz = 0;
        for (let k = 0; k < (over ? 1 : 4) && !l.gOk; k++) {
          const f = 1 - k * 0.33, cx = this.pos.x + (w.x - this.pos.x) * f + vx, cz = this.pos.z + (w.z - this.pos.z) * f + vz;
          for (const s of FOOT_AT) { // ball and heel: the higher one carries the foot (stair noses, kerbs)
            const x = cx + fx * s, z = cz + fz * s; if (!this.env.ground(x, this.pos.y + 0.62, z, 1.25, this.gh)) continue;
            const g = this.gh, yc = g.y - this.pos.y + (g.n.x * (x - cx) + g.n.z * (z - cz)) / g.n.y;
            if (!l.gOk || yc > y + 0.004) { y = yc; n0.copy(g.n); l.surf = g.s; } l.gOk = true; gx = cx; gz = cz;
          }
          if (l.gOk && k) { ix = cx - w.x - vx; iz = cz - w.z - vz; }
        }
        if (l.gOk) this.gh.n.copy(n0); else { gx = px; gz = pz; y = plane(pn, px, pz); this.gh.n.copy(pn); }
        // nothing under the foot: bring it in over the edge
        if (!l.locked || ix || iz) { l.inX = damp(l.inX, l.inX * (k0(ix, iz) ? 1 : 0) + ix, 0.04, dt); l.inZ = damp(l.inZ, l.inZ * (k0(ix, iz) ? 1 : 0) + iz, 0.04, dt); }
      } else l.inX = l.inZ = 0;
      if (!l.locked && !l.contact && this.mode === 'loco' && this.grade > -0.12 && y < -0.2) y = -0.2; // a swinging foot does not reach down into a hole next to the way
      const rest = y - plane(pn, gx, gz); l.gr = this.fresh ? rest : damp(l.gr, rest, l.locked ? 0.03 : 0.012, dt); l.gy = l.gr + plane(pn, px, pz); l.gn.lerp(this.gh.n, 1 - Math.pow(2, -dt / 0.03)).normalize();
    }
    this.plN.copy(pn); this.toLocalDir(pn, this.plL);
    const low = m.grounded ? clamp(Math.min(this.leg[0].gr, this.leg[1].gr), -0.34, 0.05) : 0;
    this.hipG = this.fresh ? low : damp(this.hipG, low, 0.06, dt);
  }

  // ---------------------------------------------------------------- targets
  private target(dt: number, m: Motion) {
    const t = this.t;
    switch (this.mode) {
      case 'stance': this.stance(dt, m); break;
      case 'loco': this.loco(dt, m); this.reachOut(); break;
      case 'skid': this.skid(dt, m); break;
      case 'air': this.air(dt, m); break;
      case 'dash': {
        t.set(K.dash0); mix(t, K.dash, ss(0.02, 0.09, m.stateTime)); if (!this.lead) mirror(t); this.fk(); break;
      }
      case 'wallrun': this.wallrun(m); break;
      case 'climb': this.climb(m); break;
      case 'cling': this.cling(m); break;
      case 'vault': this.vault(dt, m); break;
      case 'mantle': this.mantle(m); break;
      case 'ledge': this.hang(m); break;
      case 'slide': this.slide(m); break;
      case 'roll': this.roll(m); break;
    }
    if (m.state === 'stumble' && !(this.mode === 'stance' && this.hard > 0.5)) this.stumble(m); // standing still he goes down on one hand instead
    if (this.narrow > 0.01 && (this.mode === 'loco' || (this.mode === 'stance' && m.state !== 'charge'))) this.balance();
    this.balanceAtEdge(dt, m); this.shield(dt, m);
    if (this.gest) this.gestures(dt);
    if (this.bonkT < 0.5) { const w = (1 - ss(0.12, 0.5, this.bonkT)); mixRange(t, K.bonk, w * 0.8, 0, LEG);
      if (this.front < 0.85 && this.bonkT < 0.3) for (const h of this.hand) { // both palms on the wall
        hp.set(h.s * 0.25, 1.24 - 0.12 * ss(0, 0.3, this.bonkT) + (h.i === this.lead ? 0.07 : 0), 0); hp.addScaledVector(this.frontN, -(hp.x * this.frontN.x + this.front * this.frontN.z)); b.set(h.s * 0.22, 0.97, 0).normalize();
        this.setHand(h, this.toWorld(hp, a), this.toWorldDir(this.frontN, wt), this.toWorldDir(b, b), false, true);
      } }
  }

  /** Legs straight from the numbers in the pose. */
  private fk(contact: 0 | 2 = 0) {
    this.sk.body(this.t);
    for (const l of this.leg) { this.sk.legFK(l.i, this.t, l.ankle, l.q); l.toe = this.t[LEG + l.i * 6 + TO]; l.contact = 0; l.fk = true; }
  }
  /** One leg planted on a plane: flat position `base`, surface frame F, pitch about ball or heel. */
  private plant(l: Leg) {
    const p = l.pitch < 0 ? BALL : HEEL;
    l.q.copy(l.F); mulX(l.q, l.pitch); a.set(0, 0, p.z).applyQuaternion(l.F); b.copy(p).applyQuaternion(l.q);
    l.ankle.copy(l.base).add(a).sub(b); l.toe = clamp(-l.pitch, 0, 45 * DEG);
  }
  private groundFrame(l: Leg, yawOut: number) { a.set(l.s * Math.sin(yawOut), 0, -Math.cos(yawOut)); this.toLocalDir(l.gn, n0); return frameQ(l.F, n0, a); }

  /** Shift of a foot that would hang over an edge. */
  private inward(l: Leg) { l.base.x += l.inX * this.cy - l.inZ * this.sy; l.base.z += l.inX * this.sy + l.inZ * this.cy; }

  /** Weight on the right (+) or left (-) leg while waiting. */ private rest = 0;
  private stance(dt: number, m: Motion) {
    const t = this.t, ch = m.state === 'charge' ? m.charge : 0, coil = m.state === 'charge' ? 1 : 0;
    t.set(K.idle);
    const br = Math.sin(this.time * 1.7), sway = noise(this.time * 0.33, 1), sway2 = noise(this.time * 0.27, 2);
    if (!coil) {
      this.idleT += dt;
      t[HY] += br * 0.004 - 0.003; t[CP] += br * 0.9 * DEG; t[HX] += sway * 0.022; t[BR] += -sway * 1.6 * DEG; t[SR] += sway * 2.2 * DEG; t[BY] += sway2 * 3 * DEG; t[SY] += -sway2 * 2 * DEG;
      for (const i of [0, 1]) { const o = ARM + i * 10; t[o + AS] += br * 1.2 * DEG; t[o + AP] += noise(this.time * 0.4, 5 + i) * 3 * DEG; t[o + AE] += noise(this.time * 0.37, 8 + i) * 4 * DEG; t[o + FC] += noise(this.time * 0.6, 11 + i) * 12 * DEG; }
      // just landed or just stopped: stay springy for a moment
      if (this.fresh) this.idleT = 1; // put somewhere: he already stands at ease
      mix(t, K.ready, (1 - ss(0.15, 0.9, this.idleT)) * 0.75);
      // weight on one leg, now and then on the other
      const side = hash(Math.floor(this.time / T.idleShift) * 7 + 3) > 0.5 ? 1 : -1, on = ss(0.35, 0.9, this.idleT) * (this.dead ? 0 : 1);
      this.rest = this.fresh ? side * on : damp(this.rest, side * on, 0.22, dt); const r = this.rest * this.restK.step(this.act === 'stretch' || this.act === 'tap' ? 0.55 : this.act === 'hips' || this.act === 'proud' ? 0.8 : 1, dt, T.shiftFreq);
      t[HX] += r * 0.06; t[HY] -= Math.abs(r) * 0.02; t[BR] += r * 4.2 * DEG; t[SR] -= r * 6 * DEG; t[CR] -= r * 2.6 * DEG; t[DR] += r * 3 * DEG; t[BY] += r * 5 * DEG; t[SY] -= r * 3 * DEG;
      for (const i of [0, 1]) { const o = ARM + i * 10, k = (i ? 1 : -1) * r; t[o + AA] += (k > 0 ? -2.5 : 1) * k * DEG; t[o + AP] -= k * 5 * DEG; t[o + AE] -= k * 7 * DEG; t[o + AS] += k * 2 * DEG; } // the arm over the standing leg hangs straight down just clear of the hip, the other one rests against it, a little bent
      this.acts(dt);
      if (this.dead) mix(t, K.slump, ss(0, 0.8, this.idleT));
    } else {
      this.idleT = 0; this.rest = 0; t.set(K.coil0);
      const cc = easeCoil(ch); mix(t, K.coil1, cc);
      const full = ss(0.9, 1, ch), tr = full * T.tremble, w = this.time * T.trembleHz * TAU;
      t[HY] += Math.sin(w) * 0.0045 * tr - 0.02 * full; t[HX] += Math.sin(w * 0.83 + 1) * 0.003 * tr; t[SP] += Math.sin(w * 1.1) * 0.7 * DEG * tr;
      for (const i of [0, 1]) { const o = ARM + i * 10; t[o + AP] += Math.sin(w + i * 2) * 1.5 * DEG * tr; t[o + AA] += Math.sin(w * 0.9 + i) * 1.1 * DEG * tr; }
    }
    const big = ss(24, 32, this.landImpact), heavy = this.hard * (1 - ss(0.2 + 0.12 * big, 0.6 + 0.3 * big, this.landT));
    if (heavy > 0.01) {
      tmp.set(K.hard); if (!this.lead) mirror(tmp); mix(t, tmp, heavy);
      if (heavy > 0.35 && big > 0.15) { // one hand to the ground
        const i = this.lead, h = this.hand[i]; a.set((i ? 1 : -1) * 0.17, this.leg[i].gy, -0.36); this.setHand(h, this.toWorld(a, b), UP, this.toWorldDir(c.set((i ? 1 : -1) * 0.3, 0, -0.95).normalize(), c));
      }
    }
    const wide = 0.115 + 0.05 * coil * (0.6 + 0.4 * ch) + 0.07 * heavy, stag = this.lead ? 1 : -1, sg = 0.03 + 0.05 * coil + 0.12 * heavy, out = (8 + 8 * coil + 8 * heavy) * DEG;
    let busy = this.leg[0].step > 0 || this.leg[1].step > 0; const lean = this.act === 'rail' ? this.actW() : 0;
    for (const l of this.leg) {
      const o = l.i ? 1 : -1; const fr = coil ? 0 : Math.max(0, -this.rest * l.s); l.base.set(l.s * (wide + 0.055 * fr - 0.115 * fr * lean), l.gy, lerp(-o * stag * sg + 0.01, lerp(-0.12, 0.17, lean), fr)); this.inward(l); this.groundFrame(l, out + fr * 17 * DEG); // the free foot rests a little ahead, or on its toe behind while he leans on something
      l.pitch = -50 * DEG * fr * lean; l.contact = 1;
      if (heavy > 0.01 && l.i !== this.lead) { l.pitch = -44 * DEG * heavy; l.base.z += 0.10 * heavy; } // the rear foot lands on its ball and stays there
      if (coil) l.pitch -= 10 * DEG * ch * (l.i === this.lead ? 0.4 : 1);
      if (this.act === 'tap' && l.i === this.lead && this.actT > 0.5) { const w = Math.sin((this.actT - 0.5) * TAU * 1.9); l.pitch = Math.max(0, w) * 15 * DEG * sat(this.actDur - this.actT); }
      if (this.act === 'stretch') l.pitch -= 24 * DEG * this.actW(); if (this.act === 'proud') l.pitch -= 13 * DEG * (bump((this.actT - 0.5) / 0.36) + bump((this.actT - 0.92) / 0.36));
      // take a small step when the foot stands wrong
      if (l.step > 0) {
        l.step += dt / 0.2; if (l.step >= 1) { l.step = 0; busy = false; } else { l.contact = 0; const s = l.step; l.pitch -= 16 * DEG * Math.sin(Math.PI * s); this.plant(l); l.ankle.y += Math.sin(Math.PI * s) * 0.06; }
      } else if (l.locked && !busy && this.landT > 0.12) {
        this.toLocal(l.lockP, a); const err = Math.hypot(a.x - l.base.x, a.z - l.base.z);
        b.set(0, 0, -1).applyQuaternion(l.lockF); this.toLocalDir(b, c); const want = -l.s * (out + fr * 17 * DEG), have = Math.atan2(-c.x, -c.z);
        if (err > (heavy > 0.2 ? 0.4 : fr > 0.9 ? 0.04 : 0.11) || Math.abs(wrapPi(have - want)) > (heavy > 0.2 ? 75 : 32) * DEG) { l.step = 1e-3; busy = true; this.half = 0.045; }
      }
    }
    if (this.act === 'tap' || this.act === 'hips') t[HX] += (this.lead ? -1 : 1) * 0.045 * this.actW();
    // before a foot lifts, the weight goes over the other one
    const up = this.leg[0].step > 0 ? 0 : this.leg[1].step > 0 ? 1 : -1; a.set(0, 0, 0); if (up >= 0 && this.leg[1 - up].locked) this.toLocal(this.leg[1 - up].lockP, a);
    else if (up < 0 && this.leg[0].locked && this.leg[1].locked) { this.toLocal(this.leg[0].lockP, a); this.toLocal(this.leg[1].lockP, b); a.add(b).multiplyScalar(0.5); a.x *= 1.4; a.z = a.z * 1.2 - 0.02; } // standing: over the middle of both
    const ox = this.overX.step(clamp(a.x * 0.45, -0.07, 0.07), dt, T.shiftFreq), oz = this.overZ.step(clamp(a.z * 0.6, -0.2, 0.12), dt, T.shiftFreq); t[HX] += ox; t[HZ] += oz; t[BP] -= oz * 0.5;
  }
  private restK = new Spring(3, 0.95); private overX = new Spring(3, 0.95); private overZ = new Spring(3, 0.95);

  // ---- little things to do while waiting
  private actW() { return ss(0, 0.45, this.actT) * (1 - ss(this.actDur - 0.45, this.actDur, this.actT)); }
  private actYaw = 0; private actPitch = 0;
  private acts(dt: number) {
    const t = this.t; this.actYaw = this.actPitch = 0;
    if (!this.act) {
      const start = (n: string, dur: number) => { this.act = n; this.actT = 0; this.actDur = dur; this.lead = hash(++this.actN * 17) > 0.5 ? 1 : 0; };
      if (this.stay && this.idleT > 0.2 && !this.gest && this.findRail()) start('rail', 1e9);
      else if (this.pride > 0 && this.idleT > 0.2 && !this.gest && !this.stay) { this.pride = 0; start('proud', 3); }
      else if (this.shaken > 0 && this.idleT > 0.3 && this.landT > 0.85 && this.bonkT > 0.55) { this.shaken = 0; this.shakeT = 0; }
      const view = !!this.env.view?.();
      if (!this.act) {
        this.actWait -= dt; if (this.idleT < (view ? 1.3 : T.idleAct) || this.actWait > 0 || this.shakeT < 1) return;
        const rail = this.findRail(), list = rail ? (view ? ['rail', 'flame', 'shade'] : ['rail', 'lamp', 'look', 'flame']) : view ? ['shade', 'view', 'hips', 'flame', 'view'] : ['lamp', 'look', 'flame', 'tap', 'look', 'stretch', 'hips'];
        let n = list[this.actN % list.length]; if (n === 'lamp') { const p = this.env.interest?.(); if (!p || Math.abs(this.aim(p)) > 1.9) n = 'look'; }
        start(n, ({ look: 3.4, flame: 3.2, tap: 3.6, stretch: 2.6, hips: 3.4, shade: 4.2, view: 4.6, lamp: 3.1, rail: 11 } as Record<string, number>)[n]);
        if (n === 'lamp') this.lead = this.aim(this.env.interest!()!) < 0 ? 1 : 0; // points with the arm on that side
      }
    }
    this.actT += dt; const w = this.actW(), s = this.actT, d = this.lead ? 1 : -1;
    const use = (k: Pose) => { tmp.set(k); if (!this.lead) mirror(tmp); mixRange(t, tmp, w, 0, LEG); };
    if (this.act === 'look') {
      const y = 58 * DEG * d * (ss(0.1, 0.5, s) - 2 * ss(1.45, 1.95, s) * 0.92 + 0.84 * ss(2.8, 3.2, s)); this.actYaw = y; this.actPitch = 8 * DEG * Math.sin(s * 2.1);
      t[SY] += y * 0.22; t[CY] += y * 0.2; t[BY] += y * 0.1;
    } else if (this.act === 'flame') {
      use(K.lookFlame); const tap = Math.max(0, Math.sin((s - 1.0) * TAU * 2.6)) * ss(0.95, 1.05, s) * (1 - ss(1.75, 1.8, s)); // two taps on the glass
      const o = ARM + (this.lead ? 10 : 0); t[o + AE] += tap * 13 * DEG; t[o + WF] += tap * 16 * DEG;
      if (s > 1.05 && s < 1.9) this.flameKick = Math.max(this.flameKick, 0.5 * tap); this.actPitch = -46 * DEG * w; this.squint = Math.max(this.squint, 0.5 * w * ss(1.9, 2.2, s));
    } else if (this.act === 'tap' || this.act === 'hips') { use(K.hips); this.actYaw = -d * 20 * DEG * Math.sin(s * 0.9) * w; this.actPitch = (this.act === 'tap' ? 10 : 4) * DEG * w; }
    else if (this.act === 'stretch') { use(K.stretch); t[SR] += Math.sin(s * 2.4) * 7 * DEG * w; this.actPitch = 26 * DEG * w; this.squint = Math.max(this.squint, w); }
    else if (this.act === 'shade') { use(K.shade); this.actYaw = Math.sin((s - 0.5) * 0.85) * 34 * DEG * w; this.actPitch = 5 * DEG; t[SY] += this.actYaw * 0.3; }
    else if (this.act === 'view') { t[CP] += -5 * DEG * w * (0.6 + 0.4 * Math.sin(s * 1.6)); t[ARM + AS] += 4 * DEG * w; t[ARM + 10 + AS] += 4 * DEG * w; this.actYaw = noise(s * 0.45, 77) * 40 * DEG * w; this.actPitch = 9 * DEG * w; }
    else if (this.act === 'lamp') { // over there: a look, then the whole arm, twice
      const p = this.env.interest?.(); if (p) { const y = this.aim(p), up = this.aimUp, g = ss(0.45, 0.85, s) * (1 - ss(2.3, 2.75, s)), o = ARM + (this.lead ? 10 : 0), turn = clamp(y, -1.4, 1.4), jab = bump((s - 0.95) / 0.3) + bump((s - 1.45) / 0.3);
        this.actYaw = clamp(y, -1.25, 1.25) * w; this.actPitch = clamp(up, -0.4, 0.75) * w; t[SY] += turn * 0.2 * w; t[CY] += turn * 0.2 * w; t[BY] += turn * 0.12 * w; const reach = clamp(Math.abs(y) - Math.abs(turn) * 0.5, 0, 1.75);
        t[o + AP] = lerp(t[o + AP], Math.PI / 2 + clamp(up, -0.4, 0.8), g); t[o + AA] = lerp(t[o + AA], reach, g); t[o + AE] = lerp(t[o + AE], (9 + 26 * jab) * DEG, g); t[o + AT] = lerp(t[o + AT], 48 * DEG, g); t[o + WT] = lerp(t[o + WT], 24 * DEG, g); t[o + WF] = lerp(t[o + WF], 0, g); t[o + FC] = lerp(t[o + FC], 5 * DEG, g); t[o + AS] = lerp(t[o + AS], 9 * DEG, g); t[BP] += 3 * DEG * g; }
    } else if (this.act === 'proud') { // that one was mine
      use(K.proud); this.squint = Math.max(this.squint, 0.9 * w); const on = ss(1.7, 2.1, s), nod = bump((s - 1.35) / 0.34); this.aim(this.glanceP); let y = clamp(this.aim(this.glanceP), -1.25, 1.25), up = clamp(this.aimUp, -0.3, 0.75); const p = this.env.interest?.(); if (p) { const y2 = clamp(this.aim(p), -1.25, 1.25); y = lerp(y, y2, on); up = lerp(up, clamp(this.aimUp, -0.3, 0.6), on); }
      this.actYaw = y * w; this.actPitch = (up - 0.3 * nod) * w; t[SY] += y * 0.18 * w; t[CY] += y * 0.16 * w; if (s < 1.2) this.flameKick = Math.max(this.flameKick, 0.35 * bump(s / 1.2));
    } else if (this.act === 'rail') this.leanOn(w, s);
    if (this.actT >= this.actDur) { this.act = ''; this.actWait = T.idleGap * (0.6 + 0.8 * hash(this.actN * 5)); }
  }

  /** Direction to a point seen from his head: returns the turn (+ = left), leaves the height angle in aimUp. */
  private aim(p: Vector3) { this.toLocal(p, a); a.y -= 1.5; this.aimUp = Math.atan2(a.y, Math.max(0.3, Math.hypot(a.x, a.z))); return Math.atan2(-a.x, -a.z); }
  private aimUp = 0;

  private railP = new Vector3(); private railN = new Vector3(); private railD = 0; private railThin = false;
  /** A railing or parapet to lean on right in front, with a view behind it. */
  private findRail() {
    const { env, gh } = this; if (!env.wall || !env.ground) return false;
    // the face at knee, hip or hand height (a railing may be a few bars), then the top of it, over the face or just behind
    b.set(-this.sy, 0, -this.cy); let top = 0, d = 0;
    for (const y of [0.62, 0.95, 1.03]) { a.copy(this.pos); a.y += y; d = env.wall(a, b, 1.05, c); if (d < 0.2 || Math.abs(c.y) > 0.3) continue; c.y = 0; c.normalize(); if (-(b.x * c.x + b.z * c.z) < 0.82) return false;
      for (const k of [-0.1, -0.03, 0.02]) { this.railP.copy(a).addScaledVector(b, d).addScaledVector(c, k); if (env.ground(this.railP.x, this.pos.y + 1.5, this.railP.z, 0.75, gh)) { top = gh.y - this.pos.y; break; } } if (top) break; }
    const h = top; if (h < 0.78 || h > 1.32) return false; this.railN.copy(c); this.railD = d; this.railP.y = this.pos.y + h;
    this.railThin = !env.ground(this.railP.x - c.x * 0.2, this.pos.y + 1.5, this.railP.z - c.z * 0.2, 1.5 - h + 0.12, gh);
    a.y = this.pos.y + 1.55; return !env.open || env.open(a, b, 4);
  }
  /** Both hands on the railing, weight on them, one foot on its toe behind, eyes on the far shore. */
  private leanOn(w: number, s: number) {
    const t = this.t, sigh = bump((s - 0.9) / 1.7), sway = noise(s * 0.3, 61); tmp.set(K.rail); if (!this.lead) mirror(tmp); mix(t, tmp, w * 0.9); t[HX] += this.rest * 0.04 * w; t[BR] += this.rest * 3 * DEG * w;
    t[HZ] -= clamp(this.railD - 0.5, -0.1, 0.24) * w; t[CP] -= (7 * sigh - 1.5 * sway) * DEG * w; t[SP] -= 4 * sigh * DEG * w; for (const i of [0, 1]) t[ARM + i * 10 + AS] += 7 * sigh * DEG * w;
    // where he looks: slowly along the skyline, now and then down at the water
    const down = ss(0.55, 0.9, noise(s * 0.21, 63)); this.actYaw = noise(s * 0.2, 62) * 62 * DEG * w; this.actPitch = lerp(7, -24, down) * DEG * w; this.squint = Math.max(this.squint, (0.35 + 0.5 * sigh) * w); t[SY] += this.actYaw * 0.16; t[CY] += this.actYaw * 0.12;
    if (s < 0.12 || this.actDur - s < 0.35) return;
    const f = wf.copy(this.railN).negate(), rx = -f.z, rz = f.x; // rx, rz: to his right along the rail
    for (const h of this.hand) { const k = h.s * (0.27 + 0.03 * h.s * this.rest) + this.rest * 0.02; hp.copy(this.railP); hp.x += rx * k; hp.z += rz * k; if (s < 0.12 + 0.09 * (h.i === this.lead ? 0 : 1)) continue; this.rest1(h, hp, UP, c.copy(f).addScaledVector(b.set(rx, 0, rz), h.s * 0.35).normalize(), 3.4, this.railThin ? 46 : 14, s > 1.2); }
  }

  /** Stopped with nothing in front of the toes: arms round, up on the toes, back from the brink. */
  private balanceAtEdge(dt: number, m: Motion) {
    this.hot = m.grounded ? Math.max(this.vs, this.hot - 26 * dt) : 0; const calm = this.mode === 'stance' || this.mode === 'skid';
    if (calm && this.teeterT > 1.4 && this.hot > 4 && this.vs < 2.2 && this.env.ground && m.state !== 'charge') { this.hot = 0; b.set(this.dirX, 0, this.dirZ); this.toWorldDir(b, b); if (!this.env.ground(this.pos.x + b.x * 0.55, this.pos.y + 0.3, this.pos.z + b.z * 0.55, 1.7, this.gh)) this.teeterT = 0; }
    const s = this.teeterT; if (s > 1 || !calm || m.state === 'charge') return; const t = this.t, w = ss(0, 0.07, s) * (1 - ss(0.6, 1, s)), k = this.time * TAU * 2.3, tip = Math.cos(s * 7) * Math.exp(-s * 1.7);
    t[BP] += 30 * DEG * tip * w; t[SP] += 14 * DEG * tip * w; t[CP] -= 8 * DEG * w; t[HZ] += 0.12 * tip * w; t[BR] += 6 * DEG * Math.sin(s * 9) * Math.exp(-s * 1.7) * w; t[HY] -= 0.05 * w; this.wide = Math.max(this.wide, 0.8 * w);
    for (const i of [0, 1]) { const o = ARM + i * 10, q = k + i * 2.6; t[o + AP] = lerp(t[o + AP], (72 + 74 * Math.sin(q)) * DEG, w); t[o + AA] = lerp(t[o + AA], (74 + 30 * Math.cos(q)) * DEG, w); t[o + AE] = lerp(t[o + AE], 24 * DEG, w); t[o + FC] = lerp(t[o + FC], 8 * DEG, w); t[o + AT] = lerp(t[o + AT], -10 * DEG, w); }
    for (const l of this.leg) if (l.contact === 1) l.pitch -= 17 * DEG * Math.max(0, tip) * w;
  }
  /** The flame is nearly out: the left hand cups the glass while the other arm keeps running. */
  private shield(dt: number, m: Motion) {
    const run = this.mode === 'loco' || (this.mode === 'stance' && !this.act && m.state !== 'charge') || (this.mode === 'air' && this.kind !== 'leap'); this.nerves = damp(this.nerves, run && !this.gest && !this.dead ? this.worry * (this.mode === 'air' ? 0.6 : 1) : 0, 0.09, dt); const w = this.nerves; if (w < 0.01) return;
    const t = this.t; tmp.set(K.shield); mixRange(t, tmp, w, ARM, ARM + 10); t[SY] -= 7 * DEG * w; t[CP] += 5 * DEG * w; this.squint *= 1 - w;
  }
  /** Long fall: one hand keeps the lamp shade on his head. */
  private holdHat(w: number) {
    const i = (this.gest && this.joy === 1 ? 1 - this.lead : this.airSeed & 1) as 0 | 1, h = this.hand[i], t = this.t, o = ARM + i * 10, S = i ? 1 : -1; tmp2.set(K.hat); mixRange(t, tmp2, ss(0, 0.5, w), o, o + 10); if (w < 0.4) return;
    const P = this.sk.P[B.head], D = this.sk.D[B.head]; a.set(S * 0.05, 0.245, 0.0).applyQuaternion(D).add(P); this.toWorld(a, hp); b.set(S * 0.3, 0.95, 0.05).applyQuaternion(D); this.toWorldDir(b, wn); b.set(-S * 0.72, 0, -0.55).applyQuaternion(D); this.toWorldDir(b, wt); this.rest1(h, hp, wn, wt, 1.7, 24, true);
  }
  /** Like a wet dog, once: after the drawn head has found where to look. */
  private shakeOff() {
    const s = this.shakeT; if (s > 0.95 || (this.mode !== 'stance' && this.mode !== 'loco')) return; const f = this.fin, k = (this.mode === 'loco' ? 0.45 : 1) * ss(0, 0.08, s) * Math.exp(-s * 2.6), w = s * TAU * 6.2;
    f[DY] += 30 * DEG * Math.sin(w) * k; f[NY] += 14 * DEG * Math.sin(w - 0.5) * k; f[CY] += 11 * DEG * Math.sin(w - 1.1) * k; f[SY] -= 6 * DEG * Math.sin(w - 1.1) * k; f[BY] -= 4 * DEG * Math.sin(w - 1.1) * k; f[DP] += 8 * DEG * k;
    for (const i of [0, 1]) { const o = ARM + i * 10; f[o + AA] += (12 + 9 * Math.sin(w - 1.6 + i * 3)) * DEG * k; f[o + AP] += 8 * DEG * Math.sin(w - 1.6) * k; } this.shut = s < 0.62 ? 1 : 0;
  }
  private shut = 0;

  private gestures(dt: number) {
    this.gestT += dt; const w = ss(0, 0.16, this.gestT) * (1 - ss(this.gestDur - 0.35, this.gestDur, this.gestT)), t = this.t, still = this.mode === 'stance';
    tmp.set(K.cheer); if (!this.lead) mirror(tmp);
    const pump = Math.sin(this.gestT * TAU * 2.2) * 9 * DEG * w, o = ARM + (this.lead ? 10 : 0);
    if (!still && this.joy && this.gestDur < 1.5) {
      this.squint = Math.max(this.squint, w * 0.9); if (this.gestT >= this.gestDur) this.gest = ''; if (this.mode !== 'loco' && this.mode !== 'air') return; const to = (i: number, v: number, k: number) => { t[i] = lerp(t[i], v * DEG, k); };
      if (this.joy === 1) { if (this.hat < 0.02) this.holdHat(w); t[DP] += 14 * DEG * bump(sat((this.gestT - 0.25) / 0.4)); }
      else if (this.joy === 2) { const pull = ss(0.16, 0.3, this.gestT) - 0.45 * ss(0.36, 0.46, this.gestT) + 0.45 * ss(0.5, 0.58, this.gestT), k = w * 0.95; to(o + AP, 128 - 98 * pull, k); to(o + AE, 72 + 46 * pull, k); to(o + AA, 44 - 14 * pull, k); to(o + AT, -8, k); to(o + FC, 78, k); t[SY] += (this.lead ? 1 : -1) * 6 * DEG * pull * w; }
      else for (const i of [0, 1]) { const q = ARM + i * 10, k = w * 0.92, tip = Math.sin(this.gestT * 7) * 14 * (i ? 1 : -1); to(q + AP, -6, k); to(q + AA, 82 + tip, k); to(q + AE, 10, k); to(q + AT, 0, k); to(q + FC, 6, k); t[SR] += (i ? 1 : 0) * Math.sin(this.gestT * 7) * 7 * DEG * w; }
      return;
    }
    if (this.mode === 'stance') mixRange(t, tmp, w, 0, LEG); else if (this.mode === 'loco' || this.mode === 'air') mixRange(t, tmp, w * 0.85, o, o + 10);
    t[o + AP] += pump; t[o + AE] -= pump; if (still) this.actPitch = 20 * DEG * w; this.squint = Math.max(this.squint, w * 0.9);
    if (this.gestT >= this.gestDur) this.gest = '';
  }

  private loco(dt: number, m: Motion) {
    const t = this.t, coil = m.state === 'charge' ? 0.4 + 0.6 * m.charge : 0, cr = this.crouch.step(coil, dt, 4.5, 0.8), dk = sat(this.duck.step(this.low ? 1 : 0, dt, 6, 0.9)), g = gaitAt(this.g, Math.max(this.vs, 0.3) * lerp(1, 0.8, sat(cr)) * lerp(1, 0.66, dk));
    const gr = this.grade, short = 1 - 0.62 * Math.min(Math.abs(gr), 0.8); g.Lc *= short; g.d *= short; g.front *= gr > 0 ? 1 - 0.55 * gr : short; brief(g); // stairs and slopes: shorter contact
    const before = this.ph; this.ph = frac(this.ph + this.dist / g.S); if ((before < 0.5) !== (this.ph < 0.5)) this.steps++;
    const vary = 1 + T.strideVary * (hash(this.steps * 3 + 1) * 2 - 1), phL = this.ph, w = phL * TAU, run = g.run;
    const swing = Math.cos(w + 0.28); // + = left leg forward, right arm forward
    t[HY] = -g.drop + bobAt(g, phL) * vary - 0.17 * cr; t[HZ] = -0.015 - 0.02 * run + 0.06 * cr - 0.08 * Math.max(gr, 0); t[HY] += 0.1 * Math.max(gr, 0) - 0.04 * Math.max(-gr, 0);
    const mid = Math.cos(w - Math.PI * g.d); // + = standing on the left
    t[HX] = -mid * lerp(0.022, 0.012, run); t[BR] = mid * lerp(2.5, 4.5, run) * DEG; t[SR] = -mid * lerp(3, 6, run) * DEG; t[CR] = -mid * 1.5 * DEG * run;
    const tw = g.twist * swing * vary; t[BY] = -tw; t[SY] = tw * 1.15; t[CY] = tw * 1.05;
    t[BP] = g.lean * 0.58 + 0.30 * cr + (gr > 0 ? 0.28 : 0.16) * gr; t[SP] = g.lean * 0.24 + 0.12 * cr + 1.6 * DEG * run * Math.sin(2 * w); t[CP] = g.lean * 0.14 - 2.5 * DEG + 0.1 * cr;
    for (const i of [0, 1]) {
      const o = ARM + i * 10, sw = i ? swing : -swing, lag = i ? Math.cos(w + 0.28 - 0.5) : -Math.cos(w + 0.28 - 0.5), am = g.arm * vary * (1 + 0.05 * (hash(this.steps + i * 50) * 2 - 1));
      t[o + AP] = sw * am - lerp(-2, 9, run) * DEG; t[o + AA] = lerp(9, 17, run) * DEG - sw * 5 * DEG * run; t[o + AT] = (10 + 13 * run * (0.5 + 0.5 * sw)) * DEG;
      t[o + AE] = g.elbow * (1 + lerp(0.25, 0.2, run) * lag) + lerp(4, 0, run) * DEG; t[o + FC] = lerp(30, 62, run) * DEG; t[o + AS] = (run * 3 + sw * 3 * run) * DEG; t[o + AF] = sw * 7 * DEG * run; t[o + WF] = lag * 7 * DEG;
      if (cr > 0.01) { t[o + AP] = lerp(t[o + AP], -42 * DEG + sw * 10 * DEG, sat(cr)); t[o + AE] = lerp(t[o + AE], 24 * DEG, sat(cr)); t[o + AA] = lerp(t[o + AA], 22 * DEG, sat(cr)); }
    }
    if (dk > 0.001) { // under something low: back level, hips down, knuckles just above the ground
      this.fold += dt; const f = bump(sat(this.fold / 0.24)); // from sitting to leaning forward without getting taller: hips stay down, chin on the chest
      t[HY] -= 0.36 * dk + 0.22 * f; t[HZ] += 0.16 * dk; t[BP] = lerp(t[BP], 60 * DEG, dk); t[SP] = lerp(t[SP], (14 + 30 * f) * DEG, dk); t[CP] = lerp(t[CP], (6 + 26 * f) * DEG, dk);
      for (const i of [0, 1]) { const o = ARM + i * 10, sw = i ? swing : -swing; t[o + AP] = lerp(t[o + AP], (62 + 30 * sw) * DEG, dk); t[o + AE] = lerp(t[o + AE], (52 - 14 * sw) * DEG, dk); t[o + AA] = lerp(t[o + AA], 16 * DEG, dk); }
    }
    // after a landing the arms stay out for balance for a moment
    const bal = (1 - ss(0.02, 0.3, this.landT)) * ss(4, 14, this.landImpact); if (bal > 0.01) for (const i of [0, 1]) { const o = ARM + i * 10; t[o + AA] = lerp(t[o + AA], 58 * DEG, bal); t[o + AE] = lerp(t[o + AE], 45 * DEG, bal * 0.6); }
    for (const l of this.leg) {
      const f = footAt(g, frac(phL + (l.i ? 0.5 : 0)), this.ft); this.groundFrame(l, lerp(6, 2, run) * DEG);
      const x = l.s * g.track * (1 - 0.75 * this.narrow); l.pitch = f.pitch;
      if (f.stance) { l.contact = 1; l.base.set(x + this.dirX * f.base, this.under(l, x + this.dirX * f.base, this.dirZ * f.base), this.dirZ * f.base); this.inward(l); }
      else {
        l.contact = 0; const y = 0.09 + (f.y - 0.09) * lerp(vary, 0.7, sat(cr)) * lerp(1, 0.5, dk) * (1 - 0.6 * Math.max(gr, 0)); l.ankle.set(x + l.s * 0.02 * bump(f.q) + this.dirX * f.f, y + this.under(l, x + this.dirX * f.f, this.dirZ * f.f), this.dirZ * f.f);
        l.q.copy(l.F); mulX(l.q, f.pitch); l.toe = clamp(-f.pitch * 0.4, 0, 22 * DEG) * (1 - f.q);
      }
    }
  }

  private push = new Vector3(0, 0, 1);
  private skid(dt: number, m: Motion) {
    const t = this.t; t.set(K.skid); const w = ss(0.5, 7, m.speed);
    tmp2.set(K.ready); mix(t, tmp2, 1 - w); if (!this.lead) mirror(t);
    // The body leans the way it is being pushed, the feet stand on the other side. This direction belongs to the world: when he
    // brakes and runs back it stays the same while speed and heading turn round, so nothing flips.
    const q = Math.hypot(this.ar, this.af); if (q > 3) a.set(this.ar / q, 0, -this.af / q); else a.set(-this.dirX, 0, -this.dirZ);
    this.toWorldDir(a, a); if (this.modeT < 1e-4) this.push.copy(a); else { const k = 1 - Math.pow(2, -dt / 0.035); this.push.lerp(a, k); this.push.y = 0; if (this.push.lengthSq() < 1e-3) this.push.copy(a); this.push.normalize(); }
    const L = this.toLocalDir(this.push, b), lx = L.x, lz = L.z, fw = Math.max(0, -lz), going = this.vr * lx - this.vf * lz > 0.5; // going: already on the way back
    const bp = t[BP], hz = t[HZ]; t[BP] = bp * lz + 0.2 * fw; t[SP] = lerp(t[SP], 0.35, fw); t[HZ] = hz * lz; t[HX] += hz * lx; t[BR] += Math.abs(bp) * lx;
    for (const l of this.leg) {
      const front = l.i === this.lead ? 1 : 0; this.groundFrame(l, (front ? 6 : 26) * DEG); const f = (front ? 0.46 : 0.17) * w + 0.03, x = l.s * (0.13 + 0.05 * w);
      l.base.set(x - lx * f, this.under(l, x - lx * f, -lz * f), -lz * f); this.inward(l); l.pitch = lerp(front ? 13 : -4, -14, going ? 1 : fw) * DEG * w; l.contact = going ? 1 : 2;
    }
  }

  private air(dt: number, m: Motion) {
    const t = this.t, tA = this.airT, vy = this.vy, tL = m.landing ? m.landingTime : 9, vh = m.speed, k = this.kind, mv = ss(1.2, 4, Math.max(vh, this.launchSpeed));
    const reachW = ss(T.reachTime, 0.07, tL) * ss(-0.5, -4, vy);
    if (m.state === 'leap' || k === 'leap') {
      const total = tA + tL, rising = ss(1, 9, vy), elev = Math.atan2(vy, Math.max(vh, 0.01));
      const mid = ss(9, 1, vy), v = this.variant; t.set(K.rocket); mix(t, K.climbing, ss(0.14, 0.4, tA));
      mix(t, v === 1 ? K.swan : v === 2 && this.flipT > -2 ? K.line : K.climbing, mid); mix(t, K.dive, ss(-2, -12, vy));
      const flat = ss(2, 9, vh); t[BP] = lerp(4 * DEG, clamp((Math.PI / 2 - elev) * 0.82, 0, 72 * DEG), flat * Math.max(rising, 1 - ss(0, -13, vy) * 0.62));
      if (this.flipT < 0 && v !== 1 && vy < 8.5 && vy > -6 && tL > T.flipTime + T.reachTime + 0.12 && total > T.flipMinAir && tL < 8) { this.flipT = 0; this.flipDur = T.flipTime * clamp(total / 2.4, 0.9, 1.25); }
      if (v === 2) { this.twist = easeInOut((this.flipT < 0 ? 0 : this.flipT / this.flipDur)); }
      this.diveIn(m, tA, tL, reachW); mix(t, vh > 2.5 ? K.reach : K.reachBoth, reachW); this.doFlip(dt, v === 2 ? K.line : K.tuck);
      if (v === 2 && this.flipT >= 0) t[TW] = (this.lead ? 1 : -1) * TAU * this.twist;
    } else if (k === 'bounce') {
      t.set(K.star); if (this.flipT < 0 && tA > 0.2 && vy < 13 && tL > 1.05 && this.variant !== 1) this.flipT = 0;
      mix(t, K.float, ss(4, -3, vy)); mix(t, K.fall, ss(-3, -11, vy)); mix(t, vh > 2.5 ? K.reach : K.reachBoth, reachW); this.doFlip(dt, K.tuck);
    } else {
      const first = k === 'wall' ? K.wallPush : k === 'air' ? K.scissor : k === 'dash' ? K.dash : k === 'vault' || k === 'fall' ? K.vaultOut : this.variant === 1 ? K.launchHigh : K.launch;
      const low = k === 'fall' || k === 'vault' ? ss(0.2, 0.6, tA + Math.min(tL, 2)) : 1; // stepping off something low: no big gestures
      t.set(first); if (k === 'vault') t[HY] -= 0.3 * (1 - ss(0, 0.2, tA)); if (k !== 'fall' && k !== 'vault' && k !== 'dash') { if (mv < 1 && (k === 'tap' || k === 'ledge')) mix(t, K.launchBoth, 1 - mv); mix(t, K.rise, ss(0.07, 0.24, tA) * mv); }
      const fl = this.variant === 2 ? K.floatTuck : K.float; mix(t, fl, ss(7, -1, vy) * low);
      // long enough in the air: one step on nothing, the legs change places around the top
      if (this.variant === 0 && this.plunge < 1 && mv > 0.6 && k !== 'fall' && k !== 'vault' && k !== 'dash') this.hitch = Math.max(this.hitch, ss(0.34, 0.62, tA / (tA + tL)) * (this.hitch > 0 || (tA + tL > 0.72 && tL < 3) ? 1 : 0));
      const dr = ss(6, -2, vy) * (1 - reachW); for (const i of [0, 1]) { const o = ARM + i * 10, w = tA * 4.2 + i * 2.1 + this.airSeed; t[o + AP] += Math.sin(w) * 9 * DEG * dr; t[o + AA] += Math.cos(w) * 7 * DEG * dr; } if (mv < 1) mix(t, K.floatTuck, (1 - mv) * 0.55 * ss(9, 2, vy));
      mix(t, K.fall, ss(-3, -12, vy) * low); if (k !== 'vault') this.diveIn(m, tA, tL, reachW); mix(t, mv > 0.5 ? K.reach : K.reachBoth, reachW);
      t[BP] += clamp(vh * 0.5, 0, 9) * DEG * (1 - reachW); this.doFlip(dt, K.tuck);
    }
    if (this.hitch > 0) { tmp.set(t); mirror(tmp); mix(t, tmp, this.hitch); }
    if (!this.lead) mirror(t);
    // long falls: the arms keep working for balance
    const fallW = ss(-7, -16, vy) * (1 - reachW) * (this.plunge > 0 ? 0.4 : 1); if (fallW > 0) for (const i of [0, 1]) { const o = ARM + i * 10, w = this.time * 9 + i * 2.4; t[o + AP] += Math.sin(w) * 20 * DEG * fallW; t[o + AA] += Math.cos(w) * 12 * DEG * fallW; }
    this.hat = damp(this.hat, this.plunge !== 1 && this.plunge !== 3 && vy < -10.5 && tA > 0.4 && tL > 0.42 && this.flipT < 0 && this.brace < 0.2 && m.charge < 0.05 ? 1 : 0, 0.05, dt); if (this.hat > 0.02) this.holdHat(this.hat * (1 - reachW));
    if (m.state === 'charge') { tmp.set(K.coil1); mixRange(t, tmp, 0.55 * m.charge, SP, LEG); }
    // a wall straight ahead: arms and lead leg come up to meet it instead of going through
    let wallAt = 9; this.meet = 9; if (this.env.wall) { const fly = vh > 2; a.copy(this.pos); a.y += 0.95; if (fly) b.set(m.vel.x / vh, 0, m.vel.z / vh); else b.set(-this.sy, 0, -this.cy); let d = this.env.wall(a, b, 1.5, c); if (d <= 0 && fly) d = this.env.wall(a, b.set(-this.sy, 0, -this.cy), 1.1, c); if (d > 0) { if (fly && k !== 'leap') wallAt = d; b.multiplyScalar(d); this.toLocalDir(b, b); this.toLocalDir(c, this.meetN); this.meetN.y = 0; if (this.meetN.lengthSq() > 0.3) { this.meetN.normalize(); this.meetD = b.dot(this.meetN); this.meet = d; } } }
    this.brace = damp(this.brace, ss(1.35, 0.6, wallAt), 0.03, dt);
    if (this.brace > 0.01) { tmp.set(K.brace); if (!this.lead) mirror(tmp); mixRange(t, tmp, this.brace, HX, HZ + 1); mixRange(t, tmp, this.brace, SP, N); }
    const press = this.pressW = damp(this.pressW, this.meet < 0.72 && vh <= 2 && k !== 'leap' && this.meetN.z > 0.6 && this.flipT < 0 && m.charge < 0.05 ? 1 : 0, 0.03, dt);
    if (press > 0.01) { tmp.set(K.brace); if (!this.lead) mirror(tmp); mixRange(t, tmp, press * 0.7, SP, N); }
    this.fk();
    if (press > 0.3) for (const h of this.hand) { // no way on: palms up on the wall, towards the edge
      hp.set(h.s * 0.23, 1.5 + (h.i === this.lead ? 0.13 : 0) + clamp(-vy * 0.012, 0, 0.12), 0); hp.addScaledVector(this.meetN, this.meetD - hp.dot(this.meetN)); b.set(h.s * 0.12, 0.99, 0); this.setHand(h, this.toWorld(hp, a), this.toWorldDir(this.meetN, wt), this.toWorldDir(b, b), false, true); }
    if (press > 0.05) for (const l of this.leg) l.ankle.z = Math.max(l.ankle.z, 0.17 - this.meet);
    if (wallAt < 1.5 && this.vf > 0) for (const l of this.leg) l.ankle.z = Math.max(l.ankle.z, 0.17 - wallAt);
    // legs find the ground just before touchdown: stairs, slopes, edges
    if (tL < 0.12 && m.landing && vy < 0) for (const l of this.leg) { const floor = m.landing.y - this.pos.y + 0.09; if (l.ankle.y < floor) l.ankle.y = floor; }
  }
  /** Into the deep: over the top he opens up like a diver and tips forward, then goes over once before the feet look for the ground. 0 not decided yet, -1 no, 1 with a somersault, 2 with a hand on the hat, 3 arms wide after an early somersault */
  private plunge = 0; private wide3 = 0;
  private diveIn(m: Motion, tA: number, tL: number, reachW: number) {
    const t = this.t, vy = this.vy, D = T.diveFlip;
    if (this.plunge === 0 && vy < 7 && tA > 0.1) this.plunge = this.flipT === -1 && tL > 1.2 && tL < 8 && this.launchSpeed > 4 ? (tA + tL > 1.6 || hash(this.airSeed * 7 + 3) < 0.6 ? 1 : 2) : -1;
    if (this.plunge === -1 && this.flipT === -2 && tL > 0.5 && tL < 8 && vy < 2) { this.plunge = 3; this.wide3 = 0; } this.wide3 = damp(this.wide3, 1, 0.06, this.dtNow);
    if (this.plunge < 1) return; const late = this.plunge === 3, calm = (1 - ss(0.05, 0.4, m.charge)) * (late ? this.wide3 : 1), w = ss(6, -5, vy) * (1 - reachW) * calm; // w: arms wide
    if (this.plunge === 1 && this.flipT === -1 && tL < D + 0.3 && tL > D * 0.8 + 0.2 && m.charge < 0.05 && this.brace < 0.2) { this.flipT = 0; this.flipDur = Math.min(D, tL - 0.2); }
    const over = late ? 0 : this.flipT >= 0 ? this.flipT / this.flipDur : this.flipT < -1 ? 1 : 0; mix(t, K.swan, w * (1 - ss(0.6, 1, over)));
    t[BP] = lerp(t[BP], (this.plunge === 1 ? 62 : 46) * DEG, ss(5, -10, vy) * (1 - reachW) * calm * (1 - ss(0.25, 0.9, over)));
  }
  private brace = 0; private pressW = 0; private hitch = 0; private hat = 0;
  /** The step in the air is over: from now on the other leg leads. */
  private unhitch() { if (this.hitch > 0.5) this.lead = this.lead ? 0 : 1; this.hitch = 0; }
  private doFlip(dt: number, tuck: Pose) {
    if (this.flipT < 0) return; this.flipT += dt; const s = this.flipT / this.flipDur; if (s >= 1) { this.flipT = -2; return; }
    const w = ss(0, 0.26, s) * (1 - ss(0.62, 0.96, s)); mix(this.t, tuck, w); this.t[BP] *= 1 - w * 0.6;
    const spin = lerp(s, s - Math.sin(s * TAU) / TAU, 0.6); if (tuck === K.tuck) { this.t[FL] = spin * TAU; this.t[TI] = 0.12; }
  }

  // ---------------------------------------------------------------- walls
  private setHand(h: Hand, p: Vector3, n: Vector3, f: Vector3, hook = false, slide = false) { h.on = !h.done; h.p.copy(p); h.n.copy(n); h.f.copy(f); h.hook = hook; h.slide = slide; h.quiet = false; h.ease = 1; h.curl = hook ? 72 : 6; }
  /** The same, unhurried, for gestures and leaning. */
  private rest1(h: Hand, p: Vector3, n: Vector3, f: Vector3, ease: number, curl: number, quiet: boolean) { h.done = false; this.setHand(h, p, n, f, false, true); h.ease = ease; h.curl = curl; h.quiet = quiet; }
  private wallDist(m: Motion) {
    if (this.env.wall) { a.copy(this.pos); a.y += 0.9; b.copy(this.wallN).negate(); b.y = 0; const d = this.env.wall(a, b, 1.3); if (d > 0) this.wd = clamp(d, 0.2, 0.9); }
    return this.wd;
  }
  private wallrun(m: Motion) {
    const t = this.t, side = this.wallSideNow(), wd = this.wallDist(m), n = this.toLocalDir(this.wallN, wn).normalize(), g = gaitAt(this.g, Math.max(m.vel.length(), 5));
    const before = this.ph; this.ph = frac(this.ph + this.dist / g.S); if ((before < 0.5) !== (this.ph < 0.5)) this.steps++;
    // direction of travel on the wall
    const dir = this.toLocalDir(m.vel, wt); dir.addScaledVector(n, -dir.dot(n)); if (dir.lengthSq() < 0.5) dir.set(0, 0, -1); dir.normalize();
    const w = this.ph * TAU, swing = Math.cos(w + 0.28), inn = ss(0, 0.14, this.modeT), A = side > 0 ? 1 : 0;
    t.set(K.wall); if (side < 0) mirror(t);
    t[HX] = -side * clamp(0.60 - wd, 0.04, 0.34); t[HY] = -0.11 + bobAt(g, this.ph) * 0.8; t[HZ] = 0;
    t[BR] = -side * 25 * DEG; t[SR] = side * 4 * DEG; t[CR] = side * 5 * DEG; t[BP] = 13 * DEG; t[SP] = 4 * DEG; t[BY] = -swing * 8 * DEG; t[SY] = -side * 6 * DEG + swing * 7 * DEG; t[CY] = -side * 7 * DEG + swing * 6 * DEG;
    const oB = ARM + (A ? 0 : 10), sB = A ? -swing : swing; t[oB + AP] = sB * 44 * DEG + 4 * DEG; t[oB + AA] = 46 * DEG - sB * 8 * DEG; t[oB + AE] = (62 + 18 * sB) * DEG;
    const fwd = c.copy(dir).multiplyScalar(0.7).addScaledVector(UP, 0.72).normalize(), F = frameQ(wF, n, fwd);
    for (const l of this.leg) {
      const f = footAt(g, frac(this.ph + (l.i ? 0.5 : 0)), this.ft), inner = l.i === A, h = inner ? 0.22 : 0.40; l.F.copy(F); l.wall = true; l.pitch = Math.min(f.pitch * 0.5, 0) - 34 * DEG; l.gn.copy(this.wallN);
      const put = (out: Vector3, along: number, away: number) => out.copy(n).multiplyScalar(-wd + away).addScaledVector(UP, h).addScaledVector(dir, along);
      if (f.stance) { l.contact = 1; put(l.base, f.base * 0.92, 0); } else { l.contact = 0; put(l.ankle, f.f * 0.92, 0.09 + Math.min(0.24, (f.y - 0.09) * 0.55)); l.q.copy(F); mulX(l.q, f.pitch * 0.5 - 34 * DEG); l.toe = 0; }
    }
    // the hand on the wall side runs along it
    hp.copy(n).multiplyScalar(-wd).addScaledVector(dir, 0.3 + 0.07 * swing); hp.y += 1.32 + 0.05 * Math.sin(w * 2);
    b.copy(dir).multiplyScalar(0.55).addScaledVector(UP, 0.8).normalize(); this.setHand(this.hand[A], this.toWorld(hp, a), this.wallN, this.toWorldDir(b, b), false, true); if (inn < 0.3) this.hand[A].on = false;
  }
  private climb(m: Motion) {
    const t = this.t, wd = this.wallDist(m), n = this.toLocalDir(this.wallN, wn).normalize(), g = gaitAt(this.g, 4.5);
    this.ph = frac(this.ph + (this.dist / g.S) * 1.25); const w = this.ph * TAU, sw = Math.cos(w + 0.28);
    t.set(K.cling); const hit = bump(this.modeT / 0.24) * ss(5, 12, this.vy); t[BP] = 14 * DEG; t[SP] = (5 - 14 * hit) * DEG; t[HY] = -0.06 - 0.13 * hit; t[HZ] = clamp(0.52 - wd, 0.05, 0.28); t[BY] = -sw * 8 * DEG; t[SY] = sw * 10 * DEG;
    const F = frameQ(wF, n, UP);
    for (const l of this.leg) {
      const f = footAt(g, frac(this.ph + (l.i ? 0.5 : 0)), this.ft); l.F.copy(F); l.wall = true; l.pitch = Math.min(f.pitch, 0) * 0.4 - 36 * DEG; l.gn.copy(this.wallN);
      const put = (out: Vector3, along: number, away: number) => out.set(l.s * 0.12, 0.30 + along * 0.6, 0).addScaledVector(n, -wd + away);
      if (f.stance) { l.contact = 1; put(l.base, f.base, 0); } else { l.contact = 0; put(l.ankle, f.f, 0.1 + Math.min(0.2, (f.y - 0.09) * 0.5)); l.q.copy(F); mulX(l.q, -44 * DEG); }
      const h = this.hand[l.i], s2 = l.i ? sw : -sw; hp.set(l.s * 0.24, 1.62 + s2 * 0.2, 0).addScaledVector(n, -wd); b.set(0, 1, 0); this.setHand(h, this.toWorld(hp, a), this.wallN, b, false, true);
    }
  }
  private cling(m: Motion) {
    const t = this.t, wd = this.wallDist(m), n = this.toLocalDir(this.wallN, wn).normalize(); t.set(K.cling); if (!this.lead) mirror(t);
    t[HY] += 0.012 * Math.sin(this.time * 30) * ss(1, 5, -this.vy); t[HZ] = clamp(0.5 - wd, 0.06, 0.24); const F = frameQ(wF, n, UP);
    for (const l of this.leg) {
      const hi = l.i === this.lead; l.F.copy(F); mulY(l.F, -l.s * 22 * DEG); l.wall = true; l.contact = 2; l.pitch = -42 * DEG; l.gn.copy(this.wallN); l.base.set(l.s * 0.2, hi ? 0.38 : 0.12, 0).addScaledVector(n, -wd);
      hp.set(l.s * (hi ? 0.3 : 0.26), hi ? 1.66 : 1.46, 0).addScaledVector(n, -wd); b.set(l.s * 0.25, 0.97, 0).normalize(); this.setHand(this.hand[l.i], this.toWorld(hp, a), this.wallN, this.toWorldDir(b, b), false, true);
    }
  }

  // ---------------------------------------------------------------- over things
  /** Point on the edge, shifted sideways (character right) and inwards from the front edge. */
  private edge(m: Motion, side: number, inward: number, out: Vector3) {
    n0.copy(m.ledgeNormal); n0.y = 0; if (n0.lengthSq() < 0.1) n0.set(this.sy, 0, this.cy); n0.normalize();
    // sideways = perpendicular to the edge normal, to the character's right
    out.copy(m.ledge); out.x += n0.z * side - n0.x * inward; out.z += -n0.x * side - n0.z * inward; return out;
  }
  private vault(dt: number, m: Motion) {
    const t = this.t, s = sat(m.moveT), v = this.variant, A = this.lead; // side A = planted hand
    if (v === 1) { t.set(K.kong); mix(t, K.vaultOut, ss(0.46, 1, s)); tmp.set(K.launch); mix(t, tmp, 1 - ss(0, 0.2, s)); }
    else if (v === 2) { t.set(K.hurdle); mix(t, K.vaultOut, ss(0.5, 1, s)); }
    else { t.set(K.speedVault); mix(t, K.vaultOut, ss(0.46, 1, s)); mix(t, K.launch, (1 - ss(0, 0.2, s)) * 0.6); }
    if (!A) mirror(t);
    // keep the seat clear of the obstacle
    const top = m.ledge.y - this.pos.y, over = ss(0.0, 0.42, s) * (1 - ss(0.5, 1, s)); t[HY] = lerp(t[HY] - 0.3 * ss(0.5, 1, s), top + (v === 2 ? 0.56 : v === 1 ? 0.6 : 0.5) - HIP_Y, over);
    this.fk(); this.clear(m, top, ss(0, 0.16, s) * (1 - ss(0.78, 0.95, s)));
    for (const l of this.leg) { l.floor = damp(l.floor, l.gOk && s > 0.5 ? 1 : 0, 0.016, dt); const y = l.gy + 0.02 + Math.max(0.09, -b.copy(BALL).applyQuaternion(l.q).y * 1.25); if (l.ankle.y < y) l.ankle.y = lerp(l.ankle.y, y, l.floor); } // onto something wide: feet stay on top of it
    const f = b.copy(m.ledgeNormal).negate(); f.y = 0; if (f.lengthSq() < 0.1) f.set(-this.sy, 0, -this.cy); f.normalize(); const fw = wf.copy(f);
    const side = A ? 1 : -1;
    if (v === 1) for (const h of this.hand) { if (s < 0.7) this.setHand(h, this.edge(m, h.s * 0.21, 0.12, a), UP, fw); }
    else if (s < 0.7 && v === 0) this.setHand(this.hand[A], this.edge(m, side * 0.26, 0.14, a), UP, fw); // (a hurdle is run over, the top is far below his hands)
  }
  /** Feet that are past the edge stay above it. */
  private clear(m: Motion, top: number, w: number) {
    this.toLocal(this.edge(m, 0, 0, a), b); this.toLocalDir(n0, c); const d0 = b.dot(c); // the edge plane along its normal
    for (const l of this.leg) { // still far below the top: the shoe stays in front of the wall until the knee has lifted it
      b.copy(BALL).applyQuaternion(l.q); const deep = d0 + 0.05 - l.ankle.dot(c) - b.dot(c), low = top - l.ankle.y - b.y; if (deep > 0 && low > 0.1) l.ankle.addScaledVector(c, Math.min(deep, 0.34) * ss(0.1, 0.3, low) * w);
      let y = l.ankle.y; const D = this.sk.D[l.i ? B.foot_R : B.foot_L]; for (const p of [BALL, HEEL]) { const hangs = b.copy(p).applyQuaternion(D).y; b.copy(p).applyQuaternion(l.q); b.y = Math.min(b.y, hangs); /* the ankle bends only so far: the toe as it really hangs */ const inside = ss(0.14, -0.02, l.ankle.dot(c) + b.dot(c) - d0) * w; if (inside > 0) y = Math.max(y, lerp(l.ankle.y, Math.max(l.ankle.y, top + 0.02 - Math.min(b.y, -0.08)), inside)); } l.ankle.y = y; }
  }
  /** Rolling is wider than running: he keeps this far away from a wall beside him. */
  private aside = 0; private back = 0; private dtNow = 0; private wasY = 0; private late = 0; private pullE = 0; private pullV = 0;
  /** The capsule shoots up in a tenth of a second and then waits; the drawn body uses the whole time and rises evenly. How far (m) it is behind. */
  private behind(m: Motion, top: number) {
    if (this.modeT === 0 || this.fresh) { this.pullE = Math.min(0, this.wasY - m.ledge.y); this.pullV = clamp(this.riseV, -1.5, 9); }
    const e0 = this.pullE, all = m.moveT > 0.02 && m.stateTime > 0 ? m.stateTime / m.moveT : 0.35, s = sat(m.moveT), e1 = Math.min(0, Math.max(e0, -0.42)), t1 = T.pullPart, end = 0.94; let e: number;
    if (s < t1) { const x = s / t1, x2 = x * x, x3 = x2 * x, d = t1 * all, v1 = Math.min(3, Math.abs(e1) / ((end - t1) * all) * 1.4); e = (2 * x3 - 3 * x2 + 1) * e0 + (x3 - 2 * x2 + x) * d * Math.min(this.pullV, (3 * (e1 - e0)) / d) + (3 * x2 - 2 * x3) * e1 + (x3 - x2) * d * Math.min(v1, (3 * (e1 - e0)) / d); }
    else e = e1 * (1 - ss(0, 1, (s - t1) / (end - t1)));
    return clamp(-top - e, 0, 1.2);
  }
  private mantle(m: Motion) {
    const t = this.t, s = sat(m.moveT), real = m.ledge.y - this.pos.y, late = this.behind(m, real), top = real + late; // edge height above the feet, falls to 0
    // which part of the move we are in follows the real height, not the clock (the arms are aimed at where the edge will be when they get there)
    const upW = ss(2.3, 1.55, top - clamp(this.vy * 0.4, 0, 8) * 0.07), overW = ss(1.15, 0.45, top); a.copy(this.pos).sub(m.ledge); const ahead = a.x * m.ledgeNormal.x + a.z * m.ledgeNormal.z, out = ss(0.4, -0.45, ahead) * ss(0.4, 0.1, top);
    t.set(K.hang); mix(t, K.pull, upW); mix(t, K.press, overW); mix(t, K.rollOut, out); if (!this.lead) mirror(t);
    // the seat stays low over the edge until the feet are up; the body leans over the hands
    t[HY] = lerp(t[HY], Math.min(t[HY], top + 0.46 - HIP_Y), overW * (1 - out)); t[HZ] -= clamp(ahead - 0.42, 0, 0.3) * upW * (1 - out);
    const pass = Math.exp(-(((top - 1.15) / 0.38) ** 2)) * (1 - out); t[HZ] += 0.08 * pass; t[BP] -= 12 * DEG * pass; t[SP] -= 6 * DEG * pass; // shoulders going past the edge: chest away from the wall, so the hands have room to change from pulling to pushing
    this.fk(); this.clear(m, top, overW * (1 - out)); this.late = late;
    const f = wf.copy(m.ledgeNormal).negate(); f.y = 0; if (f.lengthSq() < 0.1) f.set(-this.sy, 0, -this.cy); f.normalize(); const n = wn.copy(f).negate();
    if (ahead > -0.2) for (const h of this.hand) { this.edge(m, h.s * 0.25, overW * 0.1, a); if (overW > 0.4) this.setHand(h, a, UP, f); else this.setHand(h, a, n, UP, true); }
    // the leading shoe steps onto the edge and carries the body over it
    if (top < 0.3 && ahead < 0.5) { const l = this.leg[this.lead]; l.contact = 1; l.pitch = lerp(4, -26, ss(0, -0.4, ahead)) * DEG; this.toLocalDir(n, c); l.gn.copy(UP); this.groundFrame(l, 6 * DEG); this.toLocal(this.edge(m, l.s * 0.09, 0.2, a), l.base); }
  }
  private hang(m: Motion) {
    const t = this.t, n = wn.copy(m.ledgeNormal); n.y = 0; if (n.lengthSq() < 0.1) n.set(this.sy, 0, this.cy); n.normalize();
    t.set(K.hang); if (!this.lead) mirror(t); const sw = Math.sin(this.time * 2.2) * Math.exp(-this.modeT * 0.6); t[BR] += sw * 4 * DEG; t[HX] += sw * 0.03; t[HY] += Math.sin(this.time * 1.8) * 0.008 - 0.15; t[HZ] += 0.05;
    this.fk(); for (const h of this.hand) this.setHand(h, this.edge(m, h.s * 0.24, 0, a), n, UP, true);
    const wd = Math.abs(this.toLocal(this.edge(m, 0, 0, a), b).dot(this.toLocalDir(n, c))), F = frameQ(tq, this.toLocalDir(n, c), UP);
    for (const l of this.leg) { const hi = l.i === this.lead; l.F.copy(F); l.contact = 2; l.wall = true; l.pitch = -44 * DEG; l.base.set(l.s * 0.14, hi ? 0.3 : 0.05, 0).addScaledVector(this.toLocalDir(n, c), -Math.min(wd, 0.42)); }
  }
  private slide(m: Motion) {
    const t = this.t; t.set(K.slide); const st = this.modeT, w = this.time * 17; t[HY] += Math.sin(w) * 0.004; t[BR] += Math.sin(w * 0.7) * 0.8 * DEG; t[BP] += Math.sin(this.time * 5) * 1.5 * DEG - 6 * DEG * (1 - ss(0, 0.25, st));
    if (!this.lead) mirror(t);
    this.sk.body(t); const A = this.lead, side = A ? 1 : -1; this.fk();
    const f = this.leg[A], bk = this.leg[A ? 0 : 1]; f.contact = 2; this.groundFrame(f, 4 * DEG); f.pitch = 26 * DEG; f.base.set(side * 0.10, f.gy, -0.55);
    bk.ankle.set(side * 0.03, bk.gy + 0.07, -0.27); bk.q.setFromAxisAngle(UP, -side * 0.9); mulZ(bk.q, side * 72 * DEG); mulX(bk.q, -34 * DEG);
    if (st > 0.05) { a.set(side * 0.42, 0, 0.40); const h = this.hand[A]; a.y = f.gy; this.setHand(h, this.toWorld(a, a), UP, this.toWorldDir(b.set(side * 0.75, 0, 0.66).normalize(), b), false, true); }
  }
  private rollFrom = 0; private rollT = 0; private rollS = 0;
  private roll(m: Motion) {
    // a second roll that starts in the middle of the first (a small drop) carries on from there
    if (this.modeT === 0) this.rollFrom = 0; else if (m.stateTime < this.rollT - 1e-4) this.rollFrom = this.rollS < 0.85 ? this.rollS : 0;
    const t = this.t, s = this.rollFrom + (1 - this.rollFrom) * sat(m.moveT > 0 ? m.moveT : m.stateTime / 0.4), sd = this.lead ? 1 : -1; this.rollT = m.stateTime; this.rollS = s;
    t.set(K.rollIn); mix(t, K.ball, ss(0.02, 0.26, s)); mix(t, K.rollOut, ss(0.78, 1, s)); if (!this.lead) mirror(t);
    t[FL] = TAU * lerp(s, easeInOut(s), 0.25) * 0.94 + 0.06 * TAU * s; t[TI] = -sd * 0.42 * bump(s); // over one shoulder
    t[HX] += this.aside; t[HZ] += this.back; this.fk();
    if (s < 0.36) for (const h of this.hand) { a.set(this.aside + h.s * lerp(0.17, 0.3, ss(0.12, 0.36, s)), 0, lerp(-0.5 - 0.1 * (h.i === this.lead ? 1 : 0), -0.12, ss(0.14, 0.36, s))); a.y = this.under(this.leg[h.i], a.x, a.z); this.setHand(h, this.toWorld(a, a), UP, this.toWorldDir(b.set(0, 0, -1), b), false, true); }
  }
  private stumble(m: Motion) {
    const t = this.t, w = 1 - ss(0.22, 0.42, m.stateTime), k = Math.exp(-m.stateTime * 3), ph = this.time * 15;
    tmp.set(K.stumble); if (!this.lead) mirror(tmp); mixRange(t, tmp, w * 0.85, 0, LEG);
    for (const i of [0, 1]) { const o = ARM + i * 10; t[o + AP] += Math.sin(ph + i * 2.2) * 60 * DEG * w * k; t[o + AA] += Math.cos(ph + i * 2.2) * 26 * DEG * w * k; }
    t[BR] += Math.sin(ph * 0.55) * 8 * DEG * w * k;
  }

  // ---------------------------------------------------------------- blending
  /** While the body still has to turn over (a roll or somersault that was cut short) it stays tucked, and the legs of a free pose turn with it. */
  private turnOver(left: number) {
    if (Math.abs(left) < 0.02) return; const keep = this.t[FL];
    if (this.mode === 'air' && this.flipT < 0) mix(this.t, K.tuck, ss(0.5, 2.2, Math.abs(left)) * 0.9);
    // on to a wall or an edge in the middle of a turn: first finish it tucked, then reach out
    else if (Math.abs(left) > 0.6 && (this.mode === 'wallrun' || this.mode === 'climb' || this.mode === 'cling' || this.mode === 'ledge')) {
      mixRange(this.t, K.tuck, 1, LEG, N); for (const l of this.leg) { l.fk = true; l.wall = false; l.contact = 0; l.toe = 0; } for (const h of this.hand) if (Math.abs(left) > 1.2) h.on = false;
    }
    this.t[FL] = keep; this.turnLegs(left);
  }
  private turnLegs(left: number) {
    if (Math.abs(left) < 0.02 || !(this.leg[0].fk || this.leg[1].fk)) return; const { t, sk } = this, keep = t[FL]; t[FL] = keep + left; sk.body(t);
    for (const l of this.leg) if (l.fk) sk.legFK(l.i, t, l.ankle, l.q);
    t[FL] = keep;
  }
  private halfTurn = 0;
  private blend(dt: number, changed: boolean) {
    const { t, off, offV, cur, curV, tPrev } = this;
    if (this.fresh) {
      cur.set(t); off.fill(0); offV.fill(0); curV.fill(0); this.susp.set(0); this.leanP.set(0); this.leanR.set(0); this.stepOff = 0; this.pendV = false; this.hard = 0;
      for (const l of this.leg) { if (l.contact) this.plant(l); l.off.set(0, 0, 0); l.offV.set(0, 0, 0); l.rot.set(0, 0, 0); l.rotV.set(0, 0, 0); l.A.copy(l.ankle); l.Q.copy(l.q); l.locked = false; l.step = 0; l.res = 0; l.vA.set(0, 0, 0); }
      for (const h of this.hand) h.w = 0; tPrev.set(t); return;
    }
    if (this.pendV) { // now the speed of the new target is known
      for (let i = 0; i < N; i++) { let d = t[i] - tPrev[i]; if (i === FL || i === TW) d = wrapPi(d); offV[i] -= clamp(d / dt, -14, 14); }
      this.pendV = false;
    }
    if (changed || this.kick > 0) {
      if (this.kick > 0) this.half = this.kick;
      const go = dt * (1 - Math.exp((-1.678 / this.half) * dt)); // with the fade's own step this moves on at exactly the old speed, at any frame rate
      const fly = this.mode === 'air' || this.mode === 'dash' || this.mode === 'wallrun' || this.mode === 'climb' || this.mode === 'cling' || this.mode === 'ledge';
      const over = (i: number) => { let d = wrapPi(cur[i] + curV[i] * go - t[i]); if (fly && d * curV[i] > 0 && Math.abs(curV[i]) > 4 && Math.abs(d) > 0.9) d -= Math.sign(d) * TAU; return d; }; // turning already: on around, not back
      const left = over(FL); this.halfTurn = Math.max(this.half, Math.abs(left) * 0.028); this.turnOver(left);
      for (let i = 0; i < N; i++) {
        const d = i === FL ? left : i === TW ? over(i) : cur[i] + curV[i] * go - t[i];
        off[i] = d; offV[i] = curV[i];
      }
      this.pendV = true; for (const i of [0, 1]) { const o = ARM + i * 10; this.halfArm[i] = Math.max(this.half, Math.max(Math.abs(off[o + AP]), Math.abs(off[o + AA])) * 0.017); } // a big swing of the arm takes a little longer
      for (const l of this.leg) { if (l.contact) this.plant(l); if (l.locked && l.contact === 1) continue; l.locked = false; l.off.copy(l.A).addScaledVector(l.vA, go).sub(l.ankle); l.offV.copy(l.vA).multiplyScalar(Math.abs(this.fin[FL]) > 0.3 ? 0 : 0.6); logQ(tq.copy(l.q).invert().premultiply(l.Q), l.rot); l.rotV.set(0, 0, 0); l.res = 0; }
    }
    else { this.turnOver(off[FL]); for (let i = 0; i < N; i++) { // a target that jumps on its own is blended too
      if (i === HX || i === HY || i === HZ || i === SQ) continue; let d = t[i] - tPrev[i]; if (i === FL || i === TW) d = wrapPi(d); const lim = dt * 26; if (Math.abs(d) > lim) off[i] -= d - Math.sign(d) * lim;
    } }
    tPrev.set(t);
    const w = 1.678 / this.half, z = T.servo, wd = w * Math.sqrt(1 - Math.min(z, 0.999) ** 2);
    const E = Math.exp(-w * dt), a1 = E * (1 + w * dt), a2 = E * dt, a3 = -E * w * w * dt, a4 = E * (1 - w * dt);
    const ws = w * 1.15, zd = Math.min(z, 0.999), Es = Math.exp(-zd * ws * dt), wq = ws * Math.sqrt(1 - zd * zd), cs = Math.cos(wq * dt), sn = Math.sin(wq * dt), b1 = Es * (cs + ((zd * ws) / wq) * sn), b2 = Es * (sn / wq), b3 = -Es * ((ws * ws) / wq) * sn, b4 = Es * (cs - ((zd * ws) / wq) * sn); void wd;
    const C = this.armC; for (const i of [0, 1]) { const q = (1.678 / Math.max(this.half, this.halfArm[i])) * 1.15, r = q * Math.sqrt(1 - zd * zd), E1 = Math.exp(-zd * q * dt), co = Math.cos(r * dt), si = Math.sin(r * dt), o = i * 4; C[o] = E1 * (co + ((zd * q) / r) * si); C[o + 1] = E1 * (si / r); C[o + 2] = -E1 * ((q * q) / r) * si; C[o + 3] = E1 * (co - ((zd * q) / r) * si); }
    for (let i = 0; i < N; i++) {
      const x = off[i], v = offV[i];
      if (i >= ARM && i < LEG) { const o = i < ARM + 10 ? 0 : 4; off[i] = C[o] * x + C[o + 1] * v; offV[i] = C[o + 2] * x + C[o + 3] * v; }
      else if (i === FL) { const q = 1.678 / Math.max(this.half, this.halfTurn), e1 = Math.exp(-q * dt); off[i] = e1 * ((1 + q * dt) * x + dt * v); offV[i] = e1 * (-q * q * dt * x + (1 - q * dt) * v); }
      else if (ARMS_HEAD[i]) { off[i] = b1 * x + b2 * v; offV[i] = b3 * x + b4 * v; } else { off[i] = a1 * x + a2 * v; offV[i] = a3 * x + a4 * v; }
      const c1 = t[i] + off[i]; let d = c1 - cur[i]; if (i === FL || i === TW) d = wrapPi(d); curV[i] = lerp(curV[i], clamp(d / dt, -30, 30), 0.7); cur[i] = c1;
    }
    this.turnLegs(off[FL]);
    for (const l of this.leg) { fade(l.off, l.offV, a1, a2, a3, a4); fade(l.rot, l.rotV, a1, a2, a3, a4); }
  }

  private springs(dt: number, m: Motion) {
    const f = this.fin; f.set(this.cur); const gr = m.grounded, loco = this.mode === 'loco';
    // lean into acceleration and turns
    const am = T.leanAccelMax * DEG, pT = loco ? clamp(this.af * T.leanAccel * DEG, -am, am) : 0;
    const lat = loco || this.mode === 'slide' ? clamp((this.vs * m.turnRate) / 9.81, -3, 3) : 0, rT = clamp(-Math.atan(lat * T.leanTurn), -T.leanTurnMax * DEG, T.leanTurnMax * DEG);
    const lp = this.leanP.step(pT, dt, T.leanFreq * 1.3, 0.8), lr = this.leanR.step(rT, dt, T.leanFreq, 0.78);
    f[BP] += lp * 0.7; f[SP] += lp * 0.3; f[HZ] -= Math.sin(lp) * 0.16; f[BR] += lr * 0.8; f[SR] += lr * 0.3; f[HX] += Math.sin(lr) * 0.34; f[DR] -= lr * 0.35; f[NR] -= lr * 0.25;
    f[HY] -= Math.abs(lr) * 0.06;
    // leg springs
    const raw = this.susp.step(0, dt, T.landFreq, T.landDamp), x = raw > 0 ? T.landMax * (1 - Math.exp(-raw / T.landMax)) : Math.max(raw, -0.05), want = gr && this.mode !== 'roll' && this.mode !== 'slide' ? 1 : this.mode === 'slide' ? 0.12 : 0, on = this.give = want > this.give ? want : damp(this.give, want, 0.05, dt); // a landing that turns into a roll or a jump lets go of the springs over a few frames
    const sq = x * on; f[HY] -= sq; f[SQ] += clamp(sq * T.torsoSquash, -0.012, 0.05); f[BP] += sq * 1.15; f[SP] += sq * 0.7; f[CP] += sq * 0.4; f[HZ] += sq * 0.32;
    const nd = this.nod.step(0, dt, 2.8, 0.42); f[NP] += nd * 0.5; f[DP] += nd * 0.4;
    for (const i of [0, 1]) { const o = ARM + i * 10; f[o + AA] += sq * 1.3; f[o + AS] -= clamp(nd, -0.5, 0.5) * 0.25; f[o + AP] -= sq * 0.8; }
    f[HY] += this.stepOff - this.late + this.hipG;
    f[LEG + KO] += sq * 1.2; f[LEG + 6 + KO] += sq * 1.2;
  }

  // ---------------------------------------------------------------- feet
  private legs(dt: number, m: Motion) {
    for (const l of this.leg) {
      if (this.front < 1 && !l.wall) this.before(l.contact ? l.base : l.ankle, 0.19);
      if (l.contact) this.plant(l);
      if (l.contact !== 1) l.skip = false;
      const px = l.A.x, py = l.A.y, pz = l.A.z;
      if (!l.locked && !this.fresh) { // no foot is faster than a leg can swing: the rest of a sudden change is caught up later
        e.copy(l.ankle).add(l.off).sub(l.A); const go = e.length(), max = dt * (this.mode === 'loco' ? Math.max(11, this.vs * 2) : Math.max(12, this.vs)); if (go > max) l.off.addScaledVector(e, max / go - 1);
        expQ(l.rot, tq2); tq.copy(l.q).premultiply(tq2); const turn = tq.angleTo(l.Q), most = dt * 42; if (turn > most) { tq.slerp(l.Q, 1 - most / turn); logQ(tq2.copy(l.q).invert().premultiply(tq), l.rot); }
      }
      l.toeNow = damp(l.toeNow, l.toe, 0.014, dt); tq.identity();
      let grip = l.contact === 1 && !l.skip;
      if (grip && !l.locked) { const up = l.off.dot(n0.set(0, 1, 0).applyQuaternion(l.F)); if (up > (l.wall ? 0.07 : 0.28) || (!l.wall && l.off.lengthSq() - up * up > (this.mode === 'stance' ? 0.36 : 0.16))) grip = false; } // not there yet
      if (grip && !l.locked && !l.wall && l.A.distanceTo(this.sk.P[l.i ? B.thigh_R : B.thigh_L]) < LEGMIN * 1.04) grip = false; // right under the hip: no leg to stand on
      if (grip && l.locked && !l.wall && this.mode === 'loco' && l.planted > 0.03 && (this.sk.ankleBend[l.i] < -62 * DEG || this.sk.ankleBend[l.i] > 54 * DEG || Math.abs(wrapPi(Math.atan2(l.lockF.y, l.lockF.w) * 2 - this.yaw)) > T.pivotMax * DEG)) { grip = false; l.skip = true; } // turned or passed too far over it
      l.loose = l.contact === 1 && grip ? 0 : Math.min(1, l.loose + dt / 0.1);
      if (grip) {
        if (!l.locked) {
          // take the foot exactly where it is now and hold that point of the world
          l.A.copy(l.ankle).add(l.off); expQ(l.rot, tq2); l.Q.copy(l.q).premultiply(tq2);
          this.lock(l);
        }
        this.toLocal(l.lockP, a); this.localQ(l.lockF, l.F); // F, base now in this frame's character space
        n0.set(0, 1, 0).applyQuaternion(l.F);
        { const was = l.rot.length(), keep = Math.pow(2, -dt / 0.018); l.rot.multiplyScalar(was * (1 - keep) > dt * 24 ? 1 - (dt * 24) / was : keep); } /* set down at a steep tilt: it levels out over a few frames */ l.res *= Math.pow(2, -dt / 0.012);
        l.q.copy(l.F); mulX(l.q, l.pitch); expQ(l.rot, tq2); l.Q.copy(l.q).premultiply(tq2);
        const hb = b.copy(BALL).applyQuaternion(l.Q).dot(n0), hh = c.copy(HEEL).applyQuaternion(l.Q).dot(n0), p = hb <= hh ? BALL : HEEL;
        l.A.copy(a).add(b.set(0, 0, p.z).applyQuaternion(l.F)).addScaledVector(n0, l.res).sub(c.copy(p).applyQuaternion(l.Q));
        // the target this frame, to fade from when the foot lifts
        const T0 = e.copy(l.ankle); l.off.copy(l.A).sub(T0); l.offV.set(0, 0, 0);
        l.planted += dt;
        if (!l.told && Math.abs(l.res) < 0.03) { l.told = true; this.toWorld(a, b); this.toWorldDir(n0, c); if (this.modeT > 0 || this.mode !== 'stance' || this.landT < 0.3) this.env.footstep?.(l.i, b, c, l.surf, m.vel.length(), l.wall); }
        const far = (l.wall || this.mode === 'skid') && l.A.distanceTo(this.sk.P[l.i ? B.thigh_R : B.thigh_L]) > LEGMAX * (l.wall ? 0.985 : 1.03);
        const drift = Math.hypot(l.off.x, l.off.y * 0.5, l.off.z); if (far || ((this.mode === 'loco' || this.mode === 'skid') && l.planted > 0.02 && this.sk.over[l.i] > 0.012) || drift > (this.mode === 'stance' ? 0.62 : l.wall ? 0.7 : 0.42)) { l.locked = false; l.skip = true; }
      } else {
        if (l.locked) { logQ(tq.copy(l.q).invert().premultiply(l.Q), l.rot); l.rotV.set(0, 0, 0); } // the foot kept its heading on the ground: carry that over
        l.locked = false; l.planted = 0;
        l.A.copy(l.ankle).add(l.off); expQ(l.rot, tq2); l.Q.copy(l.q).premultiply(tq2);
        if (this.mode === 'loco' && !l.wall) { const H = this.sk.P[l.i ? B.thigh_R : B.thigh_L], dx = l.A.x - H.x, dz = l.A.z - H.z, h2 = 0.148 - dx * dx - dz * dz; if (h2 > 0) l.A.y = Math.min(l.A.y, H.y - Math.sqrt(h2)); } // uphill: a folded leg still has the shin below the hip
        // legs never cross in the air, feet never go through the floor
        if (!l.wall && (this.mode === 'loco' || this.mode === 'stance' || this.mode === 'skid')) l.A.x = lerp(l.A.x, l.s * Math.max(l.s * l.A.x, 0.012), l.loose * l.loose);
        if (m.grounded && !l.wall && this.mode !== 'roll') { const low = Math.min(b.copy(BALL).applyQuaternion(l.Q).y, c.copy(HEEL).applyQuaternion(l.Q).y), under = this.under(l, l.A.x, l.A.z) - (l.A.y + low); if (under > 0) l.A.y += under * (under > 0.2 ? Math.min(1, l.loose * 2.5) : 1); }
        if (this.front < 1 && !l.wall) this.before(l.A, 0.19);
        this.onTop(l, dt);
      }
      l.vA.set((l.A.x - px) / dt, (l.A.y - py) / dt, (l.A.z - pz) / dt).clampLength(0, 16);
    }
  }
  /** Rolls and vaults follow their pose: a foot that would be inside a crate, a kerb or the edge he comes from is lifted on top of it. */
  private onTop(l: Leg, dt: number) {
    if (this.mode === 'roll') for (const p of FEET) { // toes and heels stay on this side of a wall ahead or beside him
      b.copy(p).applyQuaternion(l.Q).add(l.A); if (this.front < 1) { const n = this.frontN, s = b.x * n.x + (b.z + this.front) * n.z - 0.03; if (s < 0) { l.A.x -= n.x * s; l.A.z -= n.z * s; } }
      for (let k = 0; k < this.np; k++) { const q = this.planes[k], s = q.d + 0.03 - b.dot(q.n); if (Math.abs(q.n.x) > 0.75 && s > 0 && s < 0.4) l.A.addScaledVector(q.n, s); }
    }
    let go = 0; if (this.env.ground && !this.fresh && (this.mode === 'roll' || this.mode === 'vault' || this.mode === 'mantle')) for (const p of FEET) { this.toWorld(b.copy(p).applyQuaternion(l.Q).add(l.A), a); if (this.env.ground(a.x, a.y + 0.55, a.z, 0.55, this.gh) && this.gh.n.y > 0.5) go = Math.max(go, this.gh.y - a.y); }
    l.lift = go > l.lift ? Math.min(go, l.lift + dt * 9) : damp(l.lift, go, 0.03, dt); if (l.lift > 0.002) l.A.y += l.lift;
  }
  private localQ(w: Quaternion, o: Quaternion) { tq3.set(0, Math.sin(-this.yaw / 2), 0, Math.cos(this.yaw / 2)); return o.copy(tq3).multiply(w); }
  private lock(l: Leg) {
    if (!l.wall && this.mode === 'loco' && this.env.ground) { // the last look at the ground was one frame and up to 30 cm ago (start of a ramp, a kerb): where he really steps counts
      const w = this.toWorld(l.base, a), fx = -this.sy, fz = -this.cy; let y = -9;
      for (const s of FOOT_AT) { const x = w.x + fx * s, z = w.z + fz * s; if (!this.env.ground(x, w.y + 0.42, z, 0.85, this.gh)) continue; const g = this.gh, h = g.y + (g.n.x * (x - w.x) + g.n.z * (z - w.z)) / g.n.y; if (h > y + 0.004) { y = h; n0.copy(g.n); } }
      const dy = y - w.y; if (Math.abs(dy) > 0.004 && Math.abs(dy) < 0.32) { l.base.y += dy; l.gr += dy; l.gy += dy; l.gn.copy(n0); this.groundFrame(l, 6 * DEG); }
    }
    const n = n0.set(0, 1, 0).applyQuaternion(l.F), hb = b.copy(BALL).applyQuaternion(l.Q).dot(n), hh = c.copy(HEEL).applyQuaternion(l.Q).dot(n), p = hb <= hh ? BALL : HEEL;
    // foot heading kept from the real foot, tilt from the surface
    a.set(0, 0, -1).applyQuaternion(l.Q); if (Math.abs(a.dot(n)) < 0.92) frameQ(l.F, n, a);
    b.copy(p).applyQuaternion(l.Q).add(l.A); a.set(0, 0, p.z).applyQuaternion(l.F); b.sub(a); // where the flat foot would be
    const h = b.dot(n) - l.base.dot(n); b.addScaledVector(n, -h); l.res = clamp(h, l.wall ? -0.25 : 0, 0.35);
    this.toWorld(b, l.lockP); tq3.set(0, Math.sin(this.yaw / 2), 0, Math.cos(this.yaw / 2)); l.lockF.copy(tq3).multiply(l.F);
    l.q.copy(l.F); mulX(l.q, l.pitch); logQ(tq.copy(l.q).invert().premultiply(l.Q), l.rot); l.rotV.set(0, 0, 0);
    l.locked = true; l.told = false; l.planted = 0;
  }

  // ---------------------------------------------------------------- head
  /** Calm and something small near by: a short glance, then none for a while. */
  private small: { x: number; y: number; z: number } | null = null; private smallT = 9; private smallW = 0; private smallEnd = 0; private smallNext = 0;
  private notice(dt: number, m: Motion) {
    const still = this.mode === 'stance', calm = m.grounded && !this.dead && m.state !== 'charge' && !this.act && !this.gest && this.landT > 0.4 && this.glanceT >= 1 && (still || (this.mode === 'loco' && !this.low && this.vs < T.curiousMax && Math.abs(m.turnRate) < 1.2));
    const seen = (p: { x: number; y: number; z: number }, side: number) => { this.toLocal(e.set(p.x, p.y, p.z), e); return -e.z > Math.abs(e.x) * side && e.x * e.x + e.z * e.z > 0.8; };
    this.smallT += dt; if (calm && this.env.curious && this.smallT > this.smallNext && !(this.tick & 7)) { const p = this.env.curious((q) => seen(q, 0.4)); if (p) { this.small = p; this.smallT = 0; this.smallEnd = still ? 2.1 : 1; this.smallNext = this.smallEnd + 2.5 + 4 * hash(this.tick); } }
    const on = calm && this.small && this.smallT < this.smallEnd && seen(this.small, 0.12); if (!on && this.smallT < this.smallEnd) this.smallT = this.smallEnd; this.smallW = damp(this.smallW, on ? 1 : 0, 0.05, dt); if (this.smallW < 0.01 && !on) this.small = null;
  }
  private look(dt: number, m: Motion) {
    const f = this.fin; let yaw = 0, pitch = 0, w = 1; const mode = this.mode;
    const at = (p: Vector3, k: number) => { this.toLocal(p, a); a.y -= 1.5; const d = Math.hypot(a.x, a.z); if (d + Math.abs(a.y) < 0.3) return; yaw = lerp(yaw, d < 0.4 ? 0 : clamp(Math.atan2(-a.x, Math.max(-a.z, Math.abs(a.x) * 0.25)), -1.3, 1.3), k); pitch = lerp(pitch, Math.max(Math.atan2(a.y, Math.max(d, 0.2)), -0.62), k); };
    if (mode === 'loco') { yaw = clamp(m.turnRate * T.lookTurn, -0.9, 0.9); pitch = -0.02; const p = this.env.interest?.(); if (p && this.vs > 3) { this.toLocal(p, b); if (b.z < -4 && Math.abs(b.x) < -b.z) at(p, 0.45); } }
    else if (mode === 'stance') { yaw = this.actYaw; pitch = this.actPitch; if (m.state === 'charge') pitch = 0.34 + 0.2 * m.charge; else if (!this.act && !this.gest) { const p = this.env.interest?.(); if (p) { at(p, 0.62); yaw = clamp(yaw, -0.62, 0.62); } yaw += noise(this.time * 0.5, 21) * 0.25; pitch += noise(this.time * 0.4, 22) * 0.1; } }
    else if (mode === 'air' || mode === 'dash') { pitch = clamp(Math.atan2(this.vy, Math.max(m.speed, 4)) * 0.6, -0.7, 0.8); if (m.landing && this.vy < 6) at(m.landing, ss(6, -4, this.vy) * 0.75); if (this.flipT >= 0) w = 1 - bump(this.flipT / this.flipDur) * 0.95; }
    else if (mode === 'ledge' || mode === 'cling' || mode === 'climb') { pitch = 0.6; yaw = noise(this.time * 0.6, 3) * 0.5; }
    else if (mode === 'mantle' || mode === 'vault') pitch = -0.1; else if (mode === 'skid') { yaw = 0; pitch = -0.1; } else if (mode === 'slide') pitch = 0.02; else if (mode === 'roll') w = 0;
    this.notice(dt, m); if (this.small && this.smallW > 0.01) at(e.set(this.small.x, this.small.y, this.small.z), this.smallW * (mode === 'stance' ? 0.8 : 0.62)); // a firefly, a pigeon
    if (this.glanceT < 1 && (mode === 'loco' || mode === 'air' || mode === 'dash' || mode === 'skid') && w > 0.5) at(this.glanceP, 0.85 * ss(0, 0.12, this.glanceT) * (1 - ss(0.65, 1, this.glanceT))); // the lamp he just lit, in passing
    if (this.dead) w = 0;
    const y = this.lookY.step(yaw, dt, T.lookFreq, 0.75), p = this.lookP.step(pitch, dt, T.lookFreq, 0.8);
    if (w <= 0.001) return;
    // chest rotation of the final pose, then what the neck and head must add
    const q = this.chestQ(f, tq); a.set(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)).applyQuaternion(tq2.copy(q).invert());
    const ly = clamp(Math.atan2(-a.x, Math.max(-a.z, 0.35)), -72 * DEG, 72 * DEG), lp = clamp(Math.asin(clamp(a.y, -1, 1)), -40 * DEG, 40 * DEG);
    f[NY] = lerp(f[NY], ly * 0.42 + f[NY] * 0.2, w); f[DY] = lerp(f[DY], ly * 0.58 + f[DY] * 0.2, w); f[NP] = lerp(f[NP], -lp * 0.4 + f[NP] * 0.25, w); f[DP] = lerp(f[DP], -lp * 0.6 + f[DP] * 0.25, w);
    // keep the head level when the body tilts
    e.set(1, 0, 0).applyQuaternion(q); const tilt = Math.asin(clamp(e.y, -1, 1)); f[NR] += clamp(tilt, -0.5, 0.5) * 0.38 * w; f[DR] += clamp(tilt, -0.5, 0.5) * 0.38 * w;
  }
  private chestQ(p: Pose, q: Quaternion) {
    q.set(0, Math.sin(p[BY] / 2), 0, Math.cos(p[BY] / 2)); if (p[FL]) { mulY(q, p[TI]); mulX(q, -p[FL]); mulY(q, -p[TI]); }
    mulX(q, -p[BP]); mulZ(q, -p[BR]); mulY(q, p[TW]); mulY(q, p[SY]); mulX(q, -p[SP]); mulZ(q, -p[SR]); mulY(q, p[CY]); mulX(q, -p[CP]); mulZ(q, -p[CR]); return q;
  }

  // ---------------------------------------------------------------- put it together
  private finish(dt: number, m: Motion) {
    const f = this.fin, sk = this.sk; limits(f);
    for (const l of this.leg) { sk.ankle[l.i].copy(l.A); sk.footQ[l.i].copy(l.Q); sk.toe[l.i] = l.toeNow; sk.free[l.i] = l.contact === 2 ? 0 : l.loose; }
    sk.whip = this.fresh ? 9 : dt * 30; sk.begin();
    // lower the hips when a planted foot would otherwise be pulled off its spot
    sk.body(f); let need = 0;
    for (const l of this.leg) if (l.locked || l.contact === 2) {
      const H = sk.P[l.i ? B.thigh_R : B.thigh_L], dx = H.x - l.A.x, dz = H.z - l.A.z, dy = H.y - l.A.y, lim = LEGMAX * 0.996, h2 = lim * lim - dx * dx - dz * dz;
      if (dx * dx + dy * dy + dz * dz > lim * lim) need = Math.max(need, h2 > 0.01 ? dy - Math.sqrt(h2) : 0.12);
    }
    if (this.mode === 'wallrun' || this.mode === 'climb' || this.mode === 'cling' || this.mode === 'ledge') need = 0;
    // and never so low that a knee would have to fold further than it can
    let rise = 0, slack = 0.4; for (const l of this.leg) if (l.locked || (!l.wall && (l.contact === 2 || this.mode === 'loco'))) {
      const H = sk.P[l.i ? B.thigh_R : B.thigh_L], dx = H.x - l.A.x, dz = H.z - l.A.z, dy = H.y - l.A.y, lim = LEGMIN * 1.01, h2 = lim * lim - dx * dx - dz * dz;
      if (h2 > 0) { rise = Math.max(rise, Math.sqrt(h2) - dy); slack = Math.min(slack, Math.max(0, dy - Math.sqrt(h2))); }
    }
    f[HY] += Math.min(rise, 0.4);
    this.reach = Math.max(clamp(need, 0, 0.35), damp(this.reach, 0, 0.03, dt)); f[HY] -= this.reach;
    // hands
    for (const h of this.hand) {
      if (!h.on && h.live) { // let go: from here on the arm swings freely, starting from exactly how it was
        const o = ARM + h.i * 10; h.live = false; sk.readArm(h.i, tmp2); let big = 0;
        for (const k of [AP, AA, AT, AE]) { const d = tmp2[o + k] - this.t[o + k]; this.off[o + k] = d; this.offV[o + k] = 0; this.cur[o + k] = f[o + k] = tmp2[o + k]; this.curV[o + k] = 0; big = Math.max(big, Math.abs(d)); }
        this.halfArm[h.i] = Math.max(this.half, big * 0.0135);
      }
      h.w = h.on ? Math.min(1, h.w + dt / ((0.075 + 0.035 * sk.arc[h.i]) * h.ease)) : Math.max(0, h.w - dt / (0.13 * Math.max(1, h.ease * 0.7))); sk.armFree[h.i] = h.touch && h.on ? 0 : 1; const w = h.w * h.w * (3 - 2 * h.w); sk.handW[h.i] = h.on ? w : 0; sk.handQW[h.i] = h.on ? w : 0; sk.relW[h.i] = h.on ? 0 : w;
      if (h.w <= 0) { h.told = h.touch = h.live = false; h.shift.set(0, 0, 0); continue; }
      this.toLocal(h.p, a); if (h.live && h.on) { b.copy(h.p).sub(h.last); if (b.lengthSq() > 0.03 && a.distanceToSquared(h.lastL) > 0.03) { h.shift.sub(b); if (b.lengthSq() > 0.1) h.told = h.touch = false; } } // new grip: the hand travels there
      h.last.copy(h.p); h.lastL.copy(a); h.shift.multiplyScalar(Math.pow(2, -dt / 0.026)); a.add(this.toLocalDir(h.shift, b)); this.toLocalDir(h.n, n0); this.toLocalDir(h.f, b); b.addScaledVector(n0, -b.dot(n0)).normalize();
      const x = c.copy(n0).multiplyScalar(h.s), y = e.copy(b).negate(); basisQ(sk.handQ[h.i], x, y);
      // where the wrist sits seen from the contact point; changes of grip turn over quickly but never jump
      ed.set(0, 0, 0).addScaledVector(n0, h.hook ? 0.03 : 0.034).addScaledVector(b, h.hook ? -0.112 : -0.06);
      if (!h.on) { f[ARM + h.i * 10 + FC] = lerp(f[ARM + h.i * 10 + FC], h.curl * DEG, w); continue; }
      if (!h.live) { h.q.copy(sk.handQ[h.i]); h.d.copy(ed); h.live = true; } else { const k = 1 - Math.pow(2, -dt / 0.022); h.q.slerp(sk.handQ[h.i], k); h.d.lerp(ed, k); }
      sk.handQ[h.i].copy(h.q); sk.hand[h.i].copy(a).add(h.d);
      f[ARM + h.i * 10 + FC] = lerp(f[ARM + h.i * 10 + FC], h.curl * DEG, w); if (h.hook) f[ARM + h.i * 10 + AS] = lerp(f[ARM + h.i * 10 + AS], 22 * DEG, w);
    }
    sk.solve(f);
    // the edge is further than the arms: pull the body to the hands
    let up = 0, down = 0; if (this.mode === 'mantle' || this.mode === 'ledge' || this.mode === 'vault' || this.mode === 'stance') for (const h of this.hand) if (h.on) { const S = sk.P[h.i ? B.upperarm_R : B.upperarm_L]; a.copy(sk.hand[h.i]).sub(S); const over = a.length() - ARMMAX * 0.985; if (over > 0 && over < 0.5) { if (a.y > 0) up = Math.max(up, over * 1.05); else down = Math.min(down, -over * 0.9); } }
    this.lift = damp(this.lift, clamp(up || down, -Math.min(0.25, slack), 0.75), this.mode === 'stance' ? 0.055 : up || down ? 0.018 : 0.05, dt); // let go: he comes back slowly
    if (this.lift < -slack) this.lift = -slack;
    let again = false; if (Math.abs(this.lift) > 0.002) { const bend = this.mode === 'stance' ? Math.min(0, this.lift + 0.06) : 0; f[HY] += this.lift - bend; f[SP] -= bend * 1.5; f[CP] -= bend * 1.1; again = true; } // standing: the hips do the first 6 cm, the back the rest
    if (this.mode === 'roll' || this.rollW > 0.01 || Math.abs(this.seat.x) > 0.004) {
      const on = this.mode === 'roll', up = on && this.rollS > ROLL_UP, fl = m.grounded ? Math.max(this.leg[0].gr, this.leg[1].gr, 0) : 0; this.rollW = damp(this.rollW, on ? 1 : 0, 0.02, dt);
      this.rollY = this.rollW < 0.3 && this.modeT < 0.03 ? fl : damp(this.rollY, fl, 0.03, dt); const low = this.rollY - this.lowest(!up && on); // he rolls on what carries him, not on what is under a foot that sticks out over an edge
      let d: number; if (on && !up) { d = clamp(low, -0.35, 0.5) * this.rollW; this.seat.v = clamp((d - this.seat.x) / dt, -2, 2); this.seat.x = d; } else { d = this.seat.step(0, dt, 3, 1); if (on || this.rollW > 0.3) d = Math.max(d, Math.min(low, 0.5) * this.rollW); this.seat.x = d; } // getting up: the seat leaves the ground slowly and the legs open under it
      f[HY] += d; if (on) for (const l of this.leg) { const y = sk.ankle[l.i].y + d; sk.ankle[l.i].y = up ? Math.max(y, this.under(l, sk.ankle[l.i].x, sk.ankle[l.i].z) - Math.min(b.copy(BALL).applyQuaternion(l.Q).y, c.copy(HEEL).applyQuaternion(l.Q).y)) : y; l.dy = sk.ankle[l.i].y - l.A.y; } again = true;
      if (up) for (const l of this.leg) { const H = sk.P[l.i ? B.thigh_R : B.thigh_L], A = sk.ankle[l.i], dy = H.y + d - A.y, h2 = LEGMIN * LEGMIN * 1.05 - (H.x - A.x) ** 2 - dy * dy; if (h2 > 0) A.z = lerp(A.z, Math.min(A.z, H.z - Math.sqrt(h2)), ss(0.36, 0.12, A.y - this.under(l, A.x, A.z))); l.dz = A.z - l.A.z; } } // a seat this low has the feet in front of it: a knee folds only so far
    if (again) sk.solve(f);
    if (this.mode === 'roll' && this.rollS > ROLL_UP) { again = false; for (const l of this.leg) { const o = l.i ? B.foot_R : B.foot_L, u = this.under(l, sk.P[o].x, sk.P[o].z) - sk.P[o].y - Math.min(b.copy(BALL).applyQuaternion(sk.D[o]).y, c.copy(HEEL).applyQuaternion(sk.D[o]).y); if (u > 0.01) { sk.ankle[l.i].y = sk.P[o].y + u; l.dy = sk.ankle[l.i].y - l.A.y; again = true; } } if (again) sk.solve(f); } // the ankle bent less than asked: the shoe still stays on top of the ground
    this.keepOut(m);
    // a foot in the air that could not follow (top speed of hip and knee): go on from where it really is
    for (const l of this.leg) if (sk.free[l.i] > 0.5 && !l.fk && !this.fresh) { a.copy(sk.P[l.i ? B.foot_R : B.foot_L]).sub(sk.ankle[l.i]); if (a.lengthSq() > 1e-4 && a.lengthSq() < 0.09) { l.A.add(a); l.off.add(a); }
      const D = sk.D[l.i ? B.foot_R : B.foot_L]; if (D.angleTo(l.Q) > 1) { l.Q.copy(D); logQ(tq.copy(l.q).invert().premultiply(D), l.rot); l.rotV.set(0, 0, 0); } } // the ankle held it back: never round the wrong way
    // did the hands arrive, are they still in reach?
    for (const h of this.hand) if (h.on) {
      h.over = a.copy(sk.hand[h.i]).distanceTo(sk.P[h.i ? B.hand_R : B.hand_L]); const near = h.w > 0.9 && h.over < 0.02 && h.shift.lengthSq() < 0.0012;
      if (near && !h.touch) { h.touch = true; if (!h.told) { h.told = true; if (!h.quiet) this.env.handplant?.(h.i, h.p, m.surface); } }
      else if (h.touch && h.over > (this.mode === 'mantle' || this.mode === 'vault' ? 0.06 : 0.05)) { h.touch = false; if (!h.slide) { h.done = true; h.on = false; } }
    } else h.touch = false;
    for (const l of this.leg) { const ov = sk.ankleBend[l.i] - clamp(sk.ankleBend[l.i], -46 * DEG, 32 * DEG); const back = l.heel - damp(l.heel, 0, 0.05, dt), room = l.heel > 0 ? 32 * DEG - sk.ankleBend[l.i] : sk.ankleBend[l.i] + 46 * DEG; // it comes back only as far as the ankle has room, else it stutters
      const heel0 = l.heel; l.heel = l.locked ? clamp(ov ? l.heel + ov * 0.7 : l.heel - Math.sign(l.heel) * Math.min(Math.abs(back), Math.max(0, room) * 0.35), -0.6, 0.9) : damp(l.heel, 0, 0.03, dt); if (l.locked) l.heel = clamp(l.heel, heel0 - dt * 22, heel0 + dt * 22); }
    this.blinkT(dt);
  }
  /** Solid things near his arms, in character space: a plane each, `d` along the normal `n`. */
  private planes = [0, 1, 2, 3, 4].map(() => ({ n: new Vector3(), d: 0 })); private np = 0; private meetN = new Vector3();
  private plane(n: Vector3, d: number) { if (this.np < 5) { const p = this.planes[this.np++]; p.n.copy(n); p.d = d; } }
  /** A hand that is on its way or swings freely does not pass through walls, floors or the thing he climbs. */
  private keepOut(m: Motion) {
    if (this.fresh) return; const { sk, mode } = this; this.np = 0; let edgeTop = -99, edgeAt = 0, aside = 0, back = 0;
    if (m.grounded) this.plane(this.plL, (mode === 'roll' ? this.rollY : Math.min(this.leg[0].gr, this.leg[1].gr)) * this.plL.y);
    if (this.front < 1) { const d = this.front * this.frontN.z; this.plane(this.frontN, -d); if (mode === 'roll') { const go = clamp(lerp(0.5, T.rollRoom, ss(0.35, 0.6, this.rollS)) - d, 0, T.rollBack); aside += this.frontN.x * go; back = this.frontN.z * go; } }
    if (mode === 'wallrun' || mode === 'climb' || mode === 'cling') { this.toLocalDir(this.wallN, n0); n0.y = 0; if (n0.lengthSq() > 0.1) this.plane(n0.normalize(), -this.wd); }
    if (mode === 'air' && this.meet < 1.5) this.plane(this.meetN, this.meetD);
    if ((mode === 'vault' || mode === 'mantle' || mode === 'ledge') && m.ledgeNormal.lengthSq() > 0.1) { this.toLocal(this.edge(m, 0, 0, a), b); this.toLocalDir(n0, ed); edgeTop = b.y; edgeAt = b.dot(ed) - b.y * ed.y; }
    else if (this.env.wall && (mode === 'loco' || mode === 'air' || mode === 'dash' || mode === 'slide' || mode === 'roll')) for (const s of [-1, 1]) { // walls beside him
      a.copy(this.pos); a.y += mode === 'slide' || mode === 'roll' ? 0.35 : 1.1; b.set(this.cy * s, 0, -this.sy * s); const d = this.env.wall(a, b, 0.7, c); if (d > 0 && Math.abs(c.y) < 0.4) { this.toLocalDir(c, n0); n0.y = 0; n0.normalize(); this.plane(n0, s * d * n0.x); if (mode === 'roll') aside -= s * clamp(0.5 - d, 0, 0.17); }
    }
    this.aside = damp(this.aside, clamp(aside, -0.2, 0.2), 0.03, this.dtNow); this.back = damp(this.back, back, 0.02, this.dtNow);
    let again = false; const H = this.held; this.pushed[0] = this.pushed[1] = false;
    for (const h of this.hand) if (!h.touch) {
      const i = h.i, ha = i ? B.hand_R : B.hand_L, tip = i ? B.fingertips_R : B.fingertips_L; H[i].copy(sk.hand[i]); e.set(0, 0, 0);
      for (const which of [0, 1]) { b.copy(which ? sk.P[tip] : c.set(0, -0.08, 0).applyQuaternion(sk.D[ha]).add(sk.P[ha])).add(e); const room = which ? 0.012 : 0.045;
        for (let k = 0; k < this.np; k++) { const p = this.planes[k], go = p.d + room - b.dot(p.n); if (go > 0 && go < 0.5) { e.addScaledVector(p.n, go); b.addScaledVector(p.n, go); } }
        if (edgeTop > -90) { const go = edgeAt + room - (b.x * ed.x + b.z * ed.z), up = edgeTop + room - b.y; if (go > 0 && up > 0 && Math.min(go, up) < 0.4) { if (up < go) { e.y += up; b.y += up; } else { e.addScaledVector(ed, go); b.addScaledVector(ed, go); } } }
      }
      if (e.lengthSq() < 1e-6) continue; sk.hand[i].copy(sk.P[ha]).add(e); sk.handW[i] = 1; this.pushed[i] = true; again = true;
    }
    if (again) { sk.solve(this.fin); for (const i of [0, 1]) if (this.pushed[i]) sk.hand[i].copy(H[i]); }
  }
  private held = [new Vector3(), new Vector3()]; private pushed = [false, false]; private meet = 9; private meetD = 0;
  /** Eyes wide open: a long fall, a bump. 0..1 */ wide = 0;
  private rollW = 0; private rollY = 0;
  /** Lowest point of the body while rolling. */
  private seat = new Spring(2.7, 1);
  private lowest(feet: boolean) {
    const { P, D } = this.sk; let y = 9; const pt = (bone: number, x: number, yy: number, z: number, r: number) => { a.set(x, yy, z).applyQuaternion(D[bone]); y = Math.min(y, a.y + P[bone].y - r + (this.plL.x * (a.x + P[bone].x) + this.plL.z * (a.z + P[bone].z)) / this.plL.y); };
    pt(B.head, 0, 0.12, 0, 0.13); pt(B.chest, 0.17, 0.2, 0.09, 0.07); pt(B.chest, -0.17, 0.2, 0.09, 0.07); pt(B.chest, 0, 0.08, 0.1, 0.08); pt(B.hips, 0, 0.02, 0.07, 0.1); pt(B.hips, 0.1, 0, 0.02, 0.1); pt(B.hips, -0.1, 0, 0.02, 0.1);
    for (const s of ['L', 'R'] as const) { pt(B[`shin_${s}`], 0, 0, 0, 0.06); if (feet) { pt(B[`foot_${s}`], 0, -0.09, -0.12, 0); pt(B[`foot_${s}`], 0, -0.09, 0.07, 0); } pt(B[`forearm_${s}`], 0, 0, 0, 0.05); }
    return y;
  }
  private blinkT(dt: number) {
    this.blinkAt -= dt; if (this.blinkAt < 0) this.blinkAt = 1.6 + 3.6 * hash(this.tick); const b0 = this.blinkAt < 0.14 ? bump(this.blinkAt / 0.14) : 0;
    this.blink = Math.max(b0, this.dead ? 0.85 : 0, this.shut); this.shut = 0; this.squint = damp(this.squint, 0, 0.08, dt); this.wide = damp(this.wide, this.dead ? 0 : Math.max(ss(-15, -26, this.vy) * (this.mode === 'air' || this.mode === 'cling' ? 1 : 0), 1 - ss(0.1, 0.45, this.bonkT)), 0.04, dt); this.flameKick = damp(this.flameKick, 0, 0.12, dt);
  }
  /** Which foot leads, which variant, somersault or not, as one small number, for the ghost. */
  get code() { return this.lead + this.variant * 2 + (this.flipT >= 0 ? 8 : 0) + (this.count & 255) * 16; }
  /** Follow a recorded code; a difference is blended over, never a jump. */
  follow(code: number, phase: number, dt: number) {
    const lead = (code & 1) as 0 | 1, variant = (code >> 1) & 3, dp = phase - this.ph;
    if (this.mode === 'loco' || this.mode === 'wallrun') this.ph = frac(this.ph + (dp - Math.round(dp)) * Math.min(1, dt * 10));
    if (lead !== this.lead || variant !== this.variant) { this.lead = lead; this.variant = variant; this.kick = 0.05; }
    if (code & 8) { if (this.flipT === -1) this.flipT = 0; } else if (this.flipT >= 0 && this.flipT < 0.06) this.flipT = -1;
  }
  /** For checks: slip of planted feet etc. */
  get gait() { return this.g; }
  get suspension() { return this.susp.x; }
}
/** One exact step of a critically damped fade, for a vector and its speed. */
function fade(x: Vector3, v: Vector3, a1: number, a2: number, a3: number, a4: number) {
  const { x: px, y: py, z: pz } = x, { x: qx, y: qy, z: qz } = v;
  x.set(a1 * px + a2 * qx, a1 * py + a2 * qy, a1 * pz + a2 * qz); v.set(a3 * px + a4 * qx, a3 * py + a4 * qy, a3 * pz + a4 * qz);
}
/** From here on (0..1 of the roll) he gets up. */
const ROLL_UP = 0.71;
const easeCoil = (c1: number) => 1 - (1 - sat(c1)) ** 1.7;
const L = (f: Pose, i: number, lo: number, hi: number) => { const v = f[i]; f[i] = v < lo * DEG ? lo * DEG : v > hi * DEG ? hi * DEG : v; };
/** Joint limits from docs/ROBOT.md section 5. */
function limits(f: Pose) {
  L(f, SP, -13, 24); L(f, CP, -14, 22); L(f, SR, -13, 13); L(f, CR, -12, 12); L(f, SY, -20, 20); L(f, CY, -20, 20);
  L(f, NP, -24, 26); L(f, DP, -26, 26); L(f, NY, -34, 34); L(f, DY, -42, 42); L(f, NR, -15, 15); L(f, DR, -15, 15);
  for (let o = ARM; o < LEG; o += 10) { L(f, o + AP, -62, 178); L(f, o + AA, -12, 112); L(f, o + AE, 1, 140); L(f, o + WF, -60, 50); L(f, o + AS, -10, 25); L(f, o + AF, -15, 15); L(f, o + AT, -60, 60); L(f, o + WT, -80, 80); L(f, o + FC, 0, 80); }
}
