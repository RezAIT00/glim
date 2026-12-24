// Builds the beacon lamps from turned profiles: iron, brass, copper roof, glass. Metres, foot at y = 0. Owner: game.
import * as THREE from 'three';
import type { BeaconKind } from './route';
import { WICK } from './route';

type P = [r: number, y: number];
export type Mat = 'iron' | 'brass' | 'copper' | 'stone' | 'glass';
export class Buf {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, cav: number, dirt: number, rnd: number) { this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, 1 - v); this.col.push(cav, dirt, rnd, 1); return this.pos.length / 3 - 1; }
  geometry() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4)); g.setIndex(this.idx); g.computeBoundingSphere(); return g;
  }
}
export class LampKit {
  bufs: Record<Mat, Buf> = { iron: new Buf(), brass: new Buf(), copper: new Buf(), stone: new Buf(), glass: new Buf() };
  private ox = 0; private oy = 0; private oz = 0; private c = 1; private s = 0; private rnd = 0.5; private seed = 3;
  private at(x: number, z: number): [number, number] { return [this.ox + x * this.c + z * this.s, this.oz - x * this.s + z * this.c]; }
  private n(x: number, z: number): [number, number] { return [x * this.c + z * this.s, -x * this.s + z * this.c]; }
  private roll() { this.rnd = ((this.seed = (this.seed * 16807) % 2147483647) % 1000) / 1000; }

  /** Turn a profile around the axis. seg < 12 with flat = faceted. flute = depth of grooves as a share of the radius. */
  turn(m: Mat, prof: P[], seg: number, o: { flat?: boolean; flute?: number; flutes?: number; turnBy?: number; dirt?: number } = {}) {
    const b = this.bufs[m], n = prof.length, off = o.turnBy ?? 0; this.roll();
    // slope of every band and a normal for both ends of it, smooth unless the profile has a real edge there
    const bn = prof.slice(1).map((p, i) => { const dr = p[0] - prof[i][0], dy = p[1] - prof[i][1], l = Math.hypot(dr, dy) || 1; return [dy / l, -dr / l]; });
    const cavAt = (i: number) => { if (i <= 0 || i >= n - 1) return 0.9; const a = bn[i - 1], c = bn[i], cr = a[0] * c[1] - a[1] * c[0]; return cr > 0.15 ? Math.max(0.45, 1 - cr * 0.6) : 1; };
    const len = [0]; for (let i = 1; i < n; i++) len.push(len[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
    const y0 = prof[0][1];
    for (let i = 0; i < n - 1; i++) {
      const nb = bn[i], soft = (j: number, k: number) => { const q = bn[j]; if (!q || q[0] * nb[0] + q[1] * nb[1] < 0.72) return nb; const x = q[0] + nb[0], y = q[1] + nb[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; }, na = soft(i - 1, 0), nc = soft(i + 1, 1), R = Math.max(prof[i][0], prof[i + 1][0]);
      for (let k = 0; k < seg; k++) {
        const ids: number[] = [];
        for (const [kk, end] of [[k, 0], [k + 1, 0], [k + 1, 1], [k, 1]]) {
          const a = (kk / seg) * Math.PI * 2 + off, am = ((k + 0.5) / seg) * Math.PI * 2 + off, p = prof[i + end], nn = end ? nc : na; let r = p[0], tilt = 0;
          if (o.flute) { const w = a * (o.flutes ?? 12); r *= 1 - o.flute * (0.5 + 0.5 * Math.cos(w)); tilt = o.flute * (o.flutes ?? 12) * 0.5 * Math.sin(w); }
          const an = o.flat ? am : a, [x, z] = this.at(Math.sin(a) * r, Math.cos(a) * r), [nx, nz] = this.n((Math.sin(an) - Math.cos(an) * tilt) * nn[0], (Math.cos(an) + Math.sin(an) * tilt) * nn[0]), l = Math.hypot(nx, nn[1], nz) || 1, y = p[1];
          const groove = o.flute ? 1 - 0.35 * (0.5 + 0.5 * Math.cos(a * (o.flutes ?? 12))) : 1;
          ids.push(b.vert(x, this.oy + y, z, nx / l, nn[1] / l, nz / l, a * Math.max(R, 0.03), y0 + len[i + end], cavAt(i + end) * groove, (o.dirt ?? 0.3) + (y - y0 < 0.06 ? 0.25 : 0), this.rnd));
        }
        b.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
      }
    }
  }
  /** Round bar from a to b. */
  bar(m: Mat, a: number[], c: number[], r: number, seg = 8) {
    const b = this.bufs[m], A = new THREE.Vector3(...a), D = new THREE.Vector3(...c).sub(A), L = D.length(); D.normalize(); const U = Math.abs(D.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), X = new THREE.Vector3().crossVectors(D, U).normalize(), Y = new THREE.Vector3().crossVectors(X, D); this.roll();
    for (let k = 0; k < seg; k++) { const ids: number[] = []; for (const [kk, e] of [[k, 0], [k + 1, 0], [k + 1, 1], [k, 1]]) { const w = (kk / seg) * Math.PI * 2, cx = Math.cos(w), sy = Math.sin(w), nx = X.x * cx + Y.x * sy, ny = X.y * cx + Y.y * sy, nz = X.z * cx + Y.z * sy, [x, z] = this.at(A.x + D.x * L * e + nx * r, A.z + D.z * L * e + nz * r), [qx, qz] = this.n(nx, nz); ids.push(b.vert(x, this.oy + A.y + D.y * L * e + ny * r, z, qx, ny, qz, w * r, L * e, 1, 0.25, this.rnd)); } b.idx.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]); }
  }
  quad(m: Mat, p: number[][]) {
    const b = this.bufs[m], a = new THREE.Vector3(...p[0]), n = new THREE.Vector3().crossVectors(new THREE.Vector3(...p[1]).sub(a), new THREE.Vector3(...p[3]).sub(a)).normalize(), [nx, nz] = this.n(n.x, n.z), ids = p.map((q, i) => { const [x, z] = this.at(q[0], q[2]); return b.vert(x, this.oy + q[1], z, nx, n.y, nz, i === 1 || i === 2 ? 0.4 : 0, i > 1 ? 0.6 : 0, 1, 0.45, 0.5); });
    b.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  ball(m: Mat, y: number, r: number, x = 0, z = 0) { const ox = this.ox, oz = this.oz; [this.ox, this.oz] = this.at(x, z); const p: P[] = []; for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * Math.PI; p.push([Math.max(0.0005, Math.cos(a) * r), y + Math.sin(a) * r]); } this.turn(m, p, 14); this.ox = ox; this.oz = oz; }

  /** The glazed box: n sides, from half width a at y0 to half width c at y1. */
  private lantern(n: number, a: number, c: number, y0: number, y1: number, bar: number) {
    const off = Math.PI / n, k = 1 / Math.cos(Math.PI / n), cor = (i: number, h: number, y: number) => { const w = off + (i / n) * Math.PI * 2; return [Math.sin(w) * h * k, y, Math.cos(w) * h * k]; };
    for (let i = 0; i < n; i++) {
      this.bar('iron', cor(i, a, y0), cor(i, c, y1), bar, 6); this.bar('iron', cor(i, a, y0), cor(i + 1, a, y0), bar * 1.15, 6); this.bar('iron', cor(i, c, y1), cor(i + 1, c, y1), bar * 1.25, 6);
      const g = 0.985; this.quad('glass', [cor(i, a * g, y0), cor(i + 1, a * g, y0), cor(i + 1, c * g, y1), cor(i, c * g, y1)]);
    }
  }
  /** One lamp. Its wick ends up at foot + WICK[kind]. */
  lamp(kind: BeaconKind, foot: THREE.Vector3, yaw: number) {
    this.ox = foot.x; this.oy = foot.y - 0.02; this.oz = foot.z; this.c = Math.cos(yaw); this.s = Math.sin(yaw);
    if (kind === 'great') { this.great(); return; }
    const top = WICK[kind] - 0.60, q = Math.PI / 8; // where the shaft ends
    this.turn('iron', [[0.215, 0], [0.215, 0.09], [0.203, 0.105], [0.18, 0.112], [0.18, 0.15], [0.166, 0.165], [0.156, 0.2], [0.15, 0.52], [0.162, 0.545], [0.172, 0.555], [0.172, 0.585], [0.16, 0.6], [0.135, 0.615]], 8, { flat: true, turnBy: q, dirt: 0.5 });
    this.turn('iron', [[0.135, 0.612], [0.118, 0.66], [0.094, 0.72], [0.078, 0.78]], 24, { dirt: 0.35 });
    this.turn('brass', [[0.074, 0.775], [0.092, 0.785], [0.096, 0.8], [0.092, 0.815], [0.074, 0.825]], 24);
    this.turn('iron', [[0.072, 0.82], [0.066, 0.95], [0.052, top - 0.03]], 48, { flute: 0.16, flutes: 12 });
    this.turn('brass', [[0.05, top - 0.04], [0.068, top - 0.03], [0.072, top - 0.015], [0.066, top], [0.052, top + 0.005]], 24);
    this.turn('iron', [[0.052, top], [0.056, top + 0.06], [0.078, top + 0.12], [0.118, top + 0.155], [0.142, top + 0.165], [0.142, top + 0.18], [0.02, top + 0.185]], 24);
    if (kind === 'post') { this.bar('iron', [-0.33, top - 0.1, 0], [0.33, top - 0.1, 0], 0.013); for (const x of [-0.33, 0.33]) this.ball('brass', top - 0.1, 0.024, x); }
    const y0 = top + 0.19, y1 = top + 0.83; this.lantern(4, 0.135, 0.225, y0, y1, 0.0115);
    this.turn('brass', [[0.05, y0 - 0.005], [0.05, y0 + 0.05], [0.036, y0 + 0.07], [0.03, y0 + 0.13], [0.052, y0 + 0.165], [0.06, y0 + 0.2], [0.05, y0 + 0.205], [0.01, y0 + 0.19]], 20);
    const w = Math.SQRT2; this.turn('copper', [[0.235 * w, y1 - 0.004], [0.258 * w, y1 + 0.004], [0.26 * w, y1 + 0.022], [0.2 * w, y1 + 0.07], [0.135 * w, y1 + 0.135], [0.088 * w, y1 + 0.215]], 4, { flat: true, turnBy: Math.PI / 4, dirt: 0.4 });
    this.turn('copper', [[0.086, y1 + 0.2], [0.086, y1 + 0.27], [0.125, y1 + 0.285], [0.122, y1 + 0.3], [0.07, y1 + 0.335], [0.03, y1 + 0.35]], 20); this.ball('brass', y1 + 0.375, 0.031); this.turn('brass', [[0.012, y1 + 0.4], [0.008, y1 + 0.46], [0.0005, y1 + 0.5]], 10);
  }
  private great() {
    const q = Math.PI / 8;
    this.turn('stone', [[1.12, 0], [1.12, 0.155], [1.1, 0.18], [0.84, 0.185], [0.84, 0.34], [0.82, 0.365], [0.5, 0.37]], 8, { flat: true, turnBy: q, dirt: 0.45 });
    this.turn('iron', [[0.56, 0.36], [0.56, 0.44], [0.53, 0.47], [0.47, 0.49], [0.45, 0.55], [0.43, 1.18], [0.45, 1.23], [0.5, 1.26], [0.5, 1.33], [0.46, 1.36], [0.36, 1.4]], 8, { flat: true, turnBy: q, dirt: 0.4 });
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, r = 0.447 * Math.cos(q); this.ball('brass', 0.86, 0.035, Math.sin(a) * r, Math.cos(a) * r); }
    this.turn('iron', [[0.36, 1.39], [0.27, 1.5], [0.21, 1.64], [0.19, 1.72]], 32); this.turn('brass', [[0.18, 1.71], [0.225, 1.725], [0.235, 1.755], [0.225, 1.785], [0.18, 1.8]], 32);
    this.turn('iron', [[0.182, 1.79], [0.165, 2.1], [0.128, 3.35]], 96, { flute: 0.13, flutes: 16 }); this.turn('brass', [[0.125, 3.33], [0.165, 3.35], [0.172, 3.38], [0.165, 3.41], [0.13, 3.425]], 32);
    this.turn('iron', [[0.13, 3.42], [0.14, 3.55], [0.2, 3.7], [0.36, 3.82], [0.5, 3.86], [0.52, 3.9], [0.52, 3.95], [0.48, 3.98], [0.05, 3.985]], 32);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4, S = Math.sin(a), C = Math.cos(a), pts: number[][] = []; for (let k = 0; k <= 9; k++) { const t = k / 9, r = 0.14 + 0.34 * Math.sin(t * 1.55), y = 3.2 + 0.64 * (1 - Math.cos(t * 1.7)) / 1.13; pts.push([S * r, y, C * r]); } for (let k = 0; k < 9; k++) this.bar('iron', pts[k], pts[k + 1], 0.017, 6); }
    this.lantern(8, 0.46, 0.52, 3.99, 5.42, 0.017);
    this.turn('brass', [[0.13, 3.985], [0.13, 4.08], [0.09, 4.12], [0.075, 4.3], [0.13, 4.38], [0.155, 4.45], [0.13, 4.46], [0.02, 4.43]], 28);
    for (const [y, r] of [[4.2, 0.36], [4.42, 0.385], [4.64, 0.395], [4.86, 0.395], [5.08, 0.385], [5.28, 0.36]]) this.turn('brass', [[r - 0.007, y - 0.008], [r + 0.012, y - 0.006], [r + 0.014, y + 0.006], [r - 0.007, y + 0.008]], 32);
    this.turn('copper', [[0.6, 5.41], [0.64, 5.42], [0.645, 5.46], [0.6, 5.5], [0.52, 5.62], [0.4, 5.76], [0.27, 5.86], [0.17, 5.92]], 8, { flat: true, turnBy: q, dirt: 0.35 });
    this.turn('copper', [[0.17, 5.9], [0.17, 6.03], [0.235, 6.05], [0.23, 6.08], [0.13, 6.17], [0.05, 6.21]], 24); this.ball('brass', 6.26, 0.06); this.turn('brass', [[0.02, 6.3], [0.014, 6.46], [0.0005, 6.58]], 10);
  }
  /** Teardrop flame of height 1 and widest radius 0.2, base at y = 0. v runs from wick to tip. */
  static flame(): THREE.BufferGeometry {
    const b = new Buf(), seg = 18, rows = 14; for (let i = 0; i <= rows; i++) { const t = i / rows, r = 0.2 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.55)), 0.9) * (1 - t * 0.35); for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI * 2, dy = 0.45 * (t - 0.28); const l = Math.hypot(1, dy); b.pos.push(Math.sin(a) * r, t, Math.cos(a) * r); b.nor.push(Math.sin(a) / l, dy / l, Math.cos(a) / l); b.uv.push(k / seg, t); b.col.push(1, 0.25, 0.5, 1); } }
    for (let i = 0; i < rows; i++) for (let k = 0; k < seg; k++) { const p = i * (seg + 1) + k; b.idx.push(p, p + 1, p + seg + 2, p, p + seg + 2, p + seg + 1); } return b.geometry();
  }
}
