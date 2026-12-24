// Walk, run and sprint as functions of distance travelled. Owner: animation.
// One stride (two steps) = `S` metres. Each foot is on the ground for `Lc` metres of it, so a foot on the ground never slides.
import { BALL, HEEL } from './skeleton';
import { curve, DEG, lerp, ss, table } from './math';
import { T } from './tuning';

const V = [0, 1.5, 3.5, 6, 9, 12, 15, 20];
const G = {
  S: [0.9, 1.45, 2.35, 3.35, 4.3, 5.15, 5.9, 7.2],
  Lc: [0.5, 0.74, 0.78, 0.82, 0.86, 0.88, 0.9, 0.92],
  raise: [22, 40, 48, 56, 62, 66, 68, 70],
  strike: [6, 17, 8, 1, -5, -9, -11, -12],
  drop: [0.02, 0.028, 0.055, 0.08, 0.105, 0.125, 0.14, 0.15],
  bob: [0.008, 0.02, 0.055, 0.07, 0.078, 0.084, 0.088, 0.09],
  lean: [0, 2, 7, 12, 18, 24, 28, 31],
  kick: [0.1, 0.15, 0.5, 0.78, 0.95, 1.05, 1.1, 1.14],
  track: [0.105, 0.09, 0.075, 0.06, 0.05, 0.045, 0.04, 0.04],
  arm: [6, 20, 34, 46, 54, 60, 64, 66],
  elbow: [16, 22, 62, 84, 94, 100, 104, 106],
  twist: [2, 6, 8, 10, 12, 13, 14, 14],
};
export interface Gait { v: number; S: number; Lc: number; d: number; front: number; raise: number; strike: number; drop: number; bob: number; lean: number; kick: number; track: number; arm: number; elbow: number; twist: number; run: number; /** 1 = the foot is down for a moment only (sprint, slopes): he stays on the ball and the heel rises all the way through */ quick: number }
export const newGait = (): Gait => ({ v: 0, S: 1, Lc: 0.5, d: 0.5, front: 0.25, raise: 0, strike: 0, drop: 0, bob: 0, lean: 0, kick: 0, track: 0.1, arm: 0, elbow: 0, twist: 0, run: 0, quick: 0 });
export function gaitAt(g: Gait, v: number): Gait {
  g.v = v;
  g.S = table(V, G.S, v) * T.stride; g.Lc = table(V, G.Lc, v); g.d = Math.min(g.Lc / g.S, 0.62); g.Lc = g.d * g.S;
  g.front = g.Lc * lerp(0.5, 0.45, ss(2, 9, v));
  g.raise = table(V, G.raise, v) * DEG; g.strike = table(V, G.strike, v) * DEG;
  g.drop = table(V, G.drop, v); g.bob = table(V, G.bob, v) * T.bob; g.lean = table(V, G.lean, v) * DEG * T.lean;
  g.kick = table(V, G.kick, v); g.track = table(V, G.track, v); g.arm = table(V, G.arm, v) * DEG * T.armSwing;
  g.elbow = table(V, G.elbow, v) * DEG; g.twist = table(V, G.twist, v) * DEG * T.hipTwist;
  g.run = ss(1.8, 4.5, v); brief(g);
  return g;
}

/** To be called again when the contact was shortened. */
export function brief(g: Gait) { g.quick = g.run * ss(0.1, 0.055, g.Lc / Math.max(g.v, 0.1)); }

/** Ankle position (forward, up) for a foot whose flat position is `base` (forward) with a pitch about ball or heel. */
export function pivot(base: number, pitch: number, out: { f: number; y: number }) {
  const p = pitch < 0 ? BALL : HEEL, c = Math.cos(pitch), s = Math.sin(pitch), pf = -p.z, py = p.y;
  // foot-space point (forward pf, up py) after pitching: forward' = pf*c - py*s, up' = pf*s + py*c
  out.f = base + pf - (pf * c - py * s); out.y = -(pf * s + py * c);
  return out;
}

const a0 = { f: 0, y: 0 }, a1 = { f: 0, y: 0 };
const U = [0, 0.2, 0.44, 0.68, 0.86, 1];
const f6 = [0, 0, 0, 0, 0, 0], y6 = [0, 0, 0, 0, 0, 0], p6 = [0, 0, 0, 0, 0, 0];
export interface FootTarget { stance: boolean; /** forward position of the flat foot */ base: number; /** foot pitch, + = toes up */ pitch: number; /** ankle in the air */ f: number; y: number; q: number }
export const newFoot = (): FootTarget => ({ stance: true, base: 0, pitch: 0, f: 0, y: 0, q: 0 });

const stancePitch = (g: Gait, q: number) => g.strike * (1 - ss(0, 0.28, q) * (1 - g.quick)) - g.raise * lerp(ss(0.38, 1.02, q) ** 1.25, ss(-0.12, 1.12, q) * (1 - 0.16 * g.quick), g.quick);
/** Foot of one leg at phase 0..1 (0 = touches down). */
export function footAt(g: Gait, ph: number, o: FootTarget): FootTarget {
  if (ph < g.d) {
    const q = ph / g.d; o.stance = true; o.q = q; o.base = g.front - q * g.Lc; o.pitch = stancePitch(g, q);
    pivot(o.base, o.pitch, a0); o.f = a0.f; o.y = a0.y; return o;
  }
  const u = (ph - g.d) / (1 - g.d), r = g.run, k = g.kick;
  o.stance = false; o.q = u;
  const pe = stancePitch(g, 1), ps = g.strike;
  pivot(g.front - g.Lc, pe, a0); pivot(g.front, ps, a1);
  f6[0] = a0.f; f6[1] = lerp(-0.3, a0.f - 0.05, r); f6[2] = lerp(-0.01, -0.14, r); f6[3] = lerp(0.24, 0.31, r) + 0.06 * (k - 0.8) * r; f6[4] = lerp(0.37, a1.f + 0.17, r); f6[5] = a1.f;
  y6[0] = a0.y; y6[1] = lerp(0.17, 0.17 + 0.26 * k, r); y6[2] = lerp(0.15, 0.16 + 0.33 * k, r); y6[3] = lerp(0.125, 0.13 + 0.28 * k, r); y6[4] = lerp(0.12, 0.13 + 0.09 * k, r); y6[5] = a1.y;
  p6[0] = pe; p6[1] = lerp(-46, -60 - 38 * k, r) * DEG; p6[2] = lerp(-14, -30 - 42 * k, r) * DEG; p6[3] = lerp(6, -8 - 12 * k, r) * DEG; p6[4] = lerp(19, 7, r) * DEG; p6[5] = ps;
  const travel = g.S * (1 - g.d);
  o.f = curve(U, f6, u, -Math.min(travel, 1.5), -Math.min(travel, 2.0)); o.y = curve(U, y6, u, 1.1 * r + 0.3, -0.45 - 0.5 * r); o.pitch = curve(U, p6, u);
  o.base = g.front;
  return o;
}

/** Height of the hips over one step cycle, s = 0..1 from touchdown to the next touchdown. Lowest in mid-stance, highest in flight. */
export function bobAt(g: Gait, phL: number): number {
  const s = (phL * 2) % 1, sc = Math.min(0.95, g.d * 2);
  const walk = Math.cos((phL - g.d / 2) * 4 * Math.PI) * g.bob;
  const r = (4 * sc) / (Math.PI * (1 - sc)), af = g.bob / (1 + r), as = af * r;
  const run = s < sc ? -as * Math.sin((Math.PI * s) / sc) : 4 * af * ((s - sc) / (1 - sc)) * (1 - (s - sc) / (1 - sc));
  return lerp(walk, run, g.run);
}
