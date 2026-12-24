// Effects: turns what happens (real contacts, speeds, impacts) into dust, debris, fire, marks and rushing air. Owner: fx. How to use: docs/FX.md.
import * as THREE from 'three';
import type { CreateModule, Surface } from '../core/types';
import { Air } from './air';
import { Birds } from './birds';
import { Bits } from './bits';
import { Dust } from './dust';
import { Jets } from './jet';
import { Finale } from './finale';
import { Lane } from './lane';
import { FX, clamp, lerp, rnd, rr, ss, useLight } from './lib';
import { CELL, Marks } from './marks';
import { Nature } from './nature';
import { Shimmer } from './shimmer';
import { Sparks } from './sparks';
import { STUFF, setRoofs, stuffAt, type Stuff } from './surfaces';
import { FXT as T } from './tuning';
import { Washing } from './washing';

/** Where a shadow falls, metres sideways for each metre of height. */ const FX_SUN = new THREE.Vector3(1.31, 0, 0.70), N2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), AMBER = new THREE.Color(1, 0.47, 0.13);
interface Jet { t: number; dur: number; dir: THREE.Vector3; power: number; hop: boolean; next: number }

const create: CreateModule = (ctx) => {
  if (ctx.params.get('fx') === '0') return { name: 'fx' };   // ?fx=0: without effects. On for everybody since 23:27, after a clean 122 s run with real keys through the whole city
  const without = new Set((ctx.params.get('fxoff') ?? '').split(','));   // ?fxoff=birds,jet: which part is it?
  useLight(ctx); const { bus, player: p, scene, camera } = ctx, root = new THREE.Group(); root.name = 'fx'; root.matrixAutoUpdate = false;
  const dust = new Dust(ctx, 900), sparks = new Sparks(ctx, 700), torch = new Jets(ctx, 24), marks = new Marks(ctx, 220), bits = new Bits(ctx, 260, 200), air = new Air(ctx, 900, 30);
  root.add(marks.pool.mesh, bits.chips.pool.mesh, bits.cards.pool.mesh, air.motes, dust.pool.mesh, torch.pool.mesh, sparks.pool.mesh, air.lines); scene.add(root); (ctx.services.noReflect ??= []).push(root);
  const hot = new Shimmer(ctx, 80), birds = new Birds(ctx), washing = new Washing(ctx), nature = new Nature(ctx, bits, dust, root); birds.onBurst = (x, y, z) => { for (let i = 0; i < 1 + rnd() * 2; i++) { const down = rnd() < 0.6; bits.cards.add(now, x + rr(-0.1, 0.1), y, z + rr(-0.1, 0.1), rr(-0.9, 0.9), rr(0.4, 1.6), rr(-0.9, 0.9), down ? rr(0.018, 0.028) : rr(0.035, 0.055), 0.30, 0.31, 0.33, 9, y - 0.1, down ? 5 : 4, 0, rr(0.12, 0.3), rr(0.45, 0.8), 0); } };

  // ---- light preset
  let rich = 1; const quality = () => { const q = ctx.store.settings.quality; rich = q === 'low' ? 0.5 : 1; dust.pool.setLimit(q === 'low' ? 300 : 900); sparks.pool.setLimit(q === 'low' ? 260 : 700); marks.pool.setLimit(q === 'low' ? 80 : 220); bits.chips.pool.setLimit(q === 'low' ? 90 : 260); bits.cards.pool.setLimit(q === 'low' ? 70 : 200); air.setCount(q === 'low' ? 260 : q === 'ultra' ? 900 : 700); nature.amount = rich; torch.steps.value = q === 'low' ? 12 : 22; };
  quality(); bus.on('settings', quality); const less = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => (ctx.store.settings as { calm?: boolean }).calm ?? less.matches;   // the player's choice, else the system's

  let now = 1; const chest = FX.uChest.value, fl = FX.uFootL.value, fr = FX.uFootR.value, bones: Record<string, THREE.Object3D | null> = {};
  const bone = (name: string, out: THREE.Vector3, h: number) => { let b = bones[name]; if (b === undefined && ctx.services.robot?.model) b = bones[name] = ctx.services.robot.model.getObjectByName(name) ?? null; if (b) { b.updateWorldMatrix(true, false); out.setFromMatrixPosition(b.matrixWorld); if (out.distanceToSquared(p.renderPos) < 25) return; } out.copy(p.renderPos).setY(p.renderPos.y + h); };
  const V = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3();

  const FIRE = AMBER.clone(); let tintT = 0; const tint = (dt: number) => { if ((tintT -= dt) > 0) return; tintT = 0.5; const c = ctx.services.flameColor as THREE.Color | undefined; FIRE.copy(c ?? AMBER); FX.uTint.value.set(FIRE.r, FIRE.g, FIRE.b, c ? 0.9 : 0); };

  // ---- building blocks. k is always how hard, 0..1
  const crumbs = (s: Stuff, n: number, x: number, y: number, z: number, out: number, up: number, bx: number, bz: number, spread: number, life: number) => {
    let c = n * s.bits * T.bits.v * rich; for (c = Math.floor(c + rnd()); c > 0; c--) { const a = rnd() * 6.283, q = out * (0.35 + 0.8 * rnd()), sz = s.size * (0.45 + 1.1 * rnd() * rnd()), t = 0.75 + 0.5 * rnd(); bits.chips.add(now, x + Math.cos(a) * spread, y + 0.02, z + Math.sin(a) * spread, Math.cos(a) * q + bx, up * (0.4 + 0.8 * rnd()), Math.sin(a) * q + bz, sz, s.bit[0] * t, s.bit[1] * t, s.bit[2] * t, life * (0.7 + 0.6 * rnd()), y, 0, 0, 0, 0, 3); }
    if (s.card === undefined || !s.cardColor) return; let d = n * (s.cards ?? 0) * T.bits.v * rich; for (d = Math.floor(d + rnd()); d > 0; d--) { const a = rnd() * 6.283, q = out * (0.3 + 0.7 * rnd()), t = 0.7 + 0.6 * rnd(), leaf = s.card === 1; bits.cards.add(now, x + Math.cos(a) * spread, y + 0.03, z + Math.sin(a) * spread, Math.cos(a) * q + bx, up * (0.5 + 0.7 * rnd()), Math.sin(a) * q + bz, leaf ? rr(0.025, 0.05) : s.card === 6 ? rr(0.02, 0.045) : rr(0.012, 0.035), s.cardColor[0] * t, s.cardColor[1] * t, s.cardColor[2] * t, life * 1.3, y, leaf ? (rnd() * 4) | 0 : s.card, 0, leaf || s.card === 6 ? rr(0.05, 0.16) : 0, leaf ? rr(0.8, 1.4) : 1.8, 2); }
  };
  const puff = (s: Stuff, x: number, y: number, z: number, vx: number, vy: number, vz: number, s0: number, s1: number, life: number, al: number, drag: number, rise = 0.12, delay = 0) => { const t = 0.9 + 0.2 * rnd(); dust.puff(now, x, y, z, vx, vy, vz, s0, s1, life, s.dust[0] * t, s.dust[1] * t, s.dust[2] * t, clamp(al * s.dusty * T.dust.v, 0, 0.8), drag, rise, 1, 0.1 + 0.3 * rnd(), delay); };
  const free = new Float32Array(8), hitR = { point: new THREE.Vector3(), normal: new THREE.Vector3(), face: new THREE.Vector3(), distance: 0, surface: 'concrete', flags: 0, back: false };
  /** How far the floor is open in eight directions, so dust does not go through parapets. */
  const around = (x: number, y: number, z: number, far: number) => { const w = ctx.world as any; for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.2832; free[i] = w.ready && w.ray?.(hitR, x, y + 0.3, z, Math.cos(a), 0, Math.sin(a), far, 8 | 64) ? hitR.distance : far; } };
  const room = (dx: number, dz: number) => { const q = (Math.atan2(dz, dx) / 6.2832 + 1) * 8, i = Math.floor(q), f = q - i; return Math.min(free[i & 7] / Math.max(0.5, 1 - f * 0.3), free[(i + 1) & 7] / Math.max(0.5, 0.7 + f * 0.3)); };
  /** Dust thrown outwards along the floor. */
  const ring = (s: Stuff, k: number, x: number, y: number, z: number, n: THREE.Vector3, bx: number, bz: number) => {
    const count = Math.round((6 + 32 * Math.pow(k, 0.8)) * rich), v = 1.3 + 8 * k, a0 = rnd() * 6.283; A.crossVectors(n, Math.abs(n.y) > 0.9 ? V.set(1, 0, 0) : UP).normalize(); B.crossVectors(n, A); const flat = n.y > 0.7, drag = 3.6 - 1.1 * k; if (flat) around(x, y, z, 5);
    for (let i = 0; i < count; i++) {
      const a = a0 + ((i + 0.7 * rnd()) / count) * 6.283, c = Math.cos(a), q = Math.sin(a), dx = A.x * c + B.x * q, dy = A.y * c + B.y * q, dz = A.z * c + B.z * q, sz = (0.42 + 1.05 * k) * (0.7 + 0.6 * rnd()), sp = Math.min(v * (0.55 + 0.6 * rnd()), flat ? Math.max(0.1, (room(dx, dz) - 0.25 - sz * 0.6) * drag) : 99), lift = 0.10 + 0.34 * rnd() * k, r = 0.1 + 0.2 * k;
      puff(s, x + dx * r + n.x * 0.05, y + dy * r + n.y * 0.05, z + dz * r + n.z * 0.05, dx * sp + n.x * lift + bx, dy * sp + n.y * lift, dz * sp + n.z * lift + bz, 0.07 + 0.12 * k, sz, (0.50 + 0.70 * k) * (0.75 + 0.5 * rnd()), (0.09 + 0.34 * Math.pow(k, 0.6)) * (0.6 + 0.8 * rnd()) * T.landDust.v, drag, 0.08 + 0.10 * k);
    }
    if (flat && k > 0.1) { const r = 0.7 + 1.5 * k, h = 0.25 + 0.3 * k, L = FX_SUN; N2.set(0, 1, 0); marks.mark(now, CELL.shade, x + L.x * h + bx * 0.3, y, z + L.z * h + bz * 0.3, N2, 1, 0, 0, r, r, 0, clamp((0.12 + 0.5 * k) * Math.min(1, s.dusty) * T.landDust.v, 0, 0.7), 1, 1, 1, 0.5 + 1.1 * k, 0.09); }   // the cloud shades the floor, away from the sun
    if (k > 0.3) for (let i = 0, m = Math.round(7 * k * rich); i < m; i++) puff(s, x + rr(-0.4, 0.4), y + 0.1, z + rr(-0.4, 0.4), rr(-0.7, 0.7) + bx * 1.3, 0.5 + 1.1 * rnd() * k, rr(-0.7, 0.7) + bz * 1.3, 0.2, 0.9 + 0.8 * k, 0.9 + 0.7 * k, 0.05 + 0.04 * k, 2.2, 0.10);   // haze that stays a moment
  };
  const spray = (n: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, v: number, cone: number, life: number, light: number, heat = 0.95, w = 0.004) => { for (n = Math.floor(n * T.sparks.v * rich + rnd()); n > 0; n--) { const q = v * (0.35 + 0.9 * rnd()); sparks.spark(now, x, y, z, (dx + rr(-cone, cone)) * q, (dy + rr(-cone, cone)) * q, (dz + rr(-cone, cone)) * q, life * (0.4 + 0.9 * rnd()), w * (0.6 + 0.8 * rnd()), heat, light * (0.6 + 0.8 * rnd()), 1.6, -7, 0.03); } };
  const print = (s: Stuff, cell: number, x: number, y: number, z: number, n: THREE.Vector3, ux: number, uy: number, uz: number, hu: number, hv: number, pale: number, dark: number, life = 1) => { const k = T.marks.v; if ((pale + dark) * k < 0.02) return -1; return marks.mark(now, cell, x, y, z, n, ux, uy, uz, hu, hv, clamp(pale * k), clamp(dark * k), 1 + (s.pale - 1) * 1.04, s.pale, 1 + (s.pale - 1) * 0.90, T.markLife.v * life); };

  // ---- fire at the feet
  const jets: Jet[] = [0, 1].map(() => ({ t: 9, dur: 0, dir: new THREE.Vector3(), power: 0, hop: false, next: 0 })); let glow: ReturnType<typeof ctx.render.addGlow> | null = null, glowK = 0, jetI = 0, /** light of a charge, 0..1 */ hotK = 0;
  const jet = (dir: THREE.Vector3, power: number, dur: number, hop: boolean) => { const j = jets[jetI ^= 1]; j.t = 0; j.dur = dur; j.dir.copy(dir).normalize(); j.power = power; j.hop = hop; j.next = 0; glowK = Math.max(glowK, power);
    for (let f = 0; f < 2; f++) { A.copy(j.dir); A.x += rr(-0.09, 0.09); A.y += rr(-0.09, 0.09); A.z += rr(-0.09, 0.09); A.normalize(); const S = T.flameSize.v * power * rr(0.9, 1.1); torch.add(now, 2 + f, A.x * 0.07, A.y * 0.07 - 0.04, A.z * 0.07, A, dur * rr(0.9, 1.1), (hop ? 0.75 : 1.15) * S, (hop ? 0.17 : 0.19) * T.flameSize.v * (0.8 + 0.2 * power), 11 * T.flame.v); } };
  const fire = (dt: number) => {
    for (const j of jets) {
      if (j.t >= j.dur) continue; j.t += dt; const k = 1 - 0.6 * clamp(j.t / j.dur), S = T.flameSize.v * (0.55 + 0.45 * j.power);
      while (j.next < j.t && j.next < j.dur) {
        const back = Math.min(j.t - j.next, dt); j.next += 1 / 60;
        for (let f = 0; f < 2; f++) {
          const q = f ? fr : fl, d = j.dir, x = q.x - p.vel.x * back + d.x * 0.1, y = q.y - p.vel.y * back + d.y * 0.1 - 0.03, z = q.z - p.vel.z * back + d.z * 0.1, w = 0.16, ex = d.x + rr(-w, w), ey = d.y + rr(-w, w), ez = d.z + rr(-w, w);
          if (rnd() < 0.45) hot.heat(now, x, y, z, p.vel.x * 0.3 + ex * 3, p.vel.y * 0.3 + ey * 3, p.vel.z * 0.3 + ez * 3, 0.14, 0.55 * S, rr(0.35, 0.7), 1.5 * k * T.shimmer.v);
          if (rnd() < 0.5 * T.sparks.v * rich) sparks.spark(now, x, y, z, p.vel.x * 0.35 + (ex + rr(-0.35, 0.35)) * 6, p.vel.y * 0.35 + (ey + rr(-0.35, 0.35)) * 6, p.vel.z * 0.35 + (ez + rr(-0.35, 0.35)) * 6, 0.25 + 0.55 * rnd(), 0.0035 + 0.003 * rnd(), 1, 4 + 5 * rnd(), 2.2, -2.5, 0.06);
        }
      }
    }
    glow ??= ctx.render.addGlow(p.renderPos, FIRE, 0, 7); glowK = Math.max(glowK * Math.exp(-dt * 9), 0.26 * hotK); if (glowK > 0.01) { glow.pos.set((fl.x + fr.x) / 2, (fl.y + fr.y) / 2, (fl.z + fr.z) / 2); glow.intensity = T.flameLight.v * glowK * (0.85 + 0.3 * rnd()); } else glow.intensity = 0;
  };

  // ---- events
  bus.on('footstep', (e) => {
    const s = stuffAt(e.surface, e.pos.x, e.pos.y, e.pos.z), k = ss(4.5, 15, e.speed), { x, y, z } = e.pos, n = e.normal, yaw = p.renderYaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw), D = T.stepDust.v;
    if (e.wall) {
      const vx = p.vel.x, vy = p.vel.y, vz = p.vel.z; for (let i = 0; i < 2 + (rich === 1 ? 2 : 0); i++) puff(s, x + n.x * 0.05, y + n.y * 0.05, z + n.z * 0.05, n.x * rr(0.4, 1.8) + vx * 0.10 + rr(-0.4, 0.4), rr(-0.2, 0.7) + vy * 0.1, n.z * rr(0.4, 1.8) + vz * 0.10 + rr(-0.4, 0.4), 0.05, rr(0.32, 0.62), rr(0.6, 1.1), 0.30 * D, 3.2, -0.15);
      crumbs(s, 2.2, x + n.x * 0.05, y, z + n.z * 0.05, 0.8, 0.8, n.x * 1.4 + vx * 0.12, n.z * 1.4 + vz * 0.12, 0.05, 2.6); N.copy(n); const l = Math.hypot(vx, vy, vz) || 1; print(s, CELL.scuff, x, y, z, N, vx / l, vy / l, vz / l, rr(0.16, 0.30), rr(0.07, 0.11), 0.35, 0.75, 1.6); return;
    }
    if (k > 0.02) { const m = Math.floor((0.6 + 2.6 * k) * rich + rnd()); for (let i = 0; i < m; i++) puff(s, x + rr(-0.06, 0.06), y + 0.04, z + rr(-0.06, 0.06), -fx * rr(0.2, 1.6) + rr(-0.5, 0.5) + p.vel.x * 0.10, rr(0.15, 0.75), -fz * rr(0.2, 1.6) + rr(-0.5, 0.5) + p.vel.z * 0.10, 0.05, rr(0.26, 0.5) * (0.8 + 0.5 * k), rr(0.45, 0.85) * (0.8 + 0.5 * k), (0.10 + 0.27 * k) * D, 3.4); crumbs(s, 1.6 * k, x, y, z, 0.7, 1.2 + 1.4 * k, -fx * 1.6 * k + p.vel.x * 0.2, -fz * 1.6 * k + p.vel.z * 0.2, 0.05, 2.4); }
    if (n.y > 0.8 && s.prints > 0.3) { N.copy(n); print(s, CELL.shoe, x, y, z, N, -fz, 0, fx, 0.165, 0.165, 0.30 * s.prints, (0.22 + 0.22 * k) * s.prints); }
  });
  bus.on('handplant', (e) => { const s = stuffAt(e.surface, e.pos.x, e.pos.y, e.pos.z); for (let i = 0; i < 2; i++) puff(s, e.pos.x, e.pos.y + 0.03, e.pos.z, rr(-0.5, 0.5) + p.vel.x * 0.08, rr(0.05, 0.4), rr(-0.5, 0.5) + p.vel.z * 0.08, 0.04, rr(0.2, 0.34), rr(0.4, 0.8), 0.13, 3.2); crumbs(s, 0.9, e.pos.x, e.pos.y, e.pos.z, 0.5, 0.7, p.vel.x * 0.1, p.vel.z * 0.1, 0.04, 2); });
  const land = (impact: number, surface: Surface, pos: THREE.Vector3, n: THREE.Vector3, roll: boolean) => {
    const s = stuffAt(surface, pos.x, pos.y, pos.z), k = clamp(Math.pow(clamp((impact - 3.5) / 24.5), 1.35)) * (roll ? 0.75 : 1); if (k < 0.004) return; if (k > 0.08) birds.scare(pos, 0.25 + k); if (surface === 'foliage' || k > 0.4) nature.shake(now, pos, k); const bx = p.vel.x * 0.16, bz = p.vel.z * 0.16; N.copy(n); ring(s, k, pos.x, pos.y, pos.z, N, bx, bz);
    crumbs(s, 2 + 24 * k, pos.x, pos.y, pos.z, 0.8 + 3.6 * k, 1.2 + 3.6 * k, bx * 1.3, bz * 1.3, 0.12 + 0.2 * k, 3.2);
    if (k > 0.22 && n.y > 0.7) { const a = rnd() * 6.283, r = 0.45 + 1.25 * k; N.copy(n); print(s, CELL.burst, pos.x, pos.y, pos.z, N, Math.cos(a), 0, Math.sin(a), r, r, 0.55 * k * Math.min(1, s.dusty), 0.30 * k, 0.8); }
    if (k > 0.55 && !roll) { if (!(p.charge > 0)) stop = Math.max(stop, T.hitStop.v * ss(0.55, 0.95, k)); }
  };
  bus.on('land', (e) => { land(e.impact, e.surface, e.pos, e.normal, e.roll); if (e.normal.y > 0.7 && e.impact > 6) brake = Math.max(brake, ss(10, 23, e.speed) * (e.roll ? 0.6 : 1)); });   // feet scrape when they touch down fast
  bus.on('bonk', (e) => { const s = stuffAt(e.surface, e.pos.x, e.pos.y, e.pos.z), k = clamp((e.impact - 6) / 14); N.copy(e.normal); A.copy(e.pos); A.y += 1; for (let i = 0; i < 6 + 6 * k; i++) puff(s, A.x + N.x * 0.1, A.y + rr(-0.4, 0.4), A.z + N.z * 0.1, N.x * rr(0.5, 2) + rr(-1, 1), rr(-0.4, 0.8), N.z * rr(0.5, 2) + rr(-1, 1), 0.08, rr(0.5, 0.9), rr(0.7, 1.3), 0.2, 3, -0.1); crumbs(s, 7 * k + 3, A.x + N.x * 0.1, A.y, A.z + N.z * 0.1, 1.2, 1, N.x * 1.6, N.z * 1.6, 0.2, 2.6); });
  let trail = 0;
  bus.on('jump', (e) => {
    const s = stuffAt(e.surface, e.pos.x, e.pos.y, e.pos.z), P = e.pos;
    if (e.kind === 'air') { jet(V.set(-p.vel.x * 0.03, -1, -p.vel.z * 0.03), 0.9, 0.13, true); return; }
    if (e.kind === 'leap') {
      birds.scare(P, 0.5 + 0.8 * e.power);      const k = 0.35 + 0.65 * e.power; A.set(-p.vel.x, -Math.max(4, p.vel.y), -p.vel.z).normalize(); jet(A, 0.8 + 0.5 * e.power, 0.10 + 0.10 * e.power, false); trail = 0.35 + 0.35 * e.power;
      if (p.wallSide === 0 || p.grounded) { N.set(0, 1, 0); ring(s, 0.25 + 0.6 * k, P.x, P.y, P.z, N, 0, 0); crumbs(s, 6 + 22 * k, P.x, P.y, P.z, 1.5 + 3 * k, 2 + 4 * k, 0, 0, 0.25, 3.4); N.set(0, 1, 0); const a = rnd() * 6.283, r = 0.7 + 1.2 * k; print(s, CELL.burst, P.x, P.y, P.z, N, Math.cos(a), 0, Math.sin(a), r, r, 0.65 * k * Math.min(1, s.dusty), 0.5 * k, 1); }
      for (let i = 0, n = 26 * k; i < n; i++) { const a = rnd() * 6.283; spray(1, P.x, P.y + 0.06, P.z, Math.cos(a), 0.22 + 0.5 * rnd(), Math.sin(a), 3 + 6 * k, 0.12, 0.5, 6); }
      return;
    }
    if (e.kind === 'wall') { N.copy(p.wallNormal); if (N.lengthSq() < 0.5) return; for (let i = 0; i < 7; i++) puff(s, P.x - N.x * 0.25, P.y + rr(0, 0.5), P.z - N.z * 0.25, N.x * rr(0.2, 1.4) + rr(-1, 1), rr(-0.9, 0.3), N.z * rr(0.2, 1.4) + rr(-1, 1), 0.06, rr(0.4, 0.8), rr(0.6, 1.2), 0.2, 3, -0.1); crumbs(s, 5, P.x - N.x * 0.25, P.y + 0.2, P.z - N.z * 0.25, 1, 0.8, N.x, N.z, 0.1, 2.8); return; }
    if (e.kind === 'tap') { const k = 0.05 + 0.12 * ss(5, 15, p.speed); N.set(0, 1, 0); ring(s, k, P.x, P.y, P.z, N, -p.vel.x * 0.05, -p.vel.z * 0.05); crumbs(s, 2, P.x, P.y, P.z, 0.9, 1.5, 0, 0, 0.1, 2.4); }
  });
  bus.on('dash', (e) => { A.copy(e.dir).negate(); A.y -= 0.12; jet(A, 1, 0.16, false); if (p.grounded) { N.set(0, 1, 0); ring(stuffAt(p.surface, p.pos.x, p.pos.y, p.pos.z), 0.22, p.pos.x, p.pos.y, p.pos.z, N, A.x * 1.5, A.z * 1.5); } });
  bus.on('chargeFull', () => {
    spray(9, chest.x, chest.y, chest.z, 0, 0.35, 0, 1.6, 0.8, 0.45, 5, 1); glowK = Math.max(glowK, 1.5);
    for (const f of [0, 1]) { const q = f ? fr : fl; for (let i = 0; i < 3; i++) { const a = rnd() * 6.283; torch.add(now, 2 + f, 0, -0.04, 0, A.set(Math.cos(a), 0.30, Math.sin(a)).normalize(), 0.14, rr(0.6, 0.85), 0.15, 26 * T.flame.v); } for (let i = 0; i < 7; i++) { const a = rnd() * 6.283; spray(1, q.x, q.y, q.z, Math.cos(a), 0.35 + 0.4 * rnd(), Math.sin(a), 3.4, 0.1, 0.4, 6, 1); } for (let i = 0; i < 2; i++) hot.heat(now, q.x, q.y + 0.1, q.z, p.vel.x, 0.6, p.vel.z, 0.2, 0.9, 0.5, 1.6 * T.shimmer.v); }
  });
  bus.on('collect', (e) => { for (let i = 0; i < 16 * rich; i++) { const a = rnd() * 6.283, u = rr(-0.5, 1), q = rr(0.4, 1.6); sparks.spark(now, e.pos.x, e.pos.y, e.pos.z, Math.cos(a) * q, u * q, Math.sin(a) * q, rr(0.4, 1.1), 0.004, 1.1, 3, 2.5, 0.5, 0.08); } });
  bus.on('beaconFire', (e) => { const n = (e.great ? 110 : 34) * rich, v = e.great ? 1.6 : 1, P = e.pos; for (let i = 0; i < n; i++) { const a = rnd() * 6.283, q = rnd() * 0.9 * v; sparks.spark(now, P.x + rr(-0.05, 0.05), P.y + rr(-0.05, 0.1), P.z + rr(-0.05, 0.05), Math.cos(a) * q, rr(1.2, 4.6) * v, Math.sin(a) * q, rr(0.7, 2.4) * v, rr(0.004, 0.007), 1, rr(3, 8), 1.3, 0.9, rr(0.05, 0.25), rnd() * rnd() * 1.4); } if (e.great && ctx.game.mode as string === 'finish') finale.start(P, now, T.flame.v); else { torch.add(now, 0, P.x, P.y - 0.08, P.z, UP, 0.30, 1.15 * v, 0.27 * v, 8 * T.flame.v); torch.add(now + 0.09, 0, P.x + 0.03, P.y - 0.05, P.z, UP, 0.42, 0.85 * v, 0.22 * v, 6 * T.flame.v); } for (let i = 0; i < 9; i++) hot.heat(now + i * 0.06, P.x + rr(-0.1, 0.1), P.y + 0.1, P.z + rr(-0.1, 0.1), 0, rr(0.8, 1.8) * v, 0, 0.2 * v, rr(0.5, 0.9) * v, rr(0.7, 1.4), 1.3 * T.shimmer.v); birds.scare(P, e.great ? 2.2 : 1.3); pulse = 1; pulseBig = e.great; pulseAt.copy(P); });
  bus.on('respawn', (e) => { if (e.reason === 'restart') finale.stop(); if (finale.on) finale.cut(); else birds.back(p.pos); for (const j of jets) j.t = 9; glowK = 0; trail = 0; last.copy(p.pos); camLast.set(1e6, 0, 0); });

  // ---- a soft wave of warm light when a lamp catches fire
  let pulse = 0, pulseBig = false, wave: (ReturnType<typeof ctx.render.addGlow> & { radius?: number }) | null = null; const pulseAt = new THREE.Vector3();
  const waveOf = (dt: number) => { if (pulse <= 0) { if (wave) { wave.remove(); wave = null; } return; } wave ??= ctx.render.addGlow(pulseAt, FIRE, 0, 10); pulse = Math.max(0, pulse - dt / (pulseBig ? 2.2 : 1.3)); const u = 1 - pulse; wave.pos.copy(pulseAt); wave.pos.y += (pulseBig ? 3.2 : 1.7) + 1.8 * u; wave.radius = lerp(8, pulseBig ? 34 : 22, 1 - (1 - u) * (1 - u)); wave.intensity = (pulseBig ? 36 : 20) * Math.min(1, (u * (pulseBig ? 2.2 : 1.3)) / 0.08) * pulse * pulse; };   // full after 80 ms, together with the lamp's own light

  const finale = new Finale(ctx, sparks, torch, hot, birds), lane = new Lane(ctx, hot, nature); root.add(finale.mesh, lane.root);

  // ---- things that go on while something lasts
  const last = new THREE.Vector3(), camLast = new THREE.Vector3(1e6, 0, 0), camVel = FX.uCamVel.value; let slid = 0, rolled = 0, warm = 0, pilot = 0, emb = 0, suck = 0, flew = 0, skid = -1, skidLen = 0, was = 0, brake = 0, braked = 0, stop = 0, stopping = false, cam3 = 0; const skidFrom = new THREE.Vector3();
  const along = (dt: number) => {
    const P = p.renderPos, d = Math.min(3, P.distanceTo(last)), s = stuffAt(p.surface, p.pos.x, p.pos.y, p.pos.z), vx = p.vel.x, vz = p.vel.z, sp = p.speed || 1, dx = vx / sp, dz = vz / sp;
    // feet that brake hard after a fast landing drag dust along
    if (dt > 1e-4) { const a = p.grounded && p.state !== 'slide' && p.speed > 3 && d < 1.5 ? clamp(((was - p.speed) / dt - 14) / 36) : 0; brake += (a - brake) * Math.min(1, dt * (a > brake ? 40 : 4.5)); was = p.speed; }
    if (brake > 0.05 && p.grounded) { braked += d; while (braked > 0.2) { braked -= 0.2; const o = rnd() * d, side = rr(-0.2, 0.2), k = brake * ss(3, 16, p.speed); puff(s, P.x - dx * o - dz * side, P.y + 0.05, P.z - dz * o + dx * side, vx * rr(0.45, 0.85) + rr(-1.1, 1.1), rr(0.4, 1.6), vz * rr(0.45, 0.85) + rr(-1.1, 1.1), 0.12 + 0.24 * k * rnd(), rr(0.55, 1.1) * (0.7 + 0.6 * k), rr(0.7, 1.4), 0.08 + 0.5 * k, 2.6, 0.1); if (rnd() < 0.5) crumbs(s, 1.5 * k, P.x, P.y, P.z, 0.9, 1.6, vx * 0.35, vz * 0.35, 0.2, 2.4); } } else braked = 0;
    if (p.state === 'slide' && p.grounded) {
      const k = ss(3, 15, p.speed); slid += d; while (slid > 0.16) { slid -= 0.16; const o = rnd() * d, side = rr(-0.18, 0.18); puff(s, P.x - dx * o - dz * side, P.y + 0.05, P.z - dz * o + dx * side, vx * 0.28 + rr(-0.6, 0.6), rr(0.1, 0.9) * (0.4 + k), vz * 0.28 + rr(-0.6, 0.6), 0.08, rr(0.34, 0.66) * (0.7 + 0.6 * k), rr(0.40, 0.80), (0.12 + 0.19 * k), 2.8); if (rnd() < 0.55) crumbs(s, 1.2 * k, P.x, P.y, P.z, 0.9, 1.6, vx * 0.35, vz * 0.35, 0.2, 2.4); if (rnd() < s.sparks * k) spray(1.5, P.x + dx * 0.3, P.y + 0.04, P.z + dz * 0.3, -dx * 0.2 + dz * rr(-0.6, 0.6), 0.25, -dz * 0.2 - dx * rr(-0.6, 0.6), 2 + 3 * k, 0.3, 0.35, 5); }
      // one growing mark, then the next
      if (skid < 0 || skidLen > 1.1) { skidFrom.copy(P); skidLen = 0; N.copy(p.groundNormal); skid = print(s, CELL.skid, P.x, P.y, P.z, N, dx, 0, dz, 0.08, 0.17, 0.42 * Math.min(1, s.dusty) + 0.1, 0.34 + 0.2 * k); }
      if (skid >= 0) { skidLen = skidFrom.distanceTo(P); const q = marks.pool, o = skid * q.stride; q.data[o] = (skidFrom.x + P.x) / 2; q.data[o + 1] = (skidFrom.y + P.y) / 2; q.data[o + 2] = (skidFrom.z + P.z) / 2; q.data[o + 8] = dx; q.data[o + 10] = dz; q.data[o + 12] = skidLen / 2 + 0.14; q.touch(skid); }
    } else { skid = -1; slid = 0; }
    if (p.state === 'roll' && p.grounded) { rolled += d; while (rolled > 0.35) { rolled -= 0.35; puff(s, P.x + rr(-0.2, 0.2), P.y + 0.06, P.z + rr(-0.2, 0.2), vx * 0.2 + rr(-0.7, 0.7), rr(0.1, 0.7), vz * 0.2 + rr(-0.7, 0.7), 0.1, rr(0.45, 0.8), rr(0.6, 1.1), 0.24, 3); } }
    if (p.state === 'wallslide') { slid += d; while (slid > 0.2) { slid -= 0.2; N.copy(p.wallNormal); puff(s, P.x - N.x * 0.3, P.y + rr(0, 1.3), P.z - N.z * 0.3, N.x * rr(0.2, 0.9) + rr(-0.4, 0.4), p.vel.y * 0.25, N.z * rr(0.2, 0.9) + rr(-0.4, 0.4), 0.05, rr(0.3, 0.55), rr(0.6, 1), 0.16, 3, -0.1); if (rnd() < 0.5) crumbs(s, 1, P.x - N.x * 0.28, P.y + 1, P.z - N.z * 0.28, 0.4, 0.2, N.x * 0.7, N.z * 0.7, 0.1, 2.5); if (rnd() < 0.35 * s.sparks) spray(1, P.x - N.x * 0.3, P.y + 0.1, P.z - N.z * 0.3, N.x * 0.4, 0.3, N.z * 0.4, 2.5, 0.35, 0.3, 4); } }
    // charging: embers come from the air to the chest and legs, dust creeps inwards
    if (p.charge > 0.02) {
      const c = p.charge; warm += dt * 20; while (warm > 1) { warm--; const g = rnd() < 0.5 ? chest : rnd() < 0.5 ? fl : fr; hot.heat(now, g.x + rr(-0.15, 0.15), g.y + rr(-0.05, 0.2), g.z + rr(-0.15, 0.15), vx, p.vel.y + 0.4, vz, 0.18, rr(0.35, 0.6), rr(0.4, 0.7), (0.25 + 1.1 * c * c) * T.shimmer.v); } emb += dt * (16 + 95 * c * c) * T.embers.v * rich; while (emb > 1) { emb--; const g = rnd() < 0.5 ? 1 : rnd() < 0.5 ? 2 : 3, a = rnd() * 6.283, r = rr(0.45, 1.25), h = g === 1 ? rr(-0.8, 0.7) : rr(-0.02, 0.6); sparks.spark(now, Math.cos(a) * r, h, Math.sin(a) * r, 0, 0, 0, rr(0.38, 0.75), rr(0.0028, 0.0055), rr(0.75, 1.05), rr(2, 5) * (0.5 + 0.7 * c), 1, 0, rr(0.4, 1.4) * (rnd() < 0.8 ? 1 : -1), 0, g); }
      if (p.grounded && c > 0.35) { suck += dt * 22 * c * rich; while (suck > 1) { suck--; const a = rnd() * 6.283, r = rr(0.9, 1.5); puff(s, P.x + Math.cos(a) * r, P.y + 0.04, P.z + Math.sin(a) * r, -Math.cos(a) * 2.4 * c + vx, 0.05, -Math.sin(a) * 2.4 * c + vz, 0.12, 0.34, 0.6, 0.07 * c, 2, 0.5); } }
      // small steady flames at both soles: they come at half strength and grow. On the ground they lick back over the heels, in the air they point down
      if (c > 0.45 && (pilot -= dt) < 0) { pilot = 0.085; const k = ss(0.45, 1, c), g = p.grounded, v = Math.min(1, p.speed / 9), yaw = p.renderYaw, bx = Math.sin(yaw), bz = Math.cos(yaw); for (let f = 0; f < 2; f++) { const o = f ? 1 : -1; A.set(bx * (0.25 + 0.75 * v) + bz * o * 0.35 * (1 - v) + rr(-0.12, 0.12), g ? 0.42 - 0.25 * v : -1, bz * (0.25 + 0.75 * v) - bx * o * 0.35 * (1 - v) + rr(-0.12, 0.12)).normalize(); torch.add(now, 2 + f, A.x * 0.05, g ? -0.04 : -0.06, A.z * 0.05, A, 0.12, lerp(0.26, 0.46, k) * rr(0.9, 1.15), lerp(0.085, 0.130, k), lerp(26, 48, k) * T.flame.v); } }
      hotK = c * c;
    } else { emb = suck = 0; hotK = 0; }
    // a leap leaves a short thread of warm sparks
    if (trail > 0 && !p.grounded) { trail -= dt; flew += d; while (flew > 0.42) { flew -= 0.42; if (rnd() < 0.7) hot.heat(now, P.x, P.y + 0.5, P.z, vx * 0.1, p.vel.y * 0.1, vz * 0.1, 0.25, rr(0.5, 0.8), rr(0.4, 0.8), clamp(trail * 2.4) * T.shimmer.v); const f = rnd() < 0.5 ? fl : fr, o = rnd(), q = clamp(trail * 3); sparks.spark(now, lerp(f.x, f.x - vx * dt, o), lerp(f.y, f.y - p.vel.y * dt, o), lerp(f.z, f.z - vz * dt, o), vx * 0.12 + rr(-0.5, 0.5), p.vel.y * 0.12 + rr(-0.5, 0.5), vz * 0.12 + rr(-0.5, 0.5), rr(0.3, 0.8), rr(0.003, 0.0055), 0.95, 5 * q, 2.2, -1.2, 0.1); } } else trail = 0;
    last.copy(P);
  };
  const viewSpeed = (dt: number) => {
    const c = camera.position; if (dt > 0) { V.subVectors(c, camLast).multiplyScalar(1 / dt); if (V.lengthSq() > 3600) V.set(0, 0, 0); camVel.lerp(V, 1 - Math.exp(-14 * dt)); } camLast.copy(c); cam3 = camVel.length();
    const play = ctx.game.mode === 'play' || ctx.game.mode === 'freeroam', k = play && !calm() ? ss(T.lineFrom.v, T.lineFull.v, cam3) : 0, post = ctx.render.post; post.speed = k; post.blur = ctx.store.settings.motionBlur && !calm() ? T.speedBlur.v * k : 0;
    air.update(dt, camVel, cam3, T.pollen.v, clamp(0.12 + 0.88 * ss(6, 20, cam3)), k * T.lines.v);
  };
  // ---- the hardest landings hold the world for a blink. Never while something else plays with time
  const hold = (real: number) => { if (stop > 0 && !stopping && ctx.time.scale === 1 && !calm()) { stopping = true; ctx.time.scale = 0.25; } if (stopping) { stop -= real; if (stop <= 0) { stopping = false; stop = 0; if (ctx.time.scale === 0.25) ctx.time.scale = 1; } } else stop = 0; };

  // ---- the frame before, for soft edges. Taken when the picture is really drawn
  const vp = new THREE.Matrix4(); let fresh = 0;
  const remember = () => {
    const post = ctx.services.renderKit?.post, depth = post?.main?.depthTexture ?? null, e = camera.projectionMatrix.elements; if (FX.uDepth.value !== depth) { FX.uDepth.value = depth; fresh = 0; }
    FX.uPrevVP.value.copy(vp); FX.uPrevInv.value.copy(vp).invert(); FX.uPrevCam.value.set(camera.near, camera.far, post ? lastU.x : 1, post ? lastU.y : 1); FX.uPx.value.set((post?.w ?? innerWidth) * (post?.scale ?? 1), (post?.h ?? innerHeight) * (post?.scale ?? 1), e[0], e[5]);
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (post) lastU.set(Math.max(2, Math.round(post.w * post.scale)) / post.w, Math.max(2, Math.round(post.h * post.scale)) / post.h); if (fresh++ < 1) FX.uPrevVP.value.copy(vp).multiplyScalar(0);
  };
  const lastU = new THREE.Vector2(1, 1);
  marks.pool.mesh.onBeforeRender = () => {}; const hook = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false })); hook.frustumCulled = false; hook.renderOrder = -1e4; hook.name = 'fx_hook'; hook.onBeforeRender = (_r, _s, c) => { if (c === camera) remember(); }; root.add(hook);

  // ---- animals and cloth need the finished city
  const later = async () => { try {
    ctx.services.assets?.json?.('fx/roofs.json').then((r: any) => { if (Array.isArray(r)) setRoofs(r); }).catch(() => {});
    await ctx.services.worldReady; await (ctx.services.worldLoaded ?? 0); if (!without.has('washing')) washing.build(root, await washing.lines()); const path = ((ctx.game as any).beacons ?? []).map((b: any) => (b.pos ?? b).toArray?.() ?? b.pos).filter(Boolean) as number[][];
    if (path.length < 2) for (let i = 0; i < 6; i++) path.push([p.pos.x - 60 + i * 24, p.pos.y, p.pos.z]); if (!without.has('birds')) await birds.build(root, path, ctx.store.settings.quality === 'low', await nature.seats(), nature.pits); await ctx.services.precompile?.(root);
  } catch (e) { ctx.warn('fx life', e); } };
  const parts: Record<string, THREE.Object3D> = { dust: dust.pool.mesh, sparks: sparks.pool.mesh, jet: torch.pool.mesh, marks: marks.pool.mesh, chips: bits.chips.pool.mesh, cards: bits.cards.pool.mesh, motes: air.motes, lines: air.lines, gnats: nature.gnats, flies: nature.flies, lane: lane.root, finale: finale.mesh }; for (const k of without) parts[k]?.removeFromParent();
  const stats = { ms: 0 };
  ctx.services.fx = { root, finale, lane, hot, torch, birds, nature, washing, dust, sparks, marks, bits, air, stats, tuning: T, get now() { return now; }, land, jet, /** wind of Glim rushing by, for cloth and plants */ gust: { pos: p.renderPos, vel: p.vel, get strength() { return clamp(p.vel.length() / 20); } } };
  return {
    name: 'fx',
    async init() { root.updateMatrixWorld(true); try { await ctx.services.precompile?.(root); await hot.warm(ctx.renderer, camera); } catch (e) { ctx.warn('fx shaders', e); } void later(); },
    update(dt) {
      const t0 = performance.now(), g = ctx.time.gameDt; now += g; FX.uNow.value = now; tint(dt); hold(dt); bone('flame', chest, 1.15); bone('foot_L', fl, 0.1); bone('foot_R', fr, 0.1);
      if (g > 0) { along(g); fire(g); waveOf(g); nature.update(g, now, T.pollen.v); washing.update(g, now); birds.update(g, now); finale.update(g, now, rich); lane.update(g, now, rich); } viewSpeed(g > 0 ? g : 0); dust.pool.flush(now); sparks.pool.flush(now); torch.pool.flush(now); marks.pool.flush(now); bits.update(now, 24); hot.pool.flush(now);
      const post = ctx.render.post as any; if (post && 'distort' in post) post.distort = hot.on && !without.has('hot') ? hot.draw(ctx.renderer, camera, post.w * (post.scale ?? 1), post.h * (post.scale ?? 1)) : null;   // the camera is final here: it runs before us
      stats.ms = stats.ms * 0.95 + (performance.now() - t0) * 0.05;
    },
  };
};
export default create;
