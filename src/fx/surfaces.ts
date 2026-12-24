// What each surface gives off when it is hit. Linear colours. Owner: fx.
import type { Surface } from '../core/types';
export interface Stuff {
  /** Colour of its dust in the air and how much there is. */ dust: [number, number, number]; dusty: number;
  /** Crumbs: colour, amount, size in metres. */ bit: [number, number, number]; bits: number; size: number;
  /** Cards instead of crumbs: cell in bits.webp. */ card?: number; cardColor?: [number, number, number]; cards?: number;
  /** Dust laid on this surface is so many times brighter than the surface. */ pale: number; prints: number; sparks: number;
}
const S = (dust: [number, number, number], dusty: number, bit: [number, number, number], bits: number, size: number, pale: number, prints: number, sparks: number, more: Partial<Stuff> = {}): Stuff => ({ dust, dusty, bit, bits, size, pale, prints, sparks, ...more });
export const STUFF: Record<Surface, Stuff> = {
  brick: S([0.33, 0.285, 0.240], 0.85, [0.20, 0.10, 0.07], 1, 0.011, 1.9, 0.5, 0.25),
  brownstone: S([0.31, 0.270, 0.230], 0.9, [0.16, 0.10, 0.075], 0.9, 0.010, 2.0, 0.5, 0.25),
  stone: S([0.45, 0.42, 0.37], 0.95, [0.26, 0.245, 0.215], 0.7, 0.009, 1.7, 0.45, 0.35),
  concrete: S([0.46, 0.43, 0.38], 1, [0.27, 0.255, 0.23], 0.7, 0.009, 1.55, 0.45, 0.35),
  asphalt: S([0.37, 0.35, 0.315], 1, [0.11, 0.105, 0.10], 1, 0.009, 2.2, 0.35, 0.3),
  tar: S([0.33, 0.31, 0.28], 1, [0.12, 0.115, 0.105], 1.1, 0.008, 2.6, 1, 0.1),
  gravel: S([0.42, 0.385, 0.33], 1.15, [0.27, 0.24, 0.20], 2.4, 0.012, 1.4, 0.3, 0.1),
  metal: S([0.32, 0.30, 0.27], 0.22, [0.10, 0.06, 0.042], 0.25, 0.005, 1.5, 0.35, 1),
  wood: S([0.42, 0.35, 0.27], 0.75, [0.22, 0.165, 0.115], 0.25, 0.007, 1.7, 0.5, 0, { card: 7, cardColor: [0.26, 0.19, 0.13], cards: 0.5 }),
  glass: S([0.40, 0.40, 0.40], 0.08, [0.3, 0.3, 0.3], 0, 0.005, 1.4, 0.4, 0),
  foliage: S([0.30, 0.30, 0.20], 0.10, [0.10, 0.085, 0.06], 0.1, 0.006, 1, 0, 0, { card: 1, cardColor: [0.088, 0.135, 0.04], cards: 1.4 }),
  grass: S([0.30, 0.255, 0.19], 0.32, [0.07, 0.053, 0.039], 0.7, 0.010, 1.3, 0.2, 0, { card: 6, cardColor: [0.085, 0.115, 0.045], cards: 1.3 }),
  water: S([0.70, 0.74, 0.78], 0.8, [0.5, 0.52, 0.55], 0, 0.006, 1, 0, 0),
  fabric: S([0.46, 0.43, 0.38], 0.6, [0.3, 0.28, 0.25], 0, 0.005, 1.3, 0.2, 0),
};

// ---- roofs: from black tar to silver paint. Dust shows only when it differs from what lies behind it: pale dust over dark roofs, brown street dirt over pale ones
interface Roof { lum: number; p: number[]; x0: number; x1: number; z0: number; z1: number }
let roofs: Roof[] = []; const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const tone = (s: Stuff, t: number, lum: number): Stuff => ({ ...s, dust: [mix(s.dust[0], 0.165, t), mix(s.dust[1], 0.131, t), mix(s.dust[2], 0.098, t)], dusty: s.dusty * mix(1, 1.4, t), pale: Math.max(0.6, Math.min(s.pale, 0.16 / lum)) });
const KINDS: Partial<Record<Surface, Stuff[]>> = {}; for (const k of ['tar', 'gravel', 'concrete'] as Surface[]) KINDS[k] = [0, 1, 2, 3].map((i) => tone(STUFF[k], i / 3, 0.05 + 0.09 * i));
export function setRoofs(list: [number, number[]][]) { roofs = list.map(([lum, p]) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); } return { lum, p, x0, x1, z0, z1 }; }); }
let lastX = 1e9, lastZ = 1e9, lum = 0;
/** What is thrown up here. Asked at steps and landings, not per frame. */
export function stuffAt(surface: Surface, x: number, y: number, z: number): Stuff {
  const k = KINDS[surface]; if (!k || y < 3) return STUFF[surface] ?? STUFF.concrete;
  if (Math.abs(x - lastX) + Math.abs(z - lastZ) > 0.7) { lastX = x; lastZ = z; lum = 0; for (const r of roofs) { if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue; let on = false; const p = r.p, n = p.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) on = !on; if (on) { lum = r.lum; break; } } }
  return lum ? k[Math.max(0, Math.min(3, Math.round((lum - 0.05) / 0.09)))] : STUFF[surface];
}
