// Hides what stands behind houses. Owner: engine.
// The city is made of upright building masses, so it is enough to know, for 1024 directions around the camera
// and for growing distances, how high the houses reach. A box is hidden when it stays below that line in every
// direction it covers. Worked out fresh for each frame, so nothing appears late.
const N = 1024, RINGS = 32, R0 = 4, GROW = 1.17, TAU = Math.PI * 2, K = N / TAU, FAR = 512;
/** Real walls and roofs may sit a little inside their mass. */
const SLACK = 0.35, TOP_SLACK = 0.4;

export class Occlusion {
  enabled = true;
  private vx = new Float32Array(0); private vz = new Float32Array(0); private top = new Float32Array(0); private next = new Uint32Array(0); private ang = new Float32Array(0);
  private n = 0;
  /** First corner and bounds (x0, z0, x1, z1, top) of each mass, to notice a camera inside one. */
  private first: number[] = []; private bounds: number[] = [];
  private h = new Float32Array(N * RINGS); private cos = new Float32Array(N); private sin = new Float32Array(N);
  /** First ring that a wall at this distance (whole metres, rounded up) is certainly inside of. */
  private ringOf = new Uint8Array(FAR + 2); private r = new Float32Array(RINGS);
  private cx = 0; private cy = 0; private cz = 0; private active = false;
  constructor() {
    for (let i = 0; i < N; i++) { this.cos[i] = Math.cos(i / K); this.sin[i] = Math.sin(i / K); }
    for (let k = 0; k < RINGS; k++) this.r[k] = R0 * GROW ** k;
    for (let d = 0; d < this.ringOf.length; d++) { let k = 0; while (k < RINGS && this.r[k] < d) k++; this.ringOf[d] = k; }
  }
  get walls() { return this.n; }
  /** Building masses from colliders.json. Low, floating and see-through ones do not hide anything. */
  add(prisms: { p: number[][]; y0: number; y1: number; s?: string; f?: string[] }[]) {
    const use = prisms.filter((p) => p.y0 <= 1 && p.y1 >= 5 && p.p.length >= 3 && p.s !== 'glass' && p.s !== 'foliage' && !p.f?.includes('nocam'));
    const add = use.reduce((a, p) => a + p.p.length, 0); if (!add) return;
    const grow = <T extends Float32Array | Uint32Array>(a: T): T => { const b = new (a.constructor as any)(this.n + add) as T; b.set(a.subarray(0, this.n) as any); return b; };
    this.vx = grow(this.vx); this.vz = grow(this.vz); this.top = grow(this.top); this.next = grow(this.next); this.ang = new Float32Array(this.n + add);
    for (const p of use) {
      const s = this.n, xs = p.p.map((q) => q[0]), zs = p.p.map((q) => q[1]); this.first.push(s); this.bounds.push(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), p.y1);
      p.p.forEach((q, i) => { const k = this.n++; this.vx[k] = q[0]; this.vz[k] = q[1]; this.top[k] = p.y1 - TOP_SLACK; this.next[k] = i === p.p.length - 1 ? s : k + 1; }); }
  }
  /** A camera inside a house (free photo camera, tests) sees everything. */
  private inside(x: number, y: number, z: number) {
    const b = this.bounds;
    for (let i = 0; i < this.first.length; i++) {
      const o = i * 5; if (x < b[o] || z < b[o + 1] || x > b[o + 2] || z > b[o + 3] || y > b[o + 4]) continue;
      let c = false, k = this.first[i]; do { const j = this.next[k], za = this.vz[k], zb = this.vz[j]; if (za > z !== zb > z && x < ((this.vx[j] - this.vx[k]) * (z - za)) / (zb - za) + this.vx[k]) c = !c; k = j; } while (k !== this.first[i]);
      if (c) return true;
    }
    return false;
  }
  update(cx: number, cy: number, cz: number) {
    this.active = this.enabled && this.n > 0 && !this.inside(cx, cy, cz); if (!this.active) return;
    this.cx = cx; this.cy = cy; this.cz = cz;
    const { vx, vz, ang, h, cos, sin, ringOf, next, top, n } = this;
    h.fill(-1e9);
    for (let i = 0; i < n; i++) ang[i] = Math.atan2(vz[i] - cz, vx[i] - cx) * K;
    for (let i = 0; i < n; i++) {
      const j = next[i]; let a = ang[i], b = ang[j];
      if (b - a > N / 2) a += N; else if (a - b > N / 2) b += N;
      const lo = Math.ceil(Math.min(a, b)), hi = Math.floor(Math.max(a, b)); if (hi < lo) continue;
      const x0 = vx[i] - cx, z0 = vz[i] - cz, ex = vx[j] - vx[i], ez = vz[j] - vz[i], c = x0 * ez - z0 * ex, up = top[i] - cy;
      for (let s = lo; s <= hi; s++) {
        const q = s & (N - 1), den = cos[q] * ez - sin[q] * ex; if (den === 0) continue;
        const t = c / den; if (!(t > 0.3) || t >= FAR) continue;
        const k = ringOf[Math.ceil(t + SLACK)]; if (k >= RINGS) continue;
        const o = k * N + q, sl = up / t; if (sl > h[o]) h[o] = sl;
      }
    }
    for (let o = N, e = N * RINGS; o < e; o++) if (h[o - N] > h[o]) h[o] = h[o - N];
  }
  hidden(x0: number, y1: number, z0: number, x1: number, z1: number): boolean {
    if (!this.active) return false;
    const ax = x0 - this.cx, bx = x1 - this.cx, az = z0 - this.cz, bz = z1 - this.cz;
    const nx = Math.max(ax, 0, -bx), nz = Math.max(az, 0, -bz), near = Math.sqrt(nx * nx + nz * nz); if (near < R0) return false;
    let k = Math.min(RINGS - 1, Math.floor(Math.log(near / R0) / Math.log(GROW))); if (this.r[k] > near) k--; if (k < 0) return false;
    const up = y1 - this.cy, fx = Math.max(-ax, bx), fz = Math.max(-az, bz), slope = up > 0 ? up / near : up / Math.sqrt(fx * fx + fz * fz);
    // Directions the box covers, measured from its middle so the seam at 180 degrees does not matter.
    const mid = Math.atan2((az + bz) / 2, (ax + bx) / 2); let lo = 0, hi = 0;
    for (let i = 0; i < 4; i++) { let d = Math.atan2(i & 1 ? bz : az, i & 2 ? bx : ax) - mid; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; if (d < lo) lo = d; if (d > hi) hi = d; }
    const h = this.h, o = k * N;
    for (let s = Math.floor((mid + lo) * K), e = Math.ceil((mid + hi) * K); s <= e; s++) if (h[o + (s & (N - 1))] < slope) return false;
    return true;
  }
}
