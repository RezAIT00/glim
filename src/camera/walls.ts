// What the camera asks the collision world. No state, so every answer is repeatable. Owner: camera.
import * as THREE from 'three';
import type { CollisionWorld } from '../core/types';
import { CAMERA } from './tuning';

const up = new THREE.Vector3(0, 1, 0);
const o = new THREE.Vector3(), d = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Vector3(), hitP = new THREE.Vector3(), touch = new THREE.Vector3(), feet = new THREE.Vector3();
export const SKIN = 0.03;

/** Directions for the inside test: slightly crooked, so that no ray runs exactly along an edge. */
const LOOK = [[0.0123, 0.9998, 0.0071], [0.9211, 0.0713, 0.3827], [-0.9107, 0.0891, -0.4035], [0.3713, 0.0617, -0.9264], [-0.4129, 0.0533, 0.9092]];
const probe = { point: new THREE.Vector3(), normal: new THREE.Vector3(), face: new THREE.Vector3(), distance: 0, surface: '', flags: 0, back: false };
/** Boards that are in the picture but not in the collision world: the decks of the first scaffold in Love Lane stand inside a net (heights from pipeline/props/lane.py, net()). */
const BOARDS = [1.08, 1.27, 2.82, 5.05, 7.6].map((y) => ({ x0: -64.3, x1: -56.2, z0: 224.6, z1: 226.6, y }));
export class Walls {
  /** For a slow player: decks count as walls for the arm, also from below. (One-way decks are open from below in the collision world; a fast camera passes them.) */
  decks = false; private one = 0;
  /** Set by the last boom(): something narrow stands between the camera and the robot. */
  narrowHit = false; casts = 0;
  /** Free length up to the first thing of any kind, also narrow ones. */
  near = 0;
  private mask = 0; private solid = 0;
  private getWorld: () => CollisionWorld;
  constructor(getWorld: () => CollisionWorld) { this.getWorld = getWorld; }
  get world() { return this.getWorld(); }
  /** Call once per frame: leaves and things marked nocam never move the camera. */
  begin() { const w = this.world; this.mask = w.flagBit('nocam') | w.flagBit('soft'); this.one = w.flagBit('oneway'); this.solid = this.mask | this.one; this.casts = 0; }

  sphere(from: THREE.Vector3, dir: THREE.Vector3, r: number, max: number) {
    if (max <= 1e-4) return null; this.casts++; return this.world.spherecast(from, dir, r, max, this.mask);
  }
  ray(from: THREE.Vector3, dir: THREE.Vector3, max: number) {
    if (max <= 1e-4) return null; this.casts++; return this.world.raycast(from, dir, max, this.mask);
  }
  /** Is the straight line free? */
  clear(a: THREE.Vector3, b: THREE.Vector3) { q.subVectors(b, a); const l = q.length(); return l < 1e-4 || !this.ray(a, q.multiplyScalar(1 / l), l); }

  /**
   * Free length from p along dir, up to want. Posts, pillars, bars and wires are looked past (they may cross the
   * picture for a moment); walls are not.
   */
  boom(p: THREE.Vector3, dir: THREE.Vector3, want: number, r: number): number { const l = this.arm(p, dir, want, r); return this.decks ? this.under(p, dir, l) : l; }
  /** The same length, but ending before the first deck in between. */
  private under(p: THREE.Vector3, dir: THREE.Vector3, l: number): number {
    const gap = 0.2 / Math.max(0.2, Math.abs(dir.y)); d.copy(dir).negate(); let end = l, left = l;
    for (let k = 0; k < 4 && left > 0.05; k++) { o.copy(p).addScaledVector(dir, left); const h = this.ray(o, d, left - 0.02); if (!h) break; left -= h.distance + 0.02; if (h.flags & this.one) end = Math.max(0, left - gap); }
    for (const q of BOARDS) { const k = dir.y ? (q.y - p.y) / dir.y : -1, x = p.x + dir.x * k, z = p.z + dir.z * k; if (k > 0 && k < end && x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1) end = Math.max(0, k - gap); }
    return end;
  }
  /** Can this point of the robot be seen from there, with decks and boards as they look? */
  sees(eye: THREE.Vector3, x: number, y: number, z: number): boolean {
    q.set(x - eye.x, y - eye.y, z - eye.z); const l = q.length(); if (l < 0.1) return true; if (this.ray(eye, q.multiplyScalar(1 / l), l - 0.05)) return false;
    for (const b of BOARDS) if ((eye.y - b.y) * (y - b.y) < 0) { const k = (b.y - eye.y) / q.y, X = eye.x + q.x * k, Z = eye.z + q.z * k; if (X > b.x0 && X < b.x1 && Z > b.z0 && Z < b.z1) return false; }
    return true;
  }
  private arm(p: THREE.Vector3, dir: THREE.Vector3, want: number, r: number): number {
    this.narrowHit = false; this.near = want;
    let start = 0;
    for (let k = 0; k < 3; k++) {
      o.copy(p).addScaledVector(dir, start);
      const h = this.sphere(o, dir, r, want - start);
      if (!h) return want;
      const at = start + h.distance; if (k === 0) this.near = Math.max(0, at - SKIN);
      // Judge by the point that was touched, a little inside the surface: the underside of a door frame is not a post.
      hitP.copy(h.point).addScaledVector(h.normal, -0.04); touch.copy(h.normal);
      const past = this.narrowEnd(p, dir, at, want, r);
      if (past < 0) return Math.max(0, at - SKIN);
      this.narrowHit = true;
      start = past + r + 0.05;
      if (start >= want) return want;
    }
    return want;
  }
  /** If what stands at distance `at` is narrow, the distance where it ends. Otherwise -1. */
  private narrowEnd(p: THREE.Vector3, dir: THREE.Vector3, at: number, want: number, r: number): number {
    const w = CAMERA.narrow.v; // also right behind him: a lamp post or scaffold pole at his back is still only a pole
    s.crossVectors(dir, up); if (s.lengthSq() < 1e-6) return -1; s.normalize();
    let free = this.around(p, hitP, s, w);
    if (!free) { s.cross(dir).normalize(); free = this.around(p, hitP, s, w); }
    if (!free) return -1;
    // A wall seen along its length also has free air on both sides, but it goes on behind the touched edge.
    for (const deep of [0, 0.1]) { o.copy(hitP).addScaledVector(dir, 0.75).addScaledVector(touch, -deep); if ((this.world as any).inside?.(o.x, o.y, o.z)) return -1; }
    // Thickness, measured from behind.
    const back = Math.min(1.3, Math.max(0.3, want - at) + 0.6);
    o.copy(p).addScaledVector(dir, at + r + back); d.copy(dir).negate();
    if ((this.world as any).inside?.(o.x, o.y, o.z)) return -1; // the far point is still inside something: it is thick
    const h = this.ray(o, d, back + r);
    if (!h) return at + r + 0.15;
    return at + r + back - h.distance;
  }
  /** Is there a deck close above him, or above the place behind him? */
  lid(at: THREE.Vector3, ground: number, back: THREE.Vector3): boolean {
    for (const k of [0, 1.3]) { o.set(at.x + back.x * k, ground + 5, at.z + back.z * k); const h = this.ray(o, d.set(0, -1, 0), 3.2); if (h && h.flags & this.one) return true; }
    return BOARDS.some((b) => ground < b.y && b.y < ground + 5 && at.x > b.x0 && at.x < b.x1 && at.z > b.z0 - 1.5 && at.z < b.z1 + 1.5);
  }
  /** Does something small end here, like a chimney, and not a parapet or a roof? */
  stack(top: THREE.Vector3): boolean {
    let n = 0; for (const [x, z] of [[1.35, 0], [-1.35, 0], [0, 1.35], [0, -1.35]]) { o.set(top.x + x, top.y + 0.3, top.z + z); if (!this.ray(o, d.set(0, -1, 0), 1)) n++; }
    return n > 2;
  }
  private around(p: THREE.Vector3, at: THREE.Vector3, side: THREE.Vector3, w: number) {
    for (const k of [w, -w]) {
      d.copy(at).addScaledVector(side, k).sub(p); const l = d.length(); d.multiplyScalar(1 / l);
      if (this.ray(p, d, l + 0.7)) return false;
    }
    return true;
  }
  /** Is this point inside a solid? */
  inside(p: THREE.Vector3): boolean {
    // Roof slabs sit inside the house blocks, so one ray can meet a front side although the point is inside. From outside no ray ever meets a back side first,
    // except under a one-way platform (fire escape, awning), which is only a top: those do not count.
    const w = this.world as any; if (!w.ray) return false; let backs = 0;
    for (const d of LOOK) if (w.ray(probe, p.x, p.y, p.z, d[0], d[1], d[2], 200, this.solid, true) && probe.back && ++backs > 1) { this.casts++; return true; }
    this.casts++; return false;
  }
  /** Does a ball here touch anything the camera must stay out of? */
  touches(p: THREE.Vector3, r: number): boolean { // not world.overlap(): that one counts the invisible edges of the district, which are nocam
    const w = this.world as any; feet.set(p.x, p.y - r, p.z); this.casts++;
    return (w.capsule ? w.capsule(feet, r, 2 * r, this.mask) && Math.hypot(feet.x - p.x, feet.y + r - p.y, feet.z - p.z) > 1e-3 : false) || this.inside(p);
  }
  /** Moves a small ball out of anything solid. Returns true if it had to move. */
  pushOut(c: THREE.Vector3, r: number): boolean {
    const w = this.world as any; feet.set(c.x, c.y - r, c.z); this.casts++;
    const moved = w.capsule ? w.capsule(feet, r, 2 * r, this.mask) : w.resolveCapsule(feet, r, 2 * r);
    if (moved) c.set(feet.x, feet.y + r, feet.z);
    return moved;
  }
}
