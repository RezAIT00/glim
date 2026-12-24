// The pose vector: every joint number the animation system blends. Owner: animation.
import { DEG } from './math';

/** Body. Angles in radians, metres for offsets. Pitch + = bow forward, yaw + = left, roll + = lean right. */
export const HX = 0, HY = 1, HZ = 2, BP = 3, BY = 4, BR = 5, FL = 6, TI = 7, TW = 8,
  SP = 9, SY = 10, SR = 11, CP = 12, CY = 13, CR = 14, NP = 15, NY = 16, NR = 17, DP = 18, DY = 19, DR = 20, SQ = 21;
/** Arm numbers start at ARM + side * 10 (side 0 = left, 1 = right). */
export const ARM = 22;
export const AP = 0, AA = 1, AT = 2, AE = 3, WF = 4, WD = 5, WT = 6, FC = 7, AS = 8, AF = 9;
/** Leg numbers start at LEG + side * 6. */
export const LEG = 42;
export const TP = 0, TA = 1, KN = 2, AN = 3, TO = 4, KO = 5;
export const N = 54;

export type Pose = Float64Array;
export const newPose = (): Pose => new Float64Array(N);

/** A hand-made key pose, in degrees and metres. `a` is the leading side (right), `b` the other. */
export interface KeyDef {
  /** hips offset [right, up, back] in metres */ h?: [number, number, number];
  /** whole body [pitch, yaw, roll] */ b?: [number, number, number];
  spine?: [number, number, number]; chest?: [number, number, number]; neck?: [number, number, number]; head?: [number, number, number];
  /** [swing forward, out, twist in, elbow, wrist flex, wrist deviation, forearm twist, finger curl, shoulder up, shoulder forward] */
  armA?: number[]; armB?: number[];
  /** [thigh forward, out, knee, ankle (+ toes up), toe, knee out] */
  legA?: number[]; legB?: number[];
  squash?: number;
}
export function key(d: KeyDef): Pose {
  const p = newPose();
  if (d.h) { p[HX] = d.h[0]; p[HY] = d.h[1]; p[HZ] = d.h[2]; }
  const v3 = (i: number, a?: number[]) => { if (a) for (let k = 0; k < 3; k++) p[i + k] = a[k] * DEG; };
  v3(BP, d.b); v3(SP, d.spine); v3(CP, d.chest); v3(NP, d.neck); v3(DP, d.head);
  const list = (i: number, a: number[] | undefined, def: number[]) => { for (let k = 0; k < def.length; k++) p[i + k] = (a?.[k] ?? def[k]) * DEG; };
  const armDef = [0, 10, 0, 15, 5, 0, 0, 25, 0, 0], legDef = [0, 0, 5, 0, 0, 0];
  list(ARM + 10, d.armA, armDef); list(ARM, d.armB ?? d.armA, armDef);
  list(LEG + 6, d.legA, legDef); list(LEG, d.legB ?? d.legA, legDef);
  p[SQ] = d.squash ?? 0;
  return p;
}
export const copy = (out: Pose, a: Pose) => { out.set(a); return out; };
/** out = out + (a - out) * w */
export const mix = (out: Pose, a: Pose, w: number) => { if (w <= 0) return out; if (w >= 1) { out.set(a); return out; } for (let i = 0; i < N; i++) out[i] += (a[i] - out[i]) * w; return out; };
/** Mix only a range of numbers. */
export const mixRange = (out: Pose, a: Pose, w: number, from: number, to: number) => { for (let i = from; i < to; i++) out[i] += (a[i] - out[i]) * w; return out; };
export const add = (out: Pose, a: Pose, w: number) => { for (let i = 0; i < N; i++) out[i] += a[i] * w; return out; };
/** Swap left and right. */
export function mirror(p: Pose): Pose {
  p[HX] = -p[HX]; p[BY] = -p[BY]; p[BR] = -p[BR]; p[TI] = -p[TI]; p[TW] = -p[TW];
  p[SY] = -p[SY]; p[SR] = -p[SR]; p[CY] = -p[CY]; p[CR] = -p[CR]; p[NY] = -p[NY]; p[NR] = -p[NR]; p[DY] = -p[DY]; p[DR] = -p[DR];
  for (let i = 0; i < 10; i++) { const t = p[ARM + i]; p[ARM + i] = p[ARM + 10 + i]; p[ARM + 10 + i] = t; }
  for (let i = 0; i < 6; i++) { const t = p[LEG + i]; p[LEG + i] = p[LEG + 6 + i]; p[LEG + 6 + i] = t; }
  return p;
}
