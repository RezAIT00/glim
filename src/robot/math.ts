// Small maths helpers for the animation system. Owner: animation. Pure, no DOM, runs in Node too.
import { Quaternion, Vector3 } from 'three';

export const DEG = Math.PI / 180, TAU = Math.PI * 2;
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smoothstep of x between a and b (works with a > b too). */
export const ss = (a: number, b: number, x: number) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const wrapPi = (a: number) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
export const frac = (x: number) => x - Math.floor(x);
/** 0..1 bump that is 1 at the middle. */
export const bump = (t: number) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));
export const easeOut = (t: number) => 1 - (1 - sat(t)) ** 3;
export const easeInOut = (t: number) => { t = sat(t); return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; };

/** Repeatable pseudo random number 0..1 from an integer. */
export const hash = (n: number) => { let t = (n * 0x6d2b79f5) | 0; t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** Smooth 1D noise, -1..1. */
export const noise = (x: number, seed = 0) => {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return lerp(hash(i + seed * 7919), hash(i + 1 + seed * 7919), u) * 2 - 1;
};

/** Second-order spring, exact enough at any frame rate (sub-stepped). */
export class Spring {
  x = 0; v = 0; freq: number; zeta: number;
  constructor(freq = 3, zeta = 1) { this.freq = freq; this.zeta = zeta; }
  /** freq in Hz, zeta = damping (1 = no overshoot). */
  step(target: number, dt: number, freq = this.freq, zeta = this.zeta) {
    const w = freq * TAU, n = Math.max(1, Math.ceil(dt * w * 1.6)), h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (w * w * (target - this.x) - 2 * zeta * w * this.v) * h; this.x += this.v * h; }
    return this.x;
  }
  set(x: number) { this.x = x; this.v = 0; }
}

/** Frame-rate independent approach: the gap halves every `half` seconds. */
export const damp = (x: number, target: number, half: number, dt: number) => (half <= 1e-5 ? target : target + (x - target) * Math.pow(2, -dt / half));

/** Cubic through keys (Catmull-Rom with uneven spacing). Optional end slopes per unit of u. */
export function curve(us: number[], vs: number[], u: number, m0?: number, m1?: number): number {
  const n = us.length; if (u <= us[0]) return vs[0]; if (u >= us[n - 1]) return vs[n - 1];
  let i = 0; while (u > us[i + 1]) i++;
  const h = us[i + 1] - us[i], t = (u - us[i]) / h, d = (vs[i + 1] - vs[i]) / h;
  const slope = (k: number) => {
    if (k === 0) return m0 ?? (vs[1] - vs[0]) / (us[1] - us[0]);
    if (k === n - 1) return m1 ?? (vs[n - 1] - vs[n - 2]) / (us[n - 1] - us[n - 2]);
    const ha = us[k] - us[k - 1], hb = us[k + 1] - us[k], da = (vs[k] - vs[k - 1]) / ha, db = (vs[k + 1] - vs[k]) / hb;
    return (da * hb + db * ha) / (ha + hb);
  };
  const a = slope(i), b = slope(i + 1);
  void d;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * vs[i] + (t3 - 2 * t2 + t) * h * a + (-2 * t3 + 3 * t2) * vs[i + 1] + (t3 - t2) * h * b;
}
/** Piecewise linear table lookup. */
export function table(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0]; const n = xs.length; if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0; while (x > xs[i + 1]) i++;
  return lerp(ys[i], ys[i + 1], (x - xs[i]) / (xs[i + 1] - xs[i]));
}

export const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
/** q = Rx(a), Ry(a), Rz(a). */
export const rx = (q: Quaternion, a: number) => q.set(Math.sin(a / 2), 0, 0, Math.cos(a / 2));
export const ry = (q: Quaternion, a: number) => q.set(0, Math.sin(a / 2), 0, Math.cos(a / 2));
export const rz = (q: Quaternion, a: number) => q.set(0, 0, Math.sin(a / 2), Math.cos(a / 2));
/** Post-multiply q by a rotation about X, Y or Z without scratch objects. */
export const mulX = (q: Quaternion, a: number) => { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; return q.set(x * c + w * s, y * c + z * s, z * c - y * s, w * c - x * s); };
export const mulY = (q: Quaternion, a: number) => { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; return q.set(x * c - z * s, y * c + w * s, z * c + x * s, w * c - y * s); };
export const mulZ = (q: Quaternion, a: number) => { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; return q.set(x * c + y * s, y * c - x * s, z * c + w * s, w * c - z * s); };

/** Rotation vector (axis * angle) of the shortest rotation q. */
export function logQ(q: Quaternion, out: Vector3) {
  const s = q.w < 0 ? -1 : 1, w = q.w * s, l = Math.hypot(q.x, q.y, q.z);
  const k = l < 1e-7 ? 2 * s : (2 * Math.atan2(l, w) / l) * s;
  return out.set(q.x * k, q.y * k, q.z * k);
}
export function expQ(v: Vector3, out: Quaternion) {
  const a = v.length(); if (a < 1e-7) return out.set(v.x / 2, v.y / 2, v.z / 2, 1).normalize();
  const s = Math.sin(a / 2) / a; return out.set(v.x * s, v.y * s, v.z * s, Math.cos(a / 2));
}
/** Rotation whose X axis is `x` and Y axis is `y` (must be unit and perpendicular). */
export function basisQ(out: Quaternion, x: Vector3, y: Vector3) {
  const zx = x.y * y.z - x.z * y.y, zy = x.z * y.x - x.x * y.z, zz = x.x * y.y - x.y * y.x;
  const m00 = x.x, m10 = x.y, m20 = x.z, m01 = y.x, m11 = y.y, m21 = y.z, m02 = zx, m12 = zy, m22 = zz, tr = m00 + m11 + m22;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); return out.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s); }
  if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); return out.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s); }
  if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); return out.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s); }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11); return out.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
}
/** Surface frame: Y = normal, -Z = forward made flat on the surface. */
export function frameQ(out: Quaternion, normal: Vector3, forward: Vector3) {
  const d = forward.dot(normal);
  tz.copy(forward).addScaledVector(normal, -d); if (tz.lengthSq() < 1e-8) tz.set(0, 0, -1).addScaledVector(normal, normal.z);
  tz.normalize().negate(); // +Z axis
  tx.crossVectors(normal, tz).normalize();
  return basisQ(out, tx, normal);
}
const tx = new Vector3(), tz = new Vector3();
