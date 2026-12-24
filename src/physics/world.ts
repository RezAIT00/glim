// The collision world: static triangles in one bounding-volume tree per added set. Owner: movement.
// Pure maths, no DOM, so simulations can run it in Node.
import * as THREE from 'three';
import { MeshBVH, SAH } from 'three-mesh-bvh';
import type { ColliderData, ColliderFlag, CollisionWorld, Hit, Surface } from '../core/types';

export const SURFACES: Surface[] = ['brick', 'brownstone', 'stone', 'concrete', 'asphalt', 'tar', 'gravel', 'metal', 'wood', 'glass', 'foliage', 'grass', 'water', 'fabric'];
export const FLAGS: ColliderFlag[] = ['nowall', 'noledge', 'bounce', 'soft', 'oneway', 'kill', 'nocam'];
export const F_NOWALL = 1, F_NOLEDGE = 2, F_BOUNCE = 4, F_SOFT = 8, F_ONEWAY = 16, F_KILL = 32, F_NOCAM = 64;
/** Internal: triangle from a loose mesh, solid from both sides. */
const F_TWOSIDED = 1 << 14;

/** Extra collider kind on top of the shared format: a sloped plank, for stairs, stoops, ramps and hills. */
export interface ColliderDataX extends ColliderData { ramps?: { a: number[]; b: number[]; w: number; t?: number; s?: Surface; f?: ColliderFlag[] }[] }

/** A hit that also knows the true normal of the triangle (normal can lean on edges). */
export interface PHit extends Hit { face: THREE.Vector3; back: boolean }
export const makeHit = (): PHit => ({ point: new THREE.Vector3(), normal: new THREE.Vector3(), face: new THREE.Vector3(), distance: 0, surface: 'concrete', flags: 0, back: false });

const surfaceIndex = (s: string | undefined): number => {
  if (!s) return 3;
  const i = SURFACES.indexOf(s as Surface); if (i >= 0) return i;
  // Library names such as "roof_tar" are understood by the surface word they contain.
  for (let k = 0; k < SURFACES.length; k++) if (s.includes(SURFACES[k])) return k;
  return 3;
};
const flagMask = (f?: ColliderFlag[]) => { let m = 0; if (f) for (const x of f) { const i = FLAGS.indexOf(x); if (i >= 0) m |= 1 << i; } return m; };

/** One added set of colliders with its own tree. */
class Chunk {
  n = 0;
  p!: Float32Array; nrm!: Float32Array; s!: Uint8Array; f!: Uint16Array;
  f32!: Float32Array; u32!: Uint32Array; u16!: Uint16Array;
  id: number; origin: string; raw: { p: number[]; s: number[]; f: number[] };
  constructor(id: number, origin: string, raw: { p: number[]; s: number[]; f: number[] }) { this.id = id; this.origin = origin; this.raw = raw; }
  build() {
    const { p, s, f } = this.raw, n = s.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
    const bvh = new MeshBVH(geo, { strategy: SAH, targetLeafSize: 4, verbose: false } as any);
    const idx = geo.index!.array;
    this.n = n; this.p = new Float32Array(n * 9); this.nrm = new Float32Array(n * 3); this.s = new Uint8Array(n); this.f = new Uint16Array(n);
    for (let i = 0; i < n; i++) {
      const t = (idx[i * 3] / 3) | 0;
      for (let k = 0; k < 3; k++) { const vi = idx[i * 3 + k] * 3; this.p[i * 9 + k * 3] = p[vi]; this.p[i * 9 + k * 3 + 1] = p[vi + 1]; this.p[i * 9 + k * 3 + 2] = p[vi + 2]; }
      const o = i * 9, P = this.p;
      const ax = P[o + 3] - P[o], ay = P[o + 4] - P[o + 1], az = P[o + 5] - P[o + 2], bx = P[o + 6] - P[o], by = P[o + 7] - P[o + 1], bz = P[o + 8] - P[o + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1;
      this.nrm[i * 3] = nx / l; this.nrm[i * 3 + 1] = ny / l; this.nrm[i * 3 + 2] = nz / l;
      this.s[i] = s[t]; this.f[i] = f[t];
    }
    const root = (bvh as any)._roots[0] as ArrayBuffer;
    this.f32 = new Float32Array(root); this.u32 = new Uint32Array(root); this.u16 = new Uint16Array(root);
    this.raw = { p: [], s: [], f: [] };
  }
}

const stack = new Int32Array(256);
// Closest-point scratch results
let cx = 0, cy = 0, cz = 0;
/** Closest point on triangle to a point (Ericson). Result in cx, cy, cz. Returns squared distance. */
function closestPT(P: Float32Array, o: number, px: number, py: number, pz: number): number {
  const ax = P[o], ay = P[o + 1], az = P[o + 2], bx = P[o + 3], by = P[o + 4], bz = P[o + 5], dx = P[o + 6], dy = P[o + 7], dz = P[o + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = dx - ax, acy = dy - ay, acz = dz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { cx = ax; cy = ay; cz = az; } else {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { cx = bx; cy = by; cz = bz; } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); cx = ax + v * abx; cy = ay + v * aby; cz = az + v * abz; } else {
        const cpx = px - dx, cpy = py - dy, cpz = pz - dz;
        const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { cx = dx; cy = dy; cz = dz; } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); cx = ax + w * acx; cy = ay + w * acy; cz = az + w * acz; } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); cx = bx + w * (dx - bx); cy = by + w * (dy - by); cz = bz + w * (dz - bz); } else {
              const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
              cx = ax + abx * v + acx * w; cy = ay + aby * v + acy * w; cz = az + abz * v + acz * w;
            }
          }
        }
      }
    }
  }
  const ex = px - cx, ey = py - cy, ez = pz - cz; return ex * ex + ey * ey + ez * ez;
}

export class World implements CollisionWorld {
  ready = false;
  private chunks: Chunk[] = [];
  private pending: Chunk[] = [];
  private nextId = 1;
  /** Set by the browser module to resolve "meshes" entries. */
  loadMesh: ((url: string, node?: string) => Promise<Float32Array>) | null = null;
  warn: (where: string, e: unknown) => void = () => {};
  queries = 0;

  // Candidate list for capsule tests: chunk and triangle index.
  private cc: Chunk[] = []; private ct = new Int32Array(4096); private cn = 0;

  flagBit(f: ColliderFlag) { const i = FLAGS.indexOf(f); return i < 0 ? 0 : 1 << i; }

  // ---------------------------------------------------------------- building
  add(data: ColliderData, origin = 'colliders'): Promise<number> | number {
    const raw = { p: [] as number[], s: [] as number[], f: [] as number[] };
    const tri = (a: number[], b: number[], c: number[], s: number, f: number) => { raw.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); raw.s.push(s); raw.f.push(f); };
    for (const b of data.boxes ?? []) {
      const [x, y, z] = b.c, [hx, hy, hz] = b.h, r = b.ry ?? 0, co = Math.cos(r), si = Math.sin(r), s = surfaceIndex(b.s), f = flagMask(b.f);
      const V = (i: number, j: number, k: number) => { const lx = i * hx, lz = k * hz; return [x + lx * co + lz * si, y + j * hy, z - lx * si + lz * co]; };
      const quad = (a: number[], q: number[], c: number[], d: number[]) => { tri(a, q, c, s, f); tri(a, c, d, s, f); };
      quad(V(-1, 1, 1), V(1, 1, 1), V(1, 1, -1), V(-1, 1, -1));
      if (f & F_ONEWAY) continue;
      quad(V(-1, -1, -1), V(1, -1, -1), V(1, -1, 1), V(-1, -1, 1));
      quad(V(-1, -1, 1), V(1, -1, 1), V(1, 1, 1), V(-1, 1, 1));
      quad(V(1, -1, -1), V(-1, -1, -1), V(-1, 1, -1), V(1, 1, -1));
      quad(V(1, -1, 1), V(1, -1, -1), V(1, 1, -1), V(1, 1, 1));
      quad(V(-1, -1, -1), V(-1, -1, 1), V(-1, 1, 1), V(-1, 1, -1));
    }
    // Sloped planks from a to b (middle of the walking surface), w wide, t thick.
    for (const q of (data as ColliderDataX).ramps ?? []) {
      const [ax, ay, az] = q.a, [bx, by, bz] = q.b, s = surfaceIndex(q.s), f = flagMask(q.f), l = Math.hypot(bx - ax, bz - az) || 1, sx = (-(bz - az) / l) * q.w * 0.5, sz = ((bx - ax) / l) * q.w * 0.5, t = q.t ?? 0.3;
      const A = [ax + sx, ay, az + sz], B = [bx + sx, by, bz + sz], C = [bx - sx, by, bz - sz], D = [ax - sx, ay, az - sz], dn = (v: number[]) => [v[0], v[1] - t, v[2]], a = dn(A), b = dn(B), c = dn(C), d = dn(D);
      const quad = (p: number[], u: number[], v: number[], w: number[]) => { tri(p, u, v, s, f); tri(p, v, w, s, f); };
      quad(A, B, C, D); if (f & F_ONEWAY) continue;
      quad(d, c, b, a); quad(b, B, A, a); quad(d, D, C, c); quad(a, A, D, d); quad(c, C, B, b);
    }
    for (const p of data.prisms ?? []) {
      let pts = p.p.map(([x, z]) => new THREE.Vector2(x, z));
      if (pts.length > 3 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-6) pts.pop();
      if (pts.length < 3) continue;
      if (THREE.ShapeUtils.area(pts) < 0) pts = pts.reverse();
      const s = surfaceIndex(p.s), side = p.side ? surfaceIndex(p.side) : s, f = flagMask(p.f);
      // Counter-clockwise in (x, z) looks clockwise from above, so tops are flipped.
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(pts, [])) {
        const A = pts[a], B = pts[b], C = pts[c];
        tri([A.x, p.y1, A.y], [C.x, p.y1, C.y], [B.x, p.y1, B.y], s, f);
        if (!(f & F_ONEWAY)) tri([A.x, p.y0, A.y], [B.x, p.y0, B.y], [C.x, p.y0, C.y], side, f);
      }
      if (f & F_ONEWAY) continue;
      for (let i = 0; i < pts.length; i++) {
        const A = pts[i], B = pts[(i + 1) % pts.length];
        const a0 = [A.x, p.y0, A.y], b0 = [B.x, p.y0, B.y], a1 = [A.x, p.y1, A.y], b1 = [B.x, p.y1, B.y];
        tri(a0, a1, b1, side, f); tri(a0, b1, b0, side, f);
      }
    }
    const chunk = new Chunk(this.nextId++, origin, raw);
    const meshes = data.meshes ?? [];
    if (!meshes.length || !this.loadMesh) { this.pending.push(chunk); return chunk.id; }
    return (async () => {
      await Promise.all(meshes.map(async (m) => {
        try {
          const pos = await this.loadMesh!((data.base ?? '') + m.glb, m.node), s = surfaceIndex(m.s), f = flagMask(m.f) | F_TWOSIDED;
          for (let i = 0; i < pos.length; i += 9) {
            const a = [pos[i], pos[i + 1], pos[i + 2]], b = [pos[i + 3], pos[i + 4], pos[i + 5]], c = [pos[i + 6], pos[i + 7], pos[i + 8]];
            // Slivers have no direction and only cause trouble.
            const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
            if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-7) tri(a, b, c, s, f);
          }
        } catch (e) { this.warn('physics mesh ' + m.glb, e); }
      }));
      this.pending.push(chunk); return chunk.id;
    })();
  }
  remove(id: number) {
    this.chunks = this.chunks.filter((c) => c.id !== id); this.pending = this.pending.filter((c) => c.id !== id);
    this.ready = this.chunks.length > 0;
  }
  build() {
    for (const c of this.pending) if (c.raw.s.length) { c.build(); this.chunks.push(c); }
    this.pending = []; this.ready = this.chunks.length > 0;
  }
  get triangles() { let n = 0; for (const c of this.chunks) n += c.n; return n; }

  // ---------------------------------------------------------------- rays
  raycast(from: THREE.Vector3, dir: THREE.Vector3, maxDist: number, ignoreFlags = F_SOFT): Hit | null {
    const h = makeHit(); return this.ray(h, from.x, from.y, from.z, dir.x, dir.y, dir.z, maxDist, ignoreFlags) ? h : null;
  }
  /** Ray without allocation. Fronts of solids only, unless both is set (then out.back tells which side was hit). */
  ray(out: PHit, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, ignore = F_SOFT, both = false): boolean {
    this.queries++;
    let best = max, bc: Chunk | null = null, bt = -1;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    for (const c of this.chunks) {
      const { f32, u32, u16, p: P, nrm: N, f: F } = c;
      let sp = 0; stack[sp++] = 0;
      while (sp > 0) {
        const n = stack[--sp];
        let t0 = 0, t1 = best;
        let a = (f32[n] - ox) * ix, b = (f32[n + 3] - ox) * ix; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        a = (f32[n + 1] - oy) * iy; b = (f32[n + 4] - oy) * iy; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        a = (f32[n + 2] - oz) * iz; b = (f32[n + 5] - oz) * iz; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1 + 1e-5) continue;
        if (u16[n * 2 + 15] === 0xffff) {
          const off = u32[n + 6], cnt = u16[n * 2 + 14];
          for (let i = off; i < off + cnt; i++) {
            const fl = F[i]; if (fl & ignore) continue;
            const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2], den = nx * dx + ny * dy + nz * dz;
            if (den > -1e-9 && !(both || fl & F_TWOSIDED)) continue;
            if (Math.abs(den) < 1e-9) continue;
            const o = i * 9, t = ((P[o] - ox) * nx + (P[o + 1] - oy) * ny + (P[o + 2] - oz) * nz) / den;
            if (t < 0 || t >= best) continue;
            if (!inTri(P, o, nx, ny, nz, ox + dx * t, oy + dy * t, oz + dz * t)) continue;
            best = t; bc = c; bt = i;
          }
        } else {
          const l = n + 8, r = n + u32[n + 6] * 8, ax = u32[n + 7], d = ax === 0 ? dx : ax === 1 ? dy : dz;
          if (d >= 0) { stack[sp++] = r; stack[sp++] = l; } else { stack[sp++] = l; stack[sp++] = r; }
        }
      }
    }
    if (!bc) return false;
    const nx = bc.nrm[bt * 3], ny = bc.nrm[bt * 3 + 1], nz = bc.nrm[bt * 3 + 2], back = nx * dx + ny * dy + nz * dz > 0, s = back ? -1 : 1;
    out.distance = best; out.point.set(ox + dx * best, oy + dy * best, oz + dz * best); out.normal.set(nx * s, ny * s, nz * s); out.face.copy(out.normal);
    out.flags = bc.f[bt] & 0x3fff; out.surface = SURFACES[bc.s[bt]]; out.back = back && !(bc.f[bt] & F_TWOSIDED);
    return true;
  }
  /** Is this point inside a solid box or prism? Counts solids left against solids entered along a ray, which stays right where solids overlap (a window sill set into a house). Two of three rays must agree. */
  inside(x: number, y: number, z: number): boolean {
    const a = this.leaves(x, y, z, 0.0123, 0.9998, 0.0071) > 0, b = this.leaves(x, y, z, -0.0091, -0.9999, 0.0113) > 0;
    return a === b ? a : this.leaves(x, y, z, 0.5717, 0.3113, -0.7591) > 0;
  }
  private leaves(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
    this.queries++; let sum = 0; const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    for (const c of this.chunks) {
      const { f32, u32, u16, p: P, nrm: N, f: F } = c; let sp = 0; stack[sp++] = 0;
      while (sp > 0) {
        const n = stack[--sp]; let t0 = 0, t1 = 300;
        let a = (f32[n] - ox) * ix, b = (f32[n + 3] - ox) * ix; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        a = (f32[n + 1] - oy) * iy; b = (f32[n + 4] - oy) * iy; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        a = (f32[n + 2] - oz) * iz; b = (f32[n + 5] - oz) * iz; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1 + 1e-5) continue;
        if (u16[n * 2 + 15] !== 0xffff) { stack[sp++] = n + 8; stack[sp++] = n + u32[n + 6] * 8; continue; }
        const off = u32[n + 6], cnt = u16[n * 2 + 14];
        for (let i = off; i < off + cnt; i++) {
          if (F[i] & (F_SOFT | F_ONEWAY | F_TWOSIDED)) continue; const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2], den = nx * dx + ny * dy + nz * dz; if (Math.abs(den) < 1e-9) continue;
          const o = i * 9, t = ((P[o] - ox) * nx + (P[o + 1] - oy) * ny + (P[o + 2] - oz) * nz) / den; if (t < 0 || !inTri(P, o, nx, ny, nz, ox + dx * t, oy + dy * t, oz + dz * t)) continue;
          sum += den > 0 ? 1 : -1;
        }
      }
    }
    return sum;
  }

  spherecast(from: THREE.Vector3, dir: THREE.Vector3, radius: number, maxDist: number, ignoreFlags = F_SOFT): Hit | null {
    const h = makeHit(); return this.sphere(h, from.x, from.y, from.z, dir.x, dir.y, dir.z, radius, maxDist, ignoreFlags) ? h : null;
  }
  /** Swept sphere without allocation. */
  sphere(out: PHit, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r: number, max: number, ignore = F_SOFT): boolean {
    this.queries++;
    let best = max, bestDen = 1, bc: Chunk | null = null, bt = -1, px = 0, py = 0, pz = 0;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, r2 = r * r;
    for (const c of this.chunks) {
      const { f32, u32, u16, p: P, nrm: N, f: F } = c;
      let sp = 0; stack[sp++] = 0;
      while (sp > 0) {
        const n = stack[--sp];
        let t0 = 0, t1 = best;
        let a = (f32[n] - r - ox) * ix, b = (f32[n + 3] + r - ox) * ix; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        a = (f32[n + 1] - r - oy) * iy; b = (f32[n + 4] + r - oy) * iy; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        a = (f32[n + 2] - r - oz) * iz; b = (f32[n + 5] + r - oz) * iz; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1 + 1e-5) continue;
        if (u16[n * 2 + 15] !== 0xffff) {
          const l = n + 8, rr = n + u32[n + 6] * 8, ax = u32[n + 7], d = ax === 0 ? dx : ax === 1 ? dy : dz;
          if (d >= 0) { stack[sp++] = rr; stack[sp++] = l; } else { stack[sp++] = l; stack[sp++] = rr; }
          continue;
        }
        const off = u32[n + 6], cnt = u16[n * 2 + 14];
        for (let i = off; i < off + cnt; i++) {
          const fl = F[i]; if (fl & ignore) continue;
          let nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2], den = nx * dx + ny * dy + nz * dz;
          if (fl & F_TWOSIDED && den > 0) { nx = -nx; ny = -ny; nz = -nz; den = -den; }
          if (den > 1e-6) continue;
          const o = i * 9, s = (ox - P[o]) * nx + (oy - P[o + 1]) * ny + (oz - P[o + 2]) * nz;
          if (s < 0) continue;
          let hitT = Infinity, hx = 0, hy = 0, hz = 0;
          const d2 = closestPT(P, o, ox, oy, oz);
          if (d2 < r2) {
            if ((cx - ox) * dx + (cy - oy) * dy + (cz - oz) * dz <= 1e-6) continue;
            hitT = 0; hx = cx; hy = cy; hz = cz;
          } else {
            if (den < -1e-7) {
              const t = (s - r) / -den;
              if (t >= best + 1e-5) continue;
              if (t >= 0) { const qx = ox + dx * t - nx * r, qy = oy + dy * t - ny * r, qz = oz + dz * t - nz * r; if (inTri(P, o, nx, ny, nz, qx, qy, qz)) { hitT = t; hx = qx; hy = qy; hz = qz; } }
            }
            if (hitT === Infinity) for (let e = 0; e < 3; e++) {
              const ea = o + e * 3, eb = o + ((e + 1) % 3) * 3;
              const t = rayCapsule(ox, oy, oz, dx, dy, dz, P[ea], P[ea + 1], P[ea + 2], P[eb], P[eb + 1], P[eb + 2], r2);
              if (t < hitT) { hitT = t; hx = ecx; hy = ecy; hz = ecz; }
            }
          }
          // Two faces share the edge that was hit: report the one that faces the sweep.
          if (hitT < best - 1e-5 || (hitT < best + 1e-5 && den < bestDen)) { best = Math.min(best, hitT); bestDen = den; bc = c; bt = i; px = hx; py = hy; pz = hz; }
        }
      }
    }
    if (!bc) return false;
    let fx = bc.nrm[bt * 3], fy = bc.nrm[bt * 3 + 1], fz = bc.nrm[bt * 3 + 2]; if (fx * dx + fy * dy + fz * dz > 0) { fx = -fx; fy = -fy; fz = -fz; }
    out.distance = best; out.point.set(px, py, pz); out.face.set(fx, fy, fz);
    out.normal.set(ox + dx * best - px, oy + dy * best - py, oz + dz * best - pz);
    const l = out.normal.length(); if (l > 1e-6) out.normal.multiplyScalar(1 / l); else out.normal.copy(out.face);
    out.flags = bc.f[bt] & 0x3fff; out.surface = SURFACES[bc.s[bt]]; out.back = false;
    return true;
  }

  // ---------------------------------------------------------------- capsule
  /** Collect triangles whose bounds touch a box. */
  private gather(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, ignore: number, want = 0) {
    this.queries++; this.cn = 0;
    for (const c of this.chunks) {
      const { f32, u32, u16, p: P, f: F } = c;
      let sp = 0; stack[sp++] = 0;
      while (sp > 0) {
        const n = stack[--sp];
        if (f32[n] > x1 || f32[n + 3] < x0 || f32[n + 1] > y1 || f32[n + 4] < y0 || f32[n + 2] > z1 || f32[n + 5] < z0) continue;
        if (u16[n * 2 + 15] !== 0xffff) { stack[sp++] = n + 8; stack[sp++] = n + u32[n + 6] * 8; continue; }
        const off = u32[n + 6], cnt = u16[n * 2 + 14];
        for (let i = off; i < off + cnt; i++) {
          if (F[i] & ignore || (want && !(F[i] & want))) continue;
          const o = i * 9, a = P[o], b = P[o + 3], d = P[o + 6];
          if ((a > x1 && b > x1 && d > x1) || (a < x0 && b < x0 && d < x0)) continue;
          const e = P[o + 1], g = P[o + 4], h = P[o + 7];
          if ((e > y1 && g > y1 && h > y1) || (e < y0 && g < y0 && h < y0)) continue;
          const j = P[o + 2], k = P[o + 5], l = P[o + 8];
          if ((j > z1 && k > z1 && l > z1) || (j < z0 && k < z0 && l < z0)) continue;
          if (this.cn < 4096) { this.cc[this.cn] = c; this.ct[this.cn++] = i; }
        }
      }
    }
  }

  resolveCapsule(feet: THREE.Vector3, radius: number, height: number, onContact?: (h: Hit) => void): boolean {
    return this.capsule(feet, radius, height, F_SOFT, onContact as any);
  }
  /** Push a vertical capsule out of everything, deepest contact first, which is what makes seams between boxes vanish. */
  capsule(feet: THREE.Vector3, r: number, height: number, ignore: number, onContact?: (h: PHit) => void): boolean {
    const m = r + 0.25; let moved = false;
    this.gather(feet.x - m, feet.y - 0.25, feet.z - m, feet.x + m, feet.y + height + 0.25, feet.z + m, ignore);
    if (!this.cn) return false;
    for (let it = 0; it < 10; it++) {
      let deep = 1e-5, bi = -1, bx = 0, by = 0, bz = 0, qx = 0, qy = 0, qz = 0;
      const x = feet.x, z = feet.z, y0 = feet.y + r, y1 = Math.max(y0, feet.y + height - r);
      for (let i = 0; i < this.cn; i++) {
        const c = this.cc[i], t = this.ct[i];
        if (c.f[t] & F_ONEWAY && feet.y < Math.max(c.p[t * 9 + 1], c.p[t * 9 + 4], c.p[t * 9 + 7]) - 0.16) continue;
        const d = capTri(c.p, t * 9, c.nrm, t * 3, x, y0, y1, z, r);
        if (d > deep) { deep = d; bi = i; bx = sx; by = sy; bz = sz; qx = cx; qy = cy; qz = cz; }
      }
      if (bi < 0) break;
      feet.x += bx * deep; feet.y += by * deep; feet.z += bz * deep; moved = true;
      if (onContact) {
        const c = this.cc[bi], t = this.ct[bi], h = contactHit;
        h.normal.set(bx, by, bz); h.point.set(qx, qy, qz); h.distance = -deep; h.flags = c.f[t] & 0x3fff; h.surface = SURFACES[c.s[t]]; h.back = false;
        h.face.set(c.nrm[t * 3], c.nrm[t * 3 + 1], c.nrm[t * 3 + 2]); if (h.face.dot(h.normal) < 0) h.face.negate();
        onContact(h);
      }
    }
    return moved;
  }
  overlapCapsule(feet: THREE.Vector3, radius: number, height: number): boolean { return this.overlap(feet.x, feet.y, feet.z, radius, height); }
  /** True when the capsule touches anything solid or sits inside a solid. */
  overlap(x: number, y: number, z: number, r: number, height: number, ignore = F_SOFT | F_ONEWAY): boolean {
    this.gather(x - r, y, z - r, x + r, y + height, z + r, ignore);
    const y0 = y + r, y1 = Math.max(y0, y + height - r);
    for (let i = 0; i < this.cn; i++) if (capTri(this.cc[i].p, this.ct[i] * 9, this.cc[i].nrm, this.ct[i] * 3, x, y0, y1, z, r) > 1e-3) return true;
    return this.inside(x, (y0 + y1) / 2, z);
  }
  /** Flags of any triangles with this flag near the capsule (soft volumes, river). */
  touching(x: number, y: number, z: number, r: number, height: number, flag: number): boolean {
    this.gather(x - r, y, z - r, x + r, y + height, z + r, 0, flag);
    return this.cn > 0;
  }
}
const contactHit = makeHit();

function inTri(P: Float32Array, o: number, nx: number, ny: number, nz: number, x: number, y: number, z: number): boolean {
  // Tolerance keeps rays from slipping through the seam between two triangles.
  const E = -1e-6;
  let ax = P[o], ay = P[o + 1], az = P[o + 2], bx = P[o + 3], by = P[o + 4], bz = P[o + 5]; const dx = P[o + 6], dy = P[o + 7], dz = P[o + 8];
  let ex = bx - ax, ey = by - ay, ez = bz - az, qx = x - ax, qy = y - ay, qz = z - az;
  if (nx * (ey * qz - ez * qy) + ny * (ez * qx - ex * qz) + nz * (ex * qy - ey * qx) < E * (Math.abs(ex) + Math.abs(ey) + Math.abs(ez))) return false;
  ex = dx - bx; ey = dy - by; ez = dz - bz; qx = x - bx; qy = y - by; qz = z - bz;
  if (nx * (ey * qz - ez * qy) + ny * (ez * qx - ex * qz) + nz * (ex * qy - ey * qx) < E * (Math.abs(ex) + Math.abs(ey) + Math.abs(ez))) return false;
  ex = ax - dx; ey = ay - dy; ez = az - dz; qx = x - dx; qy = y - dy; qz = z - dz;
  return nx * (ey * qz - ez * qy) + ny * (ez * qx - ex * qz) + nz * (ex * qy - ey * qx) >= E * (Math.abs(ex) + Math.abs(ey) + Math.abs(ez));
}

let ecx = 0, ecy = 0, ecz = 0;
/** First time a ray comes within r of an edge. Contact point on the edge in ecx.. */
function rayCapsule(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r2: number): number {
  const ex = bx - ax, ey = by - ay, ez = bz - az, mx = ox - ax, my = oy - ay, mz = oz - az;
  const ee = ex * ex + ey * ey + ez * ez, ed = ex * dx + ey * dy + ez * dz, em = ex * mx + ey * my + ez * mz, md = mx * dx + my * dy + mz * dz, mm = mx * mx + my * my + mz * mz;
  const a = ee - ed * ed, b = ee * md - em * ed, c = ee * mm - em * em - r2 * ee;
  if (a > 1e-10) {
    const h = b * b - a * c; if (h < 0) return Infinity;
    const t = (-b - Math.sqrt(h)) / a, u = em + t * ed;
    if (u > 0 && u < ee) { if (t < 0) return Infinity; const k = u / ee; ecx = ax + ex * k; ecy = ay + ey * k; ecz = az + ez * k; return t; }
  }
  // End spheres
  let bestT = Infinity;
  for (let k = 0; k < 2; k++) {
    const px = k ? bx : ax, py = k ? by : ay, pz = k ? bz : az, qx = ox - px, qy = oy - py, qz = oz - pz;
    const B = qx * dx + qy * dy + qz * dz, C = qx * qx + qy * qy + qz * qz - r2, H = B * B - C; if (H < 0) continue;
    const t = -B - Math.sqrt(H); if (t >= 0 && t < bestT) { bestT = t; ecx = px; ecy = py; ecz = pz; }
  }
  return bestT;
}

let sx = 0, sy = 0, sz = 0;
/** Depth of a vertical capsule axis (x, y0..y1, z) with radius r in a triangle. Push direction in sx.., contact point in cx.. */
function capTri(P: Float32Array, o: number, N: Float32Array, no: number, x: number, y0: number, y1: number, z: number, r: number): number {
  const nx = N[no], ny = N[no + 1], nz = N[no + 2];
  const s0 = (x - P[o]) * nx + (y0 - P[o + 1]) * ny + (z - P[o + 2]) * nz, s1 = s0 + (y1 - y0) * ny;
  if ((s0 > r && s1 > r) || (s0 < -r && s1 < -r)) return 0;
  // The axis passes through the triangle: push out along its normal, the shorter way.
  if (Math.abs(ny) > 1e-6) {
    const yp = y0 - s0 / ny;
    if (yp >= y0 && yp <= y1 && inTri(P, o, nx, ny, nz, x, yp, z)) {
      const up = r - Math.min(s0, s1), dn = r + Math.max(s0, s1);
      cx = x; cy = yp; cz = z;
      if (up <= dn) { sx = nx; sy = ny; sz = nz; return up; }
      sx = -nx; sy = -ny; sz = -nz; return dn;
    }
  }
  let best = closestPT(P, o, x, y0, z), ax = cx, ay = cy, az = cz, py = y0;
  if (y1 > y0) {
    let d = closestPT(P, o, x, y1, z); if (d < best) { best = d; ax = cx; ay = cy; az = cz; py = y1; }
    for (let e = 0; e < 3; e++) {
      const a = o + e * 3, b = o + ((e + 1) % 3) * 3, ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2];
      // Closest points between the vertical axis and the edge: horizontal problem first.
      const hh = ex * ex + ez * ez; let u = hh > 1e-12 ? ((x - P[a]) * ex + (z - P[a + 2]) * ez) / hh : 0; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const ey0 = P[a + 1] + ey * u; let q = ey0 < y0 ? y0 : ey0 > y1 ? y1 : ey0;
      if (q !== ey0) { const ee = hh + ey * ey; if (ee > 1e-12) { u = ((x - P[a]) * ex + (q - P[a + 1]) * ey + (z - P[a + 2]) * ez) / ee; u = u < 0 ? 0 : u > 1 ? 1 : u; const yy = P[a + 1] + ey * u; q = yy < y0 ? y0 : yy > y1 ? y1 : yy; } }
      const kx = P[a] + ex * u, ky = P[a + 1] + ey * u, kz = P[a + 2] + ez * u;
      d = (x - kx) ** 2 + (q - ky) ** 2 + (z - kz) ** 2;
      if (d < best) { best = d; ax = kx; ay = ky; az = kz; py = q; }
    }
  }
  if (best >= r * r) return 0;
  const d = Math.sqrt(best); cx = ax; cy = ay; cz = az;
  if (d > 1e-5) { sx = (x - ax) / d; sy = (py - ay) / d; sz = (z - az) / d; } else { sx = nx; sy = ny; sz = nz; }
  return r - d;
}
