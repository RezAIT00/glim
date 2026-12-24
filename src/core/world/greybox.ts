// Draws a layer that has only colliders: shaded boxes and prisms with a 1 m grid, so jumps can be judged by eye.
// Owner: engine.
import * as THREE from 'three';
import type { ColliderData, Surface } from '../types';

const TONE: Record<Surface, number> = {
  brick: 0x9c6a55, brownstone: 0x7d5a47, stone: 0xb3a998, concrete: 0xa6a197, asphalt: 0x55565a, tar: 0x605d5b, gravel: 0x8d8579,
  metal: 0x6d7a80, wood: 0x96724e, glass: 0x7fa0ad, foliage: 0x5f7f45, grass: 0x6c8a4a, water: 0x3f6470, fabric: 0xa8503f,
};
const CELL = 48;

/** 4 m x 4 m tile: soft noise, thin line each metre, stronger line each 4 m. */
function gridTexture(): THREE.CanvasTexture {
  const n = 512, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d')!; g.fillStyle = '#e4e4e4'; g.fillRect(0, 0, n, n);
  let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.05})`; const w = 2 + r() * 26; g.fillRect(r() * n, r() * n, w, w * (0.4 + r())); }
  for (let i = 0; i <= 4; i++) { const p = (i % 4) * n / 4; g.fillStyle = i % 4 ? 'rgba(0,0,0,.20)' : 'rgba(0,0,0,.42)'; const w = i % 4 ? 2 : 4; g.fillRect(p, 0, w, n); g.fillRect(0, p, n, w); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.repeat.set(0.25, 0.25);
  return t;
}

class Buf {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], u0: number, v0: number, u1: number, v1: number, rnd: number) {
    const k = this.pos.length / 3; this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) { this.nor.push(...n); this.col.push(255, 64, rnd, 255); }
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1); this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.col), 4, true));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.idx), 1) : new THREE.BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingBox(); g.computeBoundingSphere(); return g;
  }
}

/** Signed area of a [x,z] ring; positive means counter-clockwise seen from above with +Z down the page. */
const area = (p: number[][]) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };

export function buildGreybox(data: ColliderData, light: (m: THREE.Material) => THREE.Material): THREE.Mesh[] {
  const bufs = new Map<string, { s: Surface; b: Buf }>();
  const get = (s: Surface | undefined, x: number, z: number) => {
    const surf = s && TONE[s] !== undefined ? s : 'concrete', k = `${surf}|${Math.floor(x / CELL)}|${Math.floor(z / CELL)}`;
    let e = bufs.get(k); if (!e) bufs.set(k, (e = { s: surf, b: new Buf() })); return e.b;
  };
  let seed = 1; const rnd = () => 90 + ((seed = (seed * 48271) % 2147483647) % 80);

  for (const box of data.boxes ?? []) {
    const [cx, cy, cz] = box.c, [hx, hy, hz] = box.h, ry = box.ry ?? 0, co = Math.cos(ry), si = Math.sin(ry), t = rnd();
    const P = (x: number, y: number, z: number) => [cx + x * co + z * si, cy + y, cz - x * si + z * co];
    const N = (x: number, z: number) => [x * co + z * si, 0, -x * si + z * co];
    const b = get(box.s, cx, cz), y0 = cy - hy, y1 = cy + hy;
    b.quad(P(-hx, hy, hz), P(hx, hy, hz), P(hx, hy, -hz), P(-hx, hy, -hz), [0, 1, 0], cx - hx, -cz - hz, cx + hx, -cz + hz, t);
    b.quad(P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), [0, -1, 0], cx - hx, cz - hz, cx + hx, cz + hz, t);
    b.quad(P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz), N(0, 1), cx - hx, y0, cx + hx, y1, t);
    b.quad(P(hx, -hy, -hz), P(-hx, -hy, -hz), P(-hx, hy, -hz), P(hx, hy, -hz), N(0, -1), -cx - hx, y0, -cx + hx, y1, t);
    b.quad(P(hx, -hy, hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), N(1, 0), -cz - hz, y0, -cz + hz, y1, t);
    b.quad(P(-hx, -hy, -hz), P(-hx, -hy, hz), P(-hx, hy, hz), P(-hx, hy, -hz), N(-1, 0), cz - hz, y0, cz + hz, y1, t);
  }
  for (const r of data.ramps ?? []) {
    const A = new THREE.Vector3().fromArray(r.a), B = new THREE.Vector3().fromArray(r.b), d = B.clone().sub(A), len = d.length(); if (len < 1e-3) continue; d.divideScalar(len);
    const side = new THREE.Vector3(-d.z, 0, d.x).normalize().multiplyScalar(r.w / 2), up = new THREE.Vector3().crossVectors(side, d).normalize(), dn = up.clone().multiplyScalar(-(r.t ?? 0.3)), t = rnd();
    if (up.y < 0) { up.negate(); dn.negate(); }
    const a0 = A.clone().sub(side), a1 = A.clone().add(side), b0 = B.clone().sub(side), b1 = B.clone().add(side), lo = (p: THREE.Vector3) => p.clone().add(dn).toArray(), P = (p: THREE.Vector3) => p.toArray(), b = get(r.s, A.x, A.z), s = side.clone().normalize();
    b.quad(P(a0), P(a1), P(b1), P(b0), P(up), 0, 0, r.w, len, t); b.quad(lo(a1), lo(a0), lo(b0), lo(b1), P(up.clone().negate()), 0, 0, r.w, len, t);
    b.quad(lo(a1), lo(b1), P(b1), P(a1), P(s), 0, 0, len, r.t ?? 0.3, t); b.quad(lo(b0), lo(a0), P(a0), P(b0), P(s.clone().negate()), 0, 0, len, r.t ?? 0.3, t);
    b.quad(lo(a0), lo(a1), P(a1), P(a0), P(d.clone().negate()), 0, 0, r.w, r.t ?? 0.3, t); b.quad(lo(b1), lo(b0), P(b0), P(b1), P(d), 0, 0, r.w, r.t ?? 0.3, t);
  }
  for (const pr of data.prisms ?? []) {
    let ring = pr.p; if (ring.length < 3) continue;
    const f = ring[0], l = ring[ring.length - 1]; if (ring.length > 3 && f[0] === l[0] && f[1] === l[1]) ring = ring.slice(0, -1);
    if (area(ring) > 0) ring = [...ring].reverse();
    let cx = 0, cz = 0; for (const p of ring) { cx += p[0] / ring.length; cz += p[1] / ring.length; }
    const t = rnd(), side = get(pr.side ?? pr.s, cx, cz), top = get(pr.s, cx, cz); let u = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length], dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz); if (len < 1e-4) continue;
      side.quad([a[0], pr.y0, a[1]], [c[0], pr.y0, c[1]], [c[0], pr.y1, c[1]], [a[0], pr.y1, a[1]], [-dz / len, 0, dx / len], u, pr.y0, u + len, pr.y1, t); u += len;
    }
    const tris = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), []);
    for (const [y, ny] of [[pr.y1, 1], [pr.y0, -1]] as const) {
      const k = top.pos.length / 3;
      for (const p of ring) { top.pos.push(p[0], y, p[1]); top.nor.push(0, ny, 0); top.uv.push(p[0], -p[1]); top.col.push(255, 64, t, 255); }
      for (const [a, b, c] of tris) {
        const up = (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) - (ring[c][0] - ring[a][0]) * (ring[b][1] - ring[a][1]) < 0;
        if (up === ny > 0) top.idx.push(k + a, k + b, k + c); else top.idx.push(k + a, k + c, k + b);
      }
    }
  }

  const map = gridTexture(), mats = new Map<Surface, THREE.Material>(), out: THREE.Mesh[] = [];
  for (const { s, b } of bufs.values()) {
    let m = mats.get(s);
    if (!m) { m = light(new THREE.MeshStandardMaterial({ name: 'GREY_' + s, color: TONE[s], map, roughness: s === 'glass' || s === 'water' ? 0.25 : s === 'metal' ? 0.5 : 0.92, metalness: 0 })); mats.set(s, m); }
    const mesh = new THREE.Mesh(b.geometry(), m); mesh.name = 'grey_' + s; out.push(mesh);
  }
  return out;
}
