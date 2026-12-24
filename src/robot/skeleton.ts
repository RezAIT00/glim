// Forward and inverse kinematics on Glim's skeleton, in character space (origin at the feet, facing -Z).
// All bones have an identity rotation at rest, see docs/ROBOT.md. Owner: animation.
import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import { RIG } from './rigdata';
import { lerp, basisQ, clamp, mulX, mulY, mulZ, ry } from './math';
import { AA, AE, AF, AP, ARM, AS, AT, BP, BR, BY, CP, CR, CY, DP, DR, DY, FC, FL, HX, HY, HZ, KO, LEG, NP, NR, NY, type Pose, SP, SQ, SR, SY, TI, TW, WD, WF, WT } from './pose';

export const NAMES = ['root', 'hips', 'spine', 'chest', 'neck', 'head',
  'shoulder_L', 'upperarm_L', 'forearm_L', 'hand_L', 'fingers_L', 'fingertips_L', 'thumb_L',
  'shoulder_R', 'upperarm_R', 'forearm_R', 'hand_R', 'fingers_R', 'fingertips_R', 'thumb_R',
  'thigh_L', 'shin_L', 'foot_L', 'toe_L', 'thigh_R', 'shin_R', 'foot_R', 'toe_R'] as const;
export type BoneName = (typeof NAMES)[number];
export const B = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<BoneName, number>;
const PARENT = NAMES.map((n) => { const p = RIG.bones[n].parent; return p ? B[p as BoneName] : -1; });
const V = (a: number[]) => new Vector3(a[0], a[1], a[2]);
const REST = NAMES.map((n) => V(RIG.bones[n].pos));
const OFF = NAMES.map((_n, i) => (PARENT[i] < 0 ? REST[i].clone() : REST[i].clone().sub(REST[PARENT[i]])));
const DOWN = new Vector3(0, -1, 0);
const canon = (a: number, b: number) => new Quaternion().setFromUnitVectors(REST[b].clone().sub(REST[a]).normalize(), DOWN);

const SIDES = [
  { s: -1, sh: B.shoulder_L, ua: B.upperarm_L, fa: B.forearm_L, ha: B.hand_L, fi: B.fingers_L, ft: B.fingertips_L, th: B.thumb_L, tg: B.thigh_L, sn: B.shin_L, fo: B.foot_L, to: B.toe_L },
  { s: 1, sh: B.shoulder_R, ua: B.upperarm_R, fa: B.forearm_R, ha: B.hand_R, fi: B.fingers_R, ft: B.fingertips_R, th: B.thumb_R, tg: B.thigh_R, sn: B.shin_R, fo: B.foot_R, to: B.toe_R },
].map((o) => ({ ...o, Cua: canon(o.ua, o.fa), Cfa: canon(o.fa, o.ha), Ctg: canon(o.tg, o.sn), Csn: canon(o.sn, o.fo) }));

export const L1A = REST[B.forearm_L].distanceTo(REST[B.upperarm_L]), L2A = REST[B.hand_L].distanceTo(REST[B.forearm_L]);
export const L1L = REST[B.shin_L].distanceTo(REST[B.thigh_L]), L2L = REST[B.foot_L].distanceTo(REST[B.shin_L]);
/** Hip to ankle with the knee bent as far as it goes (128 degrees). */
export const LEGMIN = Math.sqrt(L1L * L1L + L2L * L2L - 2 * L1L * L2L * Math.cos((180 - 128) * Math.PI / 180));
export const LEGMAX = L1L + L2L, ARMMAX = L1A + L2A, HIP_Y = REST[B.hips].y, ANKLE = 0.09, HIPW = 0.105;
/** Foot points in the space of the foot bone (ankle = origin). */
export const HEEL = new Vector3(0, -0.09, 0.073), BALL = new Vector3(0, -0.09, -0.124), SOLE = new Vector3(0, -0.09, 0);

const q1 = new Quaternion(), q2 = new Quaternion(), qc = new Quaternion(), v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), ax = new Vector3(), dir = new Vector3(), up = new Vector3(), eu = new Euler();

export class Skeleton {
  /** Character-space position and rotation of every bone after solve(). */
  readonly P = NAMES.map((_n, i) => REST[i].clone());
  readonly D = NAMES.map(() => new Quaternion());
  /** Leg targets: ankle position and foot rotation in character space. Filled by the animator. */
  readonly ankle = [REST[B.foot_L].clone(), REST[B.foot_R].clone()];
  readonly footQ = [new Quaternion(), new Quaternion()];
  readonly toe = [0, 0];
  /** A foot in the air: the ankle may not bend past its limits. */
  readonly free = [0, 0];
  /** Hand targets in character space, used when handW > 0. Position is the wrist. */
  readonly hand = [new Vector3(), new Vector3()];
  readonly handQ = [new Quaternion(), new Quaternion()];
  readonly handW = [0, 0];
  readonly handQW = [0, 0];
  /** Angle the arm still has to turn from its own pose to the grip. */
  readonly arc = [0, 0];
  /** After letting go: how the hand sat on the forearm, and how much of that is left. */
  readonly relQ = [new Quaternion(), new Quaternion()]; readonly relW = [0, 0];
  /** How far the wanted ankle was out of reach (metres), per leg. */
  readonly over = [0, 0];
  /** Most a leg in the air may turn around the hip in this step, radians: the foot can pass right by the hip. */
  whip = 9; private footBend = [0, 0]; private legAx = [new Vector3(), new Vector3()]; private legDir = [new Vector3(0, -1, 0), new Vector3(0, -1, 0)];
  /** The limbs as they were drawn last frame: top speeds count from there, however often a frame is solved. */
  private foot = [new Quaternion(), new Quaternion()]; private f0 = [new Quaternion(), new Quaternion()]; private k0 = [0, 0]; private b0 = [0, 0]; private d0 = [new Vector3(0, -1, 0), new Vector3(0, -1, 0)]; private x0 = [new Vector3(), new Vector3()]; private e0 = [new Vector3(1, 0, 0), new Vector3(1, 0, 0)];
  /** A hand that has not arrived yet: shoulder and elbow keep to a top speed. */
  readonly armFree = [0, 0]; private armDir = [new Vector3(0, -1, 0), new Vector3(0, -1, 0)]; private a0 = [new Vector3(0, -1, 0), new Vector3(0, -1, 0)]; private g0 = [0, 0]; private wrist = [new Quaternion(), new Quaternion()]; private w0 = [new Quaternion(), new Quaternion()];
  /** Call once before the first solve of a frame. */
  begin() { for (let i = 0; i < 2; i++) { this.k0[i] = this.knee[i]; this.b0[i] = this.footBend[i]; this.d0[i].copy(this.legDir[i]); this.x0[i].copy(this.legAx[i]); this.e0[i].copy(this.armAx[i]); this.a0[i].copy(this.armDir[i]); this.g0[i] = this.elbow[i]; this.w0[i].copy(this.wrist[i]); this.f0[i].copy(this.foot[i]); } }
  readonly knee = [0, 0]; readonly elbow = [0, 0]; private armAx = [new Vector3(1, 0, 0), new Vector3(1, 0, 0)]; private axNow = [new Vector3(1, 0, 0), new Vector3(1, 0, 0)]; private armOn = [false, false];
  readonly ankleBend = [0, 0];
  private bones: (Object3D | null)[] = NAMES.map(() => null);

  bind(find: (name: string) => Object3D | undefined | null) {
    this.bones = NAMES.map((n) => find(n) ?? null);
    const missing = NAMES.filter((_n, i) => !this.bones[i]);
    return missing;
  }

  private child(i: number) { const p = PARENT[i]; return this.P[i].copy(OFF[i]).applyQuaternion(this.D[p]).add(this.P[p]); }

  /** Hips and body only: enough to know where the hip joints are. */
  body(p: Pose) {
    const { P, D } = this, h = D[B.hips];
    // yaw * tilted somersault * pitch * roll * twist
    ry(h, p[BY]);
    if (p[FL]) { mulY(h, p[TI]); mulX(h, -p[FL]); mulY(h, -p[TI]); }
    P[B.hips].set(p[HX], HIP_Y + p[HY], p[HZ]);
    if (p[FL]) { // turn about the belly, not about the hip joint
      v1.set(0, 0.2, 0); v2.copy(v1).applyQuaternion(h); P[B.hips].add(v1).sub(v2);
    }
    mulX(h, -p[BP]); mulZ(h, -p[BR]); mulY(h, p[TW]);
    this.child(B.thigh_L); this.child(B.thigh_R);
  }

  solve(p: Pose) {
    const { P, D } = this;
    this.body(p);
    D[B.root].identity();
    P[B.spine].copy(OFF[B.spine]); P[B.spine].y -= p[SQ] * 0.5; P[B.spine].applyQuaternion(D[B.hips]).add(P[B.hips]);
    const sp = D[B.spine].copy(D[B.hips]); mulY(sp, p[SY]); mulX(sp, -p[SP]); mulZ(sp, -p[SR]);
    P[B.chest].copy(OFF[B.chest]); P[B.chest].y -= p[SQ] * 0.5; P[B.chest].applyQuaternion(sp).add(P[B.spine]);
    const ch = D[B.chest].copy(sp); mulY(ch, p[CY]); mulX(ch, -p[CP]); mulZ(ch, -p[CR]);
    this.child(B.neck); const nk = D[B.neck].copy(ch); mulY(nk, p[NY]); mulX(nk, -p[NP]); mulZ(nk, -p[NR]);
    this.child(B.head); const hd = D[B.head].copy(nk); mulY(hd, p[DY]); mulX(hd, -p[DP]); mulZ(hd, -p[DR]);
    for (let i = 0; i < 2; i++) { this.arm(i, p); this.leg(i, p); }
  }

  /** Rotation of a limb bone from its direction and bend axis. */
  private limb(out: Quaternion, d: Vector3, axis: Vector3) { up.copy(d).negate(); return basisQ(out, axis, up); }

  private arm(i: number, p: Pose) {
    const { P, D } = this, S = SIDES[i], s = S.s, o = ARM + i * 10;
    this.child(S.sh);
    const sh = D[S.sh].copy(D[B.chest]); mulY(sh, s * p[o + AF]); mulZ(sh, s * p[o + AS]);
    this.child(S.ua);
    const ku = q1.copy(sh); mulX(ku, p[o + AP]); mulZ(ku, s * p[o + AA]); mulY(ku, s * p[o + AT]);
    let bend = p[o + AE]; if (bend < 0.02) bend = 0.02;
    P[S.fa].copy(DOWN).multiplyScalar(L1A).applyQuaternion(ku).add(P[S.ua]);
    const kf = q2.copy(ku); mulX(kf, bend);
    P[S.ha].copy(DOWN).multiplyScalar(L2A).applyQuaternion(kf).add(P[S.fa]);
    const w = this.handW[i];
    if (w > 0.001) {
      // the wrist travels in an arc around the shoulder, never through it, and takes the plane of the elbow along
      v1.copy(P[S.ha]).sub(P[S.ua]); const d0 = v1.length() || 1; v1.divideScalar(d0);
      v2.copy(this.hand[i]).sub(P[S.ua]); const d1 = v2.length() || 1; v2.divideScalar(d1);
      let d = d0 + (Math.min(d1, ARMMAX) - d0) * w; const cosA = clamp(v1.dot(v2), -1, 1);
      ax.set(1, 0, 0).applyQuaternion(ku);
      if (cosA < 0.9999) {
        v3.crossVectors(v1, v2); if (v3.lengthSq() < 0.02) v3.addScaledVector(ax, v3.dot(ax) < 0 ? -0.2 : 0.2); v3.addScaledVector(v1, -v3.dot(v1)).normalize();
        const a = Math.acos(cosA); this.arc[i] = a; dir.copy(v1).applyAxisAngle(v3, a * w); ax.applyAxisAngle(v3, a * w);
        if (w > 0.999) dir.copy(v2);
      } else dir.copy(v2);
      const lag = this.armFree[i] && this.armOn[i] && this.whip < 3;
      if (lag) { const go = this.a0[i].angleTo(dir), most = this.whip * 1.5; if (go > most) { v3.crossVectors(this.a0[i], dir); if (v3.lengthSq() > 1e-6) { v3.normalize(); dir.applyAxisAngle(v3, most - go); ax.applyAxisAngle(v3, most - go); } }
        const far = (k: number) => Math.sqrt(L1A * L1A + L2A * L2A + 2 * L1A * L2A * Math.cos(clamp(k, 0, Math.PI))), k = this.whip * 1.7; d = clamp(d, far(this.g0[i] + k), far(this.g0[i] - k)); }
      ax.addScaledVector(dir, -ax.dot(dir)); if (ax.lengthSq() < 1e-4) ax.set(1, 0, 0).applyQuaternion(sh).addScaledVector(dir, -dir.x); ax.normalize();
      // the elbow swings round the line from shoulder to hand no faster than a real one could
      const e0 = this.e0[i]; if (this.armOn[i] && this.whip < 3) { v3.copy(e0).addScaledVector(dir, -e0.dot(dir)); if (v3.lengthSq() > 0.01) { v3.normalize(); const g = Math.acos(clamp(v3.dot(ax), -1, 1)), most = this.whip * 0.8; if (g > most) { const turn = v1.crossVectors(v3, ax).dot(dir) < 0 ? -most : most; ax.copy(v3).applyAxisAngle(dir, turn); } } }
      this.axNow[i].copy(ax);
      d = clamp(d, 0.12, ARMMAX * 0.9995);
      const a = Math.acos(clamp((L1A * L1A + d * d - L2A * L2A) / (2 * L1A * d), -1, 1));
      v2.copy(dir).applyAxisAngle(ax, -a); // upper arm direction
      P[S.fa].copy(P[S.ua]).addScaledVector(v2, L1A);
      P[S.ha].copy(P[S.ua]).addScaledVector(dir, d);
      this.limb(ku, v2, ax);
      v3.copy(P[S.ha]).sub(P[S.fa]).normalize(); this.limb(kf, v3, ax);
      bend = Math.acos(clamp(v2.dot(v3), -1, 1));
    }
    this.elbow[i] = bend; this.armDir[i].copy(P[S.ha]).sub(P[S.ua]).normalize(); if (w > 0.001) this.armAx[i].copy(this.axNow[i]); else this.armAx[i].set(1, 0, 0).applyQuaternion(ku); this.armOn[i] = true;
    D[S.ua].copy(ku).multiply(S.Cua); D[S.fa].copy(kf).multiply(S.Cfa);
    const h = D[S.ha].copy(kf); mulY(h, s * p[o + WT]); mulZ(h, -s * p[o + WF]); mulX(h, p[o + WD]);
    if (this.relW[i] > 0.001) h.slerp(qc.copy(kf).multiply(this.relQ[i]), this.relW[i]); else if (this.handQW[i] > 0.001) h.slerp(this.handQ[i], this.handQW[i]);
    // the wrist turns the short way and no faster than a servo could, unless the palm lies on something
    qc.copy(kf).invert().multiply(h); if (this.armFree[i] && this.whip < 3) { const go = this.w0[i].angleTo(qc), most = this.whip * 1.8; if (go > most) { qc.slerp(this.w0[i], 1 - most / go); h.copy(kf).multiply(qc); } } this.wrist[i].copy(qc);
    const c = p[o + FC];
    this.child(S.fi); mulZ(D[S.fi].copy(h), -s * c); this.child(S.ft); mulZ(D[S.ft].copy(D[S.fi]), -s * c * 0.8);
    this.child(S.th); mulX(D[S.th].copy(h), -c * 0.5);
  }

  /** The numbers that would put the arm where it was solved last (swing, out, twist, elbow). */
  readArm(i: number, p: Pose) {
    const { D } = this, S = SIDES[i], o = ARM + i * 10; qc.copy(D[S.sh]).invert().multiply(D[S.ua]).multiply(q1.copy(S.Cua).invert());
    eu.setFromQuaternion(qc, 'XZY'); let ap = eu.x; if (ap < -1.9) ap += Math.PI * 2; // overhead counts as swung forward, so the way down is through the front
    p[o + AP] = ap; p[o + AA] = S.s * eu.z; p[o + AT] = S.s * eu.y; p[o + AE] = this.elbow[i];
    this.relQ[i].copy(D[S.fa]).multiply(q1.copy(S.Cfa).invert()).invert().multiply(D[S.ha]);
  }

  /** Thigh, shin and ankle from the FK numbers of a pose (needs body() first). Writes ankle and foot rotation. */
  legFK(i: number, p: Pose, outAnkle: Vector3, outQ: Quaternion) {
    const { P, D } = this, S = SIDES[i], s = S.s, o = LEG + i * 6;
    const k = q1.copy(D[B.hips]); mulY(k, -s * p[o + KO]); mulX(k, p[o]); mulZ(k, s * p[o + 1]);
    outAnkle.copy(DOWN).multiplyScalar(L1L).applyQuaternion(k).add(P[S.tg]);
    mulX(k, -Math.max(p[o + 2], 0.03));
    v1.copy(DOWN).multiplyScalar(L2L).applyQuaternion(k); outAnkle.add(v1);
    outQ.copy(k); mulX(outQ, p[o + 3]);
  }

  private leg(i: number, p: Pose) {
    const { P, D } = this, S = SIDES[i], s = S.s, A = this.ankle[i], Q = this.footQ[i];
    dir.copy(A).sub(P[S.tg]); let d = dir.length(); dir.divideScalar(d || 1);
    if (this.free[i] > 0) { const go = this.d0[i].angleTo(dir); if (go > this.whip) { v1.crossVectors(this.d0[i], dir); if (v1.lengthSq() < 1e-6) v1.set(1, 0, 0); dir.copy(this.d0[i]).applyAxisAngle(v1.normalize(), this.whip); } }
    this.legDir[i].copy(dir);
    // The knee bends about the pelvis' side axis, helped by where the foot points.
    qc.copy(D[B.hips]); mulY(qc, -s * p[LEG + i * 6 + KO]); ax.set(1, 0, 0).applyQuaternion(qc);
    v1.set(1, 0, 0).applyQuaternion(Q); const same = clamp(v1.dot(ax) * 2, 0, 1); ax.addScaledVector(v1, 0.5 * same * same * (3 - 2 * same));
    ax.addScaledVector(dir, -ax.dot(dir)).normalize();
    const was = this.x0[i]; if (this.whip < 3 && was.lengthSq() > 0) { const go = was.angleTo(ax), most = this.whip * (this.free[i] > 0 ? 1 : 1.5); if (go > most) { /* a standing leg too: turning the knee does not move the foot */ v1.crossVectors(was, ax); if (v1.lengthSq() < 1e-6) v1.copy(dir); ax.copy(was).applyAxisAngle(v1.normalize(), most); ax.addScaledVector(dir, -ax.dot(dir)).normalize(); } }
    this.legAx[i].copy(ax);
    this.over[i] = Math.max(0, d - LEGMAX * 0.9995);
    d = clamp(d, LEGMIN, LEGMAX * 0.9995);
    if (this.free[i] > 0 && this.whip < 3) { // the knee has a top speed: a foot in the air that is asked for more comes a frame or two later
      const most = this.whip * 1.35 / Math.min(1, this.free[i] * 5), far = (k: number) => Math.sqrt(L1L * L1L + L2L * L2L + 2 * L1L * L2L * Math.cos(clamp(k, 0, Math.PI))), k0 = this.k0[i]; d = clamp(d, Math.max(LEGMIN, far(k0 + most)), Math.min(LEGMAX * 0.9995, far(k0 - most)));
    }
    const a = Math.acos(clamp((L1L * L1L + d * d - L2L * L2L) / (2 * L1L * d), -1, 1));
    v2.copy(dir).applyAxisAngle(ax, a);
    P[S.sn].copy(P[S.tg]).addScaledVector(v2, L1L);
    P[S.fo].copy(P[S.tg]).addScaledVector(dir, d);
    v3.copy(P[S.fo]).sub(P[S.sn]).normalize();
    this.knee[i] = Math.acos(clamp(v2.dot(v3), -1, 1));
    this.limb(q1, v2, ax); this.limb(q2, v3, ax);
    D[S.tg].copy(q1).multiply(S.Ctg); D[S.sn].copy(q2).multiply(S.Csn);
    D[S.fo].copy(Q);
    // ankle bend: + toes up
    v1.set(0, 0, -1).applyQuaternion(Q); let bend = Math.atan2(-v1.dot(v3), v1.dot(up.copy(ax).cross(v3))); if (bend < -2.4 && this.ankleBend[i] > 0.4) bend += Math.PI * 2; else if (bend > 2.4 && this.ankleBend[i] < -0.4) bend -= Math.PI * 2; this.ankleBend[i] = bend; // no jump from one side to the other
    const lim = clamp(this.ankleBend[i], -0.87, 0.61); let show = lerp(this.ankleBend[i], lim, this.free[i]); if (this.free[i]) show = clamp(show, this.b0[i] - this.whip * 1.2, this.b0[i] + this.whip * 1.2); // the ankle has a top speed too
    if (show !== this.ankleBend[i]) { mulX(D[S.fo], show - this.ankleBend[i]); Q.copy(D[S.fo]); } this.footBend[i] = show;
    // and the foot as a whole: its heading can pass right across the shin
    qc.copy(D[S.sn]).invert().multiply(D[S.fo]); if (this.free[i] > 0 && this.whip < 3) { const go = this.f0[i].angleTo(qc), most = this.whip * 1.35 / Math.min(1, this.free[i] * 5); if (go > most) { qc.slerp(this.f0[i], 1 - most / go); D[S.fo].copy(D[S.sn]).multiply(qc); Q.copy(D[S.fo]); } } this.foot[i].copy(qc);
    this.child(S.to); mulX(D[S.to].copy(Q), this.toe[i]);
  }

  /** Write local rotations to the bound bones. */
  apply() {
    const { P, D, bones } = this;
    for (let i = 0; i < NAMES.length; i++) {
      const b = bones[i]; if (!b) continue; const p = PARENT[i];
      if (p < 0) { b.quaternion.copy(D[i]); continue; }
      b.quaternion.copy(D[p]).invert().multiply(D[i]);
      if (i === B.hips) b.position.copy(P[i]).sub(P[p]);
      else if (i === B.spine || i === B.chest) b.position.copy(P[i]).sub(P[p]).applyQuaternion(q1.copy(D[p]).invert());
    }
  }

  /** A point given in the space of a bone, in character space. */
  point(bone: number, local: Vector3, out: Vector3) { return out.copy(local).applyQuaternion(this.D[bone]).add(this.P[bone]); }
}
