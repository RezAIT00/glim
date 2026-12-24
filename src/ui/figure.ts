// Little moving pictograms of Glim doing each move, drawn on a small canvas. Owner: ui.
// Metres, y up, facing right. Angles in degrees: 0 = straight down, positive = forwards. Knees and elbows bend one way.
type Pose = { x: number; y: number; rot: number; lean: number; tA: number; kA: number; tB: number; kB: number; aA: number; eA: number; aB: number; eB: number; dir: number; air: number };
type P = Partial<Pose>;
const F: (keyof Pose)[] = ['x', 'y', 'rot', 'lean', 'tA', 'kA', 'tB', 'kB', 'aA', 'eA', 'aB', 'eB', 'dir', 'air'];
const BASE: Pose = { x: 0, y: 0, rot: 0, lean: 2, tA: 6, kA: 8, tB: -6, kB: 5, aA: 8, eA: 16, aB: -8, eB: 12, dir: 1, air: 0 };

const CROUCH: P = { lean: 44, tA: 84, kA: 112, tB: 70, kB: 108, aA: -52, eA: 12, aB: -62, eB: 10 };
const RISE: P = { lean: 6, tA: 46, kA: 70, tB: -24, kB: 26, aA: 148, eA: 18, aB: 92, eB: 30 };
const TUCK: P = { lean: 24, tA: 88, kA: 98, tB: 62, kB: 104, aA: 78, eA: 28, aB: 34, eB: 40 };
const FALL: P = { lean: 12, tA: 44, kA: 34, tB: 12, kB: 30, aA: 98, eA: 14, aB: -64, eB: 16 };
const LAND: P = { lean: 34, tA: 66, kA: 88, tB: 34, kB: 84, aA: 26, eA: 30, aB: -46, eB: 18 };
const SOAR: P = { lean: 0, tA: 14, kA: 12, tB: -20, kB: 26, aA: 172, eA: 4, aB: 160, eB: 10 };
const HANDS: P = { lean: 46, tA: 74, kA: 96, tB: 30, kB: 80, aA: 44, eA: 6, aB: 50, eB: 6 };
const OVER: P = { lean: 34, tA: 96, kA: 62, tB: 90, kB: 98, aA: 8, eA: 6, aB: -6, eB: 10 };
const HANG: P = { lean: 0, tA: 34, kA: 62, tB: 4, kB: 26, aA: 172, eA: 6, aB: 166, eB: 10 };
const PULL: P = { lean: 34, tA: 98, kA: 108, tB: 6, kB: 22, aA: 18, eA: 46, aB: 8, eB: 48 };
const LOW: P = { lean: -52, tA: 74, kA: 4, tB: 66, kB: 78, aA: -34, eA: 8, aB: 74, eB: 14 };
const BALL: P = { lean: 74, tA: 128, kA: 136, tB: 118, kB: 134, aA: 96, eA: 62, aB: 90, eB: 60 };
const DART: P = { rot: -58, lean: 8, tA: 2, kA: 10, tB: -14, kB: 16, aA: 158, eA: 4, aB: -18, eB: 6 };
const KICK: P = { lean: -8, tA: 80, kA: 74, tB: 40, kB: 60, aA: 96, eA: 12, aB: 60, eB: 20 };

const D2R = Math.PI / 180, clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v), smooth = (k: number) => k * k * (3 - 2 * k);
/** Running pose; p = distance travelled in metres, so feet do not slide. */
function run(p: number, lean = 17): P {
  const a = p * 2.45, leg = (q: number): [number, number] => [15 + 44 * Math.cos(q), 16 + 92 * Math.max(0, -Math.sin(q - 0.15)) ** 1.2];
  const [tA, kA] = leg(a), [tB, kB] = leg(a + Math.PI);
  return { lean, tA, kA, tB, kB, aA: 4 - 48 * Math.cos(a), eA: 66, aB: 4 + 48 * Math.cos(a), eB: 66, y: 0.05 * Math.abs(Math.sin(a)) };
}
type Key = [t: number, p: P | ((t: number) => P)];
const at = (k: Key, t: number): Pose => ({ ...BASE, ...(typeof k[1] === 'function' ? k[1](t) : k[1]) });
/** Pose at time t from keyframes, eased between them. */
function seq(t: number, keys: Key[]): Pose {
  let i = 0; while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1], k = smooth(clamp((t - a[0]) / (b[0] - a[0]))), A = at(a, t), B = at(b, t);
  for (const f of F) A[f] += (B[f] - A[f]) * k; A.dir = k < 0.5 ? at(a, t).dir : at(b, t).dir; return A;
}
/** Height of a jump arc from t0 to t1, top h, start and end heights a and b. */
const arc = (t: number, t0: number, t1: number, h: number, a = 0, b = 0) => { const k = clamp((t - t0) / (t1 - t0)); return a + (b - a) * k + 4 * h * k * (1 - k); };

export type Block = [x0: number, x1: number, y0: number, y1: number];
export interface Move { /** seconds of one loop */ T: number; /** metres across the picture */ span: number; /** height of the ground line from the bottom, metres */ foot: number;
  pose(t: number): Pose; solid: Block[]; wall?: Block[]; scroll?: number; extra?(g: CanvasRenderingContext2D, t: number, p: Pose): void; /** when the key is down */ press: [number, number][]; /** when the second key, forward, is down as well */ then?: [number, number] }

let FL = '#ffb454'; export const setFlame = (c: string) => { FL = c; };
const puff = (g: CanvasRenderingContext2D, x: number, y: number, k: number, r = 0.5) => { if (k <= 0 || k >= 1) return; g.globalAlpha *= 1 - k; g.strokeStyle = FL; g.lineWidth = 0.09; g.lineCap = 'round'; for (let i = -1; i <= 1; i++) { g.beginPath(); g.moveTo(x + i * 0.2, y - 0.1 - k * r * 0.4); g.lineTo(x + i * 0.34, y - 0.24 - k * r); g.stroke(); } g.globalAlpha /= 1 - k; };
const streaks = (g: CanvasRenderingContext2D, x: number, y: number, k: number) => { if (k <= 0 || k >= 1) return; g.globalAlpha *= 1 - k; g.strokeStyle = FL; g.lineWidth = 0.08; g.lineCap = 'round'; for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(x - 0.5 - k * 0.5, y + i * 0.3); g.lineTo(x - 1.1 - k * 1.1 + i * 0.12, y + i * 0.3); g.stroke(); } g.globalAlpha /= 1 - k; };

/** The super leap in the picture: seconds until the key goes down, share of the charge at which forward comes, seconds until both go. One second is a full charge. */
export const LEAP = { hold: 0.35, near: 0.85, go: 1.95 };
export const MOVES: Record<string, Move> = {
  move: { T: 1.282, span: 4.4, foot: 0.45, press: [[0, 9]], solid: [], scroll: 4, pose: (t) => ({ ...BASE, ...run(t * 4) }) },
  look: { T: 3.2, span: 4.4, foot: 0.45, press: [], solid: [[-9, 9, -1, 0]], pose: (t) => ({ ...BASE, lean: 2 + 2 * Math.sin(t * 2) }),
    extra(g, t) { const a = Math.sin((t / 3.2) * Math.PI * 2) * 0.42; g.save(); g.translate(0.18, 1.52); g.rotate(a); g.fillStyle = FL; g.globalAlpha *= 0.5; g.beginPath(); g.moveTo(0.08, 0); g.lineTo(1.75, 0.42); g.quadraticCurveTo(1.9, 0, 1.75, -0.42); g.closePath(); g.fill(); g.globalAlpha /= 0.5; g.restore(); } },
  jump: { T: 1.9, span: 6.4, foot: 0.5, press: [[0.46, 1.02]], solid: [[-9, -0.9, -2, 0], [1.1, 9, -2, 0]],
    pose: (t) => { const x = -3.4 + t * 3.7; return { ...seq(t, [[0, (t) => run(t * 3.7)], [0.42, (t) => run(t * 3.7)], [0.52, { ...RISE }], [0.86, TUCK], [1.14, FALL], [1.3, LAND], [1.46, (t) => run(t * 3.7)], [1.9, (t) => run(t * 3.7)]]), x, y: t < 0.48 || t > 1.28 ? run(t * 3.7).y! : arc(t, 0.48, 1.28, 1.35) }; } },
  hop: { T: 2.2, span: 7, foot: 0.4, press: [[0.4, 0.55], [0.92, 1.2]], solid: [[-9, -1.6, -2, 0], [1.5, 9, -2, 1.7]],
    pose: (t) => { const x = -3.8 + t * 3.5; return { ...seq(t, [[0, (t) => run(t * 3.5)], [0.36, (t) => run(t * 3.5)], [0.5, RISE], [0.86, TUCK], [1.02, SOAR], [1.3, TUCK], [1.54, FALL], [1.68, LAND], [1.84, (t) => run(t * 3.5)], [2.2, (t) => run(t * 3.5)]]), x, y: t < 0.42 ? run(t * 3.5).y! : t < 0.94 ? arc(t, 0.42, 1.36, 1.0) : t < 1.66 ? arc(t, 0.94, 1.66, 1.2, 0.988, 1.7) : 1.7 + run(t * 3.5).y! }; },
    extra(g, t, p) { puff(g, p.x, p.y, (t - 0.92) / 0.45, 0.7); } },
  // In the order of doing: he stands still and holds, forward comes when the charge is nearly full, then both go. Whoever runs while he charges flies the wrong way.
  leap: { T: LEAP.go + 1.65, span: 7.6, foot: 0.4, press: [[LEAP.hold, LEAP.go]], then: [LEAP.hold + LEAP.near, LEAP.go], solid: [[-9, -0.75, -2, 0], [1.5, 9, -2, 2.4]],
    pose: (t) => { const w = 2.6, f = t - LEAP.go, x = f < 0 ? -1.6 : f < 0.95 ? -1.6 + (f / 0.95) * 3.98 : 2.38 + (f - 0.95) * w; return { ...(f < 0 ? seq(t, [[0, {}], [LEAP.hold, {}], [LEAP.hold + 0.25, CROUCH], [LEAP.go, CROUCH]]) : seq(f, [[0, CROUCH], [0.06, SOAR], [0.36, SOAR], [0.66, TUCK], [0.84, FALL], [0.97, LAND], [1.2, (t) => run(t * w)], [1.65, (t) => run(t * w)]])), x, y: f < 0 ? 0 : f < 0.95 ? arc(f, 0, 0.95, 1.35, 0, 2.4) : 2.4 }; },
    extra(g, t, p) { const k = clamp(t - LEAP.hold); if (t < LEAP.go && k > 0) { g.strokeStyle = k >= 1 ? '#fff3dc' : FL; g.lineWidth = 0.13; g.lineCap = 'round'; g.beginPath(); g.arc(p.x + 0.1, 0.95, 1.15, -Math.PI / 2, -Math.PI / 2 + k * Math.PI); g.stroke(); } puff(g, -1.6, 0.4, (t - LEAP.go) / 0.45, 1.1); } },
  wallrun: { T: 2.1, span: 7.4, foot: 0.75, press: [[0.42, 0.62]], solid: [[-9, -1.9, -2, 0], [2.1, 9, -2, 0]], wall: [[-1.7, 1.9, 0, 3.1]],
    pose: (t) => { const x = -4.1 + t * 3.9; return { ...seq(t, [[0, (t) => run(t * 3.9)], [0.42, (t) => run(t * 3.9)], [0.54, RISE], [0.7, (t) => ({ ...run(t * 3.9, 8), rot: 14 })], [1.36, (t) => ({ ...run(t * 3.9, 8), rot: 14 })], [1.5, FALL], [1.62, LAND], [1.76, (t) => run(t * 3.9)], [2.1, (t) => run(t * 3.9)]]), x, y: t < 0.46 || t > 1.62 ? run(t * 3.9).y! : arc(t, 0.46, 1.62, 1.0) }; } },
  walljump: { T: 2.4, span: 7.2, foot: 0.35, press: [[0.3, 0.42], [0.88, 1.0], [1.46, 1.58]], solid: [[-9, 9, -2, 0], [-9, -1.55, 0, 9], [1.55, 9, 0, 2.6]],
    pose: (t) => { const R = 0.98, seg = t < 0.3 ? 0 : t < 0.88 ? 1 : t < 1.46 ? 2 : 3; const k = seg === 0 ? 0 : (t - [0, 0.3, 0.88, 1.46][seg]) / 0.58;
      const x = seg === 0 ? -0.6 : seg === 1 ? -0.6 + (R + 0.6) * k : seg === 2 ? R - 2 * R * k : Math.min(2.5, -R + 3.4 * k), y = seg === 0 ? 0 : seg === 1 ? arc(t, 0.3, 0.88, 0.45, 0, 0.9) : seg === 2 ? arc(t, 0.88, 1.46, 0.45, 0.9, 1.75) : arc(Math.min(t, 2.04), 1.46, 2.04, 0.5, 1.75, 2.6);
      return { ...seq(t, [[0, {}], [0.22, CROUCH], [0.42, RISE], [0.8, KICK], [0.9, KICK], [0.98, { ...RISE, dir: -1 }], [1.38, { ...KICK, dir: -1 }], [1.48, { ...KICK, dir: -1 }], [1.56, RISE], [1.86, FALL], [2.04, LAND], [2.24, {}], [2.4, {}]]), x, y }; } },
  vault: { T: 1.7, span: 6.2, foot: 0.5, press: [[0, 9]], solid: [[-9, 9, -2, 0], [-0.35, 0.35, 0, 1]],
    pose: (t) => { const v = 4, x = -3.4 + t * v; return { ...seq(t, [[0, (t) => run(t * v)], [0.55, (t) => run(t * v)], [0.72, HANDS], [0.88, OVER], [1.02, FALL], [1.14, (t) => run(t * v)], [1.7, (t) => run(t * v)]]), x, y: t < 0.6 || t > 1.12 ? run(t * v).y! : arc(t, 0.6, 1.12, 1.08) }; } },
  climb: { T: 2.4, span: 7, foot: 0.4, press: [[0, 9]], solid: [[-9, 9, -2, 0], [0.75, 9, 0, 2.35]],
    pose: (t) => { const v = 3.6, x = t < 0.86 ? -2.7 + t * v : t < 1.3 ? 0.4 : t < 1.66 ? 0.4 + ((t - 1.3) / 0.36) * 0.75 : 1.15 + (t - 1.66) * 2.9; const y = t < 0.7 ? run(t * v).y! : t < 1.0 ? arc(t, 0.7, 1.0, 0.1, 0, 0.55) : t < 1.2 ? 0.55 : t < 1.6 ? 0.55 + 1.8 * smooth((t - 1.2) / 0.4) : 2.35 + run(t * 2.9).y!;
      return { ...seq(t, [[0, (t) => run(t * v)], [0.66, (t) => run(t * v)], [0.92, HANG], [1.18, HANG], [1.42, PULL], [1.62, LAND], [1.84, (t) => run(t * 2.9)], [2.4, (t) => run(t * 2.9)]]), x, y }; } },
  bounce: { T: 2.2, span: 7.4, foot: 0.4, press: [], solid: [[-9, -1.9, -2, 2.1], [-1.9, 9, -2, 0], [1.9, 9, 0, 2.7]],
    pose: (t) => { const v = 3.3, x = -3.9 + t * v; return { ...seq(t, [[0, (t) => run(t * v)], [0.56, (t) => run(t * v)], [0.74, FALL], [0.98, LAND], [1.08, CROUCH], [1.2, SOAR], [1.5, TUCK], [1.72, FALL], [1.84, LAND], [2.0, (t) => run(t * v)], [2.2, (t) => run(t * v)]]), x, y: t < 0.6 ? 2.1 + run(t * v).y! : t < 1.0 ? 2.1 - 1.2 * ((t - 0.6) / 0.4) ** 1.7 : t < 1.1 ? 0.8 : t < 1.82 ? arc(t, 1.1, 1.82, 0.9, 0.8, 2.7) : 2.7 + run(t * v).y! }; },
    extra(g, t) { const s = t > 0.96 && t < 1.12 ? 0.16 : 0; g.fillStyle = FL; g.beginPath(); g.moveTo(-1.35, 0.95); g.lineTo(0.75, 0.95); g.quadraticCurveTo(0.65, 0.8 - s, 0.75, 0.6); g.lineTo(-1.35, 0.6); g.closePath(); g.fill(); g.fillRect(-1.3, 0, 0.07, 0.7); g.fillRect(0.6, 0, 0.07, 0.7); } },
  slide: { T: 1.9, span: 6.6, foot: 0.5, press: [[0.5, 1.2]], solid: [[-9, 9, -2, 0], [-0.75, 0.75, 1.12, 9]],
    pose: (t) => { const v = 3.9, x = -3.7 + t * v; return { ...seq(t, [[0, (t) => run(t * v)], [0.48, (t) => run(t * v)], [0.66, LOW], [1.2, LOW], [1.42, (t) => run(t * v)], [1.9, (t) => run(t * v)]]), x, y: t < 0.5 || t > 1.4 ? run(t * v).y! : 0 }; } },
  roll: { T: 2.1, span: 7.4, foot: 0.45, press: [[0.66, 0.86]], solid: [[-9, -1.5, -2, 2.5], [-1.5, 9, -2, 0]],
    pose: (t) => { const v = 3.6, x = -3.7 + t * v, k = clamp((t - 0.88) / 0.5); return { ...seq(t, [[0, (t) => run(t * v)], [0.5, (t) => run(t * v)], [0.7, FALL], [0.86, { ...LAND }], [0.98, BALL], [1.3, BALL], [1.46, (t) => run(t * v)], [2.1, (t) => run(t * v)]]), rot: -360 * smooth(k), x, y: t < 0.52 ? 2.5 + run(t * v).y! : t < 0.88 ? 2.5 - 2.5 * ((t - 0.52) / 0.36) ** 1.7 : t < 1.4 ? 0 : run(t * v).y! }; } },
  dash: { T: 2, span: 8.4, foot: 0.45, press: [[0.86, 1.0]], solid: [[-9, -2.3, -2, 0], [2.4, 9, -2, 0]],
    pose: (t) => { const x = t < 0.86 ? -4.4 + t * 3.6 : t < 1.16 ? -1.3 + ((t - 0.86) / 0.3) * 2.9 : 1.6 + (t - 1.16) * 3.6; return { ...seq(t, [[0, (t) => run(t * 3.6)], [0.46, (t) => run(t * 3.6)], [0.6, RISE], [0.84, TUCK], [0.92, DART], [1.14, DART], [1.28, FALL], [1.4, LAND], [1.54, (t) => run(t * 3.6)], [2, (t) => run(t * 3.6)]]), x, y: t < 0.52 ? run(t * 3.6).y! : t < 0.86 ? arc(t, 0.52, 1.2, 1.2) : t < 1.16 ? 1.2 : t < 1.4 ? 1.2 * (1 - ((t - 1.16) / 0.24) ** 1.6) : run(t * 3.6).y! }; },
    extra(g, t, p) { streaks(g, p.x, p.y + 0.55, (t - 0.88) / 0.5); } },
};

// ---- drawing
const pts = { hip: [0, 0], neck: [0, 0], sho: [0, 0], kA: [0, 0], fA: [0, 0], toA: [0, 0], kB: [0, 0], fB: [0, 0], toB: [0, 0], eA: [0, 0], hA: [0, 0], eB: [0, 0], hB: [0, 0] } as Record<string, number[]>;
const go = (o: number[], from: number[], deg: number, len: number) => { o[0] = from[0] + Math.sin(deg * D2R) * len; o[1] = from[1] - Math.cos(deg * D2R) * len; };
function solve(p: Pose) {
  const r = p.rot, q = pts; q.hip[0] = 0; q.hip[1] = 0;
  const up = 180 - p.lean + r; go(q.neck, q.hip, up, 0.56); go(q.sho, q.hip, up, 0.47);
  go(q.kA, q.hip, p.tA + r, 0.42); go(q.fA, q.kA, p.tA - p.kA + r, 0.42); go(q.toA, q.fA, p.tA - p.kA + r + 82, 0.16);
  go(q.kB, q.hip, p.tB + r, 0.42); go(q.fB, q.kB, p.tB - p.kB + r, 0.42); go(q.toB, q.fB, p.tB - p.kB + r + 82, 0.16);
  go(q.eA, q.sho, p.aA + r, 0.32); go(q.hA, q.eA, p.aA + p.eA + r, 0.34); go(q.eB, q.sho, p.aB + r, 0.32); go(q.hB, q.eB, p.aB + p.eB + r, 0.34);
  // Stand on the lowest point; when rolled up that can be the back or the hood.
  let low = Math.min(q.fA[1], q.fB[1], q.toA[1], q.toB[1]) - 0.08; if (Math.abs(r) > 100 || p.lean > 60) { const hx = q.neck[1] - Math.cos((up) * D2R) * 0.2; low = Math.min(low, q.hip[1] - 0.17, q.neck[1] - 0.2, hx - 0.14); }
  if (p.lean < -30) low = Math.min(low, q.hip[1] - 0.15);
  return p.y - low;
}
function line(g: CanvasRenderingContext2D, w: number, grow: number, ...a: number[][]) { g.lineWidth = w + grow; g.beginPath(); g.moveTo(a[0][0], a[0][1]); for (let i = 1; i < a.length; i++) g.lineTo(a[i][0], a[i][1]); g.stroke(); }
function body(g: CanvasRenderingContext2D, p: Pose, grow: number, near: string, far: string) {
  const q = pts, up = (180 - p.lean + p.rot) * D2R, ux = Math.sin(up), uy = -Math.cos(up); // spine direction
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = far; line(g, 0.125, grow, q.sho, q.eB, q.hB); line(g, 0.15, grow, q.hip, q.kB, q.fB, q.toB);
  g.strokeStyle = g.fillStyle = near; line(g, 0.16, grow, q.hip, q.kA, q.fA, q.toA);
  // lantern chest: narrow waist, wide shoulders
  const px = -uy, py = ux; g.lineWidth = 0.13 + grow; g.beginPath(); g.moveTo(-px * 0.05, -py * 0.05); g.lineTo(ux * 0.5 - px * 0.15, uy * 0.5 - py * 0.15); g.lineTo(ux * 0.5 + px * 0.15, uy * 0.5 + py * 0.15); g.lineTo(px * 0.05, py * 0.05); g.closePath(); g.stroke(); g.fill();
  // head and hood
  const h = p.rot * D2R - Math.min(40, Math.max(-30, p.lean)) * D2R * 0.45; g.save(); g.translate(q.neck[0] + ux * 0.13, q.neck[1] + uy * 0.13); g.rotate(h);
  g.lineWidth = grow; g.beginPath(); g.arc(0.02, 0.0, 0.125, 0, 7); g.fill(); if (grow) g.stroke();
  g.beginPath(); g.moveTo(-0.27, 0.09); g.quadraticCurveTo(-0.18, 0.12, -0.155, 0.19); g.quadraticCurveTo(-0.1, 0.31, 0, 0.315); g.quadraticCurveTo(0.1, 0.31, 0.155, 0.19); g.quadraticCurveTo(0.18, 0.12, 0.27, 0.09); g.closePath(); g.fill(); g.lineWidth = 0.05 + grow; g.stroke(); g.restore();
}
/** Draw one moment of a move into a canvas of w x h CSS pixels. */
export function drawMove(g: CanvasRenderingContext2D, id: string, t: number, w: number, hgt: number, dpr: number) {
  const m = MOVES[id]; if (!m) return; t %= m.T;
  const p = m.pose(t), k = (w * dpr) / m.span;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(k, 0, 0, -k, (w * dpr) / 2, hgt * dpr - m.foot * k);
  // the place: quiet shapes that fade out to the sides
  if (m.wall) { g.fillStyle = 'rgba(245,238,223,.2)'; for (const [a, b, c, d] of m.wall) g.fillRect(a, c, b - a, d - c); g.strokeStyle = 'rgba(245,238,223,.28)'; g.lineWidth = 0.035; for (const [a, b, c, d] of m.wall) for (let y = c + 0.45, r = 0; y < d; y += 0.45, r++) { g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.stroke(); } }
  g.fillStyle = 'rgba(245,238,223,.42)'; for (const [a, b, c, d] of m.solid) g.fillRect(a, c, b - a, d - c);
  g.strokeStyle = '#f5eedf'; g.lineWidth = 0.06; g.lineCap = 'butt';
  for (const [a, b, c, d] of m.solid) if (d < 9) { g.beginPath(); g.moveTo(a, d - 0.03); g.lineTo(b, d - 0.03); g.stroke(); } else if (c > 0) { g.beginPath(); g.moveTo(a, c + 0.03); g.lineTo(b, c + 0.03); g.stroke(); }
  if (m.scroll) { g.lineCap = 'round'; g.lineWidth = 0.07; const gap = m.scroll * m.T / 4, off = (t * m.scroll) % gap; for (let x = -m.span; x < m.span; x += gap) { g.beginPath(); g.moveTo(x - off, -0.04); g.lineTo(x - off + gap * 0.62, -0.04); g.stroke(); } }
  m.extra?.(g, t, p);
  const lift = solve(p);
  g.save(); g.translate(p.x, lift); if (p.dir < 0) g.scale(-1, 1);
  body(g, p, 0.11, 'rgba(9,15,22,.62)', 'rgba(9,15,22,.62)');
  body(g, p, 0, '#f5eedf', '#c9c0ad');
  const up = (180 - p.lean + p.rot) * D2R; g.fillStyle = FL; g.beginPath(); g.arc(Math.sin(up) * 0.36 + -Math.cos(up) * -0.03, -Math.cos(up) * 0.36, 0.088, 0, 7); g.fill();
  g.restore();
  // soft ends left and right
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'destination-in'; const W = g.canvas.width, f = g.createLinearGradient(0, 0, W, 0); f.addColorStop(0, 'transparent'); f.addColorStop(0.14, '#000'); f.addColorStop(0.86, '#000'); f.addColorStop(1, 'transparent'); g.fillStyle = f; g.fillRect(0, 0, W, g.canvas.height);
  const H = g.canvas.height, v = g.createLinearGradient(0, H, 0, 0); v.addColorStop(0, 'transparent'); v.addColorStop(0.09, '#000'); v.addColorStop(0.95, '#000'); v.addColorStop(1, 'transparent'); g.fillStyle = v; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over';
}
export function sizeCanvas(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number; dpr: number } {
  const w = c.clientWidth || 200, h = c.clientHeight || 140, dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } return { g: c.getContext('2d')!, w, h, dpr };
}
