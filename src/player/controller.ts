// Glim's movement. A kinematic capsule stepped at a fixed 120 Hz. Owner: movement.
// Pure simulation: no DOM, no randomness, no wall clock, so tests and ghosts repeat exactly.
import * as THREE from 'three';
import type { CameraState, EventBus, InputState, MoveState, PlayerState, Surface } from '../core/types';
import { F_BOUNCE, F_KILL, F_NOLEDGE, F_NOWALL, F_ONEWAY, F_SOFT, makeHit, type PHit, type World } from '../physics/world';
import { T } from './tuning';

export interface ControllerDeps { input: InputState; player: PlayerState; world: () => World; cam: CameraState; bus: EventBus }

const V = () => new THREE.Vector3();
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const approach = (x: number, to: number, by: number) => (x < to ? Math.min(to, x + by) : Math.max(to, x - by));
export const wrap = (a: number) => { a = (a + Math.PI) % (2 * Math.PI); return a < 0 ? a + Math.PI : a - Math.PI; };
const smooth = (t: number) => t * t * (3 - 2 * t);
const F_EDGE = F_NOWALL | F_NOLEDGE; // both together, on a wall: the unseen edge of the world
const POW_ONE = [1], POW_FULL = [1, 1.05], POW_LOOK = [1, 1.05, 1.1, 1.16, 1.22], POW_SHORT = [1, 0.93, 0.86, 0.79, 0.72, 0.65];
const POW_ROOF = [1, 0.93, 0.86, 1.05, 1.1, 1.15];
/** How far below the middle of the view a roof edge may be and still be meant. The last two count only when the aimed arc would drop into the street: newcomers look at the sky over the roof they want. */
const LOOK_LOWER = [0, 0.07, 0.14, 0.21, 0.28];
/** Landing help: what to try, as shares of the largest correction (longer or shorter, sideways). */
const MAG_TRY: [number, number][] = [[0.4, 0], [-0.3, 0], [0, 0.4], [0, -0.4], [-0.55, 0], [0.75, 0], [0, 0.8], [0, -0.8], [-0.8, 0], [1, 0], [-1, 0], [-0.4, 0.5], [-0.4, -0.5]];
const WALK_Y = 0.64, STAND = 1.7, SKIN = 0.02;

interface Ledge { top: number; h: number; x: number; z: number; nx: number; nz: number; dist: number; depth: number; far: number; surface: Surface; stand: boolean }
interface Script { kind: 'vault' | 'mantle'; over: boolean; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; top: number; tUp: number; qUp?: number; T: number; dx: number; dz: number; exit: number; surface: Surface; tOut?: number; ox?: number; oz?: number }

export class Controller {
  // timers (seconds left)
  jumpBuf = 0; slideBuf = 0; dashBuf = 0; leapBuf = 0; coyote = 0; wallCoyote = 0; noWall = 0; noLedge = 0; dashCool = 0; slideCool = 0; bonkCool = 0;
  slideAge = 9; jumpAge = 9;
  cut = 1;                 // extra gravity when jump is let go early, by kind of jump
  held = false;            // jump still held since take-off: full height
  charging = false; chargeLatch = false; leapCharge = 0; fullSent = false;
  lostX = 0; lostZ = 0; lostT = 0;   // speed taken by a wall, given back when the way is free
  approachSpeed = 0;       // best horizontal speed in the last moments, for vaults and mantles
  climbUsed = false; climbLeft = 0; wallT = 0; wallMiss = 0; wallAway = 0; lastWallX = 0; lastWallZ = 0; freshWall = true;
  leapArc = false;         // using leap gravity
  dashX = 0; dashZ = 0; dashExit = 0; dashPeak = 0;
  script: Script | null = null;
  ledgeInfo: Ledge | null = null;
  safe = [V(), V(), V()]; safeYaw = [0, 0, 0]; safeT = 0;
  magX = 0; magZ = 0; magOn = false; private magStep = 0; private magBase = { y: 0, t: 0, ok: false };
  rollPerfect = false;
  /** Where a leap would land if released now (while charging), and points along it. */
  aim = { valid: false, point: V(), normal: V(), vel: V(), count: 0, points: new Float32Array(3 * 48), assisted: false, wall: false, blocked: false, /** in the air after a leap, and still on the way that was shown: point is where he is going */ flying: false, age: 0, charge: 0 };
  private aimTick = 0;
  // scratch
  private g2: PHit = makeHit(); private h: PHit = makeHit(); private h2: PHit = makeHit(); private g: PHit = makeHit(); private g3: PHit = makeHit();
  private wx = 0; private wz = 0; private wl = 0; // wish direction and length
  private headYaw = 0; private tick = 0; private groundFace = V(); private contactWall = false;
  private landP = V(); private landT = 0; private landOk = false; private landWalk = false;

  private d: ControllerDeps;
  constructor(d: ControllerDeps) { this.d = d; this.reset(); }
  private get p() { return this.d.player; }
  private get w() { return this.d.world(); }

  reset() {
    const p = this.p;
    this.jumpBuf = this.slideBuf = this.dashBuf = this.leapBuf = this.coyote = this.wallCoyote = this.noWall = this.noLedge = this.dashCool = this.slideCool = this.lostT = 0;
    this.charging = false; this.leapCharge = 0; this.held = false; this.script = null; this.ledgeInfo = null; this.climbUsed = false; this.leapArc = false; this.approachSpeed = 0; this.magOn = false; this.freshWall = true;
    p.charge = 0; p.flow = 0; p.airMoves = 1; p.height = STAND; p.grounded = false; p.airTime = 0; p.wallSide = 0; p.moveT = 0; p.landing = null; p.turnRate = 0;
    this.headYaw = p.yaw; this.aim.valid = false;
    for (let i = 0; i < 3; i++) { this.safe[i].copy(p.pos); this.safeYaw[i] = p.yaw; }
    this.set('air');
  }

  // ------------------------------------------------------------------ helpers
  private set(s: MoveState) {
    const p = this.p; if (p.state === s) return;
    const from = p.state; p.prevState = from; p.state = s; p.stateTime = 0;
    if (from === 'wallrun' && s !== 'wallrun') this.d.bus.emit('wallrunEnd', {});
    if (from === 'slide') { this.d.bus.emit('slideEnd', {}); this.slideCool = 0.45; }
    this.d.bus.emit('state', { from, to: s });
  }
  private hs() { return Math.hypot(this.p.vel.x, this.p.vel.z); }
  private setH(s: number) { const v = this.p.vel, c = Math.hypot(v.x, v.z); if (c > 1e-5) { v.x *= s / c; v.z *= s / c; } }
  private addFlow(x: number) { this.p.flow = clamp(this.p.flow + x, 0, 1); }
  private get top() { return lerp(T.runSpeed, T.flowSpeed, this.p.flow); }
  private ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, out = this.h) { return this.w.ray(out, ox, oy, oz, dx, dy, dz, max); }

  // ------------------------------------------------------------------ step
  step(dt: number) {
    const p = this.p, inp = this.d.input; this.tick++;
    if (!this.w.ready) { p.vel.set(0, 0, 0); return; }
    const locked = p.locked;
    // Stick in world space.
    const sy = Math.sin(this.d.cam.yaw), cy = Math.cos(this.d.cam.yaw);
    let mx = locked ? 0 : inp.move.x, my = locked ? 0 : inp.move.y; let ml = Math.hypot(mx, my); if (ml > 1) { mx /= ml; my /= ml; ml = 1; }
    if (ml < 0.12) ml = 0;
    this.wl = ml; this.wx = ml ? (-sy * my + cy * mx) / ml : 0; this.wz = ml ? (-cy * my - sy * mx) / ml : 0;

    if (this.slipT > 0) { this.slipT -= dt; if (ml > 0 && p.grounded) { if (this.upT > 0 && (this.goalX - p.pos.x) * this.slipX + (this.goalZ - p.pos.z) * this.slipZ < 0.03) { this.slipT = 0; p.vel.x = p.vel.z = 0; } else { this.wx = this.slipX; this.wz = this.slipZ; } } else this.slipT = this.upT = 0; }

    // Timers run down before new presses are read, so a press always gets its whole window.
    const scripted = p.state === 'vault' || p.state === 'mantle';
    if (!scripted) { this.jumpBuf -= dt; this.dashBuf -= dt; this.leapBuf -= dt; }
    this.slideBuf -= dt; this.coyote -= dt; this.wallCoyote -= dt; this.noWall -= dt; this.corner -= dt; this.noLedge -= dt; this.dashCool -= dt; this.slideCool -= dt; this.bonkCool -= dt; this.lostT -= dt; this.slideAge += dt; this.jumpAge += dt;
    const s0 = this.hs(); this.approachSpeed = Math.max(s0, this.approachSpeed - (p.state === 'wallrun' && p.wallSide === 0 ? 8 : 26) * dt); // remembered longer while running up a wall
    if (!locked) {
      if (inp.jumpPressed) { this.jumpBuf = T.jumpBuffer; this.jumpAge = 0; }
      if (inp.slidePressed) { this.slideBuf = 0.3; this.slideAge = 0; if (p.grounded && this.tick - this.landTick <= T.rollLate / dt + 1.5) this.lateRoll(); }
      if (inp.dashPressed) this.dashBuf = T.jumpBuffer;
      this.stepCharge(dt);
    } else { this.jumpBuf = this.dashBuf = this.slideBuf = this.leapBuf = 0; this.cancelCharge(); }
    if (!inp.jump || locked) this.held = false;

    p.stateTime += dt; this.contactWall = false; this.headHit = false; this.offT = p.grounded || this.script || p.state === 'wallrun' || p.state === 'wallslide' || p.state === 'ledge' ? 0 : this.offT + dt;
    if (this.script) this.stepScript(dt);
    else if (p.state === 'ledge') this.stepLedge(dt);
    else if (p.state === 'wallrun' || p.state === 'wallslide') this.stepWall(dt);
    else if (p.grounded) this.stepGround(dt);
    else this.stepAir(dt);

    // Safety net: if anything ever leaves the body inside a solid, go back to the last good place.
    if (this.tick % 40 === 0 && !this.script) { if (this.w.inside(p.pos.x, p.pos.y + 0.8, p.pos.z)) { if (++this.lostIn > 1) this.fell(); } else this.lostIn = 0; }
    this.finish(dt);
  }
  private lostIn = 0;

  private stepCharge(dt: number) {
    const p = this.p, inp = this.d.input;
    if (!inp.charge) this.chargeLatch = false;
    if (inp.charge && !this.charging && !this.chargeLatch) { this.charging = true; this.fullSent = false; this.chargeFoot = this.offT < 0.1; p.charge = 0; this.d.bus.emit('chargeStart', {}); }
    if (!this.charging) return;
    if (inp.charge) {
      p.charge = Math.min(this.offT < (this.chargeFoot ? T.leapLate : 0.02) ? 1 : Math.max(p.charge, T.chargeAir), p.charge + dt / T.chargeTime); // the last part needs a foothold
      if (p.charge >= 1 && !this.fullSent) { this.fullSent = true; this.d.bus.emit('chargeFull', {}); }
      // Jump while charging lets go of the leap at once.
      if (this.jumpBuf > 0 && p.charge > 0.2) { this.jumpBuf = 0; this.chargeLatch = true; this.release(); }
      else if (inp.slidePressed && p.grounded && p.state !== 'roll') this.cancelCharge();
    } else if (inp.chargeReleased) this.release(); else this.cancelCharge(); // let go because the window lost focus
  }
  private cancelCharge() { if (!this.charging) return; this.charging = false; this.chargeLatch = true; this.p.charge = 0; this.d.bus.emit('chargeCancel', {}); }
  private offT = 0; private chargeFoot = false;
  /** Power of a leap in mid-air. One that was charged on the ground and comes a moment after the edge is still nearly full. */
  private airPower(): number { return this.chargeFoot ? lerp(1, T.leapAirPower, clamp((this.offT - T.leapLate) / 0.8, 0, 1)) : T.leapAirPower; }
  private release() { this.charging = false; this.leapCharge = Math.max(0.08, this.p.charge); this.leapBuf = 0.2; }

  // ------------------------------------------------------------------ ground
  private stepGround(dt: number) {
    const p = this.p, v = p.vel, inp = this.d.input;
    p.airMoves = 1; this.kickX = this.kickZ = 0; this.climbUsed = false; this.freshWall = true; this.leapArc = this.autoAir = false; this.groundY = p.pos.y; p.airTime = 0; p.wallSide = 0; this.lostT = 0; this.magOn = false;
    let s = this.hs();
    const stumbling = p.state === 'stumble', free = !stumbling || p.stateTime >= T.heavyCancel;

    // Moves that leave the ground. Every one of them may interrupt whatever is going on.
    if (free) {
      if (this.leapBuf > 0) { this.leap(this.leapCharge); this.moveAir(dt); return; }
      if (this.jumpBuf > 0 && this.wl === 0 && this.wedged > 0.2 && this.freeJump()) { this.jumpBuf = 0; return; } // jump alone frees him as well
      if (this.jumpBuf > 0 && this.standUp()) { this.jump(); this.moveAir(dt); return; }
      if (this.dashBuf > 0) { if (this.dashCool <= 0) { this.groundDash(); s = this.hs(); } else this.dashBuf = Math.max(this.dashBuf, dt * 2); } // too early: it waits
    }

    if (this.wl > 0 && s > 3 && !this.dodge()) this.balance(s, dt); else this.balA = 0;
    // Slide
    if (p.state !== 'slide' && p.state !== 'roll' && !stumbling && s > 3 && !this.charging && (this.slideBuf > 0 || (inp.slide && !p.locked)) && this.slideCool <= 0) {
      this.slideBuf = 0; if (s < 18) this.setH(Math.min(18, s + T.slideBoost)); this.set('slide'); this.d.bus.emit('slideStart', { surface: p.surface }); s = this.hs();
    }
    if (p.state === 'slide') this.groundSlide(dt);
    else if (p.state === 'roll') { this.groundRun(dt, 0.6, 0.9); p.moveT = clamp(p.stateTime / T.rollTime, 0, 1); if (p.stateTime >= T.rollTime) { p.moveT = 0; if (inp.slide && !this.charging && this.hs() > 3) { this.set('slide'); this.d.bus.emit('slideStart', { surface: p.surface }); } else if (this.standUp()) this.set('run'); else this.set('slide'); } }
    else if (stumbling) { this.groundRun(dt, 0.45); if (p.stateTime >= T.heavyTime) this.set('run'); }
    else if (p.state === 'dash') { if (p.stateTime >= T.dashTime) this.set('run'); }
    else this.groundRun(dt, 1);

    // Vaults trigger by themselves when running at something low.
    if (this.wl > 0 && p.state !== 'slide' && this.hs() > 2.5 && this.tryVault()) { this.stepScript(0); return; }
    // Something hangs low across the way and there is room below: duck under it without being asked. (The slide key does the same earlier and with a push.)
    if (this.wl > 0 && T.autoDuck > 0 && p.height >= STAND - 0.01 && p.state !== 'slide' && !stumbling && this.lowAhead()) {
      const k = Math.max(this.hs(), T.crawlSpeed); if (this.hs() < 2) { v.x = this.wx; v.z = this.wz; } this.setH(k); p.height = T.slideHeight; this.set('slide'); this.d.bus.emit('slideStart', { surface: p.surface });
    }

    this.moveGround(dt);
    if (!p.grounded) { this.stepAirStart(); return; }
    if (this.bonkV > 0) { const b = this.bonkV; this.bonkV = 0; if (this.bonkCool <= 0 && !(this.wl > 0 && this.climbUp()) && !this.bonkSoft) { this.bonkCool = 0.5; this.addFlow(-T.flowBonk); this.d.bus.emit('bonk', { impact: b, pos: this.bonkP.clone(), normal: new THREE.Vector3(this.cwx, 0, this.cwz), surface: this.bonkS }); } if (!p.grounded || this.script) return; }
    // Pushing straight at a wall within reach: pull up without asking for a jump.
    this.pushT = this.contactWall && this.wl > 0 && this.wx * this.cwx + this.wz * this.cwz < -0.8 && p.state !== 'slide' ? this.pushT + dt : 0;
    if (this.contactWall && this.approachSpeed > 6.5 && this.wl > 0 && this.wx * this.cwx + this.wz * this.cwz < -0.75 && this.noWall <= 0 && p.state !== 'slide' && this.climbUp()) return;
    if (this.pushT > T.pushTime && this.noLedge <= 0 && this.upT <= 0 && this.findLedge(-this.cwx, -this.cwz, p.radius + 0.2, T.stepHeight, T.reach, this.L, p.radius + 0.01) && this.L.stand) { this.pushT = 0; this.mantle(this.L, Math.max(this.approachSpeed, 5)); return; }

    if (this.unwedge(dt)) return;

    // Running or standing? Against a wall the ground really covered counts, else he would switch between both while pushing into a corner.
    if (this.goTick === this.tick - 1) { this.goX += ((p.pos.x - this.oldX) / dt - this.goX) * 0.15; this.goZ += ((p.pos.z - this.oldZ) / dt - this.goZ) * 0.15; } else { this.goX = v.x; this.goZ = v.z; } this.goTick = this.tick; this.oldX = p.pos.x; this.oldZ = p.pos.z; this.nearT = this.contactWall ? 0.15 : this.nearT - dt; const near = this.nearT > 0, going = near ? Math.hypot(this.goX, this.goZ) : this.hs(); this.slowT = going > 0.5 ? 0 : this.slowT + dt; // turning round on the spot is not standing
    if (p.state === 'idle' || p.state === 'run' || p.state === 'charge' || p.state === 'air') this.set(this.charging ? 'charge' : going > (p.state === 'run' ? 0.5 : near ? 1.6 : 0.6) || (p.state === 'run' && this.slowT < 0.1 && this.wl > 0) ? 'run' : 'idle');
    // Flow
    s = this.hs();
    if (s > this.top + 0.3) this.addFlow((s - this.top) * T.flowOver * dt);
    else if (s > T.runSpeed * 0.88) { if (p.flow < T.flowRunCap) p.flow = Math.min(T.flowRunCap, p.flow + T.flowRun * dt); else p.flow = Math.max(T.flowRunCap, p.flow - 0.03 * dt); }
    if (s < T.runSpeed * 0.6) this.addFlow(-T.flowDrain * (s < 2 ? 2.2 : 1) * dt);
    // Remember safe places for falls into the river.
    this.safeT += dt;
    if (this.safeT > 0.5 && p.groundNormal.y > 0.97) {
      this.safeT = 0; this.safe[2].copy(this.safe[1]); this.safeYaw[2] = this.safeYaw[1]; this.safe[1].copy(this.safe[0]); this.safeYaw[1] = this.safeYaw[0]; this.safe[0].copy(p.pos); this.safeYaw[0] = p.yaw;
    }
  }

  // ---- wedged between small things
  private stuckT = 0; private wedged = 0; private stuckX = 0; private stuckY = 0; private stuckZ = 0; private stuckDX = 0; private stuckDZ = 0; private slipT = 0; private slipX = 0; private slipZ = 0; private slips = 0;
  /** Somebody holds a direction and gets nowhere: step round the thing in the way, or hop over it. Only after T.wedgeTime on the same 20 cm, so nothing else ever notices. */
  private unwedge(dt: number): boolean {
    const p = this.p; if (this.upT > 0 && this.slipT <= 0) { this.upT -= dt; if (this.contactWall && this.wl > 0 && !this.charging && this.climbUp()) { this.upT = this.stuckT = this.wedged = 0; return true; } } // beside the chimney now
    if (Math.hypot(p.pos.x - this.stuckX, p.pos.z - this.stuckZ) > 0.2 || Math.abs(p.pos.y - this.stuckY) > 0.3) { this.stuckX = p.pos.x; this.stuckY = p.pos.y; this.stuckZ = p.pos.z; this.stuckT = this.wedged = 0; this.slips = 0; return false; }
    if (this.wl === 0 || this.charging || (p.state !== 'idle' && p.state !== 'run')) { this.stuckT = 0; return false; }
    this.stuckT += dt; if (this.stuckT < 0.2) return false; this.wedged = Math.max(this.wedged, this.stuckT); this.stuckDX = this.wx; this.stuckDZ = this.wz;
    if (this.stuckT < T.wedgeTime || this.slipT > 0) return false; this.stuckT = 0.2;
    if (this.contactWall && this.wx * this.cwx + this.wz * this.cwz < -0.6) { // a wall he could run up: from standing still as well, and past a chimney that fills its top
      if (this.wayUp(p.pos.x, p.pos.z)) { if (this.climbUp()) { this.stuckT = this.wedged = 0; return true; } } else if (this.otherWall()) { this.stuckT = this.wedged = 0; return true; } else if (this.slips < 2 && this.sideUp()) { this.slips++; return false; }
    } else if (this.otherWall()) { this.stuckT = this.wedged = 0; return true; }
    if (this.slips < 2 && this.slip()) { this.slips++; return false; }
    return this.hopOut(this.wx, this.wz, false);
  }
  /** Could he climb the wall in front from here, and is there room to stand on top? */
  private wayUp(x: number, z: number): boolean {
    const p = this.p, nx = this.cwx, nz = this.cwz, y = p.pos.y; if (!this.ray(x, y + 1, z, -nx, 0, -nz, p.radius + 0.3, this.h) || Math.abs(this.h.face.y) > 0.3) return false;
    const fx = this.h.point.x - nx * 0.4, fz = this.h.point.z - nz * 0.4; let top = -1e9; for (const d of [0.35, 0.15]) if (this.ledgeTop(x - nx * (p.radius + d), y + T.runUpMax, z - nz * (p.radius + d), T.runUpMax - T.stepHeight)) top = Math.max(top, this.h.point.y); // the roof, or the parapet in front of it
    return top > y && !this.ray(x, y + 1, z, 0, 1, 0, top - y + 0.4, this.h2) && !this.w.overlap(fx, top + 0.06, fz, p.radius - 0.06, STAND - 0.12);
  }
  /** Looking into a corner he touches one wall, but may be able to climb the other one. */
  private otherWall(): boolean {
    const p = this.p, cx = this.cwx, cz = this.cwz; for (const s of [this.dodgeSide, -this.dodgeSide]) {
      const x = (this.wx - this.wz * s) * Math.SQRT1_2, z = (this.wz + this.wx * s) * Math.SQRT1_2; if (!this.ray(p.pos.x, p.pos.y + 1, p.pos.z, x, 0, z, p.radius + 0.25, this.h) || Math.abs(this.h.face.y) > 0.3) continue;
      const l = Math.hypot(this.h.face.x, this.h.face.z), nx = this.h.face.x / l, nz = this.h.face.z / l; if (this.wx * nx + this.wz * nz > -0.6) continue;
      this.cwx = nx; this.cwz = nz; if (this.wayUp(p.pos.x, p.pos.z) && this.climbUp()) return true; this.cwx = cx; this.cwz = cz;
    }
    return false;
  }
  /** No room on top right here (a chimney on the wall): the nearest place beside it where there is, at most 2.7 m away. He stops exactly there. */
  private sideUp(): boolean {
    const p = this.p, x = p.pos.x, y = p.pos.y, z = p.pos.z;
    for (let o = 0.1; o < 2.75; o += o < 0.9 ? 0.1 : 0.15) for (const s of [this.dodgeSide, -this.dodgeSide]) {
      const lx = -this.cwz * s, lz = this.cwx * s, ax = x + lx * o, az = z + lz * o; let free = !this.w.overlap(ax, y + 0.48, az, p.radius - 0.03, STAND - 0.5);
      for (const h of [0.84, 1.36]) if (free && this.w.sphere(this.h2, x, y + h, z, lx, 0, lz, 0.28, o)) free = false;
      for (let q = 0.3; free && q < o; q += 0.3) if (!this.floorAt(x + lx * q, z + lz * q)) free = false;
      if (!free || !this.floorAt(ax, az) || !this.floorAt(ax + lx * 0.3, az + lz * 0.3) || !this.wayUp(ax, az) || !this.wayUp(ax - lx * 0.06, az - lz * 0.06)) continue;
      this.slipX = lx; this.slipZ = lz; this.slipT = 0.5 + o / 3; this.upT = 0.5; this.goalX = ax; this.goalZ = az; return true;
    }
    return false;
  }
  private upT = 0; private goalX = 0; private goalZ = 0;
  /** Is there a free way straight on, a little to the left or right? Then walk there first. */
  private slip(most = 0.8): boolean {
    const p = this.p, dx = this.wx, dz = this.wz, x = p.pos.x, y = p.pos.y, z = p.pos.z, r = p.radius - 0.02;
    for (const o of [0.15, 0.3, 0.45, 0.6, 0.8]) for (const s of [this.dodgeSide, -this.dodgeSide]) { if (o > most) return false;
      const lx = -dz * s, lz = dx * s, ax = x + lx * o, az = z + lz * o; let free = !this.w.overlap(ax, y + 0.48, az, r, STAND - 0.5);
      for (const h of [0.84, 1.36]) if (free && (this.w.sphere(this.h2, x, y + h, z, lx, 0, lz, 0.28, o) || this.w.sphere(this.h2, ax, y + h, az, dx, 0, dz, r, 0.9))) free = false;
      if (!free || !this.floorAt(ax, az) || !this.floorAt(ax + dx * 0.8, az + dz * 0.8)) continue;
      this.slipX = lx; this.slipZ = lz; this.slipT = 0.1 + o / 4; return true;
    }
    return false;
  }
  /** Jump alone, after a direction was held in vain: over it, past it, or anywhere if things are on all sides. */
  private freeJump(): boolean {
    const dx = this.stuckDX, dz = this.stuckDZ; if (this.hopOut(dx, dz, false)) return true;
    this.wx = dx; this.wz = dz; const side = this.slip(0.45); this.wx = this.wz = 0; this.slipT = 0; if (side && this.hopOut(this.slipX * 0.8 + dx * 0.6, this.slipZ * 0.8 + dz * 0.6, false)) return true;
    return this.pinched() && this.hopOut(dx, dz, true);
  }
  /** Things on all sides: at most two of eight ways are open. (A corner of two walls leaves three: there a jump stays a jump.) */
  private pinched(): boolean { const q = this.p.pos; let open = 0; for (let i = 0; i < 8; i++) { const x = Math.sin(i * Math.PI / 4), z = Math.cos(i * Math.PI / 4); if (!this.w.sphere(this.h2, q.x, q.y + 0.84, q.z, x, 0, z, 0.3, 0.35) && !this.w.sphere(this.h2, q.x, q.y + 1.36, q.z, x, 0, z, 0.3, 0.35)) open++; } return open < 3; }
  /** Hop to the nearest free spot in this direction (any: or in every other), over what stands in the way. Never down more than 1 m. */
  private hopOut(dx: number, dz: number, any: boolean): boolean {
    const p = this.p, w = this.w, x = p.pos.x, y = p.pos.y, z = p.pos.z; let best = 1e9, bx = 0, bz = 0, bt = 0, ux = 0, uz = 0;
    let room = 0; while (room < 2.6 && !w.overlap(x, y + 0.5, z, 0.26, STAND - 0.5 + room + 0.3)) room += 0.3; if (room < 0.3) return false;
    for (const a of any ? [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2.4, -2.4, 3.14] : [0, 0.35, -0.35, 0.7, -0.7]) for (const d of [0.9, 1.3, 1.8, 2.4]) {
      if (!any && d * Math.cos(a) < 0.7) continue; const c = Math.cos(a), s = Math.sin(a), kx = dx * c - dz * s, kz = dx * s + dz * c, tx = x + kx * d, tz = z + kz * d, base = Math.abs(a) * 0.9 + d * 0.35; if (base >= best) continue;
      if (!this.ray(tx, y + room + 0.05, tz, 0, -1, 0, room + 1.05) || this.h.face.y < WALK_Y || this.h.flags & (F_NOLEDGE | F_BOUNCE | F_KILL)) continue; const fy = this.h.point.y;
      for (let up = Math.max(0.3, fy - y + 0.12); up <= room; up += 0.3) {
        const cost = base + up * 0.5 + Math.abs(fy - y) * 0.4; if (cost >= best) break;
        if (w.overlap(tx, fy + 0.1, tz, 0.3, y + up + STAND - fy - 0.1)) break; let free = true;
        for (const h of [0.34, 0.85, 1.36]) if (free && w.sphere(this.h2, x, y + up + h, z, kx, 0, kz, 0.28, d)) free = false; if (!free) continue;
        best = cost; bx = tx; bz = tz; bt = y + up; ux = kx; uz = kz; break;
      }
    }
    if (best > 1e8) return false;
    const rise = bt - y, dist = Math.hypot(bx - x, bz - z), tr = Math.max(0.09, rise / 7), to = dist / 6, flow = p.flow, L = this.L; L.top = bt; L.h = rise; L.x = x + ux * 0.4; L.z = z + uz * 0.4; L.nx = -ux; L.nz = -uz; this.stuckT = this.wedged = 0; this.slips = 0;
    this.begin({ kind: 'vault', over: true, x0: x, y0: y, z0: z, x1: bx, y1: bt - 0.08, z1: bz, top: bt, tUp: tr / (tr + to), qUp: 0.04, T: tr + to, dx: ux, dz: uz, exit: 2.5, surface: p.surface }, L); p.flow = flow; return true;
  }
  /** Running flat at a wall: pull up onto it at once if it is within reach, run up it if its edge is a bit higher. */
  private climbUp(): boolean {
    const p = this.p; if (this.noLedge <= 0 && p.state !== 'slide' && this.wx * this.cwx + this.wz * this.cwz < -0.6 && this.findLedge(-this.cwx, -this.cwz, p.radius + 0.2, T.stepHeight, T.reach, this.L, p.radius + 0.01) && this.L.stand) { this.pushT = 0; this.mantle(this.L, Math.max(this.approachSpeed, 5)); return true; }
    return this.runUp();
  }
  /** Running flat at a wall that is too high to pull up, but whose edge a few steps up the wall would reach: just do it. */
  private runUp(): boolean {
    const p = this.p, nx = this.cwx, nz = this.cwz; if (!this.wallAt(-nx, -nz, p.radius + 0.2, this.h)) return false;
    let found = false; for (const d of [0.35, 0.15]) if (!found) found = this.ray(p.pos.x - nx * (p.radius + d), p.pos.y + T.runUpMax, p.pos.z - nz * (p.radius + d), 0, -1, 0, T.runUpMax - T.reach, this.h2); // the roof, or a thin parapet in front of it
    if (!found || this.h2.face.y < WALK_Y || this.h2.flags & (F_NOLEDGE | F_KILL | F_BOUNCE)) return false;
    const h = this.h2.point.y - p.pos.y; if (this.ray(p.pos.x, p.pos.y + 1, p.pos.z, 0, 1, 0, h, this.h2)) return false;
    p.surface = this.h.surface; p.wallNormal.set(nx, 0, nz); this.lastWallX = nx; this.lastWallZ = nz; p.wallSide = 0; p.grounded = false; p.airTime = 0.1; this.coyote = 0; this.pushT = 0; this.bonkCool = 0.5; this.climbUsed = true; this.climbLeft = (h - T.reach + 0.35) / T.climbSpeed; this.climbTo = h; this.wallAway = this.wallMiss = 0; this.held = false; this.cut = 1; p.vel.set(0, T.climbSpeed * 1.25 * (1 + T.runUpFast * clamp((this.approachSpeed - T.runSpeed) / 6, 0, 1)), 0); this.set('wallrun'); return true;
  }
  private bonkV = 0; private bonkSoft = false; private bonkP = V(); private bonkS: Surface = 'brick';
  private climbTo = 0; private pushT = 0; private cwx = 0; private cwz = 0;
  /** Something narrow ahead (pole, trunk, corner): bend the path around it instead of stopping dead. */
  private dodge(): boolean {
    const p = this.p, v = p.vel, s = this.hs(), ix = this.wx, iz = this.wz, y = p.pos.y + 0.95, look = 0.5 + s * 0.2, r = 0.3;
    if (T.dodge <= 0 || (ix * v.x + iz * v.z) / s < 0.5 || !this.w.sphere(this.h, p.pos.x, y, p.pos.z, ix, 0, iz, r, look) || Math.abs(this.h.face.y) > 0.4) return false;
    const d = Math.max(0.25, this.h.distance);
    for (const o of [0.25, 0.45, 0.7, 0.95]) { if (o > T.dodge) return false; for (const sd of this.dodgeSide > 0 ? [1, -1] : [-1, 1]) {
      const ox = p.pos.x - iz * o * sd, oz = p.pos.z + ix * o * sd; if (this.w.sphere(this.h2, ox, y, oz, ix, 0, iz, r, look + 0.8) || this.w.overlap(ox, p.pos.y + 0.5, oz, r - 0.02, 1.15)) continue;
      const k = (o + 0.12) / d, x = ix - iz * k * sd, z = iz + ix * k * sd, l = Math.hypot(x, z); this.wx = x / l; this.wz = z / l; this.dodgeSide = sd; return true;
    } }
    return false;
  }
  private dodgeSide = 1;
  /** Is there floor (or something to step or vault onto) at this spot, no more than 1 m down? */
  private floorAt(x: number, z: number): boolean { const y = this.p.pos.y; return this.ray(x, y + 1.7, z, 0, -1, 0, 2.7, this.h2) && this.h2.face.y > WALK_Y && !(this.h2.flags & F_KILL); }
  private balA = 0; private balT = 0; private balX = 0; private balZ = 0;
  /** Along a wall top, beam or roof edge that runs nearly the same way: bend the path a little so Glim stays on it. Running at an edge on purpose is left alone. */
  private balance(s: number, dt: number) {
    const p = this.p, v = p.vel, wx = this.wx, wz = this.wz; this.balT += dt;
    if (T.balance <= 0 || (wx * v.x + wz * v.z) / s < 0.93 || this.balA !== 0 && wx * this.balX + wz * this.balZ < 0.985) this.balA = 0;
    else if (this.tick % 4 === 0) {
      const a = Math.max(1.2, s * 0.3), b = a * 1.8, x = p.pos.x, z = p.pos.z, at = (f: number, o: number) => this.floorAt(x + wx * f - wz * o, z + wz * f + wx * o); let c = 0, found = true;
      if (this.ray(x, p.pos.y + 0.9, z, wx, 0, wz, b, this.h)) this.balA = 0; // a wall ahead: other helpers know better
      else if (at(a, 0) && at(a, 0.24) && at(a, -0.24) && at(b, 0)) { if (this.balT > 0.3) this.balA = 0; else this.balA *= 0.8; }
      else {
        // Where is the floor at that distance? Take the strip nearest to straight ahead: its middle, or a safe distance from its one edge.
        const w = Math.min(T.balance, a * 0.27), n = 6, q = w / n; let m = 0; for (let i = -n; i <= n; i++) if (at(a, i * q)) m |= 1 << (i + n);
        let k = -1; for (let i = 0; i <= n && k < 0; i++) k = m & (1 << (n + i)) ? n + i : m & (1 << (n - i)) ? n - i : -1;
        if (k < 0) found = false; else {
          let lo = k, hi = k; while (lo > 0 && m & (1 << (lo - 1))) lo--; while (hi < 2 * n && m & (1 << (hi + 1))) hi++;
          const l = (lo - n) * q, h = (hi - n) * q; c = lo > 0 && hi < 2 * n ? (l + h) / 2 : lo > 0 ? Math.min(h, Math.max(0, l + 0.3)) : hi < 2 * n ? Math.max(l, Math.min(0, h - 0.3)) : 0;
          const e = c * 1.8, on = lo > 0 && hi < 2 * n ? at(b, e) || at(b, c) || at(b, e + 0.22) || at(b, e - 0.22) : at(b, lo > 0 ? l + (b - a) * 0.21 : h - (b - a) * 0.21); if (!on) found = false; // it does not go on that way, or the edge runs more than 12 degrees across the path
        }
        if (found) { this.balA = Math.atan2(c, a); this.balT = 0; this.balX = wx; this.balZ = wz; } else if (this.balT > 0.35) this.balA = 0;
      }
    }
    if (this.balA !== 0) { const cs = Math.cos(this.balA), sn = Math.sin(this.balA); this.wx = wx * cs - wz * sn; this.wz = wz * cs + wx * sn; }
  }

  private groundRun(dt: number, control: number, steer = control) {
    const v = this.p.vel, wl = this.wl, wx = this.wx, wz = this.wz;
    let s = this.hs(); const top = Math.max(1.5, this.top * wl);
    // Slopes push and pull a little.
    const n = this.p.groundNormal; if (n.y < 0.995 && s > 0.5) { const g = T.gravity * T.slopeGain; v.x += n.x * g * dt; v.z += n.z * g * dt; s = this.hs(); }
    if (wl > 0) {
      if (s < 0.6) { const k = Math.max(s, Math.min(T.startSpeed, top) * control); v.x = wx * k; v.z = wz * k; return; }
      const a = Math.atan2(v.x, v.z), b = Math.atan2(wx, wz), d = wrap(b - a), ad = Math.abs(d);
      if (ad > 2.15 && s > 3) { // pushing back: skid, then go
        this.skidV = Math.max(this.skidV, s); s -= this.edgeStop(s, T.skidDecel * control) * dt; if (s < 3) { const k = Math.max(T.startSpeed, Math.min(top, this.skidV * T.skidPush)) * control; v.x = wx * k; v.z = wz * k; this.skidV = 0; } else this.setH(s); return;
      } this.skidV = 0;
      const f = clamp((s - 4) / (T.flowSpeed - 4), 0, 1), rate = lerp(T.turnLow, T.turnHigh, Math.sqrt(f)) * (0.55 + 0.45 * Math.min(1, ad / 0.6) + T.turnSharp * clamp((ad - 0.6) / 0.8, 0, 1)) * steer, turn = clamp(d, -rate * dt, rate * dt);
      s *= 1 - T.turnLoss * Math.abs(turn) * f;
      if (s < top) {
        // Strong at low speed, long at the top. Fades out towards the current top speed.
        const acc = s < T.runSpeed ? lerp(T.accelLow, T.accelHigh * 2.6, s / T.runSpeed) : T.accelHigh;
        s = Math.min(top, s + acc * control * dt);
      } else s = Math.max(top, s - ((s - top) * T.overDrag + T.overDragMin) * dt - (wl < 0.95 ? T.stopDecel * (1 - wl) * dt : 0));
      const na = a + turn; v.x = Math.sin(na) * s; v.z = Math.cos(na) * s;
    } else { s = Math.max(0, s - this.edgeStop(s, T.stopDecel * control + s * 0.6) * dt); this.setH(s); if (s === 0) { v.x = 0; v.z = 0; } }
  }

  /** Braking near a drop: as hard as it takes to stop on the roof, not beside it. */
  private edgeStop(s: number, a: number): number {
    if (T.edgeStop <= a || s < 1.5) return a;
    const p = this.p, dx = p.vel.x / s, dz = p.vel.z / s, way = (s * s) / (2 * a) + 0.2, n = Math.min(8, Math.ceil(way / 0.35)); let ok = 0, no = -1;
    for (let i = 1; i <= n && no < 0; i++) { const f = (way * i) / n; if (this.floorAt(p.pos.x + dx * f, p.pos.z + dz * f)) ok = f; else no = f; }
    if (no < 0) return a; for (let i = 0; i < 2; i++) { const f = (ok + no) / 2; if (this.floorAt(p.pos.x + dx * f, p.pos.z + dz * f)) ok = f; else no = f; }
    return clamp((s * s) / (2 * Math.max(0.05, ok - 0.05)), a, T.edgeStop);
  }
  private skidV = 0; // speed at the start of a skid
  private groundSlide(dt: number) {
    const p = this.p, v = p.vel, n = p.groundNormal, inp = this.d.input;
    p.height = T.slideHeight;
    if (n.y < 0.999) { const g = T.gravity * T.slideSlope * n.y; v.x += n.x * g * dt; v.z += n.z * g * dt; }
    let s = this.hs();
    if (this.wl > 0 && s > 0.1) { const a = Math.atan2(v.x, v.z), d = wrap(Math.atan2(this.wx, this.wz) - a), t = a + clamp(d, -T.slideTurn * dt, T.slideTurn * dt); v.x = Math.sin(t) * s; v.z = Math.cos(t) * s; }
    s = Math.max(0, s - (T.slideDrag + Math.max(0, s - this.top) * 0.35) * dt); this.setH(s);
    const wants = (inp.slide && !p.locked && s > 3.2) || (T.autoDuck > 0 && this.wl > 0 && p.stateTime > 0.2 && this.lowAhead());
    if (!wants && p.stateTime > 0.22) {
      if (this.standUp()) { this.set(s > 0.6 ? 'run' : 'idle'); return; }
      // No room to stand: keep moving under the gap.
      if (s < T.crawlSpeed) { const dx = this.wl > 0 ? this.wx : Math.sin(this.headYaw), dz = this.wl > 0 ? this.wz : Math.cos(this.headYaw); if (this.wl > 0 || s > 0.1) { v.x = dx * T.crawlSpeed; v.z = dz * T.crawlSpeed; } }
    }
  }
  /** Does something hang across the way at chest or head height, with a clear way for a low body below it? */
  private lowAhead(): boolean {
    const p = this.p, s = this.hs(), dx = s > 2 ? p.vel.x / s : this.wx, dz = s > 2 ? p.vel.z / s : this.wz, look = p.radius + 0.1 + s * 0.08, x = p.pos.x, y = p.pos.y, z = p.pos.z; if (this.wx * dx + this.wz * dz < 0.5) return false;
    if (!this.w.sphere(this.h, x, y + 1.37, z, dx, 0, dz, 0.3, look - 0.3)) return false;
    if (this.h.face.y > 0.4) return false; const d = this.h.distance + 0.3; // where it begins
    { const k = this.h.normal, l = Math.hypot(k.x, k.z); if (l > 0.2 && -(k.x * dx + k.z * dz) < l * 0.5) return false; } // a stone course that runs along the wall beside him is not across his way
    return !this.w.sphere(this.h2, x, y + 0.6, z, dx, 0, dz, 0.29, d + 0.5) && this.floorAt(x + dx * (d + 0.4), z + dz * (d + 0.4));
  }
  /** Back to full height if there is room. */
  private standUp(): boolean {
    const p = this.p; if (p.height >= STAND - 1e-3) return true;
    const foot = p.grounded ? T.stepHeight + 0.02 : 0.12; // on the ground the body floats above step height, so a low edge beside it is no obstacle
    if (this.w.overlap(p.pos.x, p.pos.y + foot, p.pos.z, p.radius - 0.06, STAND - foot - 0.02) && !(p.grounded && this.sidestep(foot))) return false; // (low he is 0.30 m wide and may touch the wall)
    p.height = STAND; return true;
  }
  /** Low beside a wall, with open sky above, but a sill or a stone course above him is in the way: move out from under it, 4 cm a step. True when he can stand. */
  private sidestep(foot: number): boolean {
    const p = this.p, w = this.w, q = p.pos, r = p.radius - 0.06; if (w.ray(this.h2, q.x, q.y + 0.4, q.z, 0, 1, 0, STAND - 0.3)) return false;
    for (const d of [0.04, 0.08, 0.12, 0.16, 0.2]) for (let i = 0; i < 16; i++) {
      const x = Math.sin(i * Math.PI / 8), z = Math.cos(i * Math.PI / 8); if (w.overlap(q.x + x * d, q.y + foot, q.z + z * d, r, STAND - foot - 0.02) || w.overlap(q.x + x * d, q.y + foot, q.z + z * d, 0.27, Math.max(0.56, p.height - foot))) continue;
      const m = Math.min(d, 0.04), k = p.vel.x * x + p.vel.z * z; q.x += x * m; q.z += z * m; if (k < 0) { p.vel.x -= x * k; p.vel.z -= z * k; } return d <= 0.04;
    }
    return false;
  }

  /** Move along the ground. The body floats above step height, a round foot probe finds the floor. */
  private moveGround(dt: number) {
    const p = this.p, v = p.vel, pos = p.pos, low = p.height < STAND - 0.01, rad = low ? 0.3 : p.radius;
    // Rolling and sliding step as high as running does, unless something hangs low here or just ahead.
    const s = this.hs(), up = T.stepHeight + 0.02, a = 0.45 + s * 0.02, tight = low && (this.w.overlap(pos.x, pos.y + up, pos.z, 0.28, 0.6) || (s > 0.5 && this.w.overlap(pos.x + (v.x / s) * a, pos.y + up, pos.z + (v.z / s) * a, 0.28, 0.6)));
    const step = tight ? 0.3 : T.stepHeight, tall = low ? 0.6 : p.height - step, n = Math.max(1, Math.ceil((s * dt) / 0.12)), h = dt / n;
    for (let i = 0; i < n; i++) {
      const ox = pos.x, oy = pos.y, oz = pos.z;
      pos.x += v.x * h; pos.z += v.z * h;
      const by = pos.y + step; pos.y = by;
      this.w.capsule(pos, rad, tall, F_SOFT | F_ONEWAY, this.onGroundContact);
      if (pos.y < by - 0.01) { pos.x = ox; pos.z = oz; v.x *= 0.2; v.z *= 0.2; } // low ceiling: stop instead of being pressed down
      pos.y = oy;
      if (!this.floor(h, step)) { p.grounded = false; return; }
    }
    v.y = 0;
  }
  private onGroundContact = (c: PHit) => {
    // Walls: only the horizontal part counts, and glancing hits keep their speed.
    let nx = c.normal.x, nz = c.normal.z; const l = Math.hypot(nx, nz); if (l < 0.25) return; nx /= l; nz /= l;
    this.hitWall(nx, nz, c);
  };
  private hitWall(nx: number, nz: number, c: PHit) {
    const v = this.p.vel, vn = v.x * nx + v.z * nz; if (vn >= 0) return;
    const s = this.hs(); this.contactWall = true; this.cwx = nx; this.cwz = nz;
    v.x -= nx * vn; v.z -= nz * vn;
    const into = -vn / Math.max(s, 1e-5);
    if (!this.p.grounded && this.clears(nx, nz)) { // this jump goes over the top: keep the lost speed for up there
      const had = this.lostT > 0 ? -(this.lostX * nx + this.lostZ * nz) : 0, take = Math.max(had, -vn); this.lostX = -nx * take; this.lostZ = -nz * take; this.lostT = T.memory; return;
    }
    if (into < 0.72) { const keep = s * (1 - 0.25 * into * into), c2 = this.hs(); if (c2 > 1e-4) { v.x *= keep / c2; v.z *= keep / c2; } }
    else {
      if (!this.p.grounded) {
        // Still leaning on the same wall: keep remembering the speed it took.
        const had = this.lostT > 0 ? -(this.lostX * nx + this.lostZ * nz) : 0, take = Math.max(had, -vn); this.lostX = -nx * take; this.lostZ = -nz * take; this.lostT = T.memory;
      }
      if (this.p.grounded && s > 4 && this.wl > 0.3 && T.wallTurn > 0) {
        // Drifting into a wall while already steering another way, or catching the last centimetres of a corner: the foot pushes off and most of the speed goes along the wall.
        const tx = -nz, tz = nx, wn = this.wx * nx + this.wz * nz, wt = this.wx * tx + this.wz * tz; let sd = wn > -0.8 ? Math.sign(wt) : 0;
        if (!sd) { const r = this.p.radius, y = c.point.y, h = this.p.pos; for (const q of [1, -1]) if (!sd && !this.ray(h.x + tx * q * (r + 0.12), y, h.z + tz * q * (r + 0.12), -nx, 0, -nz, 1.2, this.h2) && !this.ray(h.x, y, h.z, tx * q, 0, tz * q, r + 0.4, this.h2)) sd = q; }
        if (sd) { const k = s * T.wallTurn; v.x = tx * sd * k + nx * 0.3; v.z = tz * sd * k + nz * 0.3; return; }
      }
      if (-vn > 9.5 && this.p.grounded) { this.bonkV = -vn; this.bonkP.copy(c.point); this.bonkS = c.surface; this.bonkSoft = (c.flags & (F_NOWALL | F_NOLEDGE)) === (F_NOWALL | F_NOLEDGE); }
    }
  }
  /** Does the body fit over a wall top here? (x, z) on the wall face, n pointing away from it. A taller neighbour says no. */
  private fits(x: number, z: number, nx: number, nz: number, top: number): boolean {
    return !this.w.sphere(this.g3, x + nx * 0.35, top + 0.6, z + nz * 0.35, -nx, 0, -nz, 0.27, 0.8);
  }
  /** Rising beside a wall: does this jump carry the feet over its top? */
  private clears(nx: number, nz: number, dist = this.p.radius): boolean {
    const p = this.p, vy = p.vel.y; if (vy < 1.5) return false;
    const rise = (vy * vy) / (2 * this.gravityNow(vy, this.held, this.leapArc)) - 0.05; if (rise < 0.1) return false;
    return this.w.ray(this.g2, p.pos.x - nx * (dist + 0.17), p.pos.y + rise, p.pos.z - nz * (dist + 0.17), 0, -1, 0, rise) && this.g2.face.y > WALK_Y && this.fits(p.pos.x - nx * dist, p.pos.z - nz * dist, nx, nz, this.g2.point.y);
  }
  /** Find the floor under the feet and follow it. False when there is none. */
  private floor(h: number, step: number): boolean {
    const p = this.p, pos = p.pos, v = p.vel, r = 0.24, s = this.hs(), snap = 0.3 + Math.min(0.25, s * h * 1.4), g = this.g, f = this.h;
    const under = this.w.ray(f, pos.x, pos.y + step, pos.z, 0, -1, 0, step + snap) && f.face.y >= WALK_Y;
    const round = this.w.sphere(g, pos.x, pos.y + step + r, pos.z, 0, -1, 0, r, step + snap) && g.face.y >= WALK_Y;
    if (!under && !round) return false;
    // Straight below counts. A round foot adds what lies ahead (so steps are rolled up) and holds on at edges.
    let y = under ? f.point.y : -1e9, hit = under ? f : g;
    if (round) {
      const ex = g.point.x - pos.x, ez = g.point.z - pos.z, ahead = ex * v.x + ez * v.z >= -1e-6;
      if (!under) { if (!ahead && Math.hypot(ex, ez) > 0.2) return false; y = g.point.y; }
      else if (ahead && g.point.y > f.point.y + 0.01) { const up = pos.y + step - g.distance; if (up > y) { y = up; hit = g; } }
    }
    // Follow slopes exactly and steps softly.
    const n = p.groundNormal, base = pos.y - (n.y > 0.5 ? ((v.x * n.x + v.z * n.z) / n.y) * h : 0), k = 1 - Math.exp(-46 * h);
    let ny = base + (y - base) * k; if (Math.abs(y - base) < 0.004) ny = y; pos.y = clamp(ny, y - 0.3, y + 0.24);
    p.grounded = true; p.groundNormal.copy(hit.face); p.surface = hit.surface;
    if (hit.flags & F_BOUNCE) { this.bounce(hit, 6); return true; }
    if (hit.flags & F_KILL) this.fell();
    return true;
  }

  private groundDash() {
    const p = this.p, v = p.vel; this.dashBuf = 0; this.dashCool = T.dashCooldown;
    const s = this.hs(); let dx = this.wx, dz = this.wz; if (!this.wl) { dx = s > 1 ? v.x / s : -Math.sin(p.yaw); dz = s > 1 ? v.z / s : -Math.cos(p.yaw); }
    const k = Math.max(s, Math.min(this.top + T.dashGround, this.dashKept(s, Math.min(T.dashSpeed, this.top + 3)))); v.x = dx * k; v.z = dz * k; this.addFlow(0.05); this.dashPeak = this.dashExit = k; // it may run off an edge before the burst ends
    if (p.state !== 'slide') this.set('dash'); this.d.bus.emit('dash', { dir: new THREE.Vector3(dx, 0, dz) });
  }

  // ------------------------------------------------------------------ taking off
  private stepAirStart() {
    const p = this.p; p.grounded = false; this.coyote = T.coyote; p.airTime = 0; p.height = this.standUp() ? STAND : p.height;
    // Running off a downhill or a crest keeps the slope's fall, so feet do not float off it.
    const n = p.groundNormal; p.vel.y = Math.min(0, -(p.vel.x * n.x + p.vel.z * n.z) / Math.max(0.5, n.y)); this.held = false; this.cut = 1; this.leapArc = false;
    if (p.state !== 'dash') this.set('air');
  }
  private leave() { const p = this.p; p.grounded = false; p.airTime = 0; this.coyote = 0; this.jumpBuf = 0; this.lostT = 0; this.magOn = false; this.script = null; this.standUp(); p.wallSide = 0; }
  private jump(k = 1) {
    const p = this.p, late = this.jumpAge; const slope = p.grounded ? Math.max(0, -(p.vel.x * p.groundNormal.x + p.vel.z * p.groundNormal.z) / Math.max(0.5, p.groundNormal.y)) : 0;
    this.leave(); p.vel.y = T.jumpSpeed * k + slope * 0.5; this.cut = T.jumpCut; this.held = this.d.input.jump || late < 0.02; this.leapArc = false;
    if (this.tick - this.landTick < 14 && this.wl > 0.5) { const s = this.hs(); if (s > T.runSpeed * 0.88 && s < this.top) this.setH(Math.min(this.top, s + T.hopGain)); } // straight on from a landing: the running speed keeps growing
    if (this.wl > 0 && this.hs() < 5) { p.vel.x = this.wx * 5; p.vel.z = this.wz * 5; }
    this.set('air'); this.d.bus.emit('jump', { kind: 'tap', power: k, pos: p.pos, surface: p.surface });
  }
  private airJump() {
    const p = this.p, v = p.vel; p.airMoves--; this.jumpBuf = 0; v.y = Math.max(T.airJump, v.y * 0.5 + T.airJump * 0.75); this.held = true; this.cut = 1.5; this.leapArc = false; this.magOn = false; this.climbUsed = false;
    if (this.wl > 0) { const s = Math.max(this.hs(), 6), k = T.hopTurn, x = lerp(v.x, this.wx * s, k), z = lerp(v.z, this.wz * s, k), l = Math.hypot(x, z) || 1; const m = Math.max(Math.hypot(v.x, v.z) * 0.95, 6); v.x = (x / l) * m; v.z = (z / l) * m; }
    this.set('air'); this.d.bus.emit('jump', { kind: 'air', power: 1, pos: p.pos, surface: p.surface });
  }
  /** Speed that stays after a dash. It never adds up beyond `dashTop`, and never takes speed away. */
  private dashKept(s: number, least: number): number { return Math.max(s, Math.min(T.dashTop, Math.max(least, s + T.dashKeep))); }
  private airDash() { this.autoAir = false;
    const p = this.p, v = p.vel, s = this.hs(); p.airMoves--; this.dashBuf = 0; this.leapArc = false; this.held = false; this.magOn = false; this.climbUsed = false;
    let dx = this.wx, dz = this.wz; if (!this.wl) { dx = s > 1 ? v.x / s : -Math.sin(p.yaw); dz = s > 1 ? v.z / s : -Math.cos(p.yaw); }
    this.dashX = dx; this.dashZ = dz; const k = Math.max(T.dashSpeed, s + T.dashAdd); this.dashExit = this.dashKept(s, T.dashMinExit); this.dashPeak = k;
    v.set(dx * k, clamp(v.y * 0.15, -0.5, 1.5), dz * k); this.addFlow(0.05);
    this.set('dash'); this.d.bus.emit('dash', { dir: new THREE.Vector3(dx, 0, dz) });
  }
  private kick = V(); private kickX = 0; private kickZ = 0; // last full wall-jump since the ground
  /** Pushed off this very spot of this wall a moment ago, and not lower now? Then it gives little, or hammering jump would climb any tower. Other walls, lower down or further along are fresh. */
  private sameSpot(nx: number, nz: number): boolean { const p = this.p.pos, k = this.kick; return nx * this.kickX + nz * this.kickZ > 0.9 && p.y > k.y - 0.5 && Math.hypot(p.x - k.x, p.z - k.z) < 5; }
  private wallJump(nx: number, nz: number) {
    this.autoAir = false; const p = this.p, v = p.vel; const vn = v.x * nx + v.z * nz; let tx = v.x - nx * vn, tz = v.z - nz * vn;
    if (p.wallSide === 0) { const k = Math.min(1, 9 / Math.max(1e-3, Math.hypot(tx, tz))); tx *= k; tz *= k; }
    let x = tx + nx * T.wallJumpOut, z = tz + nz * T.wallJumpOut; const s = Math.max(Math.hypot(x, z), 8.5);
    if (this.wl > 0 && this.wx * nx + this.wz * nz > -0.35) { const a = Math.atan2(x, z), d = wrap(Math.atan2(this.wx, this.wz) - a), t = a + clamp(d, -T.wallJumpSteer, T.wallJumpSteer); x = Math.sin(t); z = Math.cos(t); if (x * nx + z * nz < 0.4) { const f = 0.4 - (x * nx + z * nz); x += nx * f; z += nz * f; } }
    const again = this.sameSpot(nx, nz); const l = Math.hypot(x, z) || 1; this.leave(); v.set((x / l) * s, T.wallJumpUp * (again ? T.wallAgain : 1), (z / l) * s); this.held = true; this.cut = 1.35; this.leapArc = false; if (!again) { p.airMoves = 1; this.climbUsed = false; this.kickX = nx; this.kickZ = nz; this.kick.copy(p.pos); } this.freshWall = true; this.wallCoyote = 0; this.noWall = 0.16; this.lastWallX = nx; this.lastWallZ = nz;
    this.addFlow(T.flowMove); this.set('air'); this.d.bus.emit('jump', { kind: 'wall', power: 1, pos: p.pos, surface: p.surface });
  }
  private bounces = 0; // in a row, without a floor in between
  private bounce(g: PHit, impact: number) {
    const p = this.p, v = p.vel, strong = this.d.input.jump || this.jumpBuf > 0; this.leave();
    v.y = Math.max(Math.min(30, (strong ? T.bounceHeld : T.bounceSpeed) * (1 + T.bounceGrow * this.bounces++)), Math.min(28, impact * 0.72)); const s = this.hs(); if (s > 1) this.setH(s + T.bounceForward);
    this.held = true; this.cut = 1; this.leapArc = false; p.airMoves = 1; this.kickX = this.kickZ = 0; this.climbUsed = false; this.addFlow(T.flowMove); this.set('air'); this.d.bus.emit('bounce', { pos: g.point.clone(), power: v.y });
  }

  // ------------------------------------------------------------------ super leap
  /** Launch speed for a charge and an angle. */
  private launch(charge: number, angle: number, dx: number, dz: number, out: THREE.Vector3) {
    const e = clamp((angle * 57.29578 - T.leapAngleBase) / (T.leapAngleMax - T.leapAngleBase), 0, 1);
    const P = lerp(T.leapMin, lerp(T.leapFlat, T.leapUp, e), Math.pow(charge, 0.85));
    const run = Math.max(0, this.p.vel.x * dx + this.p.vel.z * dz), h = Math.max(P * Math.cos(angle) + run * T.leapRunAdd, Math.min(run, P) * (1 - e));
    out.set(dx * h, P * Math.sin(angle), dz * h);
  }
  private aimAngle() { return clamp(T.leapAngleBase + this.d.cam.pitch * 57.29578 * T.leapAngleGain, T.leapAngleMin, T.leapAngleMax) / 57.29578; }
  private leapDir(): [number, number] {
    if (this.wl > 0.3) return [this.wx, this.wz]; return [-Math.sin(this.d.cam.yaw), -Math.cos(this.d.cam.yaw)];
  }
  /** Choose the launch: what was aimed, bent a little when that makes the roof the player is looking at. */
  private solveLeap(charge: number, out: THREE.Vector3): boolean {
    const p = this.p, [dx, dz] = this.leapDir(), a0 = this.aimAngle(), g = T.leapGravity; let nx = 0, nz = 0;
    if ((p.state === 'wallrun' || p.state === 'wallslide' || this.wallCoyote > 0)) { nx = this.lastWallX; nz = this.lastWallZ; }
    let ux = dx, uz = dz; const inn = ux * nx + uz * nz; if (inn < 0.25 && (nx || nz)) { ux += nx * (0.25 - inn); uz += nz * (0.25 - inn); const l = Math.hypot(ux, uz); ux /= l; uz /= l; }
    // Right in front of a house wall whose top is within reach: straight up that wall, not along it.
    if (p.grounded && T.leapWall > 0 && this.wallAt(ux, uz, p.radius + T.leapWall, this.h2)) {
      const f = this.h2.face, l = Math.hypot(f.x, f.z), fx = -f.x / l, fz = -f.z / l, L = T.leapUp * T.leapRoofPower, most = (L * L) / (2 * g) + T.leapScramble;
      if (ux * fx + uz * fz > 0.5 && this.wallAt(fx, fz, p.radius + T.leapWall, this.h2) && this.w.ray(this.g2, this.h2.point.x + fx * 0.5, p.pos.y + most, this.h2.point.z + fz * 0.5, 0, -1, 0, most - 3) && this.g2.face.y > WALK_Y) { ux = fx; uz = fz; }
    }
    this.launch(charge, a0, ux, uz, out);
    if (T.leapAssist <= 0) return false;
    const y0 = p.pos.y, base = this.predict(p.pos, out, g, g, 4), by = this.landP.y, hitWall = this.predWall, wallD = (this.wallP.x - p.pos.x) * ux + (this.wallP.z - p.pos.z) * uz; this.wallNX = this.wallN.x; this.wallNZ = this.wallN.z;
    // Straight into an unseen edge of the world (the railing of the Promenade): the same high arc, only shorter, so he comes down in front of it.
    if (hitWall && (this.wallF & F_EDGE) === F_EDGE) {
      const X = this.wallP.x, Z = this.wallP.z, ex = this.wallNX, ez = this.wallNZ, v = this.tmpV;
      for (let k = 0.97; k > 0.2; k -= 0.03) { v.set(out.x * k, out.y, out.z * k); if (this.predict(p.pos, v, g, g, 5) && this.landWalk && !this.predWall && (this.landP.x - X) * ex + (this.landP.z - Z) * ez > 2.6) { out.copy(v); return true; } }
      return false;
    }
    // Looking straight at a wall or its top edge says clearly where to go: then the launch angle may bend twice as far.
    let look = 1, wantTop = false; const pi = this.d.cam.pitch;
    for (const lower of LOOK_LOWER) { if (lower > 0.15 && (hitWall || by > y0 - 1.5)) break; const q = pi - lower, c = Math.cos(q); if (q > 0.05 && this.w.ray(this.h2, p.pos.x, y0 + 1.5, p.pos.z, ux * c, Math.sin(q), uz * c, 45) && Math.abs(this.h2.face.y) < 0.3) { look = 2.2; this.lookNX = this.h2.face.x; this.lookNZ = this.h2.face.z; this.lookP.copy(this.h2.point); wantTop = this.h2.point.y > y0 + 2.5 && by < y0 + 2; break; } }
    // The aimed arc already lands on something at least as high, clear of walls: leave it alone.
    // Unless it sails over a roof and drops into the street behind it: then that roof was meant.
    let sails = false;
    if (base && !hitWall) { const te = this.landT; for (let i = 4; i <= 9 && !sails; i++) { const t = (te * i) / 10; sails = this.w.ray(this.h2, p.pos.x + out.x * t, y0 + out.y * t - 0.5 * g * t * t, p.pos.z + out.z * t, 0, -1, 0, 30) && this.h2.face.y > WALK_Y && this.h2.point.y > by + 4; } }
    if (base && by > y0 - 1.5 && !hitWall && !sails && !wantTop) return false;
    const v = this.tmpV, step = 2.5 / 57.29578, max = (T.leapAssist * look) / 57.29578; let best = 0;
    // A house front straight ahead: its roof is meant, whatever the camera shows. Nearest angles first, so the search ends early.
    if (charge > 0.55 && T.leapRoof > 0 && by < y0 + 3 && (hitWall ? -(this.wallNX * ux + this.wallNZ * uz) > 0.6 : pi > 0.05 && look > 1 && -(this.lookNX * ux + this.lookNZ * uz) > 0.6)) {
      const L = T.leapUp * T.leapRoofPower, most = (L * L) / (2 * g) + T.leapScramble, W = hitWall ? this.wallP : this.lookP, WX = hitWall ? this.wallNX : this.lookNX, WZ = hitWall ? this.wallNZ : this.lookNZ;
      this.roofY = -1e9; const some = this.w.ray(this.h2, W.x - WX * 0.5, y0 + most, W.z - WZ * 0.5, 0, -1, 0, most - 3) && this.h2.face.y > WALK_Y; if (some) this.roofY = this.h2.point.y; // else a tower: no use trying
      if (some) for (let k = 0; k < 40; k++) for (const sg of k ? [1, -1] : [1]) {
        const a = a0 + sg * k * step, ca = k * step * 2; if (a < Math.max(a0 - max, 0.6) || a > T.leapAngleMax / 57.29578 + 0.02 || 20 - ca <= best) continue;
        for (const pow of POW_ROOF) {
          const cost = ca + Math.abs(pow - 1) * 8; if (20 - cost <= best) continue;
          this.launch(charge, a, ux, uz, v); v.multiplyScalar(pow); if (pow > 1 && v.length() > L) continue;
          if ((v.y * v.y) / (2 * g) + T.leapScramble < this.roofY - y0) continue; // cannot get that high
          let q = 0;
          if (this.predict(p.pos, v, g, g, 4) && this.landWalk && this.landP.y > y0 + 3) { q = (this.predGrab ? 14 : 20) - cost; if (q > best && !this.predGrab) { const te = this.landT, touch = this.predTouch; q -= (4 - this.margin(ux, uz)) * 2.5; if (!touch && q > best && !this.roomy(p.pos, v, te)) q = 0; } } else { const m = this.scramble(y0); if (m > 0) q = 5 + m - cost; }
          if (q > best) { best = q; out.copy(v); }
        }
      }
      if (best) return true;
    }
    for (const pow of sails ? POW_SHORT : charge > 0.95 ? (look > 1 ? POW_LOOK : POW_FULL) : POW_ONE) for (let k = 0; k * step <= max + 1e-6; k++) for (const sg of k ? [1, -1] : [1]) {
      const a = a0 + sg * k * step; if (a < 0.4 || a > T.leapAngleMax / 57.29578 + 0.05) continue;
      if (best >= 36 - (k + (pow > 1 ? (pow - 1) * (look > 1 ? 25 : 60) : (1 - pow) * 12))) continue; // cannot get better than what we have
      this.launch(charge, a, ux, uz, v); v.multiplyScalar(pow); if (pow > 1 && v.length() > T.leapUp * T.leapRoofPower) continue;
      const ok = this.predict(p.pos, v, g, g, 4), cost = k + (pow > 1 ? (pow - 1) * (look > 1 ? 25 : 60) : (1 - pow) * 12); let score = 0;
      if (ok && this.landWalk) {
        const gain = this.landP.y - Math.max(by, y0);
        if (this.predGrab) score = 12 + Math.min(4, gain) * 0.5 - cost * 0.3;
        else if (gain >= 1.2 || (hitWall && !this.predWall && this.landP.y > y0 - 1 && (this.landP.x - p.pos.x) * ux + (this.landP.z - p.pos.z) * uz > wallD + 0.3)) { score = 34 + Math.min(4, gain) * 0.5 - cost - (this.predWall ? 3 : 0); if (score > best) { const te = this.landT, touch = this.predTouch; score -= (4 - this.margin(ux, uz)) * 2.5; if (!touch && score > best && !this.roomy(p.pos, v, te)) score = 0; } }
      }
      // Not quite over the edge, but close enough to run up the last bit and pull up.
      if (!score) { const m = this.scramble(y0); if (m > 0) score = 5 + m - cost * 0.3; }
      if (score > best) { best = score; out.copy(v); }
    }
    return best > 0;
  }
  /** Is there room for the shoulders along an arc that touches nothing? (The prediction itself follows a thin line.) */
  private roomy(from: THREE.Vector3, v: THREE.Vector3, T1: number): boolean {
    const g = T.leapGravity, n = Math.max(4, Math.ceil(T1 * 12)); let x = from.x, y = from.y, z = from.z;
    for (let i = 1; i <= n; i++) {
      const t = (T1 * i) / n, X = from.x + v.x * t, Y = from.y + v.y * t - 0.5 * g * t * t, Z = from.z + v.z * t, dx = X - x, dy = Y - y, dz = Z - z, l = Math.hypot(dx, dy, dz) || 1e-6;
      if (this.w.sphere(this.g3, x, y + 0.95, z, dx / l, dy / l, dz / l, 0.27, l) && Math.abs(this.g3.face.y) < 0.3) return false;
      x = X; y = Y; z = Z;
    }
    return true;
  }
  /** How many of four spots half a metre around the predicted landing have the same floor. */
  private margin(ux: number, uz: number): number {
    const l = this.landP; let n = 0;
    for (const [a, b] of [[0.6, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) if (this.w.ray(this.h2, l.x + ux * a - uz * b, l.y + 1.2, l.z + uz * a + ux * b, 0, -1, 0, 2) && this.h2.face.y > WALK_Y) n++;
    return n;
  }
  /** The arc just predicted ran into a wall: metres to spare when Glim runs up the rest and pulls up. 0 when that is not enough. */
  private scramble(y0: number): number {
    if (!this.predWall || this.wallVy < -8 || this.wallP.y < y0 + 2) return 0;
    const w = this.wallP, n = this.wallN, vy = Math.max(0, this.wallVy), up = w.y + (vy * vy) / (2 * T.leapGravity) + T.leapScramble;
    for (const d of [0.4, 0.2]) if (this.w.ray(this.h2, w.x - n.x * d, up, w.z - n.z * d, 0, -1, 0, up - w.y) && this.h2.face.y > WALK_Y && !(this.h2.flags & (F_NOLEDGE | F_KILL)) && this.fits(w.x, w.z, n.x, n.z, this.h2.point.y)) return Math.min(4, up - this.h2.point.y) + 0.01; // roof, or a thin parapet in front of it
    return 0;
  }
  private roofY = 0; private lookP = V(); private wallNX = 0; private wallNZ = 0; private lookNX = 0; private lookNZ = 0;
  private tmpV = V();
  private leap(charge: number, fromAir = false) {
    const p = this.p, out = this.leapV, A = this.aim; if (A.valid && A.age <= 7 && !fromAir && Math.abs(A.charge - charge) < 0.1) out.copy(A.vel); else this.solveLeap(charge, out); this.tookOff = !this.silent; const away = p.wallSide !== 0 || p.state === 'wallslide';
    this.leave(); this.leapBuf = 0; p.charge = 0; p.vel.copy(out); { const l = Math.hypot(out.x, out.z) || 1; this.leapX = out.x / l; this.leapZ = out.z / l; this.leapH = l; } this.leapArc = true; this.held = false; this.aim.valid = false; if (away) this.noWall = 0.2; if (!fromAir) p.airMoves = 1; this.climbUsed = false; this.freshWall = true;
    this.addFlow(T.flowMove * charge); this.set('leap'); this.d.bus.emit('jump', { kind: 'leap', power: charge, pos: p.pos, surface: p.surface });
  }
  private leapV = V();

  // ------------------------------------------------------------------ air
  private gravityNow(vy: number, held: boolean, leap: boolean): number {
    if (leap) return T.leapGravity;
    if (held && Math.abs(vy) < T.apexBand) return T.gravity * T.apexGravity;
    if (vy > 0) return held ? T.gravity : vy > 2 ? T.gravity * this.cut : T.gravity;
    return T.gravityFall;
  }
  private stepAir(dt: number) {
    const p = this.p, v = p.vel, inp = this.d.input; p.airTime += dt;
    const soon = this.landOk && this.landT < T.jumpBuffer + 0.01 && v.y < 0;
    if (soon && this.landT < dt * 4) { if (this.jumpBuf > 0) this.jumpBuf = Math.max(this.jumpBuf, dt * 2); if (this.dashBuf > 0) this.dashBuf = Math.max(this.dashBuf, dt * 2); } // the ground is one or two steps away
    // Actions, most wanted first. Whatever cannot happen yet stays buffered.
    if (this.leapBuf > 0) {
      if (this.coyote > 0 || this.wallCoyote > 0) { this.leap(this.leapCharge); this.moveAir(dt); return; }
      if (this.landOk && this.landT < 0.3 && v.y < 0) this.leapBuf = Math.max(this.leapBuf, 0.05);
      else if (p.airMoves > 0) { p.airMoves--; this.leap(Math.min(this.leapCharge, this.airPower()), true); this.moveAir(dt); return; }
    }
    if (this.jumpBuf > 0) {
      if (this.coyote > 0) { this.jump(); this.moveAir(dt); return; }
      if (this.wallCoyote > 0) { this.wallJump(this.lastWallX, this.lastWallZ); this.moveAir(dt); return; }
      if (this.nearWall()) { this.wallJump(this.lastWallX, this.lastWallZ); this.moveAir(dt); return; }
      if ((!soon || this.jumpBuf <= dt * 1.01) && p.airMoves > 0) this.airJump(); // saved for a landing that does not come: use it now
    }
    if (this.dashBuf > 0 && p.airMoves > 0 && (!soon || this.dashBuf <= dt * 1.01)) this.airDash();

    if (p.state === 'dash' && this.hs() < 3) { this.held = inp.jump; this.set('air'); } // stopped by something: do not hang there
    if (p.state === 'dash') {
      const f = clamp(p.stateTime / T.dashTime, 0, 1); this.setH(lerp(this.dashPeak, this.dashExit, f * f * f));
      if (f >= 1) { v.y = Math.max(v.y, T.dashLift); this.held = inp.jump; this.set('air'); }
    } else {
      this.airSteer(dt);
      if (this.leapArc && v.y < -2 && (p.stateTime > 0.3)) { /* leap gravity to the ground keeps the arc honest */ }
      const g = this.gravityNow(v.y, this.held, this.leapArc) + (inp.slide && !p.locked && v.y < 5 ? T.fastFall : 0);
      const vy = v.y; v.y = Math.max(-T.maxFall, vy - g * dt); this.avgY = (vy + v.y) / 2; if (v.y > 1.5 && T.lift > 0) this.liftOver(dt, g);
      this.magnet(dt);
    }
    if (p.state === 'dash') this.avgY = v.y;
    // A leap means its own direction: with no key held it still grabs edges and runs up walls.
    if (this.wl > 0) this.autoAir = false; const auto = this.wl === 0 && (this.leapArc || this.autoAir); if (auto) { this.wx = this.leapX; this.wz = this.leapZ; this.wl = 1; }
    // Speed lost against a wall returns once the way is free. A rising leap does not forget it.
    if (this.lostT > 0 && this.leapArc && v.y > 0) this.lostT = T.memory;
    if (this.lostT > 0) {
      const l = Math.hypot(this.lostX, this.lostZ), dx = this.lostX / l, dz = this.lostZ / l;
      if (this.wx * dx + this.wz * dz > 0.2 && !this.ray(p.pos.x, p.pos.y + 0.06, p.pos.z, dx, 0, dz, p.radius + 0.25) && !this.ray(p.pos.x, p.pos.y + 1, p.pos.z, dx, 0, dz, p.radius + 0.25)) { const vn = v.x * dx + v.z * dz; if (vn < l) { v.x += dx * (l - vn); v.z += dz * (l - vn); } this.lostT = 0; }
    }
    if (this.tryLedge(false)) return;
    if (this.tryWall()) { this.autoWall = this.autoAir = auto; return; }
    if (auto) { this.wl = 0; if (!this.leapArc && this.hs() < 3 && v.y < 4) { v.x += this.leapX * 20 * dt; v.z += this.leapZ * 20 * dt; } } // over the edge after a climb: carry on forwards
    this.moveAir(dt);
  }
  /** Rising at an edge that this jump clears anyway, only a moment too late: the feet hurry up a little, so nothing stops. Paid for with rising speed, so the top of the jump stays the same. */
  private liftOver(dt: number, g: number) {
    const p = this.p, v = p.vel; let s = this.hs(), dx: number, dz: number, touch = false;
    if (this.lostT > 0) { const l = Math.hypot(this.lostX, this.lostZ) || 1; dx = this.lostX / l; dz = this.lostZ / l; s = Math.max(l, 1); touch = true; } else { if (s < 4) return; dx = v.x / s; dz = v.z / s; }
    let d = 9, nx = 0, nz = 0; const look = p.radius + s * 0.09;
    for (const y of [0.05, 0.75]) if (this.ray(p.pos.x, p.pos.y + y, p.pos.z, dx, 0, dz, look, this.h) && Math.abs(this.h.face.y) < 0.3 && this.h.distance < d) { d = this.h.distance; const l = Math.hypot(this.h.face.x, this.h.face.z); nx = this.h.face.x / l; nz = this.h.face.z / l; }
    if (d > 8) return; const into = -(dx * nx + dz * nz); if (into < 0.35 || !this.clears(nx, nz, d * into)) return;
    const dh = this.g2.point.y + 0.04 - p.pos.y; if (dh <= 0 || dh > T.lift) return;
    const t = touch ? dt : Math.max(dt, (d - p.radius / into) / s), need = Math.min(T.liftSpeed, dh / t), extra = (need - this.avgY) * dt; if (extra <= 0) return;
    this.avgY = need; v.y = Math.sqrt(Math.max(1.5, v.y * v.y - 2 * g * extra));
  }
  private groundY = 0; private autoWall = false; private autoAir = false; private leapX = 0; private leapZ = 0; private leapH = 0;
  private avgY = 0;
  private airSteer(dt: number) {
    const p = this.p, v = p.vel, s = this.hs();
    if (this.w.touching(p.pos.x, p.pos.y, p.pos.z, p.radius, p.height, F_SOFT)) {
      const k = Math.exp(-T.softDrag * dt); if (s > T.softSpeed) this.setH(Math.max(T.softSpeed, s * k)); if (v.y < -T.softSpeed) v.y = Math.min(-T.softSpeed, v.y * k); if (p.airMoves < 1) p.airMoves = 1;
    }
    if (this.wl > 0) {
      let ax = this.wx, az = this.wz;
      if (this.noWall > 0) { const into = ax * this.lastWallX + az * this.lastWallZ; if (into < 0) { ax -= this.lastWallX * into; az -= this.lastWallZ * into; } } // pressing back at once does not undo a wall-jump
      const cap = Math.max(s, this.leapArc ? Math.min(4, this.leapH) * this.wl : T.runSpeed * this.wl); // holding forward keeps a leap on the arc that was shown
      const bx = Math.sin(this.d.cam.yaw), bz = Math.cos(this.d.cam.yaw), vb = v.x * bx + v.z * bz;
      v.x += ax * T.airAccel * this.wl * dt; v.z += az * T.airAccel * this.wl * dt;
      // Pulling back means "stop", not "fly back": down to a standstill, then only a slow drift. Whoever already flies towards the camera keeps full control.
      if (ax * bx + az * bz > 0.5 && vb < T.airBack + 0.5) { const most = vb < 0 ? 0 : Math.min(T.airBack, vb + T.airBackAccel * dt), over = v.x * bx + v.z * bz - most; if (over > 0) { v.x -= bx * over; v.z -= bz * over; } }
      const c = this.hs(); if (c > cap) this.setH(cap);
    } else if (s > 0 && !this.leapArc) this.setH(Math.max(0, s - T.airCoast * dt)); // a leap flies the arc that was shown
    if (!this.leapArc) { const c = this.hs(); if (c > T.airTop) this.setH(T.airTop + (c - T.airTop) * Math.exp(-T.airOverDrag * dt)); else if (this.wl > 0.5 && c > T.runSpeed * 0.88 && p.flow < T.flowRunCap) p.flow = Math.min(T.flowRunCap, p.flow + T.flowRun * dt); }
  }

  /** Move through the air in short pieces, resolving contacts. */
  private moveAir(dt: number) {
    const p = this.p, v = p.vel, pos = p.pos; if (p.stateTime === 0 && this.avgY !== v.y) this.avgY = v.y;
    const dx = v.x * dt, dy = (p.state === 'dash' ? v.y : this.avgY) * dt, dz = v.z * dt, n = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / 0.12)), y0 = pos.y;
    for (let i = 0; i < n; i++) {
      const oy = pos.y; pos.x += (dx / n) * (v.x === 0 ? 0 : 1); pos.y += dy / n; pos.z += (dz / n) * (v.z === 0 ? 0 : 1);
      if (v.y <= 0.5 && this.touchDown(oy)) return;
      this.w.capsule(pos, p.radius, p.height, F_SOFT, this.onAirContact);
      if (this.edgeHit) { this.edgeHit = this.hitGround = false; this.land(this.edgeG); return; }
      if (this.hitGround) { this.hitGround = false; if (v.y <= 0.5) { this.g.point.copy(pos); this.g.face.copy(this.groundFace); this.land(this.g); return; } }
    }
    if (pos.y < -40) this.fell();
    // Caught between an edge and a wall, too wide to fall through: pull up onto the edge instead of hanging in the air.
    if (v.y <= 0 && dy > -0.02 && Math.abs(pos.y - y0) < 0.001 && p.state === 'air') { this.hangT += dt; if (this.hangT > 0.12) { this.hangT = 0; if (this.findLedge(this.rimX, this.rimZ, p.radius + 0.4, 0.02, 1.2, this.L) && this.L.stand) this.mantle(this.L, 4); else p.airMoves = 1; } } else this.hangT = 0;
    // Sliding down, but something narrow under his feet holds him: 0.3 s without getting 3 cm lower.
    if (v.y > 0 || p.state !== 'wallslide' || pos.y < this.slideY - 0.03 || pos.y > this.slideY + 0.1) { this.slideY = pos.y; this.slideT = 0; } else if ((this.slideT += dt) > 0.3) { this.slideT = 0; this.unhang(); }
  }
  private slideY = 0; private slideT = 0;
  /** Off the two sills he hangs between: away from the wall, where there is room to fall. */
  private unhang() {
    const p = this.p, q = p.pos, n = p.wallNormal; let best = -9, bx = n.x, bz = n.z;
    for (let i = 0; i < 16; i++) { const x = Math.sin(i * Math.PI / 8), z = Math.cos(i * Math.PI / 8), k = x * n.x + z * n.z; if (k > best && !this.w.sphere(this.h2, q.x, q.y + 0.33, q.z, x, 0, z, 0.3, 0.5) && !this.w.sphere(this.h2, q.x, q.y + 1.3, q.z, x, 0, z, 0.3, 0.5) && !this.w.ray(this.h2, q.x + x * 0.55, q.y + 0.1, q.z + z * 0.55, 0, -1, 0, 0.35)) { best = k; bx = x; bz = z; } }
    this.wallOff(0); p.vel.set(bx * 3, 0, bz * 3); this.avgY = 0; this.noWall = 0.35;
  }
  private hangT = 0; private rimX = 0; private rimZ = 0;
  private hitGround = false; private edgeHit = false; private edgeG: PHit = makeHit();
  /** The wall just touched ends less than half a metre above the feet, and there is room on it: that is a step, not a wall. */
  private lowEdge(nx: number, nz: number): boolean {
    const p = this.p, G = this.edgeG, d = p.radius + 0.14, x = p.pos.x - nx * d, z = p.pos.z - nz * d;
    if (!this.ray(x, p.pos.y + T.ledgePop + 0.04, z, 0, -1, 0, T.ledgePop + 0.04, G) || G.face.y < WALK_Y || G.flags & (F_NOLEDGE | F_KILL)) return false;
    if (this.w.overlap(p.pos.x - nx * 0.16, G.point.y + 0.06, p.pos.z - nz * 0.16, p.radius - 0.06, p.height - 0.12)) return false;
    this.edgeHit = true; p.pos.x -= nx * 0.16; p.pos.z -= nz * 0.16; return true;
  }
  private onAirContact = (c: PHit) => {
    const v = this.p.vel;
    if (c.flags & F_KILL) { this.fell(); return; }
    if (c.normal.y > 0.7 && c.face.y > WALK_Y) { if (v.y <= 0.5 && !this.lip(c)) { this.hitGround = true; this.groundFace.copy(c.face); this.g.surface = c.surface; this.g.flags = c.flags; } return; }
    if (c.normal.y < -0.35) { if (v.y > 0) { if (v.y > 2 && this.slipHead()) return; this.headHit = true; v.y = Math.min(v.y, 0); this.avgY = Math.min(this.avgY, 0); this.held = false; } return; }
    let nx = c.normal.x, nz = c.normal.z; const l = Math.hypot(nx, nz); if (l < 0.2) return; nx /= l; nz /= l;
    if (c.normal.y > 0.1 && c.face.y > WALK_Y) { this.rimX = -nx; this.rimZ = -nz; }
    if (v.y <= 0.5 && !this.edgeHit && v.x * nx + v.z * nz < -1 && this.lowEdge(nx, nz)) return;
    this.hitWall(nx, nz, c);
    if (c.normal.y > 0.1 && v.y < 0) { const vn = v.x * c.normal.x + v.y * c.normal.y + v.z * c.normal.z; if (vn < 0) v.y -= vn * c.normal.y; }
  };
  private headHit = false;
  /** Under a cornice or balcony while going up a wall (its normal: nx, nz): swing out round it and pull up on top. */
  private overhang(nx: number, nz: number): boolean {
    const p = this.p, L = this.L, R = T.overhang; if (R <= 0 || this.wx * nx + this.wz * nz > -0.2 && this.wl > 0) return false;
    const y = p.pos.y + p.height, x = p.pos.x + nx * R, z = p.pos.z + nz * R; let f = -1;
    for (const up of [0.08, 0.25, 0.5]) if (this.ray(x, y + up, z, -nx, 0, -nz, R, this.h2) && Math.abs(this.h2.face.y) < 0.5) { f = this.h2.distance; L.x = this.h2.point.x; L.z = this.h2.point.z; break; }
    if (f < 0 || !this.ray(L.x - nx * 0.2, p.pos.y + T.reach + 0.5, L.z - nz * 0.2, 0, -1, 0, T.reach + 0.5 - p.height, this.h) || this.h.face.y < WALK_Y || this.h.flags & (F_NOLEDGE | F_BOUNCE | F_KILL)) return false;
    L.top = this.h.point.y; L.h = L.top - p.pos.y; L.nx = nx; L.nz = nz; L.surface = this.h.surface; L.dist = 0; const out = R - f + p.radius + 0.06;
    L.stand = !this.w.overlap(L.x - nx * 0.4, L.top + 0.06, L.z - nz * 0.4, p.radius - 0.06, STAND - 0.12); if (!L.stand || out < 0.05) return false;
    if (this.w.overlap(p.pos.x + nx * out, p.pos.y + 0.1, p.pos.z + nz * out, p.radius - 0.04, L.h + 1)) return false; // something in the way out there
    this.mantle(L, 6); const s = this.script!, extra = out / 6.5, T1 = s.T + extra; s.tOut = extra / T1; s.T = T1; s.ox = nx * out; s.oz = nz * out; return true;
  }
  /** In an inner corner the cornice may belong to the other wall. */
  private overhangBeside(nx: number, nz: number): boolean {
    for (const q of [1, -1]) { const ax = -nz * q, az = nx * q; if (this.wx * ax + this.wz * az < -0.2 && this.wallAt(-ax, -az, this.p.radius + 0.6, this.h) && this.overhang(ax, az)) return true; } return false;
  }
  /** Head clips an overhanging corner while rising: slip round it. */
  private slipHead(): boolean {
    const p = this.p, s = this.hs(), fx = s > 0.5 ? p.vel.x / s : -Math.sin(p.yaw), fz = s > 0.5 ? p.vel.z / s : -Math.cos(p.yaw);
    for (const d of [0.14, 0.28, T.headSlip]) for (const [x, z] of [[-fx, -fz], [fz, -fx], [-fz, fx], [fx, fz]]) {
      if (!this.w.overlap(p.pos.x + x * d, p.pos.y + 0.25, p.pos.z + z * d, p.radius, p.height)) { const k = Math.min(d, 0.16); p.pos.x += x * k; p.pos.z += z * k; return true; }
    }
    return false;
  }
  /** Feet reach a floor, or an edge slightly above them (ledge correction). */
  private touchDown(oldY: number): boolean {
    const p = this.p, pos = p.pos, r = 0.3, up = Math.max(T.ledgePop, oldY - pos.y + 0.02);
    if (!this.w.sphere(this.g, pos.x, pos.y + up + r, pos.z, 0, -1, 0, r, up + 0.012)) return false;
    const g = this.g; if (g.face.y < WALK_Y || g.point.y < pos.y - 0.03) return false;
    if (g.flags & F_ONEWAY && g.point.y > oldY + 0.16) return false;
    if (g.flags & F_KILL) { this.fell(); return true; }
    if (this.lip(g)) return false;
    const lift = g.point.y - Math.min(oldY, pos.y);
    if (lift > 0.05) { // an edge above the feet: only when moving onto it, and with room for the body
      const ex = g.point.x - pos.x, ez = g.point.z - pos.z, e = Math.hypot(ex, ez);
      if (e > 0.12 && (p.vel.x * ex + p.vel.z * ez) / e < 0.3 && (this.wx * ex + this.wz * ez) / e < 0.3) return false;
      if (this.w.overlap(pos.x, g.point.y + 0.05, pos.z, p.radius - 0.06, p.height - 0.1)) return false;
    }
    this.land(g); return true;
  }
  /** A course along a house front, too narrow to stand on: the feet slip past it. (Landing on it and sliding off again would repeat every step.) */
  private lip(g: PHit): boolean {
    const p = this.p, x = g.point.x - p.pos.x, z = g.point.z - p.pos.z, e = Math.hypot(x, z); if (e < 0.18) return false;
    if (this.ray(p.pos.x, g.point.y + 0.1, p.pos.z, 0, -1, 0, 0.4, this.h2) && this.h2.face.y > WALK_Y) return false; // a floor straight below as well
    const k = (e - 0.16) / e; return this.w.overlap(p.pos.x + x * k, g.point.y + 0.08, p.pos.z + z * k, p.radius - 0.03, p.height - 0.14);
  }
  private hitV = 0; private hitI = 0;
  /** The slide key came a moment after touching down: still the perfect roll, with the speed from before the landing. People press on the picture they see. */
  private lateRoll() {
    const p = this.p, v = p.vel, i = this.hitI; if (i < T.rollImpact || p.state === 'roll' || this.script) return; this.hitI = 0; this.slideBuf = 0;
    if (this.hs() < 1) { if (this.wl > 0) { v.x = this.wx; v.z = this.wz; } else { v.x = -Math.sin(p.yaw); v.z = -Math.cos(p.yaw); } }
    this.setH(Math.max(this.hitV, Math.min(T.rollCap, Math.max(this.hitV, T.runSpeed * 0.85) + i * T.rollGain))); this.addFlow(T.flowRoll + (i >= T.heavyImpact ? T.flowBonk : 0)); this.rollPerfect = true; p.height = T.slideHeight; p.moveT = 0; this.set('roll'); this.rollFill();
    this.d.bus.emit('land', { impact: 2, speed: this.hs(), surface: p.surface, roll: true, perfect: true, pos: p.pos.clone(), normal: p.groundNormal.clone() }); // a second, quiet landing: sound, hints and camera learn about the roll
  }
  /** A timed roll fills the charge at once. */
  private rollFill() { if (!this.charging) return; this.p.charge = 1; if (!this.fullSent) { this.fullSent = true; this.d.bus.emit('chargeFull', {}); } }
  private landTick = -99; private goX = 0; private goZ = 0; private oldX = 0; private oldZ = 0; private goTick = -9; private nearT = 0; private slowT = 0; private corner = 0;
  private land(g: PHit) {
    const p = this.p, v = p.vel, impact = Math.max(0, -v.y), inp = this.d.input;
    if (g.flags & F_BOUNCE) { p.pos.y = Math.max(p.pos.y, g.point.y); this.bounce(g, impact); return; }
    // Climb the last centimetres smoothly: the floor follower takes over from here.
    p.pos.y = g.point.y - p.pos.y > 0.12 ? Math.max(p.pos.y, g.point.y - 0.3) : g.point.y;
    p.grounded = true; this.landTick = this.tick; this.bounces = 0; p.groundNormal.copy(g.face); p.surface = g.surface; p.airTime = 0; v.y = 0; this.held = false; this.leapArc = false; p.landing = null; p.airMoves = 1; this.lostT = 0; this.wallCoyote = 0; this.coyote = 0; this.magOn = false;
    let s = this.hs(); const early = this.slideAge < T.rollWindow, down = inp.slide && !p.locked, wantsJump = this.jumpBuf > 0 || this.leapBuf > 0; let roll = false, perfect = false;
    this.hitV = s; this.hitI = impact;
    if (impact >= T.rollImpact && (early || (down && !this.charging))) {
      roll = true; perfect = early; this.slideBuf = 0;
      if (s < 1 && this.wl > 0) { v.x = this.wx; v.z = this.wz; } else if (s < 1) { v.x = -Math.sin(p.yaw); v.z = -Math.cos(p.yaw); }
      const to = perfect ? Math.max(s, Math.min(T.rollCap, Math.max(s, T.runSpeed * 0.85) + impact * T.rollGain)) : Math.max(s * (impact > T.heavyImpact ? 0.9 : 1), T.runSpeed * 0.7);
      this.setH(to); this.addFlow(perfect ? T.flowRoll : 0.05); this.rollPerfect = perfect; p.height = T.slideHeight; p.moveT = 0; this.set('roll'); if (perfect) this.rollFill();
    } else if (impact >= T.heavyImpact) { this.setH(s * T.heavyKeep); this.addFlow(-T.flowBonk); this.set('stumble'); if (wantsJump) this.jumpBuf = Math.max(this.jumpBuf, T.heavyCancel + 0.05); if (this.leapBuf > 0) this.leapBuf = T.heavyCancel + 0.05; if (this.dashBuf > 0) this.dashBuf = Math.max(this.dashBuf, T.heavyCancel + 0.05); }
    else { if (impact >= T.hardImpact && !wantsJump) this.setH(s * T.hardKeep); this.set(this.charging ? 'charge' : this.hs() > 0.6 ? 'run' : 'idle'); if (this.jumpBuf > 0 && s > T.runSpeed) this.addFlow(0.03); }
    s = this.hs(); if (impact > 0.8) this.d.bus.emit('land', { impact, speed: s, surface: p.surface, roll, perfect, pos: p.pos.clone(), normal: p.groundNormal.clone() });
  }

  // ------------------------------------------------------------------ walls
  /** Look for a usable wall in one direction. */
  private wallAt(dx: number, dz: number, reach: number, out: PHit): boolean {
    const p = this.p; if (!this.ray(p.pos.x, p.pos.y + 0.95, p.pos.z, dx, 0, dz, reach, out)) return false;
    return Math.abs(out.face.y) < 0.2 && !(out.flags & (F_NOWALL | F_ONEWAY));
  }
  private nearWall(): boolean {
    if (this.noWall > 0) return false; const p = this.p, reach = p.radius + 0.4, a0 = this.headYaw; let best = 9, x = 0, z = 0;
    for (let i = 0; i < 8; i++) { const a = a0 + (i * Math.PI) / 4; if (this.wallAt(Math.sin(a), Math.cos(a), reach, this.h) && this.h.distance < best) { best = this.h.distance; x = this.h.face.x; z = this.h.face.z; p.surface = this.h.surface; } }
    if (best > 8) return false; const l = Math.hypot(x, z); this.lastWallX = x / l; this.lastWallZ = z / l; return true;
  }
  private tryWall(): boolean {
    const p = this.p, v = p.vel; if (this.noWall > 0 || this.wl < 0.2 || p.airTime < 0.05 || (this.leapArc && p.stateTime < 0.12)) return false;
    const s = this.hs(), mx = s > 1 ? v.x / s : this.wx, mz = s > 1 ? v.z / s : this.wz, reach = p.radius + T.wallReach;
    let best = 9, nx = 0, nz = 0, surf: Surface = 'brick';
    // sides, forward diagonals, straight ahead (velocity and stick)
    const c = Math.SQRT1_2, dirs = this.dirs; dirs[0] = mz; dirs[1] = -mx; dirs[2] = -mz; dirs[3] = mx; dirs[4] = c * (mx + mz); dirs[5] = c * (mz - mx); dirs[6] = c * (mx - mz); dirs[7] = c * (mz + mx); dirs[8] = mx; dirs[9] = mz; dirs[10] = this.wx; dirs[11] = this.wz;
    for (let i = 0; i < 12; i += 2) if (this.wallAt(dirs[i], dirs[i + 1], reach, this.h)) { const h = this.h, l = Math.hypot(h.face.x, h.face.z), d = h.distance * Math.abs(dirs[i] * h.face.x + dirs[i + 1] * h.face.z); if (d < best) { best = d; nx = h.face.x / l; nz = h.face.z / l; surf = h.surface; } }
    if (best > 8) return false;
    const vn = v.x * nx + v.z * nz, wn = this.wx * nx + this.wz * nz;
    if (vn > 1 || wn > 0.35) return false;
    const touching = best < p.radius + 0.1, meant = wn < -0.12 || vn < -0.8; // Flying along a wall over a drop: the wall is meant even without steering into it. Not when an ordinary landing is coming.
    const along0 = Math.hypot(v.x - nx * vn, v.z - nz * vn), beside = !meant && !touching && T.wallBeside > 0 && !this.leapArc && along0 > 7 && Math.abs(vn) < along0 * 0.21 && v.y < 3 && (!this.landOk || this.landOut.y < this.groundY - T.wallBeside);
    if (!touching && !beside && (!meant || (this.leapArc && this.landClean))) return false; // a leap that lands well only runs on walls it really touches
    const use = Math.max(s, this.lostT > 0 ? this.approachSpeed : s), tx = v.x - nx * vn, tz = v.z - nz * vn, along = Math.hypot(tx, tz);
    if (v.y > 1.5 && this.clears(nx, nz, best)) return false;
    if (along >= T.wallMinSpeed && !(this.leapArc && v.y > T.leapBrush) && this.corner <= 0 && -vn < along * 1.45 && !(this.leapArc && this.landRoof && wn < -0.6)) { // (a leap on its way to a roof climbs instead)
      // A wall needs some height to run on: feet and shoulders both.
      if (this.h2 && !(this.ray(p.pos.x, p.pos.y + 0.15, p.pos.z, -nx, 0, -nz, best + 0.35, this.h2) && this.ray(p.pos.x, p.pos.y + 1.1, p.pos.z, -nx, 0, -nz, best + 0.35, this.h2))) return false;
      if (v.y < 3 && this.ray(p.pos.x, p.pos.y + 0.1, p.pos.z, 0, -1, 0, 0.55 + (wn > -0.5 ? Math.max(0, -v.y) * 0.1 : 0), this.h2)) return false; // about to land anyway
      const same = !this.freshWall && nx * this.lastWallX + nz * this.lastWallZ > 0.9, k = Math.max(along, Math.min(use, T.wallCarry), T.runSpeed * 0.9); v.x = (tx / along) * k; v.z = (tz / along) * k;
      v.y = same ? Math.min(v.y, 1) : clamp(Math.max(v.y * 0.7, v.y > -9 ? T.wallLift : T.wallLift * 0.4), -6, T.wallLiftMax);
      this.lastWallX = nx; this.lastWallZ = nz; p.wallNormal.set(nx, 0, nz); p.surface = surf; p.wallSide = v.x * nz - v.z * nx > 0 ? -1 : 1; // sign checked by test
      this.wallT = 0; this.wallMiss = 0; this.wallAway = 0; this.freshWall = false; if (!this.sameSpot(nx, nz)) p.airMoves = 1; this.leapArc = false; this.held = false; this.magOn = false; this.lostT = 0; p.landing = null;
      if (!same) this.addFlow(T.flowMove * 0.6); this.set('wallrun'); this.d.bus.emit('wallrunStart', { side: p.wallSide as -1 | 1, surface: surf }); return true;
    }
    if (touching && wn < -0.6) {
      this.lastWallX = nx; this.lastWallZ = nz;
      // Straight at it: a few steps up, once per flight, then cling and slip.
      if (!this.climbUsed && v.y > -12 && v.y < T.climbSpeed) { this.climbUsed = true; this.climbLeft = T.climbTime; v.y = Math.max(v.y, T.climbSpeed + clamp((use - 5) * T.climbCarry, 0, 5)); }
      else if (v.y > 0.5) return false;
      else if (this.climbLeft <= 0 && v.y > -1) return false;
      p.wallNormal.set(nx, 0, nz); p.surface = surf; p.wallSide = 0; this.leapArc = false; this.held = false; this.wallAway = 0; this.wallMiss = 0; this.magOn = false; p.landing = null; if (!this.sameSpot(nx, nz)) p.airMoves = 1;
      this.set(this.climbLeft > 0 ? 'wallrun' : 'wallslide'); return true;
    }
    return false;
  }
  private dirs = new Float64Array(12);

  private stepWall(dt: number) {
    const p = this.p, v = p.vel, nx0 = p.wallNormal.x, nz0 = p.wallNormal.z, inp = this.d.input; p.airTime += dt;
    if (this.leapBuf > 0) { this.leap(this.leapCharge); this.moveAir(dt); return; }
    if (this.jumpBuf > 0) { this.wallJump(nx0, nz0); this.moveAir(dt); return; }
    if (this.dashBuf > 0) { this.wallOff(1); if (this.wx * nx0 + this.wz * nz0 < 0.1) { this.wx += nx0 * 0.5; this.wz += nz0 * 0.5; const l = Math.hypot(this.wx, this.wz) || 1; this.wx /= l; this.wz /= l; this.wl = 1; } this.airDash(); this.moveAir(dt); return; }
    if (this.wl > 0) this.autoWall = false; else if (this.autoWall) { this.wx = -nx0; this.wz = -nz0; this.wl = 1; }
    // Still there? A wall may bend, or have a gap no longer than a doorway.
    const front = p.wallSide === 0; let dist = p.radius;
    if (this.wallAt(-nx0, -nz0, p.radius + 0.7, this.h)) { const l = Math.hypot(this.h.face.x, this.h.face.z); const nx = this.h.face.x / l, nz = this.h.face.z / l; dist = this.h.distance; this.wallMiss = 0; p.surface = this.h.surface;
      if (nx * nx0 + nz * nz0 < 0.9999) { const s = this.hs(); p.wallNormal.set(nx, 0, nz); const vn = v.x * nx + v.z * nz; v.x -= nx * vn; v.z -= nz * vn; this.setH(s); } }
    else this.wallMiss += dt;
    const nx = p.wallNormal.x, nz = p.wallNormal.z; this.lastWallX = nx; this.lastWallZ = nz;
    const wn = this.wx * nx + this.wz * nz; this.wallAway = this.wl > 0 && wn > 0.55 ? this.wallAway + dt : 0;

    if (front) {
      const climbing = this.climbLeft > 0;
      if (climbing) { this.climbLeft -= dt; v.y = Math.max(v.y - (v.y > T.climbSpeed ? 12 : 4) * dt, T.climbSpeed * 0.9); } else v.y = v.y > 0 ? v.y - T.gravity * dt : Math.max(-T.wallSlide - Math.max(0, p.stateTime - 0.45) * 12, -15, v.y - T.gravity * 0.5 * dt);
      if (v.y <= 0) this.set('wallslide');
      v.x = this.wx * 1.5 * (1 - Math.abs(wn)) - nx * 1; v.z = this.wz * 1.5 * (1 - Math.abs(wn)) - nz * 1;
      this.avgY = v.y;
      if (this.wallMiss > 0.05 || this.wallAway > 0.08 || (this.wl === 0 && !climbing) || (inp.slide && !p.locked)) { this.wallOff(this.wallMiss > 0 ? 0 : 1.5); this.moveAir(dt); return; }
      if (this.tryLedge(true)) return;
      this.moveAir(dt); if (this.headHit && (this.overhang(nx, nz) || this.overhangBeside(nx, nz))) return; if (p.grounded) p.wallSide = 0; return;
    }

    this.wallT += dt; const t = this.wallT / T.wallTime;
    let s = this.hs(); const want = Math.max(T.wallSpeed, this.top); if (s < want) s = Math.min(want, s + T.wallAccel * dt); else s -= (s - want) * 0.4 * dt; this.setH(s);
    v.y -= lerp(T.wallGravity, T.wallGravityEnd, clamp(t, 0, 1)) * dt;
    // Near the top edge: stay on the wall instead of rising past it.
    if (v.y > 0 && this.wallMiss === 0 && !this.ray(p.pos.x, p.pos.y + 1.25, p.pos.z, -nx, 0, -nz, dist + 0.3, this.h2)) v.y *= 1 - Math.min(1, 22 * dt);
    this.avgY = v.y;
    // Hug the wall without ever pressing into it.
    const pull = this.wallMiss > 0 ? 0 : clamp((p.radius + 0.03 - dist) * 14, -5, 5), ax = v.x, az = v.z; v.x += nx * pull; v.z += nz * pull;
    const ended = this.wallMiss > 0.13, over = t >= 1 || v.y < -8;
    if (ended || over || this.wallAway > 0.1 || (inp.slidePressed && !p.locked)) {
      v.x = ax; v.z = az; this.wallOff(ended ? 0 : over ? 1.2 : 2.2); if (ended && v.y < T.wallExitLift && t < 0.98) v.y = T.wallExitLift; this.avgY = v.y; this.moveAir(dt); return;
    }
    if (T.wallExitHelp > 0 && this.wallT > 0.2 && this.tick % 3 === 0 && this.wl > 0 && wn > -0.6 && this.lastExit(1 - t)) { this.wallOff(0.8); this.avgY = p.vel.y; this.moveAir(dt); return; }
    if (wn < -0.35 && this.tryLedge(true)) return;
    // Something sticks out of the wall ahead (a stoop, a cornice): hop onto it and run on.
    { const q = this.hs() || 1, dx = v.x / q, dz = v.z / q; if (this.ray(p.pos.x, p.pos.y + 0.2, p.pos.z, dx, 0, dz, p.radius + 0.12 + q * T.vaultLook, this.h) && this.findLedge(dx, dz, p.radius + 0.35 + q * T.vaultLook, 0.12, T.vaultMax, this.L) && this.startVault(this.L, dx, dz, Math.max(q, T.vaultMinSpeed))) return; }
    const ox = p.pos.x, oz = p.pos.z; this.moveAir(dt);
    if (p.state !== 'wallrun') return;
    v.x = ax; v.z = az;
    // Ran into an inner corner: go up it, or stop.
    if (Math.hypot(p.pos.x - ox, p.pos.z - oz) < s * dt * 0.3) { this.wallOff(0.5); this.noWall = 0; this.corner = 0.3; }
  }
  /** Is this the last moment to let go of the wall and still land on the platform beside it, while staying on would drop Glim past it? */
  private lastExit(left: number): boolean {
    const p = this.p, v = p.vel, n = p.wallNormal, a = this.tmpV, q = this.tmpP, low = this.groundY - 2.5, g = T.gravity, f = T.gravityFall;
    const S = this.hs() || 1, dx = (v.x / S) * 1.3, dz = (v.z / S) * 1.3; // more than a metre of floor must follow
    const good = () => this.landWalk && this.landP.y > low && this.w.ray(this.h2, this.landP.x + dx, this.landP.y + 0.7, this.landP.z + dz, 0, -1, 0, 1.4) && this.h2.face.y > WALK_Y;
    a.set(v.x + n.x * 0.8, v.y, v.z + n.z * 0.8); if (!this.predict(p.pos, a, g, f, 2.5) || !good() || this.predWall) return false;
    const h = 0.09, wg = lerp(T.wallGravityEnd, T.wallGravity, left), at = (t: number) => { q.set(p.pos.x + v.x * t, p.pos.y + v.y * t - 0.5 * wg * t * t, p.pos.z + v.z * t); a.y = v.y - wg * t; };
    at(h); if (this.predict(q, a, g, f, 2.5) && good()) return false; // there is still time
    at(Math.max(h, left * T.wallTime)); return !(this.predict(q, a, g, f, 2.5) && good()); // and the end of the wall-run is no better
  }
  private tmpP = V();
  private wallOff(push: number) {
    const p = this.p; p.vel.x += p.wallNormal.x * push; p.vel.z += p.wallNormal.z * push; this.wallCoyote = T.wallCoyote; this.noWall = push > 0 ? 0.3 : 0.05; p.wallSide = 0; this.climbLeft = 0; p.grounded = false; this.held = false; this.cut = 1; this.set('air');
  }

  // ------------------------------------------------------------------ vault, mantle, ledge
  /** Search for an edge in front, up to maxH above the feet. */
  private findLedge(dx: number, dz: number, reach: number, minH: number, maxH: number, L: Ledge, face = 0): boolean {
    const p = this.p, x = p.pos.x, y = p.pos.y, z = p.pos.z, top0 = maxH + 0.05; let hit = false;
    // Look down in front of the body: just behind the face if it is known (thin rails), then at growing distances.
    for (let i = face > 0 ? -1 : 0; i < 4 && !hit; i++) {
      let d = i < 0 ? face + 0.03 : p.radius + 0.06 + ((reach - p.radius - 0.06) * i) / 3;
      if (this.ledgeTop(x + dx * d, y + top0, z + dz * d, top0 - minH)) {
        // Nothing much higher may stand between Glim and that spot (a net, a thin wall): then only the top of that thing itself counts.
        if (this.ray(x, this.h.point.y + 0.35, z, dx, 0, dz, d, this.h2)) { d = this.h2.distance + 0.03; if (!this.ledgeTop(x + dx * d, y + top0, z + dz * d, top0 - minH) || this.ray(x, this.h.point.y + 0.35, z, dx, 0, dz, d, this.h2)) continue; }
        const ty = this.h.point.y; L.top = ty; L.h = ty - y; L.surface = this.h.surface; hit = true; L.dist = d;
      }
    }
    if (!hit) return false;
    // The face below the edge gives the exact place and direction.
    if (this.ray(x, L.top - 0.06, z, dx, 0, dz, L.dist + 0.1, this.h2) && Math.abs(this.h2.face.y) < 0.5) { const l = Math.hypot(this.h2.face.x, this.h2.face.z); L.nx = this.h2.face.x / l; L.nz = this.h2.face.z / l; L.x = this.h2.point.x; L.z = this.h2.point.z; L.dist = this.h2.distance; }
    else { L.nx = -dx; L.nz = -dz; L.x = x + dx * Math.max(0, L.dist - 0.1); L.z = z + dz * Math.max(0, L.dist - 0.1); }
    // Room: straight up from here, and standing on top.
    const ix = -L.nx, iz = -L.nz;
    L.stand = !this.w.overlap(L.x + ix * 0.4, L.top + 0.06, L.z + iz * 0.4, p.radius - 0.06, STAND - 0.12);
    const low = L.stand || !this.w.overlap(L.x + ix * 0.4, L.top + 0.06, L.z + iz * 0.4, p.radius - 0.06, T.slideHeight - 0.1); if (!low) return false;
    if (L.h > 0.5 && this.ray(x, y + 1, z, 0, 1, 0, Math.max(0.7, L.h + 0.1), this.h2)) return false;
    return true;
  }
  /** Straight down from here: a top he may hold on to or stand on (in this.h)? */
  private ledgeTop(x: number, y: number, z: number, down: number): boolean { return this.ray(x, y, z, 0, -1, 0, down, this.h) && this.h.face.y > WALK_Y && !(this.h.flags & (F_NOLEDGE | F_BOUNCE | F_KILL)); }
  private L: Ledge = { top: 0, h: 0, x: 0, z: 0, nx: 0, nz: 0, dist: 0, depth: 0, far: 0, surface: 'stone', stand: true };

  private tryVault(): boolean {
    const p = this.p, v = p.vel, s = this.hs(), dx = v.x / s, dz = v.z / s; if (this.upT > 0 || this.wx * dx + this.wz * dz < 0.5) return false;
    const L = this.L, look = p.radius + 0.12 + s * T.vaultLook;
    const knee = this.ray(p.pos.x, p.pos.y + T.stepHeight + 0.03, p.pos.z, dx, 0, dz, look, this.h); if (knee && this.h.face.y > 0.5) return false;
    if (!knee && !this.bar(dx, dz, look)) return false; // nothing at the knees: maybe a board, rail or duct with a gap below it
    if (-(dx * this.h.face.x + dz * this.h.face.z) < 0.55) return false; // glancing along it
    const wall = this.h.distance; if (knee && this.ray(p.pos.x, p.pos.y + 0.07, p.pos.z, dx, 0, dz, look, this.h) && this.h.distance < wall - 0.18) return false; // stairs: just run up
    if (!this.findLedge(dx, dz, look + 0.2, T.stepHeight, T.vaultMax, L, wall)) return false;
    return this.startVault(L, dx, dz, Math.max(s, T.vaultMinSpeed));
  }
  /** Something across the way between knees and head that ends low enough to vault, with air below it. */
  private bar(dx: number, dz: number, look: number): boolean {
    const p = this.p; for (const y of [0.8, 1.32]) if (this.w.sphere(this.h, p.pos.x, p.pos.y + y, p.pos.z, dx, 0, dz, 0.28, look - 0.28)) {
      const h = this.h; if (Math.abs(h.face.y) < 0.4) return true;
      // Met its upper or lower edge: the face in front is the one that counts.
      const Y = clamp(h.point.y + (h.face.y > 0 ? -0.03 : 0.03), p.pos.y + 0.5, p.pos.y + T.vaultMax); if (this.ray(p.pos.x, Y, p.pos.z, dx, 0, dz, look + 0.1, h) && Math.abs(h.face.y) < 0.4) return true;
    }
    return false;
  }
  private startVault(L: Ledge, dx: number, dz: number, speed: number): boolean {
    const p = this.p, w = this.w;
    // How deep is it? Thin things are cleared in one go, deep ones are stepped onto.
    let over = false, far = 0;
    for (const d of [0.35, 0.65, 1, 1.4]) { if (!w.ray(this.h, L.x + dx * (d + 0.12), L.top + 0.5, L.z + dz * (d + 0.12), 0, -1, 0, 0.85) || this.h.point.y < L.top - 0.3) { over = true; far = d; break; } }
    let ex = L.x + dx * 0.42, ez = L.z + dz * 0.42, ey = L.top;
    if (over) { ex = L.x + dx * (far + p.radius + 0.12); ez = L.z + dz * (far + p.radius + 0.12); ey = L.top - 0.12; if (w.overlap(ex, ey, ez, p.radius - 0.05, STAND)) { over = false; ex = L.x + dx * 0.42; ez = L.z + dz * 0.42; ey = L.top; } }
    if (!over && (!L.stand || w.overlap(ex, ey + 0.06, ez, p.radius - 0.05, STAND - 0.1))) return false;
    // The whole way over must be free, at hip and at head height.
    const len = Math.hypot(ex - p.pos.x, ez - p.pos.z) || 1e-3, kx = (ex - p.pos.x) / len, kz = (ez - p.pos.z) / len;
    for (const y of [0.44, 1.3]) if (w.sphere(this.h2, p.pos.x, L.top + y, p.pos.z, kx, 0, kz, 0.27, len)) return false;
    const dist = Math.hypot(ex - p.pos.x, ez - p.pos.z), up = clamp(Math.max(0.03, L.dist - p.radius * 0.4), dist * 0.05, dist * 0.8), rise = Math.max(0, L.top - p.pos.y);
    // The way up may need longer than the run-up gives it (already at the wall); the way over always goes at full speed.
    const tr = Math.max(up / speed, rise / 17), to = (dist - up) / speed, TT = clamp(tr + to, 0.08, 0.5);
    this.begin({ kind: 'vault', over, x0: p.pos.x, y0: p.pos.y, z0: p.pos.z, x1: ex, y1: ey, z1: ez, top: L.top + (over ? 0.06 : 0), tUp: tr / (tr + to), qUp: up / Math.max(dist, 0.01), T: TT, dx, dz, exit: speed, surface: L.surface }, L); return true;
  }
  private tryLedge(onWall: boolean): boolean {
    const p = this.p, v = p.vel; if (this.noLedge > 0 || (this.d.input.slide && !p.locked)) return false;
    const s = this.hs(); let dx: number, dz: number;
    if (onWall) { dx = -p.wallNormal.x; dz = -p.wallNormal.z; }
    else if (this.wl > 0.2) { dx = this.wx; dz = this.wz; } else if (s > 1.5) { dx = v.x / s; dz = v.z / s; } else { dx = -Math.sin(p.yaw); dz = -Math.cos(p.yaw); }
    // Will the jump clear the edge without help? Then do not touch it.
    const g = this.gravityNow(v.y, this.held, this.leapArc), rise = v.y > 0 ? (v.y * v.y) / (2 * g) : 0;
    if (v.y > 3 && rise > T.reach) return false;
    const reach = p.radius + 0.16 + s * 0.03, L = this.L;
    // Cheap test first: is there anything in front between knees and hands?
    if (!onWall && !this.ray(p.pos.x, p.pos.y + 0.35, p.pos.z, dx, 0, dz, reach + 0.1, this.h) && !this.ray(p.pos.x, p.pos.y + 1.25, p.pos.z, dx, 0, dz, reach + 0.1, this.h) && !this.ray(p.pos.x, p.pos.y + 2.1, p.pos.z, dx, 0, dz, reach + 0.1, this.h)) return false;
    if (!this.findLedge(dx, dz, reach, 0.12, T.reach, L)) return false;
    if (v.y > 1 && rise > L.h + 0.15) return false;
    if (v.x * L.nx + v.z * L.nz > 2) return false;
    if (L.h <= T.ledgePop && v.y <= 0.5) return false; // the feet will take it
    const speed = Math.max(this.approachSpeed, s), wn = this.wx * L.nx + this.wz * L.nz;
    if (this.wl === 0 || wn > -0.2) { if (v.y > 0.5 || L.h < 1.2 || this.wl > 0) return false; this.hang(L); return true; }
    if (L.h <= T.vaultMax && speed > 4) return this.startVault(L, -L.nx, -L.nz, Math.max(T.vaultMinSpeed, speed));
    if (!L.stand) return false;
    this.mantle(L, speed); return true;
  }
  private mantle(L: Ledge, speed: number) {
    const p = this.p, up = Math.max(0.06, L.h) / (T.mantleSpeed * (1 + T.mantleRush * clamp((speed - 7) / 8, 0, 1))), exit = Math.max(T.mantleMinExit, Math.min(speed * T.mantleKeep, this.top + 2)), fwd = Math.hypot(L.x - L.nx * 0.4 - p.pos.x, L.z - L.nz * 0.4 - p.pos.z) / Math.max(6, exit * 0.8), TT = up + fwd;
    this.begin({ kind: 'mantle', over: false, x0: p.pos.x, y0: p.pos.y, z0: p.pos.z, x1: L.x - L.nx * 0.4, y1: L.top, z1: L.z - L.nz * 0.4, top: L.top, tUp: up / TT, T: TT, dx: -L.nx, dz: -L.nz, exit, surface: L.surface }, L);
  }
  private begin(s: Script, L: Ledge) {
    const p = this.p; this.script = s; p.ledge.set(L.x, L.top, L.z); p.ledgeNormal.set(L.nx, 0, L.nz); p.moveT = 0; p.wallSide = 0; p.landing = null; p.airMoves = 1; this.kickX = this.kickZ = 0; this.lostT = 0; this.climbUsed = false; this.freshWall = true; this.leapArc = false; this.held = false; this.magOn = false; p.surface = s.surface; p.grounded = false; p.height = STAND;
    this.addFlow(T.flowMove); this.set(s.kind); this.d.bus.emit(s.kind, { height: L.h, pos: p.ledge.clone() });
  }
  private stepScript(dt: number) {
    const p = this.p, s = this.script!, v = p.vel; if (dt === 0) return;
    const t0 = p.moveT, t = Math.min(1, t0 + dt / s.T); p.moveT = t; const ox = p.pos.x, oy = p.pos.y, oz = p.pos.z;
    if (s.kind === 'vault') {
      // Even horizontal speed, so momentum never stutters (slower only while he still has to get up the wall).
      const q = s.qUp ?? s.tUp, f = t < s.tUp ? (t / s.tUp) * q : q + ((t - s.tUp) / (1 - s.tUp)) * (1 - q);
      p.pos.x = lerp(s.x0, s.x1, f); p.pos.z = lerp(s.z0, s.z1, f);
      p.pos.y = t < s.tUp ? lerp(s.y0, s.top, Math.sin((t / s.tUp) * Math.PI * 0.5)) : lerp(s.top, s.y1, smooth((t - s.tUp) / (1 - s.tUp)));
    } else {
      // First out from under an overhang, if there is one; then up, then over.
      const a = s.tOut ?? 0, o = a ? clamp(t / a, 0, 1) : 0, bx = s.x0 + (s.ox ?? 0) * o, bz = s.z0 + (s.oz ?? 0) * o, u = a ? clamp((t - a) / (1 - a), 0, 1) : t;
      const k = u < s.tUp ? 1 - (1 - u / s.tUp) ** 1.6 : 1; p.pos.y = lerp(s.y0, s.y1, k);
      const f = clamp((u - s.tUp * 0.8) / (1 - s.tUp * 0.8), 0, 1), q = f * (0.4 + 0.6 * f); p.pos.x = lerp(bx, s.x1, q); p.pos.z = lerp(bz, s.z1, q);
    }
    v.set((p.pos.x - ox) / dt, (p.pos.y - oy) / dt, (p.pos.z - oz) / dt);
    // Leave early: jump, leap or dash once the hands are over the edge.
    const clear = p.pos.y > s.top - 0.09 && t > 0.3; const want = this.jumpBuf > 0 || this.leapBuf > 0 || this.dashBuf > 0;
    if (t >= 1 || (clear && want)) {
      this.script = null; p.moveT = 0; v.set(s.dx * s.exit, 0, s.dz * s.exit); if (t < 1 && p.pos.y < s.top) p.pos.y = s.top;
      if (this.wl > 0 && this.wx * s.dx + this.wz * s.dz > 0.3) { const a = Math.atan2(s.dx, s.dz), d = clamp(wrap(Math.atan2(this.wx, this.wz) - a), -0.5, 0.5); v.x = Math.sin(a + d) * s.exit; v.z = Math.cos(a + d) * s.exit; }
      p.surface = s.surface;
      if (this.leapBuf > 0) { this.leap(this.leapCharge); return; }
      if (this.jumpBuf > 0) { this.jump(s.kind === 'vault' ? T.vaultJump : 1); return; }
      if (s.over) { p.grounded = false; v.y = -1.5; this.avgY = -1.5; this.coyote = T.coyote; this.set('air'); }
      else { p.grounded = true; p.groundNormal.set(0, 1, 0); this.set('run'); }
      if (this.dashBuf > 0) { if (p.grounded) this.groundDash(); else this.airDash(); }
    }
  }
  private hang(L: Ledge) {
    const p = this.p; p.vel.set(0, 0, 0); this.ledgeInfo = { ...L }; p.ledge.set(L.x, L.top, L.z); p.ledgeNormal.set(L.nx, 0, L.nz); p.wallNormal.set(L.nx, 0, L.nz); p.surface = L.surface; this.leapArc = false; this.held = false; p.airMoves = 1; p.landing = null; this.climbUsed = false; this.magOn = false; this.set('ledge');
  }
  private stepLedge(dt: number) {
    const p = this.p, L = this.ledgeInfo!, tx = L.x + L.nx * (p.radius + SKIN), ty = L.top - 1.72, tz = L.z + L.nz * (p.radius + SKIN), k = 1 - Math.exp(-22 * dt);
    p.pos.x += (tx - p.pos.x) * k; p.pos.y += (ty - p.pos.y) * k; p.pos.z += (tz - p.pos.z) * k; p.vel.set(0, 0, 0); p.grounded = false; this.lastWallX = L.nx; this.lastWallZ = L.nz;
    const wn = this.wx * L.nx + this.wz * L.nz; L.h = L.top - p.pos.y;
    if (this.leapBuf > 0) { this.wallCoyote = 0.1; this.leap(this.leapCharge); return; }
    if (this.jumpBuf > 0) { if (this.wl > 0 && wn > 0.3) { this.wallJump(L.nx, L.nz); this.noLedge = 0.25; return; } if (L.stand) { this.jumpBuf = 0; this.mantle(L, 6); return; } }
    if (this.dashBuf > 0) { this.noLedge = 0.3; this.noWall = 0.2; if (this.wl === 0 || wn < 0.3) { this.wx = L.nx; this.wz = L.nz; this.wl = 1; } this.airDash(); return; }
    if (this.wl > 0 && wn < -0.4 && L.stand && p.stateTime > 0.06) { this.mantle(L, 6); return; }
    if (this.d.input.slidePressed || (this.wl > 0 && wn > 0.6 && p.stateTime > 0.12)) { this.noLedge = 0.35; this.wallCoyote = T.wallCoyote; this.set('air'); p.vel.set(L.nx * 1.5, 0, L.nz * 1.5); }
  }

  // ------------------------------------------------------------------ prediction and gentle help
  private predTouch = false; private landClean = false; private landRoof = false; private wallTm = 0; private wallF = 0; private predWall = false; private predGrab = false; private wallP = V(); private wallN = V(); private wallVy = 0;
  /** Follow an arc until it meets a floor. Fills landP, landT, landWalk. */
  private predict(from: THREE.Vector3, vel: THREE.Vector3, gUp: number, gDown: number, maxT: number, sx = 1, sz = 1): boolean {
    let x = from.x, y = from.y + 0.04, z = from.z, vx = vel.x * sx, vy = vel.y, vz = vel.z * sz; const h = gUp === T.leapGravity ? 1 / 15 : 1 / 22; this.predWall = this.predGrab = this.predTouch = false; this.landWalk = false; const held = this.held && gUp !== gDown;
    for (let t = 0; t < maxT; t += h) {
      let ny: number, dy: number;
      // Exact for each piece: the same gravity bands as the real jump.
      if (held) { dy = 0; let q = vy; for (let k = 0; k < 4; k++) { const n = Math.max(-T.maxFall, q - this.gravityNow(q, true, false) * (h / 4)); dy += ((q + n) / 2) * (h / 4); q = n; } ny = q; }
      else { ny = Math.max(-T.maxFall, vy - (vy > 0 ? gUp : gDown) * h); dy = ((vy + ny) / 2) * h; }
      const dx = vx * h, dz = vz * h, l = Math.hypot(dx, dy, dz) || 1e-6;
      if (this.w.ray(this.h2, x, y, z, dx / l, dy / l, dz / l, l + 0.02)) {
        const H = this.h2, f = H.distance / l;
        if (H.face.y > WALK_Y) { this.landP.copy(H.point); this.landT = t + h * f; this.landWalk = !(H.flags & F_KILL); return true; }
        ny = vy + (ny - vy) * f; t += h * (f - 1); // the speed and time at the contact, not at the end of the piece
        x = H.point.x + H.face.x * 0.05; y = H.point.y; z = H.point.z + H.face.z * 0.05; this.predTouch = true; if (H.face.y < -0.5) vy = Math.min(0, ny); else {
          // Rising against a wall whose top is within this jump: the speed comes back up there (see "memory").
          const nx = -H.face.x, nz = -H.face.z, g = gUp, rise = ny > 0 ? (ny * ny) / (2 * g) : 0;
          if (rise > 0.1 && this.w.ray(this.g2, H.point.x + nx * 0.12, y + rise, H.point.z + nz * 0.12, 0, -1, 0, rise) && this.g2.face.y > WALK_Y && this.fits(H.point.x, H.point.z, -nx, -nz, this.g2.point.y)) {
            const top = this.g2.point.y + 0.03, up = Math.sqrt(Math.max(0, ny * ny - 2 * g * (top - y))), dt = (ny - up) / g;
            if (dt < T.memory || gUp === T.leapGravity) { const vn = vx * nx + vz * nz; t += dt; x = H.point.x + nx * 0.02 + (vx - nx * vn) * dt; z = H.point.z + nz * 0.02 + (vz - nz * vn) * dt; y = top; vy = up; continue; }
          }
          // Falling against a wall with its top edge within reach: hands will catch it.
          if (ny < 6 && !(H.flags & F_NOLEDGE) && this.w.ray(this.g2, H.point.x + nx * 0.25, y + T.reach, H.point.z + nz * 0.25, 0, -1, 0, T.reach + 0.04) && this.g2.face.y > WALK_Y && !(this.g2.flags & (F_NOLEDGE | F_KILL | F_BOUNCE)) && this.fits(H.point.x, H.point.z, -nx, -nz, this.g2.point.y)) {
            this.landP.copy(this.g2.point); this.landT = t + h; this.landWalk = true; this.predWall = this.predGrab = true; return true;
          }
          if (!this.predWall) { this.predWall = true; this.wallP.copy(H.point); this.wallN.copy(H.face); this.wallVy = ny; this.wallTm = t + h; this.wallF = H.flags; } const vn = vx * H.face.x + vz * H.face.z; vx -= H.face.x * vn; vz -= H.face.z * vn; vy = ny; }
        continue;
      }
      x += dx; y += dy; z += dz; vy = ny;
      if (gUp !== T.leapGravity) { const c = Math.hypot(vx, vz); if (c > T.airTop) { const k = (T.airTop + (c - T.airTop) * Math.exp(-T.airOverDrag * h)) / c; vx *= k; vz *= k; } }
    }
    return false;
  }
  private gRise() { return this.leapArc ? T.leapGravity : this.held ? T.gravity : this.p.vel.y > 2 ? T.gravity * this.cut : T.gravity; }
  private gDrop() { return this.leapArc ? T.leapGravity + 1e-6 : T.gravityFall; }

  /** Landing help. Tries slightly different speeds and directions, a few per step, and leans towards the one that lands on the platform the player nearly made. */
  private magnet(dt: number) {
    const p = this.p, v = p.vel, s = this.hs(); if (T.magnetReach <= 0 || p.airTime < 0.08 || s < 3 || this.coarse) { this.magOn = false; return; }
    if (this.wl > 0 && (this.wx * v.x + this.wz * v.z) / s < 0.5) { this.magOn = false; this.magStep = 0; return; }
    const k = this.magStep++ % 15;
    if (k === 0) { this.magBase.ok = this.predict(p.pos, v, this.gRise(), this.gDrop(), 2.2); this.magBase.y = this.landP.y - (this.predGrab ? 2 : 0); this.magBase.t = this.landT; if (this.magOn && this.magBase.ok && this.magBase.y > this.magY - 0.6) { /* on course now */ this.magOn = false; } this.magTry = 9; }
    else if (k <= MAG_TRY.length) {
      // small to large: a bit further, a bit shorter, a bit to each side
      const [f0, sd] = MAG_TRY[k - 1], m = T.magnetReach, f = f0 < 0 ? (f0 * T.magnetBack) / m : f0, cost = Math.abs(f0) + Math.abs(sd); if (cost >= this.magTry) return;
      const tv = this.tmpV; tv.set(v.x * (1 + f * m) - v.z * sd * m, v.y, v.z * (1 + f * m) + v.x * sd * m);
      if (this.predict(p.pos, tv, this.gRise(), this.gDrop(), 2.2) && this.landWalk && !this.predWall && this.landP.y > (this.magBase.ok ? this.magBase.y : -99) + 1.4 && this.landT > 0.06) { this.magTry = cost; this.magOn = true; this.magX = tv.x; this.magZ = tv.z; this.magY = this.landP.y; }
    }
    if (this.magOn) { const dx = this.magX - v.x, dz = this.magZ - v.z, l = Math.hypot(dx, dz); if (l > 1e-3) { const a = Math.min(l, T.magnetAccel * dt); v.x += (dx / l) * a; v.z += (dz / l) * a; } }
  }
  private magY = 0; private magTry = 9;

  // ------------------------------------------------------------------ end of step
  private fell() {
    const p = this.p, i = 1; p.pos.copy(this.safe[i]); p.prevPos.copy(p.pos); p.vel.set(0, 0, 0); p.yaw = this.safeYaw[i]; const flow = p.flow; this.respawnAt(); p.flow = flow * 0.5; this.lostIn = 0;
    this.d.bus.emit('respawn', { reason: 'fell', pos: p.pos });
  }
  /** After any teleport: forget the past. */
  respawnAt() { const a = this.safe.map((x) => x.clone()), y = [...this.safeYaw]; this.reset(); for (let i = 0; i < 3; i++) { this.safe[i].copy(a[i]); this.safeYaw[i] = y[i]; } }

  private finish(dt: number) {
    const p = this.p, v = p.vel, s = this.hs(); p.speed = s;
    if (p.state !== 'slide' && p.state !== 'roll' && p.height < STAND) this.standUp();
    // Facing
    let want = p.yaw, rate = 16;
    if (p.state === 'ledge' || p.state === 'mantle' || p.state === 'wallslide' || (p.state === 'wallrun' && p.wallSide === 0)) { const n = p.state === 'mantle' || p.state === 'ledge' ? p.ledgeNormal : p.wallNormal; want = Math.atan2(n.x, n.z); rate = 24; }
    else if (s > 0.8) { want = Math.atan2(-v.x, -v.z); rate = p.grounded ? 18 : 11; }
    else if (this.wl > 0) want = Math.atan2(-this.wx, -this.wz);
    else if (this.charging) want = this.d.cam.yaw;
    const d = wrap(want - p.yaw); p.yaw = wrap(p.yaw + d * (1 - Math.exp(-rate * dt)));
    const heading = s > 1 ? Math.atan2(v.x, v.z) : this.headYaw, tr = s > 1 ? clamp(wrap(heading - this.headYaw) / dt, -12, 12) : 0; this.headYaw = heading; p.turnRate += (tr - p.turnRate) * (1 - Math.exp(-14 * dt));
    // Landing prediction, every step in the air
    if (this.silent && p.landing && this.landOk && !p.grounded && (p.state === 'air' || p.state === 'leap') && this.landT > 0.1 && (this.tick & (this.coarse ? 7 : 3))) { this.landT -= dt; p.landingTime = this.landT; }
    else if (!p.grounded && (p.state === 'air' || p.state === 'leap' || p.state === 'dash')) {
      if (this.predict(p.pos, v, this.gRise(), this.gDrop(), 3.5)) {
        this.landClean = !this.predWall; this.landRoof = this.predGrab; this.landOk = true; p.landing = this.landOut.copy(this.landP); p.landingTime = this.landT;
        if (this.predWall && !this.predGrab && (this.leapArc || this.wl > 0)) { const t = this.wallTm; if (this.scramble(p.pos.y - 3) > 0) { this.landRoof = true; this.landOut.copy(this.h2.point); p.landingTime = t + 0.4; this.landOk = false; } } // will run up the rest: that roof is the landing
      } else { this.landOk = this.landClean = false; p.landing = null; }
    } else { this.landOk = false; p.landing = null; p.landingTime = 0; }
    if (this.charging && !this.script) this.previewLeap(); else { this.aim.valid = this.aim.blocked = false; 
      // Just taken off: the double starts once more from the real flight, so the place shown in the air is exact.
      if (this.tookOff) { this.tookOff = false; this.airOk = this.twinOk; this.maybeN = 0; this.twinFine = true; this.twinStart(); this.letGo = true; this.wayI = -2; this.wayN = 600; }
      else if (this.letGo && this.twinBusy && this.wayI >= 0) this.twinRun(); else { this.twinBusy = this.twinOk = this.letGo = false; this.maybeN = 0; } }
    if (this.wayI === -2) this.wayI = 0; else if (this.wayI >= 0) { const i = this.wayI++ * 3 + 3, W = this.way; if (p.grounded || this.wayI > this.wayN || (p.pos.x - W[i]) ** 2 + (p.pos.y - W[i + 1]) ** 2 + (p.pos.z - W[i + 2]) ** 2 > 1.5) this.wayI = -1; } this.aim.flying = this.wayI >= 0 && this.airOk;
  }
  private landOut = V();
  /** Arc of the leap that would happen now, refreshed 20 times a second. */
  private previewLeap() {
    const a = this.aim, fresh = !a.valid; if (this.aimTick++ % 6 && a.valid) { a.age++; if (this.twinDue) { this.twinDue = false; this.twinStart(); } if (this.twinBusy) this.twinRun(); return; }
    const p = this.p, full = p.grounded || p.wallSide !== 0 || p.state === 'wallslide' || p.state === 'ledge', charge = Math.min(Math.max(0.08, p.charge), full ? 1 : this.airPower());
    a.assisted = this.solveLeap(charge, a.vel); a.valid = true; a.age = 0; a.charge = charge;
    if (fresh) { this.twinBusy = this.twinOk = this.letGo = this.tookOff = this.twinDue = false; this.maybeN = 0; this.wayI = -1; this.aim.flying = false; }
    // A first guess along a thin line. The double below corrects it a moment later; from then on only its flights are shown.
    const show = fresh || !this.twinOk || (charge >= 1 && this.twinFull < 2), wall = a.wall, q = show ? a.point : this.guess, qn = show ? a.normal : this.guessN; if (show) a.wall = false;
    this.predict(p.pos, a.vel, T.leapGravity, T.leapGravity, 4); q.copy(this.landP); if (show) a.normal.set(0, 1, 0); const N = 32; let te = this.landT;
    // The arc ends at a wall: show the roof if Glim will scramble onto it, else the spot on the wall.
    if (this.predWall && !this.predGrab && this.wallP.y > p.pos.y + 1.5) { te = this.wallTm; if (this.scramble(p.pos.y) > 0) q.copy(this.h2.point); else { q.copy(this.wallP); qn.copy(this.wallN); a.wall = show || wall; } }
    if (show) this.guess.copy(a.point); else { const d = this.guessN.subVectors(this.guess, this.guessWas); if (d.lengthSq() < 9 && !a.wall) { this.owed.add(d); this.shift(d); } } this.guessWas.copy(this.guess);
    a.count = N;
    if (show) for (let i = 0; i < N; i++) { const t = (te * i) / (N - 1); a.points[i * 3] = p.pos.x + a.vel.x * t; a.points[i * 3 + 1] = p.pos.y + a.vel.y * t - 0.5 * T.leapGravity * t * t; a.points[i * 3 + 2] = p.pos.z + a.vel.z * t; }
    if (show) { const P = a.points, q = N * 3 - 3, x = a.point.x - P[q], y = a.point.y - P[q + 1], z = a.point.z - P[q + 2]; for (let i = 1; i < N; i++) { const k = (i / (N - 1)) ** 2; P[i * 3] += x * k; P[i * 3 + 1] += y * k; P[i * 3 + 2] += z * k; } } // one place, also in a guess: the dots bend into the ring
    // For the picture only: a change counts when it was seen for 0.1 s.
    const now = this.lowRoof(a.vel); if (fresh) { a.blocked = now; this.blockN = 0; } else if (now === a.blocked) this.blockN = 0; else if (++this.blockN > 2) { a.blocked = now; this.blockN = 0; }
    // Just fully charged, the moment most let go: the flight with less charge is dropped, the full one starts at once and its first result counts.
    if (charge < 1) this.twinFull = 0; else if (!this.twinFull) { this.twinFull = 1; this.twinBusy = false; this.maybeN = 0; }
    if (this.twinBusy) return;
    const m = this.d.input.move, key = p.grounded && this.hs() < 0.01 ? `${charge} ${this.d.cam.yaw} ${this.d.cam.pitch} ${p.pos.x} ${p.pos.y} ${p.pos.z} ${m.x} ${m.y}` : ''; const same = this.twinOk && key !== '' && key === this.twinKey; if (same && this.twinFine) return; // stands still and looks at the same spot: flown exactly once, then nothing is left to do
    const view = key.slice(key.indexOf(' ')), still = key !== '' && this.twinFull === 1 && view === this.twinView; this.twinView = view;
    this.twinFine = same || still; // while something moves: coarser steps, twice as soon
    this.twinKey = key; this.twinDue = true; // copied in the next tick, this one has worked enough
  }
  private coarse = false; private twinKeys: string[][] = []; private twinDue = false; private twinFull = 0; private twinView = ''; private twinFine = false; private letGo = false; private tookOff = false; private airOk = false; private maybe = V(); private maybeN = 0; private maybeW = false; private shown = V(); private wayI = -1; private wayN = 0; private blockN = 0; private guess = V(); private guessN = V(); private guessWas = V(); private owed = V();
  /** The first guess moved a little (more charge, a turned view): what is shown moves along until the double has flown again. */
  private shift(d: THREE.Vector3) { const a = this.aim, N = 32; a.point.add(d); this.shown.add(d); for (let i = 1; i < N; i++) { const k = i / (N - 1); a.points[i * 3] += d.x * k; a.points[i * 3 + 1] += d.y * k; a.points[i * 3 + 2] += d.z * k; } }
  // The double: a second controller with the same state that lets go now and flies ahead, a few steps per tick, silent and without any effect on the real one. What it does is what will happen.
  private twin: Controller | null = null; private silent = false; private twinBusy = false; private twinKey = ''; private twinOk = false; private twinI = 0; private twinUp = false; private twinTouch = 0; private twinStop = false; private touchN = V();
  private way = new Float32Array(3 * 602); private wayQ = new Float32Array(602);
  private twinStart() {
    const p = this.p; let t = this.twin;
    if (!t) {
      const q: Record<string, unknown> = {}, o = p as unknown as Record<string, unknown>; for (const k in o) { const x = o[k] as THREE.Vector3 | null; q[k] = x && x.isVector3 ? x.clone() : x; }
      const emit = (e: string) => { if (e === 'bounce' || e === 'respawn') this.twinStop = true; };
      t = this.twin = new Controller({ input: { ...this.d.input, move: this.d.input.move.clone(), look: this.d.input.look.clone() }, player: q as unknown as PlayerState, world: this.d.world, cam: { ...this.d.cam, shake() {} } as unknown as CameraState, bus: { on: () => () => {}, emit } as unknown as EventBus }); t.silent = true;
    }
    const same = (a: Record<string, unknown>, b: Record<string, unknown>) => { const list = (this.twinKeys[a === (p as unknown) ? 0 : 1] ??= Object.keys(a).filter((k) => !(k === 'd' || k === 'aim' || k.startsWith('twin') || k.startsWith('way') || k === 'silent' || typeof a[k] === 'function' || ArrayBuffer.isView(a[k]) || (a[k] && typeof a[k] === 'object' && 'distance' in (a[k] as object))))); for (const k of list) { const x = a[k] as THREE.Vector3 | null, y = b[k] as THREE.Vector3 | null;
      if (x === null || typeof x !== 'object') b[k] = x; else if (x.isVector3) { if (y && y !== x) y.copy(x); else b[k] = x.clone(); } else if (Array.isArray(x)) b[k] = x.map((v) => (v && v.isVector3 ? v.clone() : v)); else if (!('distance' in x) && !ArrayBuffer.isView(x)) b[k] = { ...(x as object) }; } };
    same(this as unknown as Record<string, unknown>, t as unknown as Record<string, unknown>); same(p as unknown as Record<string, unknown>, t.d.player as unknown as Record<string, unknown>);
    const A = this.aim, B = t.aim, I = t.d.input, C = t.d.cam; B.valid = true; B.age = 0; B.charge = A.charge; B.vel.copy(A.vel); C.yaw = this.d.cam.yaw; C.pitch = this.d.cam.pitch; I.move.copy(this.d.input.move); I.jump = I.jumpPressed = I.jumpReleased = I.charge = I.chargePressed = I.slide = I.slidePressed = I.dashPressed = false; I.chargeReleased = true;
    t.coarse = !this.twinFine; this.twinBusy = true; this.owed.set(0, 0, 0); this.twinUp = this.twinStop = false; this.twinI = this.twinTouch = 0; this.way[0] = p.pos.x; this.way[1] = p.pos.y; this.way[2] = p.pos.z; this.wayQ[0] = 0;
  }
  private twinRun() {
    const t = this.twin!, q = t.d.player, W = this.way, dt = this.twinFine ? 1 / 120 : 1 / 60, late = Math.round(1.6 / dt), soon = Math.round(0.25 / dt);
    const w = this.w, most = w.queries + (this.twinFull === 1 && this.twinFine ? 600 : 300); // a budget of physics queries per tick: about 0.4 ms on a fast PC, so no picture gets a lump
    while (w.queries < most) {
      t.step(dt); t.d.input.chargeReleased = false; const i = ++this.twinI, j = i * 3, st = q.state; if (this.twinStop && this.twinUp) { this.twinShow(i - 1, false); return; }
      W[j] = q.pos.x; W[j + 1] = q.pos.y; W[j + 2] = q.pos.z; if (!q.grounded) this.twinUp = true;
      this.wayQ[i] = this.wayQ[i - 1] + (this.twinTouch ? Math.hypot(W[j] - W[j - 3], W[j + 1] - W[j - 2], W[j + 2] - W[j - 1]) / 22 : dt);
      if (!this.twinTouch && i > 2 && (st === 'wallrun' || st === 'wallslide' || st === 'ledge' || st === 'mantle' || st === 'vault')) { this.twinTouch = i; this.touchN.copy(st === 'ledge' || st === 'mantle' ? q.ledgeNormal : q.wallNormal); }
      const c = this.twinTouch, y0 = c ? W[c * 3 + 1] : 0;
      if (q.grounded && this.twinUp && i > 3 && st !== 'vault' && st !== 'mantle') { const up = !c || q.pos.y > y0 - 0.3 || i - c < soon; this.twinShow(up ? i : c, !up); return; } // on his feet; far below the wall he met first, the wall was the end of the leap
      if (c && (i - c >= late || (i - c >= soon && q.pos.y < y0 - 1.5))) { this.twinShow(c, true); return; }
      if (i * dt >= 5 || (!this.twinUp && i * dt > 0.33)) { this.twinBusy = this.twinOk = this.airOk = false; return; } // no flight or no end: the guess stays
    }
  }
  /** Publish the way up to step n: ring at its end, 32 dots along it. */
  private twinShow(n: number, wall: boolean, now = this.letGo || this.twinFine || this.twinFull === 1) {
    const a = this.aim, W = this.way, Q = this.wayQ, N = 32; this.wayN = n; this.twinBusy = false; if (this.twinFull) this.twinFull = 2;
    // A place far from the one shown counts when two flights in a row end there, so the ring does not flicker between two when the view turns. When he lets go it counts at once.
    if (this.twinOk && !now && a.charge >= 1) { const x = W[n * 3], y = W[n * 3 + 1], z = W[n * 3 + 2], P = this.maybe, far = (q: THREE.Vector3) => (q.x - x) ** 2 + (q.y - y) ** 2 + (q.z - z) ** 2 > 9; if (far(this.shown) && !this.maybeN) { P.set(x, y, z); this.maybeN = n; this.maybeW = wall; this.twinKey = ''; return; } }
    this.maybeN = 0; this.shown.set(W[n * 3], W[n * 3 + 1], W[n * 3 + 2]); this.twinOk = this.airOk = true; a.wall = wall; a.point.set(W[n * 3], W[n * 3 + 1], W[n * 3 + 2]); a.normal.set(0, 1, 0);
    if (wall) { const m = this.touchN, l = Math.hypot(m.x, m.z) || 1; a.normal.set(m.x / l, 0, m.z / l); a.point.addScaledVector(a.normal, -this.p.radius); a.point.y += 0.6; }
    a.count = N; let k = 0; for (let i = 0; i < N; i++) { const s = (Q[n] * i) / (N - 1); while (k < n - 1 && Q[k + 1] < s) k++; const f = clamp((s - Q[k]) / Math.max(1e-6, Q[k + 1] - Q[k]), 0, 1); for (let e = 0; e < 3; e++) a.points[i * 3 + e] = W[k * 3 + e] + (W[k * 3 + 3 + e] - W[k * 3 + e]) * f; }
    a.points[N * 3 - 3] = a.point.x; a.points[N * 3 - 2] = a.point.y; a.points[N * 3 - 1] = a.point.z; if (!wall && !this.letGo) this.shift(this.owed);
  }
  /** Will his head meet something above him on the way up, long before the top of this arc? A wall in front is no such thing: he slides up along it. */
  private lowRoof(v: THREE.Vector3): boolean {
    const p = this.p, g = T.leapGravity, H = this.g3, h = 1 / 30, y0 = p.pos.y + STAND - 0.32, top = (v.y * v.y) / (2 * g); let x = p.pos.x, y = y0, z = p.pos.z, vx = v.x, vy = v.y, vz = v.z; if (vy < 6) return false;
    for (let k = 0; k < 50; k++) {
      if (y0 + top - y < 1.2) return false; // so close to the top it costs him nothing
      const dx = vx * h, dy = vy * h - 0.5 * g * h * h, dz = vz * h, l = Math.hypot(dx, dy, dz) || 1e-6; vy -= g * h;
      if (!this.w.sphere(H, x, y, z, dx / l, dy / l, dz / l, 0.24, l)) { x += dx; y += dy; z += dz; continue; }
      const f = Math.max(0, H.distance - 0.01) / l, n = H.face; x += dx * f; y += dy * f; z += dz * f;
      if (n.y < -0.5 || H.point.y > y + 0.24 * 0.5) return true; // an underside, or the lower edge of something
      const q = Math.hypot(n.x, n.z); if (q < 0.1) return false; const nx = n.x / q, nz = n.z / q, into = vx * nx + vz * nz; if (into < 0) { vx -= nx * into; vz -= nz * into; } x += nx * 0.02; z += nz * 0.02; y += dy * (1 - f);
    }
    return false;
  }
}
