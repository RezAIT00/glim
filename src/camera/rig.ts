// The third-person camera: where it wants to be, what the walls allow, and how it gets there. Owner: camera.
//
// Rules it keeps:
// - cam.yaw / cam.pitch are what the player steers. Mouse movement reaches the picture in the same frame, unsmoothed.
// - Everything the camera does by itself is a slow, separate offset that waits while the player moves the view.
// - The camera ball never overlaps anything solid. Walls are seen coming, so it eases in before they arrive.
// - All springs run in small fixed slices, so 30, 60 and 144 Hz give the same motion.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { CAMERA as K } from './tuning';
import { SKIN, Walls } from './walls';

const SLICE = 1 / 240, UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const wrap = (a: number) => { a = (a + Math.PI) % (Math.PI * 2); return a < 0 ? a + Math.PI : a - Math.PI; };
export const forward = (yaw: number, pitch: number, out: THREE.Vector3) => { const c = Math.cos(pitch); return out.set(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c); };

/** A value that glides to its target and never overshoots. Exact for any time step. */
export class Glide {
  v = 0; x: number;
  constructor(x = 0) { this.x = x; }
  to(target: number, time: number, dt: number) {
    const w = 2 / Math.max(1e-4, time), e = this.x - target, k = Math.exp(-w * dt), t = (this.v + w * e) * dt;
    this.v = (this.v - w * t) * k; this.x = target + (e + t) * k; return this.x;
  }
  set(x: number) { this.x = x; this.v = 0; }
}

const sideways = new THREE.Vector3(), from = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), dir = new THREE.Vector3(), back = new THREE.Vector3(), right = new THREE.Vector3(), to = new THREE.Vector3();
const tilts = [0, 0.1, 0.2, -0.16, -0.32, -0.5, -0.72];
/** Looking up at a roof: this share lowers the camera, the rest only turns the picture. */
const UP_ARM = 0.6;
/** Share of the swing along a wall that also turns the picture. The rest moves the robot sideways in it. */
const ORBIT_VIEW = 0.55;
const orbits = [0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.15, -1.15];
const aimOrbits = [...orbits, 1.35, -1.35]; // while charging a leap
const one = [[0, 0]], ringP = [[0, 0], [0.9, 0.9], [-0.9, 0.9], [0.9, -0.9], [-0.9, -0.9], [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]];
const dodges = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8];

export class Rig {
  readonly pos = new THREE.Vector3(); readonly quat = new THREE.Quaternion(); fov = 58;
  /** 1 = robot fully visible, 0 = hidden because the camera is inside its space. */
  fade = 1;
  /** Seconds since the player last moved the view. */
  idle = 9;
  /** Seconds since the player last pushed the view upwards: the look down to the landing waits for that. */
  idleUp = 9;
  readonly walls: Walls;
  /** For tests and the statistics panel. */
  readonly info = { boom: 0, want: 0, hard: 0, soft: 0, pushed: false, clamped: 0, narrow: false, tilt: 0, fall: 0, up: 0, orbit: 0, saved: 0, dodge: 0, casts: 0, passing: false, way: 0 };

  private s = new THREE.Vector3(); private sv = new THREE.Vector3();
  private last = new THREE.Vector3(); private vel = new THREE.Vector3(); private camVel = new THREE.Vector3(); private lastPos = new THREE.Vector3();
  private dead = new Glide(); private aheadX = new Glide(); private aheadZ = new Glide(); private shiftX = new Glide(); private shiftZ = new Glide();
  private dist = new Glide(4.3); private height = new Glide(1.85); private wide = new Glide(); private zoom = new Glide(); private roll = new Glide(); private leap = new Glide(); private shoulder = new Glide(); private orbit = new Glide(); private duck = new Glide(); private up = new Glide(); private steered = 0; private wasYaw = 0; private wasPitch = 0; private turned = new Glide(); private lastView = 0; private aimed = new THREE.Vector3(); private hasAimed = false; private duckHold = 0; private duckY = 0; private orbitPick = 0; private orbitWait = 0;
  private boom = new Glide(4.3); private hold = 0; private reach = new Glide(1); private lift = new Glide(); private side = new Glide();
  private fall = new Glide(); private tilt = new Glide(); private tiltPick = 0; private tiltWait = 0; private turn = new Glide(); private rise = new Glide();
  private dipX = 0; private dipV = 0; private kickX = 0; private kickV = 0; private trauma = 0; private noiseT = 0;
  private recentre = 0; private recYaw = new Glide(); private recPitch = new Glide(); private blocked = 0; private fresh = true; private launchY = 0;

  private ctx: GameContext;
  constructor(ctx: GameContext) {
    this.ctx = ctx;
    this.walls = new Walls(() => ctx.world);
    const { bus } = ctx;
    bus.on('respawn', () => { this.fresh = true; });
    bus.on('land', (e) => {
      const hit = Math.max(0, e.impact);
      this.dipV -= this.calm * Math.min(hit * K.dip.v, K.dipMax.v) * (e.roll || e.perfect ? K.dipRoll.v : 1) * K.dipSpeed.v * 1.9;
      if (hit > K.shakeFrom.v && !e.roll) this.shake((hit - K.shakeFrom.v) / 26);
    });
    bus.on('bonk', (e) => this.shake(clamp(e.impact / 40, 0, 0.45)));
    bus.on('bounce', () => { this.kickV += this.calm * K.leapKick.v * 0.5 * Math.E / K.kickTime.v; });
    bus.on('jump', (e) => { this.launchY = e.pos.y; if (e.kind === 'leap') { this.kickV += this.calm * K.leapKick.v * (0.35 + 0.65 * e.power) * Math.E / K.kickTime.v; this.shake(K.leapShake.v * e.power); this.fling.set(this.calm < 1 ? 0 : e.power); } });
    bus.on('dash', () => { this.kickV += this.calm * K.leapKick.v * 0.45 * Math.E / K.kickTime.v; });
  }

  /** 1, or less when the player (settings.calm) or the system asks for reduced motion. */
  get calm() { return (this.ctx.store.settings as { calm?: boolean }).calm ?? this.still?.matches ? K.calm.v : 1; }
  private still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  private fling = new Glide(); private open2 = new Glide();

  shake(amount: number) { this.trauma = Math.min(1, this.trauma + Math.max(0, amount)); }
  snap() { this.fresh = true; }

  /** The player's own view movement. Runs before the simulation step, so running direction and picture agree. */
  steer(yaw: number, pitch: number, dt: number) {
    const cam = this.ctx.cam;
    if (yaw || pitch) {
      cam.yaw = wrap(cam.yaw - yaw);
      // At the end of the range the automatic tilt gives way first, so the stick or mouse never feels stuck.
      const want = cam.pitch + pitch; cam.pitch = clamp(want, K.pitchMin.v, K.pitchMax.v);
      this.idleUp = pitch > 0.35 * dt && pitch > Math.abs(yaw) * 0.35 ? 0 : this.idleUp + dt;
      if (Math.abs(yaw) + Math.abs(pitch) > 0.0006) { this.idle = 0; this.recentre = 0; } else this.idle += dt;
    } else { this.idle += dt; this.idleUp += dt; }
  }
  recenter() {
    const p = this.ctx.player, cam = this.ctx.cam; this.recentre = 0.9;
    this.recYaw.set(cam.yaw); this.recPitch.set(cam.pitch);
    this.recTarget = p.speed > 2 ? Math.atan2(-p.vel.x, -p.vel.z) : p.renderYaw;
  }
  /** The way round an obstacle: 0 none, 1 level first, 2 up or down first, 3 straight, 4 through it. */
  private way = 0; private wayTime = 0; private moved = new THREE.Vector3();
  private recTarget = 0; private boomRate = 0; private shoulderSide = 1; private leadK = 1; private seen: { v: number; age: number }[] = []; private yawRate = 0; private pitchRate = 0; private lastYaw = 0; private lastPitch = 0; private passing = false; private passed = 0; private unseen = 0;

  /** Real seconds per game second. The shake runs in real time, so a hit-stop or slow motion does not swallow it. */
  real = 1;

  /** dt is game time: slow motion slows the camera with the world, and a pause holds it still. */
  update(dt: number) {
    const { player: p, cam } = this.ctx, first = this.fresh;
    this.walls.begin();
    if (first) this.reset();
    if (dt > 0) {
      const n = Math.max(1, Math.ceil(dt / SLICE - 1e-6)), h = dt / n;
      a.subVectors(p.renderPos, this.last).multiplyScalar(1 / dt);
      if (a.lengthSq() > 90 * 90) { this.fresh = true; this.update(dt); return; } // moved without a respawn event
      const vk = 1 - Math.exp(-h / 0.045);
      for (let i = 1; i <= n; i++) {
        this.vel.x += (a.x - this.vel.x) * vk; this.vel.y += (a.y - this.vel.y) * vk; this.vel.z += (a.z - this.vel.z) * vk;
        b.lerpVectors(this.last, p.renderPos, i / n); this.slice(h, b, a);
      }
      this.moved.subVectors(p.renderPos, this.last); this.last.copy(p.renderPos);
    }
    this.place(dt, first);
    cam.fov = this.fov;
  }

  private reset() {
    const { player: p } = this.ctx; this.fresh = false;
    this.s.copy(p.renderPos); this.last.copy(p.renderPos); this.sv.copy(p.vel); this.vel.copy(p.vel); this.launchY = p.renderPos.y;
    for (const g of [this.dead, this.aheadX, this.aheadZ, this.shiftX, this.shiftZ, this.wide, this.zoom, this.roll, this.leap, this.shoulder, this.orbit, this.duck, this.lift, this.side, this.fall, this.tilt, this.turn, this.rise, this.fling, this.open2, this.stoop]) g.set(0); this.lean.set(0); this.veiled = 0;
    this.dist.set(K.distance.v); this.settle.set(0); this.height.set(K.height.v); this.reach.set(1); this.dipX = this.dipV = this.kickX = this.kickV = this.trauma = 0; this.tiltPick = 0; this.orbitPick = 0; this.duckHold = 0; this.recentre = 0; this.blocked = 0;
  }

  /** One small slice of all springs. `at` is the robot, `v` its true speed in this frame. */
  private slice(h: number, at: THREE.Vector3, v: THREE.Vector3) {
    const { player: p, cam, input } = this.ctx, s = this.s, sv = this.sv, vel = this.vel;
    const flat = Math.hypot(vel.x, vel.z), air = !p.grounded && p.state !== 'wallrun' && p.state !== 'mantle' && p.state !== 'vault' && p.state !== 'ledge';
    if (p.grounded) this.launchY = at.y;

    // --- follow: sideways
    const w = 2 / K.followTime.v, lead = K.followLead.v * this.leadK;
    sv.x += (w * w * (at.x - s.x) + 2 * w * (lead * vel.x - sv.x)) * h; sv.z += (w * w * (at.z - s.z) + 2 * w * (lead * vel.z - sv.z)) * h;
    s.x += sv.x * h; s.z += sv.z * h;
    // --- follow: up and down. A small hop leaves the view alone, a real flight is followed closely.
    const small = air && Math.abs(vel.y) < 17 && this.leap.x < 0.3 && at.y > this.launchY - 0.5 && (!p.landing || Math.abs(p.landing.y - this.launchY) < 1.3);
    this.dead.to(small ? K.hopIgnore.v : 0, small ? 0.08 : 0.3, h);
    const e = at.y - s.y, dz = this.dead.x, ex = Math.abs(e) <= dz ? 0 : e - Math.sign(e) * dz, wy = 2 / (air ? K.heightTimeAir.v : K.heightTimeGround.v);
    this.fling.to(0, 0.3, h); const track = small ? smooth(0, 0.6, Math.abs(ex)) : 1 - 0.45 * this.fling.x;
    sv.y += (wy * wy * ex + 2 * wy * (0.85 * track * vel.y - sv.y)) * h;
    // Coming down hard it brakes shortly before the ground and settles behind him, instead of stopping dead when he does.
    const ground = p.grounded ? at.y : p.landing && p.landingTime < 0.4 ? p.landing.y : -1e9, above = s.y - ground, brake = above > 0 && above < 40 && sv.y < -8 ? -Math.sqrt(2 * K.settle.v * above + 1) : -1e9;
    this.settle.to(sv.y < brake ? 1 : 0, sv.y < brake ? 0.03 : 0.25, h); if (sv.y < brake) sv.y = brake; s.y += sv.y * h;
    // --- never further than maxLag. A soft wall, so reaching it is not felt.
    const m = K.maxLag.v + K.leapLag.v * Math.min(1, this.fling.x * 1.6) + 1.6 * this.settle.x; let dx = s.x - at.x, dy = s.y - at.y, dzz = s.z - at.z; const l = Math.hypot(dx, dy, dzz);
    if (l > m * 0.6) { const k = m * (0.6 + 0.4 * Math.tanh((l / m - 0.6) / 0.4)) / l; s.set(at.x + dx * k, at.y + dy * k, at.z + dzz * k); }

    // --- look ahead, mostly across the picture
    right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
    const across = vel.x * right.x + vel.z * right.z, along = -vel.x * Math.sin(cam.yaw) - vel.z * Math.cos(cam.yaw);
    const sd = clamp(across * K.aheadSide.v, -K.aheadMax.v, K.aheadMax.v), fd = clamp(along * 0.02, -0.4, 0.4) * this.leadK;
    this.aheadX.to(right.x * sd - Math.sin(cam.yaw) * fd, K.aheadTime.v, h); this.aheadZ.to(right.z * sd - Math.cos(cam.yaw) * fd, K.aheadTime.v, h);

    // --- speed, charge, wall-run
    const total = Math.hypot(flat, vel.y * 0.8), fast = Math.max(smooth(K.speedFrom.v, K.speedTo.v, total), this.leap.x * K.leapWide.v), calm = this.calm, ch = p.state === 'charge' || input.charge ? p.charge : 0;
    const flying = air && (p.state === 'leap' || (at.y - (p.landing?.y ?? at.y) > 6 && p.airTime > 0.3)) ? 1 : 0;
    this.leap.to(flying, flying ? 0.45 : 0.6, h);
    this.dist.to(K.distance.v + fast * K.speedDistance.v + this.leap.x * K.leapDistance.v + clamp(-along - 2, 0, 11) * K.backDistance.v - ch * K.chargeClose.v, along < -3 ? 0.25 : K.speedTime.v, h);
    this.wide.to(fast * K.speedFov.v * calm, K.speedTime.v, h); this.zoom.to(-ch * K.chargeFov.v, 0.16, h);
    const low = p.state === 'slide' ? K.slideDrop.v : p.state === 'roll' ? K.slideDrop.v * 0.5 : 0;
    this.height.to(K.height.v - ch * K.chargeDrop.v - low, 0.18, h);
    // Aiming: over the shoulder, so the robot does not stand in front of its own target.
    this.shoulder.to(ch > 0 ? K.chargeSide.v * smooth(0, 0.35, ch) * this.shoulderSide : 0, ch > 0 ? 0.16 : 0.32, h);
    const wall = p.state === 'wallrun' && p.wallSide !== 0, wk = wall ? K.wallShift.v : 0;
    this.shiftX.to(p.wallNormal.x * wk, K.moveTime.v, h); this.shiftZ.to(p.wallNormal.z * wk, K.moveTime.v, h);
    // The picture leans the way the body leans: away from the wall, into a turn.
    // A picture that leans sideways made a beginner queasy: with the calm camera never; until the first finish only in wall-runs, and little; afterwards in the air at most half of what it was.
    const old = !!(this.ctx.services.game as { hasFinished?: boolean } | undefined)?.hasFinished, level = calm < 1 ? 0 : 1; this.lean.to(level * (old ? (air ? K.airRoll.v : 1) : 0), air ? 0.1 : 0.25, h);
    this.roll.to(level * (wall ? p.wallSide * (old ? K.wallRoll.v : K.wallRollNew.v) * smooth(0.2, 0.75, Math.abs(Math.sin(wrap(Math.atan2(-p.wallNormal.x, -p.wallNormal.z) - cam.yaw)))) : 0) + level * (old ? (air ? K.airRoll.v : 1) : 0) * clamp(p.turnRate * K.turnRoll.v, -0.02, 0.02) * smooth(4, 10, flat), air ? 0.12 : K.moveTime.v, h);

    // --- turning by itself: only while the player leaves the view alone, never when running towards the camera
    const pad = this.ctx.input.device === 'gamepad', wait = pad ? K.alignWaitPad.v : K.alignWait.v;
    const may = ch > 0 ? 0 : smooth(wait, wait + K.alignEase.v, this.idle); // aiming a leap: the view belongs to the player alone
    const diff = flat > 0.5 ? wrap(Math.atan2(-vel.x, -vel.z) - cam.yaw) : 0, ad = Math.abs(diff);
    const pull = (ad < Math.PI / 2 ? Math.sin(ad) : 1 - smooth(1.75, 2.6, ad)) * smooth(0.02, 0.2, ad);
    this.turn.to(Math.sign(diff) * pull * (pad ? K.alignPad.v : K.alignMouse.v) * (wall ? K.alignWall.v : 1) * smooth(2, 6, flat) * may * (p.locked ? 0 : 1), 0.16, h);
    if (this.recentre > 0) {
      this.recentre -= h; const y = this.recYaw, tgt = y.x + wrap(this.recTarget - y.x);
      cam.yaw = wrap(y.to(tgt, K.recenterTime.v, h)); cam.pitch = this.recPitch.to(K.restPitch.v, K.recenterTime.v, h);
    } else {
      cam.yaw = wrap(cam.yaw + this.turn.x * h);
      const pd = K.restPitch.v - cam.pitch; cam.pitch += clamp(pd * 2, -1, 1) * K.pitchReturn.v * may * smooth(3, 8, flat) * (air ? (pd > 0.3 ? 2 : 0) : 1) * h;
    }

    // --- impact and kick: springs with a push
    this.dipV += (-K.dipSpeed.v * K.dipSpeed.v * this.dipX - 2 * K.dipDamp.v * K.dipSpeed.v * this.dipV) * h; this.dipX = clamp(this.dipX + this.dipV * h, -K.dipMax.v * 1.3, K.dipMax.v * 0.5);
    const kw = 1 / K.kickTime.v; this.kickV += (-kw * kw * this.kickX - 2 * kw * this.kickV) * h; this.kickX += this.kickV * h;
    this.trauma = Math.max(0, this.trauma - K.shakeFade.v * h * this.real * (0.35 + this.trauma)); this.noiseT += h * this.real;
  }

  /** How far the view has to tilt down so that this point stays in the picture, seen from a turning point `drop` lower than now. */
  private tiltFor(pivot: THREE.Vector3, point: THREE.Vector3, len: number, half: number, fx: number, fy: number, fz: number): number {
    const { cam } = this.ctx, x = point.x - pivot.x - fx, y = point.y - pivot.y - fy, z = point.z - pivot.z - fz;
    const yaw = cam.yaw + this.orbit.x * ORBIT_VIEW, hor = -x * Math.sin(yaw) - z * Math.cos(yaw), limit = -Math.tan(half) * K.landingEdge.v;
    const seen = (t: number) => { const f = hor * Math.cos(t) + y * Math.sin(t) + len, u = -hor * Math.sin(t) + y * Math.cos(t); return f > 0.1 && u / f >= limit; };
    if (seen(cam.pitch)) return 0;
    let lo = Math.min(0, -K.fallMax.v - cam.pitch), hi = 0; if (!seen(cam.pitch + lo)) return lo;
    for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (seen(cam.pitch + m)) lo = m; else hi = m; }
    return lo;
  }
  /** The tilt needed now or a moment later in this flight, whichever is more. On the ground: a look over the edge ahead. */
  private lookDown(pivot: THREE.Vector3, len: number, half: number): number {
    const { player: p } = this.ctx, v = p.vel, land = this.landing();
    if (!p.grounded) {
      if (!land) {
        // Sliding down a wall the landing is straight below. In a wall-run or vault the tilt just stays as it is for the moment.
        if (p.state !== 'wallslide') return p.state === 'wallrun' || p.state === 'ledge' || p.state === 'mantle' ? this.fall.x * 0.3 : this.fall.x;
        from.set(p.renderPos.x + p.wallNormal.x * 0.8, p.renderPos.y + 0.5, p.renderPos.z + p.wallNormal.z * 0.8); const g = this.walls.ray(from, DOWN, 60); if (!g) return this.fall.x;
        from.y -= g.distance; return this.tiltFor(pivot, from, len, half, 0, 0, 0);
      }
      let need = this.tiltFor(pivot, land, len, half, 0, 0, 0);
      for (const t of [0.14, 0.3]) { if (t > p.landingTime) break; need = Math.min(need, this.tiltFor(pivot, land, len, half, v.x * t, v.y * t - 16 * t * t, v.z * t) * (1 - t * 0.5)); }
      // On the way up the eye belongs to where the flight is going, not to the street far below: no nodding between wall-jumps.
      return need * (1 - 0.7 * smooth(4, 11, v.y) * smooth(4, 9, p.renderPos.y - land.y));
    }
    const flat = Math.hypot(v.x, v.z); if (flat < 3 || p.state === 'charge') return 0;
    // A drop ahead with nothing to jump to: start looking down just before the edge.
    const W = this.walls, at = p.renderPos; from.set(at.x, at.y + 1.45, at.z); to.set(v.x / flat, 0, v.z / flat);
    if (this.free(from, to, flat * 0.34, 0.2) < flat * 0.34) return 0;
    from.addScaledVector(to, flat * 0.34); const first = W.ray(from, DOWN, 45); if (first && first.distance < 3.6) return 0;
    const drop = first ? first.distance - 1.45 : 30, fall = Math.sqrt(drop / 17); from.addScaledVector(to, flat * fall * 0.9);
    const g = W.ray(from, DOWN, 45); if (!g || g.distance < 3.6) return 0;
    from.y -= g.distance; return this.tiltFor(pivot, from, len, half, v.x * 0.3, 0, v.z * 0.3) * 0.75;
  }

  /** Looking down lifts the camera. Under a deck there is no room for that: then only as far down as it still has its distance, now and where he will be in a moment. */
  private roomy(pivot: THREE.Vector3, need: number, want: number, r: number): number {
    const p = this.ctx.player, { cam } = this.ctx; if (p.grounded || !(p.vel.y > 1 || p.state === 'wallslide' || p.state === 'wallrun')) return need;
    const W = this.walls, yaw = cam.yaw + this.orbit.x, up = Math.max(0, p.vel.y) * 0.4; from.copy(pivot); if (up > 0.05) from.y += this.free(pivot, UP, up, r);
    const room = (q: number) => { forward(yaw, clamp(cam.pitch + q, -1.45, 1.2), dir).negate(); return Math.min(W.boom(pivot, dir, want, r), W.boom(from, dir, want, r)); };
    // Less deep, level, a little from below: the first with nearly the whole arm. If none has it (a wall behind him), only something clearly better counts.
    const l0 = room(need); if (l0 > want * 0.8) return need;
    let best = need, most = l0 + 0.8;
    for (const q of [need * 0.75, need * 0.5, need * 0.25, 0, 0.05 - cam.pitch, 0.2 - cam.pitch]) { if (q < need) continue; const l = room(q); if (l > want * 0.8) return q; if (l > most) { most = l; best = q; } }
    return best;
  }

  private place(dt: number, first: boolean) {
    const { player: p, cam, store } = this.ctx, W = this.walls, r = K.radius.v, info = this.info, at = p.renderPos;
    const base = 2 * Math.atan(Math.tan((store.settings.fov * Math.PI) / 360) * 0.75) * 180 / Math.PI; // the usual 4:3 horizontal number, as vertical degrees
    this.fov = clamp(base + this.wide.x + this.zoom.x * (1 - smooth(0, 10, this.open2.x)) + this.open2.x + this.kickX, 30, 100);
    const half = (this.fov * Math.PI) / 360, assist = first ? 1 : smooth(0.25, 0.9, this.idle);

    // --- the point it turns around: from inside the robot's body outwards, stopping at walls and low ceilings
    a.set(at.x, at.y + Math.min(1.15, p.height * 0.68), at.z);
    right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
    // The shoulder with more room. It is chosen once per charge, so the view never swaps sides while aiming.
    if (Math.abs(this.shoulder.x) < 0.01) this.shoulderSide = this.free(a, right, 0.9, r) > 0.85 || this.free(a, to.copy(right).negate(), 0.9, r) < 0.85 ? 1 : -1;
    b.set(this.s.x + this.aheadX.x + this.shiftX.x + right.x * this.shoulder.x, this.s.y + this.height.x + this.lift.x + this.dipX, this.s.z + this.aheadZ.x + this.shiftZ.x + right.z * this.shoulder.x);
    this.restless(dt, first); b.y -= this.stoop.x;
    if (dt > 0) this.lookUp(at, dt); const low = this.duck.x; if (low > 1e-3) b.y += (Math.min(b.y, Math.min(at.y, this.duckY + 0.35) + K.duckHeight.v) - b.y) * low;
    // First up, then out. Under a beam the first leg gets short, beside a wall the second.
    const rise = b.y - a.y, room = this.free(a, rise > 0 ? UP : DOWN, Math.abs(rise), r), cut = rise > 0 ? room - rise : 0;
    if (first) this.rise.set(cut); else if (dt > 0) { this.rise.to(cut, cut < this.rise.x ? 0.05 : 0.35, dt); if (this.rise.x > cut) { this.rise.x = cut; this.rise.v = 0; } }
    const pivot = c.set(a.x, rise > 0 ? Math.max(a.y, b.y + this.rise.x) : a.y - room, a.z);
    to.set(b.x - a.x, 0, b.z - a.z); const out = to.length(); let ok = 1;
    if (out > 1e-3) { to.multiplyScalar(1 / out); ok = this.free(pivot, to, out, r) / out; }
    if (first) this.reach.set(ok); else if (dt > 0) { this.reach.to(ok, ok < this.reach.x ? 0.05 : 0.4, dt); if (this.reach.x > ok) { this.reach.x = ok; this.reach.v = 0; } if (this.reach.x < 0) this.reach.set(0); /* never swings through to the other side of him */ }
    if (out > 1e-3) pivot.addScaledVector(to, out * this.reach.x);

    // --- tilt: down to the landing, and over or under what is in the way
    const want = Math.max(1, this.dist.x);
    const deep = this.rest && this.resting > 0 && !p.grounded && ((p.airTime > 0.25 && this.vel.lengthSq() < 1) || (this.hops() && W.lid(at, this.launchY, back))) ? 0 : this.lookDown(pivot, Math.max(1.5, this.boom.x), half), need = this.roomy(pivot, deep, want, r), tight = need > deep + 0.05; // a deck comes: up in time
    if (first) this.fall.set(0); else if (dt > 0) this.fall.to(this.fall.x + (need - this.fall.x) * smooth(0.15, 0.7, this.idleUp), need < this.fall.x || tight ? K.fallTime.v : K.fallBack.v, dt);
    // Touch-down: he had looked up to aim the leap, the flight looked down by itself. That steep angle does not come back (the camera would lie on the ground behind
    // his feet): the look down goes over into the player's own angle, down to level. The picture does not move by it, and what one sees is what the next leap aims at.
    const justDown = p.grounded && this.touched < 0.3; this.touched = p.grounded ? this.touched + dt : 0; // asked before the time of this frame is added: it also has to work after a hitch
    if (dt > 0 && justDown && this.idleUp > 0.25 && p.charge <= 0 && this.fall.x < -0.12 && cam.pitch > K.landLevel.v) { const d = Math.max(this.fall.x, K.landLevel.v - cam.pitch); cam.pitch += d; this.fall.x -= d; }
    if (first) this.full.set(0); else if (dt > 0) this.full.to(p.charge >= 0.999 ? 1 : 0, p.charge >= 0.999 ? 0.12 : 0.03, dt);
    this.lookAtRoof(dt, first, half);
    let basePitch = cam.pitch + this.fall.x + this.up.x * UP_ARM; if (low > 1e-3 && basePitch < 0) basePitch *= 1 - low;
    // Landing close behind a roof edge: while the camera is still outside, over the drop, it does not sink behind the parapet, wherever the player looks.
    let over = 0; const down = !p.grounded && p.landing && p.vel.y < 0 && p.landingTime < 0.6 && p.state !== 'wallslide', roof = down ? p.landing!.y : at.y, top = Math.asin(clamp((pivot.y - roof - K.brim.v) / Math.max(1.5, this.boom.x), -0.9, 0.9));
    if ((p.grounded || down) && p.charge <= 0 && (this.touched < 1.2 || this.brim.x < -0.02) && Math.hypot(this.vel.x, this.vel.z) > 2) {
      if (basePitch > top) { forward(cam.yaw + this.orbit.x, top, a).negate(); a.multiplyScalar(Math.max(1.5, this.boom.x)).add(pivot); const g = W.ray(a, DOWN, K.brim.v + 2.5); if (!g) over = top - basePitch; }
    }
    if (first) this.brim.set(0); else if (over < this.brim.x) this.brim.set(Math.max(over, this.brim.x - 6 * dt)); else if (dt > 0) { this.brim.to(over, 0.4, dt); const most = Math.min(0, top - basePitch); if (this.brim.x < most) this.brim.set(most); /* the player looks down again himself: no higher than needed */ } basePitch += this.brim.x;
    // Aiming a leap he stands still too, but then the view belongs to the leap, unless something covers him.
    const S = this.pickS, rest = this.rest && !(p.charge > 0 && this.veiled < 0.1 && !S.t && !S.drop && S.arm === 99);
    if (rest) this.pickRest(pivot, basePitch, want, r, dt, first, assist); else this.pickTilt(pivot, basePitch, want, r, dt, first, assist);
    W.decks = rest;
    const pitch = clamp(basePitch + this.tilt.x, -1.5, 1.25);
    this.pickOrbit(pivot, pitch, want, r, dt, first);
    { const s0 = p.charge > 0 ? K.aimView.v : ORBIT_VIEW; if (first) this.share.set(s0); else if (dt > 0) this.share.to(s0, 0.25, dt); }
    if (first) this.turned.set(this.orbit.x * this.share.x); else if (dt > 0) this.turned.to(this.orbit.x * this.share.x, 0.08, dt);
    // The view turns into a wall: the camera stays where it still has room while the arm gets as short as it has to be there, then slides in behind him.
    const baseYaw = cam.yaw + this.orbit.x; let stay = Infinity;
    if (first) this.held.set(0);
    else if (dt > 0) {
      this.held.to(0, 0.2, dt); forward(baseYaw + this.held.x, pitch, a).negate(); const room = W.boom(pivot, a, want, r);
      if (room < this.boom.x - 0.5) {
        const o = wrap(this.lastArm - baseYaw), sg = Math.sign(o) || 1;
        for (const g of [0, 0.25, 0.5, 1]) { // he runs on past the corner: give way a little further, at most 9 rad/s
          const q = o + sg * g * 9 * dt; if (Math.abs(q) > K.stay.v) break;
          if (W.boom(pivot, forward(baseYaw + q, pitch, a).negate(), want, r) > this.boom.x - 0.25) { this.held.set(q); stay = room; break; }
        }
      }
    }
    const armYaw = baseYaw + this.held.x, viewYaw = cam.yaw + this.turned.x; this.lastArm = armYaw;

    // --- the arm
    forward(armYaw, pitch, dir); back.copy(dir).negate(); W.decks = false;
    let hard = W.boom(pivot, back, want, r); const safe = hard, near = W.near; const narrowNow = W.narrowHit;
    // Something narrow may pass in front of him, but not stay there (a house corner he stands behind): then the camera goes in front of it.
    const covered = narrowNow && !first && !W.clear(this.lastPos, a.set(at.x, at.y + p.height * 0.85, at.z)) && !W.clear(this.lastPos, a.set(at.x, at.y + p.height * 0.5, at.z));
    this.masked = !narrowNow ? Math.max(0, this.masked - dt * 2) : covered ? Math.min(1, this.masked + dt) : this.masked > 0.5 ? this.masked : Math.max(0, this.masked - dt);
    if (this.masked > 0.5 && near > 0.9) hard = near; info.narrow = narrowNow && hard !== near;
    let soft = hard; W.decks = rest; if (rest) soft = Math.min(soft, Math.max(0.5, W.boom(pivot, back, want, r)), this.pickS.arm); // glides there, also through the deck
    // Walls the view is turning into. A wall that merely runs alongside does not matter.
    if (dt > 0 && !first) {
      const k = 1 - Math.exp(-dt / 0.05); this.yawRate += (wrap(baseYaw - this.lastYaw) / dt - this.yawRate) * k; this.pitchRate += ((pitch - this.lastPitch) / dt - this.pitchRate) * k;
    } else if (first) this.yawRate = this.pitchRate = 0;
    this.lastYaw = baseYaw; this.lastPitch = pitch;
    const v = this.vel, sp = v.length(); let hurry = 0.2, later = 0;
    if (Math.abs(this.yawRate) + Math.abs(this.pitchRate) > 0.12) for (const t of [0.06, 0.14, 0.26, 0.4]) {
      const y = clamp(this.yawRate * t, -1.1, 1.1), q = clamp(this.pitchRate * t, -0.5, 0.5); forward(armYaw + y, clamp(pitch + q, -1.45, 1.2), a).negate();
      const l = W.boom(pivot, a, want, r); if (l < want) { const s2 = Math.max(l + t * t * 4, t > 0.1 ? K.wallNear.v : 0.45); if (s2 < soft) soft = s2; if (s2 < this.boom.x) hurry = Math.min(hurry, clamp(t * 0.45, 0.065, 0.22)); }
    }
    // Walls on the way, for when the robot moves on. The arm shortens as gently as the time left allows.
    this.leadK = 1;
    if (sp > 1.5) {
      const floor = (p.landing ? p.landing.y : p.grounded ? at.y - 0.6 : -1e9) + this.height.x * 0.85;
      for (const k of [0.15, 0.35, 0.65, 1]) {
        const s = k * K.predict.v; to.set(v.x * s, v.y * s, v.z * s); if (to.y < 0 && pivot.y + to.y < floor) to.y = Math.min(0, floor - pivot.y); // falling ends at the landing; a leap up to a roof goes on up
        // After a landing the view comes back up: ask for the flatter view then.
        const flat = !p.grounded && p.landing && p.landingTime < s ? forward(armYaw, clamp(pitch - this.fall.x * 0.4, -1.45, 1.2), dir).negate() : back;
        const far = to.length(); if (far < 0.02) break; to.multiplyScalar(1 / far); const g = this.free(pivot, to, far, r);
        // A wall straight ahead: stop leading, so that a dead stop of the robot is soft for the camera.
        if (k === 0.35) this.leadK = smooth(0.1, 1, g / far);
        b.copy(pivot).addScaledVector(to, g); let stop = false;
        if (g < far * 0.98) { // he brushes along things rather than stopping at them: so does the forecast
          const n = W.sphere(pivot, to, r, far)?.normal; stop = true;
          if (n) { from.copy(to).addScaledVector(n, -to.dot(n)); const s1 = from.length(); if (s1 > 0.5) { const way = (far - g) * s1; from.multiplyScalar(1 / s1); const g2 = this.free(b, from, way, r); b.addScaledVector(from, g2); stop = g2 < way * 0.98; } }
        }
        const l = W.boom(b, flat, want, r);
        if (k > 0.3) later = Math.max(later, l);
        if (l < want) { const s2 = Math.max(l + k * k * 0.7, k > 0.3 ? K.wallNear.v : 0.5); if (s2 < soft) soft = s2; if (s2 < this.boom.x) hurry = Math.min(hurry, clamp(s * 0.45, 0.065, 0.22)); }
        if (stop) break;
      }
    }
    // Something wide but short (a stoop, a bay window, a door hood) slips between for a moment while running past: stay out, it is gone again soon.
    // Not in a slide or a roll under a beam: there the camera ducks together with the robot.
    this.passing = !first && p.state !== 'slide' && (p.state !== 'roll' || (low < 0.02 && this.duckHold <= 0)) && hard < (this.stood > 0 ? Math.max(this.boom.x, this.lastPos.distanceTo(pivot)) : this.boom.x) - 0.6 && later > Math.max(1.5, this.boom.x * K.waitFor.v) && this.passed < 0.32 && this.unseen < K.blind.v;
    this.unseen = !this.passing || W.clear(this.lastPos, a.set(at.x, at.y + p.height * 0.85, at.z)) || W.clear(this.lastPos, a.set(at.x, at.y + 0.35, at.z)) ? Math.max(0, this.unseen - dt) : this.unseen + dt;
    if (this.passing) { this.passed += dt; hard = Math.min(want, later); soft = Math.min(this.boom.x, hard); } else this.passed = hard < this.boom.x - 0.6 ? this.passed : Math.max(0, this.passed - dt);
    // A forecast that is there for a moment only (a jump in mid-air, a roof edge flicking past) is not worth moving for.
    if (first) this.seen.length = 0;
    if (first || dt > 0) {
      const seen = this.seen, now = soft; for (const s2 of seen) s2.age += dt;
      while (seen.length > 1 && seen[1].age >= K.doubt.v) seen.shift();
      if (soft < hard - 0.3) { let m = soft; for (const s2 of seen) m = Math.max(m, s2.v); soft = Math.min(hard, m); }
      seen.push({ v: now, age: 0 });
    }
    if (stay < soft) { soft = Math.max(stay, 0.8); hurry = Math.min(hurry, K.stayIn.v); }
    const b0 = this.boom.x;
    if (first) { this.boom.set(hard); this.hold = 0; this.boomRate = 0; }
    else if (dt > 0) {
      if (soft < this.boom.x - 0.01) { this.boom.to(soft, hurry * (K.wallIn.v / 0.075), dt); this.hold = K.wallHold.v; }
      else if (this.boom.x < K.wallNear.v - 0.05 && soft > this.boom.x + 0.05) this.boom.to(soft, K.wallFree.v, dt);
      else if (this.hold > 0) { this.hold -= dt; this.boom.to(Math.min(this.boom.x, soft), 0.1, dt); }
      else this.boom.to(soft, K.wallOut.v, dt);
      const least = this.boomRate - K.wallPush.v * dt; if ((this.boom.x - b0) / dt < least) { this.boom.x = b0 + least * dt; this.boom.v = least; }
    }
    info.clamped = 0;
    if (this.boom.x > hard) { info.clamped = this.boom.x - hard; this.boom.x = hard; this.boom.v = 0; }
    if (this.boom.x < 0) this.boom.set(0); const len = this.boom.x; if (dt > 0) this.boomRate = first ? 0 : (len - b0) / dt;
    this.pos.copy(pivot).addScaledVector(back, len); W.decks = false;

    // --- step aside for posts, both those about to be hit and one that keeps hiding the robot
    right.set(Math.cos(viewYaw), 0, -Math.sin(viewYaw));
    this.blocked = narrowNow ? this.blocked + dt : Math.max(0, this.blocked - dt * 3);
    if (dt > 0) this.dodge(at, r, narrowNow, dt, first);
    if (Math.abs(this.side.x) > 1e-4) { const sgn = Math.sign(this.side.x); a.copy(right).multiplyScalar(sgn); this.pos.addScaledVector(a, this.free(this.pos, a, Math.abs(this.side.x), r)); }

    this.pots(dt, first, r); if (this.over.x > 1e-3) { const f = this.free(this.pos, UP, this.over.x, r); if (f < this.over.x) { this.over.x = f; this.over.v = 0; } this.pos.y += this.over.x; }

    // --- last word: the ball may not overlap anything
    info.pushed = W.pushOut(this.pos, r);
    if (info.pushed && !narrowNow && !this.passing) { to.subVectors(this.pos, pivot); const l = to.length(); if (l > 0.02) { to.multiplyScalar(1 / l); const f = W.boom(pivot, to, l, r * 0.9); if (f < l) this.pos.copy(pivot).addScaledVector(to, f); } }

    // Waiting out a passing obstacle can end inside it. Then the short arm is the only good place.
    // Better: stand still outside it and let him go by: he is out of sight for 0.14 s at most (blind).
    const stuck = (this.passing || narrowNow || Math.abs(this.side.x) > 0.02) && W.inside(this.pos);
    const still = stuck && this.passing && this.stood < 0.3 && !W.touches(this.lastPos, r * 0.8); this.stood = still ? this.stood + dt : Math.max(0, this.stood - dt * 0.5);
    if (still) { this.pos.copy(this.lastPos); this.way = 0; this.off.set(0, 0, 0); this.offV.set(0, 0, 0); this.good.copy(this.pos); this.goodV.set(0, 0, 0); }
    else if (stuck) { this.pos.copy(pivot).addScaledVector(back, Math.min(len, narrowNow ? near : safe)); W.pushOut(this.pos, r); this.boom.set(Math.min(len, narrowNow ? near : safe)); this.side.set(0); this.passed = 0.42; /* no waiting for the next 0.1 s */ }

    if (dt > 0 || first) this.soften(dt, first, r);
    // The promise: whatever happened above, the picture is never inside something. 0.75 of the ball still holds the whole near plane.
    if (W.touches(this.pos, r * 0.75)) { this.way = 0; this.off.set(0, 0, 0); this.offV.set(0, 0, 0); this.rescue(pivot, len, safe, r); info.saved++; }

    // --- picture
    const amp = (this.trauma * this.trauma * K.shakeAngle.v + smooth(15, 26, this.vel.length()) * K.buffet.v) * store.settings.shake * this.calm, t = this.noiseT;
    const n = (f1: number, f2: number, o: number) => Math.sin(t * f1 + o) * 0.6 + Math.sin(t * f2 + o * 2.3) * 0.4;
    this.lastView = pitch - this.brim.x - this.over.x * 0.14 /* he and the landing stay where they are in the picture */ + this.up.x * (1 - UP_ARM);
    // Glim stays in the picture whatever the walls do to the arm: the view turns just far enough. Not when it is right on top of him, then he fades.
    let ky = 0, kx = 0; to.set(at.x, at.y + p.height * 0.5, at.z).sub(this.pos); const near2 = to.length(), hor = -to.x * Math.sin(viewYaw) - to.z * Math.cos(viewYaw), side = to.x * Math.cos(viewYaw) - to.z * Math.sin(viewYaw), want2 = smooth(0.7, 1.3, near2);
    if (want2 > 0) {
      const low2 = Math.atan2(to.y, Math.max(0.05, Math.hypot(hor, side))) - this.lastView, lim = half * K.keepEdge.v; ky = clamp(low2 + lim, -1.2, 0) + clamp(low2 - lim, 0, 0.8);
      const wide = Math.atan(Math.tan(half) * 1.6) * K.keepEdge.v, az = Math.atan2(-side, hor); if ((p.charge <= 0 || Math.abs(this.orbit.x) > 0.3 || Math.abs(this.side.x) > 0.2 || Math.abs(this.keepYaw.x) > 0.01) && Math.hypot(hor, side) > 0.6) {
        kx = az > wide ? az - wide : az < -wide ? az + wide : 0;
        if (p.charge > 0 && this.hasAimed) { // the target too, as far as Glim has room on his side
          const x = this.aimed.x - this.pos.x, z = this.aimed.z - this.pos.z, at2 = Math.atan2(-(x * Math.cos(viewYaw) - z * Math.sin(viewYaw)), -x * Math.sin(viewYaw) - z * Math.cos(viewYaw)), w2 = wide * 1.12;
          if (Math.abs(at2) < 1.5) kx = clamp(clamp(kx, at2 - w2, at2 + w2), az - wide * 1.25, az + wide * 1.25);
        }
      }
    }
    ky = clamp(this.lastView + ky * want2, -1.45, 1.3) - this.lastView; kx = clamp(kx * want2, -0.9, 0.9);
    if (first) { this.keep.set(ky); this.keepYaw.set(kx); } else if (dt > 0) { this.keep.to(ky, Math.abs(ky) > Math.abs(this.keep.x) ? 0.035 : 0.25, dt); this.keepYaw.to(kx, Math.abs(kx) > Math.abs(this.keepYaw.x) ? 0.045 : 0.3, dt); }
    const hum = this.full.x * K.tremble.v * store.settings.shake * this.calm; // 15 to 19 Hz
    e.set(this.lastView + this.keep.x + this.dipX * 0.11 + amp * n(61, 103, 0.3) + hum * n(97, 119, 0.7), viewYaw + this.keepYaw.x + amp * n(53, 97, 1.9) + hum * 0.7 * n(103, 91, 2.6), this.roll.x + this.lean.x * amp * 0.8 * n(47, 89, 4.1), 'YXZ');
    this.quat.setFromEuler(e);

    // --- too close: the view rises and the robot turns see-through
    const y = clamp(this.pos.y, at.y + 0.3, at.y + p.height), gap = Math.hypot(this.pos.x - at.x, this.pos.y - y, this.pos.z - at.z);
    this.fade = smooth(K.fadeTo.v, K.fadeFrom.v, gap);
    if (dt > 0) { this.lift.to(-K.closeDrop.v * (1 - smooth(1.2, 2.8, len)) + K.liftClose.v * (1 - smooth(0.3, 0.75, len)), 0.28, dt); this.camVel.subVectors(this.pos, this.lastPos).multiplyScalar(1 / dt); }
    if (first) this.camVel.set(0, 0, 0);
    this.lastPos.copy(this.pos);
    info.boom = len; info.want = want; info.hard = hard; info.soft = soft; info.tilt = this.tilt.x; info.fall = this.fall.x; info.up = this.up.x; info.orbit = this.orbit.x + this.held.x; info.dodge = this.side.x; info.casts = W.casts; info.passing = this.passing; info.way = this.way;
  }

  /** The place is no good. Take the nearest one that is: pushed out, where it just was (moving along with him), then shorter and shorter arms. */
  private rescue(pivot: THREE.Vector3, len: number, safe: number, r: number) {
    const W = this.walls, bad = (p: THREE.Vector3) => W.touches(p, r * 0.75);
    from.copy(this.pos); W.pushOut(from, r); if (!bad(from) && from.distanceTo(this.pos) < 0.8) { this.pos.copy(from); return; }
    from.copy(this.lastPos).add(this.moved); if (!bad(from) && W.clear(from, pivot)) { this.pos.copy(from); return; }
    from.copy(this.lastPos); if (!bad(from) && W.clear(from, pivot)) { this.pos.copy(from); return; }
    to.subVectors(this.pos, pivot); const l = to.length(); if (l > 0.02) { from.copy(pivot).addScaledVector(to.multiplyScalar(1 / l), this.free(pivot, to, l, r)); if (!bad(from)) { this.pos.copy(from); return; } }
    for (const k of [1, 0.75, 0.5, 0.25]) { from.copy(pivot).addScaledVector(back, Math.min(len, safe) * k); if (!bad(from)) { this.pos.copy(from); return; } }
    this.pos.copy(pivot);
  }

  /**
   * Something came between camera and robot at once (a jump right behind a low board, a house corner). The good place jumps, the
   * picture must not: the difference becomes an offset that fades away in about 0.15 s, however the good place moves on meanwhile.
   * It goes under, over or straight past if one of these ways is free. Otherwise it goes straight on and skips only the thickness
   * of what stands in between, so the picture is never inside it.
   */
  private soften(dt: number, first: boolean, r: number) {
    const W = this.walls, goal = this.pos, cam = this.ctx.cam, off = this.off;
    this.steered = first ? 0 : Math.abs(wrap(cam.yaw - this.wasYaw)) + Math.abs(cam.pitch - this.wasPitch); this.wasYaw = cam.yaw; this.wasPitch = cam.pitch;
    if (first || K.travel.v <= 0) { this.way = 0; off.set(0, 0, 0); this.offV.set(0, 0, 0); this.good.copy(goal); this.goodV.set(0, 0, 0); return; }
    from.copy(this.good).addScaledVector(this.goodV, dt); let jump = from.distanceTo(goal); to.subVectors(from, goal);
    b.copy(this.good).add(this.moved); const with2 = b.distanceTo(goal); if (with2 < jump) { jump = with2; to.subVectors(b, goal); } // moving along with the robot is no jump
    jump -= Math.min(this.steered, 1.5) * this.good.distanceTo(this.ctx.player.renderPos) * K.flick.v; // nor is a quick turn of the mouse: the camera has to follow that at once
    if (jump > 0.1 + 330 * dt * dt) {
      off.add(to).clampLength(0, 14); this.goodV.copy(this.moved).multiplyScalar(1 / dt);
      from.copy(goal).add(off); if (W.touches(from, r * 0.8) && !W.touches(this.lastPos, r * 0.8)) { off.subVectors(this.lastPos, goal).clampLength(0, 14); from.copy(goal).add(off); } this.way = 4; for (const way of [1, 2, 3]) { this.corner(way, from, goal, a); if (this.open(from, a, r * 0.82) && this.open(a, goal, r * 0.82)) { this.way = way; break; } }
      this.wayTime = clamp(Math.sqrt(off.length()) * K.travel.v * (this.way === 4 ? K.through.v : 1), 0.045, 0.13);
    } else this.goodV.subVectors(goal, this.good).multiplyScalar(1 / dt);
    this.good.copy(goal);
    if (!this.way) return;
    // Round a corner: the first leg goes ahead of the second.
    const V = this.offV, th = this.wayTime * (this.way === 2 ? 1.5 : 1), tv = this.wayTime * (this.way === 1 ? 1.5 : 1);
    const fade = (x: number, v: number, t: number) => { const w = 2 / t, k = Math.exp(-w * dt), q = (v + w * x) * dt; this.fv = (v - w * q) * k; return (x + q) * k; };
    off.x = fade(off.x, V.x, th); V.x = this.fv; off.y = fade(off.y, V.y, tv); V.y = this.fv; off.z = fade(off.z, V.z, th); V.z = this.fv;
    const l = off.length(); if (l < 0.01 && V.lengthSq() < 0.04) { this.way = 0; off.set(0, 0, 0); V.set(0, 0, 0); return; }
    b.copy(goal).add(off);
    // Straight across the corner is blocked: the second leg waits until the first is through.
    if (this.way === 1 && W.touches(b, r * 0.8)) { b.y = this.lastPos.y; if (!W.touches(b, r * 0.8)) { off.y = b.y - goal.y; V.y = 0; } else b.y = goal.y + off.y; }
    else if (this.way === 2 && W.touches(b, r * 0.8)) { b.x = this.lastPos.x; b.z = this.lastPos.z; if (!W.touches(b, r * 0.8)) { off.x = b.x - goal.x; off.z = b.z - goal.z; V.x = V.z = 0; } else b.copy(goal).add(off); }
    if (W.touches(b, r * 0.8)) { // skip what is in between
      let k = 1; const step = 0.1 / Math.max(0.1, l); for (; k > 0; k -= step) { b.copy(goal).addScaledVector(off, k); if (!W.touches(b, r * 0.8)) break; }
      if (k <= 0) { this.way = 0; off.set(0, 0, 0); V.set(0, 0, 0); return; } off.multiplyScalar(k);
    }
    goal.copy(b);
  }
  private off = new THREE.Vector3(); private offV = new THREE.Vector3(); private good = new THREE.Vector3(); private goodV = new THREE.Vector3(); private fv = 0; private settle = new Glide(); private stood = 0; private masked = 0; private held = new Glide(); private share = new Glide(); private lastArm = 0; private keep = new Glide(); private keepYaw = new Glide();
  private corner(way: number, p: THREE.Vector3, q: THREE.Vector3, out: THREE.Vector3) { return way === 1 ? out.set(q.x, p.y, q.z) : way === 2 ? out.set(p.x, q.y, p.z) : out.lerpVectors(p, q, 0.5); }
  private open(p: THREE.Vector3, q: THREE.Vector3, r: number) { to.subVectors(q, p); const l = to.length(); return l < 1e-3 || !this.walls.sphere(p, to.multiplyScalar(1 / l), r, l); }

  /** Free distance for the camera ball, at most `max`. */
  private free(from: THREE.Vector3, d: THREE.Vector3, max: number, r: number) { const h = this.walls.sphere(from, d, r, max); return h ? Math.max(0, h.distance - SKIN) : max; }

  /** With a wall behind or a ceiling above, a slightly different angle often has far more room. */
  private pickTilt(pivot: THREE.Vector3, base: number, want: number, r: number, dt: number, first: boolean, assist: number) {
    const { cam } = this.ctx, W = this.walls;
    const v = this.vel, sp = v.length(), look = Math.min(0.3, 6 / Math.max(6, sp) * 0.3);
    a.copy(pivot); if (sp > 1.5) { to.copy(v).multiplyScalar(1 / sp); a.addScaledVector(to, this.free(pivot, to, sp * look, r)); }
    let best = -1e9, pick = 0;
    for (const t of tilts) {
      if (base + t < -1.45 || base + t > 0.9) continue;
      forward(cam.yaw + this.orbit.x, base + t, b).negate();
      const now = W.boom(pivot, b, want, r), soon = sp > 1.5 ? W.boom(a, b, want, r) : now;
      const room = Math.min(want, 0.45 * now + 0.55 * soon), score = Math.min(room, 3.2) * 1 + room * 0.15 - Math.abs(t) * 2.6 - Math.abs(t - this.tiltPick) * 0.9;
      if (score > best) { best = score; pick = t; }
      if (t === 0 && room > want - 0.05 && this.tiltPick === 0) break; // the normal case costs two casts
    }
    if (pick !== this.tiltPick) { this.tiltWait += dt; if (this.tiltWait > 0.06 || first) { this.tiltPick = pick; this.tiltWait = 0; } } else this.tiltWait = 0;
    const k = first ? 1 : 0.35 + 0.65 * assist;
    if (first) this.tilt.set(this.tiltPick); else if (dt > 0) this.tilt.to(this.tiltPick * k, this.tiltPick === 0 ? 0.4 : 0.2, dt);
  }

  /**
   * A leap in front of a house goes to its roof even when the view is level. Then the picture looks up until the target is in it,
   * while charging and on the way up. It is only added to the picture: the player's own aim stays as it is.
   */
  private lookAtRoof(dt: number, first: boolean, half: number) { let wide = 0;
    const { cam, player: p, services } = this.ctx, aim = services.leapAim; if (p.charge > 0.12 && aim?.valid) { this.aimed.copy(aim.point); this.hasAimed = true; } else if (p.charge <= 0 && p.state !== 'leap' || first) this.hasAimed = false;
    const charging = p.charge > 0.12 && p.grounded; // in the air the ground coming closer matters more
    const spot = charging ? (aim?.valid ? aim.point : null) : p.state === 'leap' && p.vel.y > 0 ? this.landing() : null; let goal = charging ? this.up.x : 0;
    if (spot && spot.y > p.renderPos.y + 2) {
      to.subVectors(spot, this.lastPos); const flat = Math.hypot(to.x, to.z), ahead = -Math.sin(cam.yaw) * to.x - Math.cos(cam.yaw) * to.z;
      if (ahead > flat * 0.5) {
        const vy = cam.yaw + this.turned.x + this.keepYaw.x, deep = Math.max(flat * 0.4, -Math.sin(vy) * to.x - Math.cos(vy) * to.z), over = Math.atan2(to.y, deep) - (this.lastView - this.up.x); // from its edge of the picture to the middle: anything between is fine
        // Roof edge near the top, Glim near the bottom: open the view until both fit.
        const up = Math.atan2(to.y, deep), glim = Math.atan2(p.renderPos.y + 0.9 - this.lastPos.y, Math.max(0.5, Math.hypot(p.renderPos.x - this.lastPos.x, p.renderPos.z - this.lastPos.z)));
        const b0 = half - (this.open2.x * Math.PI) / 360; for (; wide < K.chargeOpen.v; wide += 0.5) { const T = Math.tan(b0 + (wide * Math.PI) / 360); if (Math.atan(T * K.keepEdge.v) + Math.atan(T * 0.86) >= up - glim) break; }
        const top = Math.atan(Math.tan(half) * 0.86); goal = clamp(charging ? this.up.x : 0, clamp(over - top, 0, K.chargeLook.v), clamp(over, 0, K.chargeLook.v));
      }
    }
    if (first) this.open2.set(0); else if (dt > 0) this.open2.to(wide, wide > this.open2.x ? 0.2 : 0.4, dt);
    if (first) this.up.set(0); else if (dt > 0) this.up.to(goal, goal > this.up.x || (!p.grounded && (!spot || spot.y < p.renderPos.y)) ? 0.13 : 0.4, dt);
  }

  /** Where he lands. On the way up in a leap that is the roof that was aimed at, even while the forecast still says street. */
  private landing() { const p = this.ctx.player, l = p.landing; return l && p.state === 'leap' && this.hasAimed && p.vel.y > 0 && this.aimed.y > l.y + 3 && this.aimed.y > p.renderPos.y - 1 ? this.aimed : l; }

  /** Sliding under something low: the camera goes down as well, a little before, and follows under it at full distance. */
  private lookUp(at: THREE.Vector3, dt: number) {
    const p = this.ctx.player, v = this.vel, slides = p.grounded && (p.state === 'slide' || p.state === 'roll' || p.height < 1.2);
    if (slides) for (const t of p.state === 'roll' ? [0, 0.12] : [0, 0.12, 0.25, 0.4]) {
      from.set(at.x + v.x * t, at.y + 0.45, at.z + v.z * t);
      // Only a real underside he can get to: not the inside of a box he is about to run into, not a coping that sticks out over a parapet.
      if (t > 0 && !this.walls.clear(to.set(at.x, at.y + 0.45, at.z), from)) break;
      const roof = this.walls.sphere(from, UP, 0.12, 1.4);
      if (roof && roof.normal.y < -0.5 && roof.distance > 0.01) { this.duckIn = t === 0 || (this.duckIn && this.duckHold > 0); this.duckHold = clamp((this.boom.x + 0.5) / Math.max(4, v.length()), 0.15, 0.7); break; }
    }
    // A vault right after the slide: the arm is still under the beam, so the view stays low until it is through. But a low thing that was only ahead of him is what he vaults over: no ducking for that.
    if (!p.grounded && (p.state !== 'vault' || !this.duckIn)) this.duckHold = 0; else this.duckHold -= dt; if (p.grounded) this.duckY = at.y;
    const down = this.duckHold > 0; this.duck.to(down ? 1 : 0, down ? 0.1 : 0.3, dt);
  }

  /** Back against a wall: swing along it to where there is room, instead of sitting inside the robot. While aiming a leap only if there is no room at all: Glim on one side of the picture, the target on the other. */
  private pickOrbit(pivot: THREE.Vector3, pitch: number, want: number, r: number, dt: number, first: boolean) {
    const { cam, player: p } = this.ctx, W = this.walls, v = this.vel, sp = v.length(); let pick = 0; const tight = this.boom.x < 1.2, run = p.state === 'wallrun', from1 = p.charge > 0 ? K.orbitAim.v : run ? K.orbitRun.v : K.orbitFrom.v, most = from1 + 1.1;
    forward(cam.yaw, pitch, b).negate(); // About to go straight up: a place under a deck or a scaffold is no place for the camera, it could not follow.
    const sky = p.charge > 0 && this.free(pivot, UP, 3, r) >= 3, roofed = (l: number) => { if (!sky) return 0; from.copy(pivot).addScaledVector(b, Math.min(l, this.boom.x + 0.6)); return this.free(from, UP, 3, r) < 3 ? 1 : 0; };
    let straight = K.orbit.v <= 0 ? want : W.boom(pivot, b, want, r); const under = roofed(straight) > 0; if (under) straight = Math.min(straight, 0.6);
    if (straight < (this.orbitPick ? from1 + 0.7 : from1)) {
      a.copy(pivot); if (sp > 1.5) { to.copy(v).multiplyScalar(1 / sp); a.addScaledVector(to, this.free(pivot, to, sp * 0.15, r)); }
      let best = Math.min(straight, most) + 0.4;
      for (const o of p.charge > 0 ? aimOrbits : orbits) {
        if (Math.abs(o) > (p.charge > 0 ? K.aimSwing.v : K.orbit.v)) continue;
        forward(cam.yaw + o, pitch, b).negate(); let room = Math.min(W.boom(pivot, b, want, r), W.boom(a, b, want, r), most); if (room > 0.6 && roofed(room)) room = 0.6;
        const score = room - (Math.abs(o) * 0.8 + Math.abs(o - this.orbitPick) * 0.5) * (p.charge > 0 ? 0.55 : 1); if (score > best) { best = score; pick = o; }
      }
      // In a nook with no room anywhere behind him: look at him from the side.
      const rest = !p.charge && ((this.idle > 0.4 && sp < 2) || Math.abs(this.orbitPick) > 1.3); // standing with his back to a wall, looking straight away: he may not stay invisible
      if (best < (rest ? 1.5 : 0.9)) for (const o of [1.5, -1.5]) { forward(cam.yaw + o, pitch, b).negate(); const room = Math.min(W.boom(pivot, b, want, r), W.boom(a, b, want, r), most) - 1.2 - Math.abs(o - this.orbitPick) * 0.3; if (room > best) { best = room; pick = o; } }
    }
    // The arm would be gone at once (a lamp, a chimney, a wall right at his back) and stay gone: go beside it now. soften() makes the way there smooth.
    this.swung = first ? 9 : this.swung + dt;
    if (!first && dt > 0 && pick !== 0 && !this.passing && this.swung > 0.45 && straight < 1.3 && this.boom.x > straight + K.orbitNow.v && Math.abs(this.orbit.x - pick) > 0.15) {
      forward(cam.yaw, pitch, b).negate(); let stays = true; for (const t of [0.1]) { to.copy(v).multiplyScalar(t); const l = to.length(); a.copy(pivot); if (l > 0.01) { to.multiplyScalar(1 / l); a.addScaledVector(to, this.free(pivot, to, l, r)); } if (W.boom(a, b, want, r) > this.boom.x * 0.6) stays = false; }
      if (stays) { this.swung = 0; this.orbit.set(pick); this.orbitPick = pick; this.orbitWait = 0; forward(cam.yaw + pick, pitch, b).negate(); this.boom.set(Math.min(this.boom.x, W.boom(pivot, b, want, r))); return; }
    }
    if (pick !== this.orbitPick) { this.orbitWait += dt; if (this.orbitWait > (tight || under ? 0.02 : 0.07) || first) { this.orbitPick = pick; this.orbitWait = 0; } } else this.orbitWait = 0;
    if (first) this.orbit.set(this.orbitPick); else if (dt > 0) this.orbit.to(this.orbitPick, this.orbitPick === 0 ? 0.35 : tight || under ? K.orbitFast.v : 0.22, dt);
  }

  /** Seconds since touch-down, and how far the leap is charged to the full (0 to 1, glides). */
  private touched = 9; private full = new Glide(); private brim = new Glide();
  /** He really was under the low thing the camera ducks for, not only on his way to it. */
  private duckIn = false;
  /** Seconds since the last instant swing: never two in a row, or the view would flip from side to side on a climb. */
  private swung = 9;

  /** A chimney ahead: a little higher over it, or its pots pass through the lens. */
  private over = new Glide();
  private pots(dt: number, first: boolean, r: number) {
    const W = this.walls, v = this.camVel, p = this.ctx.player, floor = (p.landing && !p.grounded ? p.landing.y : p.renderPos.y) + 2.2; let need = 0;
    const land = (!p.grounded && p.landing && p.landingTime < 0.35 && p.vel.y < -6) || (p.grounded && this.touched < 0.12); // touching down he often turns: then look wider
    if (!first && K.pots.v > 0 && v.lengthSq() > 16 && p.state !== 'slide' && this.duck.x < 0.02) for (const t of [0, 0.07, 0.14, 0.22, 0.31, -0.2, -0.4]) { // where it flies to, and what stands between it and him: that is where it swings to in a turn
      if (t < 0) a.copy(this.pos).lerp(p.renderPos, -t); else a.copy(this.pos).addScaledVector(v, t); if (t < 0 || a.y < floor) a.y = Math.min(this.pos.y, floor); const y = a.y; a.y += 0.3;
      const x = a.x, z = a.z; for (const q of land && t >= 0.14 ? ringP : one) { a.x = x + q[0]; a.z = z + q[1]; const h = W.sphere(a, DOWN, r + 0.1, K.pots.v + 0.3); if (h && (h.surface === 'brick' || h.surface === 'concrete') && h.normal.y > 0.3 && W.stack(b.copy(h.point))) need = Math.max(need, h.point.y + K.pots.v - y); }
    }
    if (need > 0) { b.copy(this.pos); b.y += this.over.x + 0.3; const l = v.length() * 0.3; if (!W.clear(b, a.set(p.renderPos.x, p.renderPos.y + 1.2, p.renderPos.z)) || W.sphere(this.pos, UP, r, this.over.x + 0.4) || W.sphere(b, to.copy(v).setY(0).normalize(), r, l)) need = 0; } // not to where he cannot be seen, and not up against a beam
    if (first) this.over.set(0); else if (dt > 0) this.over.to(Math.min(need, 1), need > this.over.x ? 0.09 : 0.4, dt);
  }
  private lean = new Glide(1);
  /** He stands about or strolls. Then there is time to look for a place where nothing covers him, also not a deck or a fence. */
  private resting = 0; private veiled = 0; private rest = false; private restTick = 0; private stoop = new Glide(); private pickS = { t: 0, drop: 0, arm: 99 }; private waitS = 0;
  /** How much of him can be seen from a camera there: 0 to 4 points from the shins to the head. */
  private shown(eye: THREE.Vector3) { const p = this.ctx.player, at = p.renderPos, k = p.height / 1.75; let n = 0; for (const y of [0.35, 0.8, 1.2, 1.55]) if (this.walls.sees(eye, at.x, at.y + y * k, at.z)) n++; return n; }
  /** Off the ground, but coming down where he stood or on the deck above: no fall to look down into. */
  private hops() { const p = this.ctx.player; return !p.grounded && p.state === 'air' && p.airTime < 1.8 && !!p.landing && p.landing.y > this.launchY - 1; }
  private restless(dt: number, first: boolean) {
    const p = this.ctx.player, at = p.renderPos, flat = Math.hypot(this.vel.x, this.vel.z), hop = p.grounded || this.vel.lengthSq() < 1 /* wedged between two plates */ || (this.rest && this.hops() && flat < K.restSpeed.v * 1.5);
    this.resting = first ? (flat < K.restSpeed.v ? 1 : 0) : hop && flat < K.restSpeed.v * (this.rest ? 1.5 : 1) ? this.resting + dt : 0;
    const W = this.walls, hid = !first && flat < (p.grounded ? 7 : 4) && !W.sees(this.lastPos, at.x, at.y + 1.5, at.z) && !W.sees(this.lastPos, at.x, at.y + 0.8, at.z);
    this.veiled = hid ? Math.min(0.5, this.veiled + dt) : Math.max(0, this.veiled - dt * 0.5);
    this.rest = K.restSpeed.v > 0 && (this.resting > K.restWait.v || this.veiled > 0.2);
    if (!this.rest) { this.pickS.t = this.pickS.drop = 0; this.pickS.arm = 99; this.waitS = 0; }
    if (first) this.stoop.set(0); else if (dt > 0) this.stoop.to(this.pickS.drop, this.rest ? K.restTime.v : 0.35, dt);
  }
  /** The view as it is, if he can be seen there. Otherwise a little steeper, flatter, lower or nearer, whichever shows most of him. */
  private pickRest(pivot: THREE.Vector3, base: number, want: number, r: number, dt: number, first: boolean, assist: number) {
    const W = this.walls, P = this.pickS, y0 = pivot.y + this.stoop.x, low = this.ctx.player.renderPos.y + 0.6;
    this.restTick -= dt;
    if ((this.restTick <= 0 || first) && !(this.ctx.player.charge > 0 && this.veiled < 0.1)) {
      this.restTick = 0.045; W.decks = true; let best = -1e9, bt = 0, bd = 0, ba = 99;
      look: for (const drop of [0, 0.45, 0.9]) for (const t of tilts) {
        if ((base + t < -1.45 || base + t > 0.9) && t !== 0) continue;
        a.set(pivot.x, Math.max(low, y0 - drop), pivot.z); forward(this.ctx.cam.yaw + this.orbit.x, clamp(base + t, -1.45, 1.2), dir).negate();
        const l = W.boom(a, dir, want, r), near = W.narrowHit ? Math.min(l, W.near) : l;
        for (const arm of near < l && near > 0.9 ? [l, near] : [l]) {
          b.copy(a).addScaledVector(dir, arm); const n = this.shown(b);
          const same = Math.abs(P.t - t) < 0.01 && P.drop === drop && (P.arm < 99) === (arm < l);
          const score = n * 0.9 + Math.min(arm, 3) * 0.7 + arm * 0.1 - Math.abs(t) * 1.8 - drop * 0.8 - (arm < l ? 0.3 : 0) + (same ? 0.45 : 0);
          if (score > best) { best = score; bt = t; bd = drop; ba = arm < l ? arm : 99; }
          if (drop === 0 && t === 0 && arm === l && n === 4 && l > Math.min(want, 3)) break look; // nothing in the way
        }
      }
      W.decks = false;
      if (bt !== P.t || bd !== P.drop || (ba < 99) !== (P.arm < 99)) { this.waitS += 0.045; if (this.waitS > 0.08 || first) { P.t = bt; P.drop = bd; P.arm = ba; this.waitS = 0; } } else { this.waitS = 0; P.arm = ba; }
    }
    this.tiltPick = P.t; if (first) { this.tilt.set(P.t); this.stoop.set(P.drop); } else if (dt > 0) this.tilt.to(P.t * (0.6 + 0.4 * assist), P.t === 0 ? 0.35 : K.restTime.v, dt);
  }

  private dodge(at: THREE.Vector3, r: number, narrow: boolean, dt: number, first: boolean) {
    const W = this.walls, sp = this.camVel.length(); let pick = 0;
    a.copy(this.pos); const ahead = Math.min(3.5, sp * 0.38); if (sp > 1) to.copy(this.camVel).multiplyScalar(1 / sp);
    const hit = sp > 1 && W.sphere(a, to, r + 0.06, ahead) !== null, hidden = narrow && this.blocked > 0.45;
    if (hit || hidden || Math.abs(this.side.x) > 0.04) {
      let best = 1e9; const head = b.set(at.x, at.y + 1.2, at.z);
      for (const o of dodges) {
        dir.copy(a).addScaledVector(right, o);
        if (o !== 0 && W.sphere(a, sideways.copy(right).multiplyScalar(Math.sign(o)), r, Math.abs(o))) continue;
        let cost = Math.abs(o) * 1.1 + Math.abs(o - this.side.x) * 0.5;
        if (sp > 1) { const h = W.sphere(dir, to, r + 0.06, ahead); if (h) cost += 2.2 * (1 - h.distance / (ahead + 0.01)) + 0.8; }
        if ((hidden || o !== 0) && !W.clear(dir, head)) cost += 1.6; // never step aside to where he cannot be seen
        if (cost < best) { best = cost; pick = o; }
      }
    }
    if (first) this.side.set(0); else this.side.to(pick, pick === 0 ? 0.3 : 0.13, dt);
  }
}
const e = new THREE.Euler();
