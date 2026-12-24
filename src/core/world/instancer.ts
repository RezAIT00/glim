// Decides every frame which pieces are drawn, and how detailed. Owner: engine.
// Copies are grouped in 20 m cells. A cell is skipped when it is outside the picture or behind houses; its distance picks the
// LOD level, with hysteresis and a short dithered crossfade. The result is a list of numbers for the batches (batch.ts),
// written and uploaded only when it differs from the last frame.
// The sun's shadow maps get their own list from the same buffers (SunView). Only for a shadow pass that cannot ask for it,
// casters are separate meshes on layer RL.staticCaster holding every copy.
import * as THREE from 'three';
import { RL } from '../types';
import type { Slicer } from '../slicer';
import type { SortedCopies } from './cells';
import { Occlusion } from './occlusion';
import { Batch, LIST_W, type Range, listTexture, shareGeometry } from './batch';

export interface PieceSet {
  name: string;
  /** Where the levels are in the batches, one entry per material. ranges[0] is the finest. */
  ranges: Range[][];
  /** Distance where level i hands over to level i + 1. One more entry than needed = distance where it disappears. */
  dist: number[];
  /** Copies, sorted into cells by the loader's worker (cells.ts). */
  count: number; sorted: SortedCopies;
  shadow: boolean; /** LOD level of the shadow casters. */ shadowLod: number; /** The layer that will replace this piece, or ''. */ by: string; /** Its finest level waits until it can fade in (LayerDraw.wait). */ soft?: boolean;
  /** Local bounding sphere of the piece. */
  center: THREE.Vector3; radius: number;
}
/** Geometry that stands in one place: merged walls, ground. The whole block changes level together. */
export interface BlockSet {
  ranges: Range[][];
  /** Distance to the box where level i hands over to level i + 1. As long as `ranges` = it also disappears. */
  dist: number[];
  box: THREE.Box3; tint: ArrayLike<number> | null; shadow: boolean; shadowLod: number;
  /** Disappears when this layer arrives. */
  by: string; soft?: boolean;
}

const FADE_TIME = 0.28, HYST = 0.06, HIDDEN = 1, GONE = -1;

/** Grid cells shared by all pieces: visibility and distance are worked out once per cell. */
class Grid {
  private map = new Map<number, number>();
  n = 0;
  box = new Float32Array(0);
  /** 0 hidden, 1 visible. */
  vis = new Uint8Array(0); min = new Float32Array(0); max = new Float32Array(0);
  /** The number of a cell; its box grows by box `k` of `boxes`. */
  slot(x: number, z: number, up: number, boxes: Float32Array, k: number): number {
    const key = ((x + 512) * 1024 + z + 512) * 2 + up; let i = this.map.get(key);
    if (i === undefined) {
      i = this.n++; this.map.set(key, i);
      if (i * 6 >= this.box.length) {
        const cap = Math.max(64, i * 2), b = new Float32Array(cap * 6); b.set(this.box); this.box = b;
        this.vis = new Uint8Array(cap); this.min = new Float32Array(cap); this.max = new Float32Array(cap);
      }
      const b = this.box; b[i * 6] = b[i * 6 + 1] = b[i * 6 + 2] = Infinity; b[i * 6 + 3] = b[i * 6 + 4] = b[i * 6 + 5] = -Infinity;
    }
    const b = this.box, o = i * 6, q = k * 6; for (let j = 0; j < 3; j++) { b[o + j] = Math.min(b[o + j], boxes[q + j]); b[o + 3 + j] = Math.max(b[o + 3 + j], boxes[q + 3 + j]); }
    return i;
  }
  update(pl: Float64Array, cx: number, cy: number, cz: number, occ: Occlusion) {
    const b = this.box;
    for (let i = 0; i < this.n; i++) {
      const o = i * 6, x0 = b[o], y0 = b[o + 1], z0 = b[o + 2], x1 = b[o + 3], y1 = b[o + 4], z1 = b[o + 5];
      const v = inView(pl, x0, y0, z0, x1, y1, z1) && !occ.hidden(x0, y1, z0, x1, z1); this.vis[i] = v ? 1 : 0;
      if (!v) continue;
      const fx = Math.max(cx - x0, x1 - cx), fy = Math.max(cy - y0, y1 - cy), fz = Math.max(cz - z0, z1 - cz);
      this.min[i] = boxDistance(cx, cy, cz, x0, y0, z0, x1, y1, z1); this.max[i] = Math.sqrt(fx * fx + fy * fy + fz * fz);
    }
  }
  distance(i: number, x: number, y: number, z: number) { const b = this.box, o = i * 6; return boxDistance(x, y, z, b[o], b[o + 1], b[o + 2], b[o + 3], b[o + 4], b[o + 5]); }
}
function boxDistance(x: number, y: number, z: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const a = Math.max(x0 - x, 0, x - x1), b = Math.max(y0 - y, 0, y - y1), c = Math.max(z0 - z, 0, z - z1); return Math.sqrt(a * a + b * b + c * c);
}
function inView(pl: Float64Array, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  for (let p = 0; p < 20; p += 4) {
    const a = pl[p], c = pl[p + 1], d = pl[p + 2];
    if (a * (a > 0 ? x1 : x0) + c * (c > 0 ? y1 : y0) + d * (d > 0 ? z1 : z0) + pl[p + 3] < 0) return false;
  }
  return true;
}
/** List entry of a copy: its number, and in the top byte the crossfade (see batch.ts). */
function putFade(list: Uint32Array, at: number, id: number, t: Float32Array, i: number, out: 0 | 128) { list[at] = id | ((out + Math.max(1, Math.round(Math.min(t[i], 1) * 127))) << 24); }
/** What the culling needs to know about the view. Passed as one array: decimal arguments would each be a small allocation. */
const X = 0, Y = 1, Z = 2, SCALE = 3, STEP = 4;

/** A caster mesh over a part of a batch's buffers. */
function casterGeometry(r: Range, sphere: THREE.Sphere, box: THREE.Box3) {
  const g = shareGeometry(r.batch.geometry); g.deleteAttribute('gxHead'); g.setDrawRange(r.start, r.count); g.boundingSphere = sphere; g.boundingBox = box; return g;
}
function asCaster<T extends THREE.Mesh>(m: T, name: string, root: THREE.Object3D | null): T {
  m.name = name + '#shadow'; m.castShadow = true; m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.layers.set(RL.staticCaster); root?.add(m); return m;
}

interface Cell { grid: number; start: number; n: number; level: number; seen: number; fading: number; ver: number; code: number }

class Pieces {
  cells: Cell[] = []; gone = false; private kept = false; private casters: THREE.Mesh[] = []; readonly sunLod: number;
  sph: Float32Array; lvl: Int8Array; from: Int8Array; t: Float32Array;
  nLevels: number; private cnt: Int32Array; private pos: Int32Array;
  /** `first`: number of the first copy in the layer's texture `data`. */
  constructor(public set: PieceSet, public first: number, grid: Grid, data: Float32Array, private root: THREE.Object3D, meshCasters: boolean) {
    const n = set.count, { cells, boxes } = set.sorted, m = cells.length / 4; this.sph = set.sorted.sph; data.set(set.sorted.data, first * 16);
    this.nLevels = set.ranges.length; this.cnt = new Int32Array(this.nLevels * 2); this.pos = new Int32Array(this.nLevels * 2);
    this.lvl = new Int8Array(n); this.from = new Int8Array(n); this.t = new Float32Array(n); this.sunLod = Math.min(set.shadowLod, this.nLevels - 1);
    for (let k = 0, start = 0; k < m; k++) { const count = cells[k * 4 + 3]; this.cells.push({ grid: grid.slot(cells[k * 4], cells[k * 4 + 1], cells[k * 4 + 2], boxes, k), start, n: count, level: -2, seen: -9, fading: 0, ver: 0, code: 0 }); start += count; }
    const mats = set.shadow && meshCasters ? set.sorted.data.slice() : null, c = set.center; if (mats) for (let i = 0; i < n; i++) mats[i * 16 + 3] = mats[i * 16 + 7] = mats[i * 16 + 11] = 0;
    if (mats) {
      // Render cuts big crowds into cells itself. A few heavy pieces (trees) are cut here, so running past one does not redraw all.
      const lod = Math.min(set.shadowLod, this.nLevels - 1), heavy = n < 24 && n > 1 && set.ranges[lod].reduce((a, r) => a + r.count, 0) > 15_000;
      const groups = heavy ? this.cells.map((c) => [new THREE.InstancedBufferAttribute(mats.slice(c.start * 16, (c.start + c.n) * 16), 16), c.n] as const) : [[new THREE.InstancedBufferAttribute(mats, 16), n] as const];
      const sphere = new THREE.Sphere(c.clone(), set.radius), h = new THREE.Vector3(set.radius, set.radius, set.radius), box = new THREE.Box3(c.clone().sub(h), c.clone().add(h));
      set.ranges[lod].forEach((r) => { if (!r.batch.casts) return; const g = casterGeometry(r, sphere, box); for (const [m, count] of groups) { const mesh = asCaster(new THREE.InstancedMesh(g, r.batch.material, 0), set.name, set.by ? null : root); mesh.instanceMatrix = m; mesh.count = count; if (set.by) this.casters.push(mesh); } });
    }
  }

  /** The art that should replace it did not come. */
  keep() { this.kept = true; for (const c of this.casters) this.root.add(c); return this.casters; }
  /** Every copy that stands in one of the cells `vis`, for a shadow map. Stand-ins that wait for their art throw none. */
  emitSun(list: Uint32Array, at: number, vis: Uint8Array): number {
    if (this.gone || !this.set.shadow || (this.set.by && !this.kept)) return at; const { cells, first } = this, from = at;
    for (let ci = 0; ci < cells.length; ci++) { const c = cells[ci]; if (vis[c.grid]) for (let i = c.start, e = c.start + c.n; i < e; i++) list[at++] = first + i; }
    if (at > from) for (const r of this.set.ranges[this.sunLod]) r.batch.sun?.push(list, r, at - from, from);
    return at;
  }

  /** Works out which level each cell shows. True when that differs from the last frame. */
  update(grid: Grid, V: Float64Array, frame: number, canFade: boolean, least: number): boolean {
    if (this.gone) return false;
    const cx = V[X], cy = V[Y], cz = V[Z], scale = V[SCALE], dtFade = V[STEP];
    const { nLevels, sph, lvl, from, t, cells } = this, D = this.set.dist, maxL = Math.min(D.length, nLevels); let changed = false; if (!this.set.soft) least = 0;
    for (let ci = 0; ci < cells.length; ci++) {
      const c = cells[ci];
      if (!grid.vis[c.grid]) { if (c.code !== HIDDEN) { c.code = HIDDEN; changed = true; } continue; }
      const fresh = c.seen !== frame - 1 || dtFade < 0; c.seen = frame;
      const lo = grid.min[c.grid], hi = grid.max[c.grid], s = c.start, e = c.start + c.n;
      // Whole cell inside one LOD band?
      let same = -1;
      for (let l = 0; l <= maxL; l++) {
        const a = l === 0 ? 0 : D[l - 1] * scale * (1 + HYST), b = l < D.length ? D[l] * scale * (1 - HYST) : Infinity;
        if (lo >= a && hi <= b) { same = l < least ? least : l; break; }
      }
      if (fresh && c.fading) { for (let i = s; i < e; i++) t[i] = 0; c.fading = 0; c.ver++; }
      if (same >= 0 && c.fading === 0 && (fresh || c.level === same)) {
        if (c.level !== same) { for (let i = s; i < e; i++) lvl[i] = same; c.level = same; }
      } else {
        const up = fresh ? scale : scale * (1 + HYST), down = scale * (1 - HYST); let uniform = true; c.level = -2;
        for (let i = s; i < e; i++) {
          // Compared squared, and written out here: a function call would allocate for every piece.
          const dx = sph[i * 4] - cx, dy = sph[i * 4 + 1] - cy, dz = sph[i * 4 + 2] - cz, d2 = dx * dx + dy * dy + dz * dz, l = lvl[i]; let want = fresh ? 0 : l;
          while (want < maxL && d2 > D[want] * up * D[want] * up) want++;
          if (!fresh) while (want > 0 && d2 < D[want - 1] * down * D[want - 1] * down) want--;
          if (want < least) want = least;
          if (t[i] > 0) { t[i] += dtFade; if (t[i] >= 1) { t[i] = 0; c.fading--; } c.ver++; }
          else if (want !== l) { if (!fresh && canFade) { from[i] = l; t[i] = 1e-4; c.fading++; } lvl[i] = want; c.ver++; }
          if (lvl[i] !== same) uniform = false;
        }
        // Everybody arrived in the same band: use the fast path from now on.
        if (uniform && same >= 0 && c.fading === 0) c.level = same;
      }
      const code = c.level === -2 ? 64 + c.ver * 64 : c.level + 2;
      if (code !== c.code) { c.code = code; changed = true; }
      if (c.fading) changed = true;
    }
    return changed;
  }

  /** Nearest cells first, so what is hidden behind them costs no shading. They hardly change places from one frame to the next, so this is quick. */
  order(near: Float32Array | Float64Array) {
    const C = this.cells; for (let i = 1; i < C.length; i++) { const c = C[i], d = near[c.grid]; let j = i - 1; if (near[C[j].grid] <= d) continue; while (j >= 0 && near[C[j].grid] > d) { C[j + 1] = C[j]; j--; } C[j + 1] = c; }
  }
  /** Adds this piece to the list, starting at `at`. Returns the next free place. */
  emit(list: Uint32Array, at: number, grid: Grid): number {
    if (this.gone) return at; this.order(grid.min);
    const { cells, nLevels: N, lvl, from, t, cnt, pos, first } = this; cnt.fill(0);
    for (let ci = 0; ci < cells.length; ci++) {
      const c = cells[ci]; if (!grid.vis[c.grid]) continue;
      if (c.level >= 0) { if (c.level < N) cnt[c.level] += c.n; continue; }
      for (let i = c.start, e = c.start + c.n; i < e; i++) { const l = lvl[i]; if (t[i] <= 0) { if (l < N) cnt[l]++; } else { if (l < N) cnt[N + l]++; if (from[i] < N) cnt[N + from[i]]++; } }
    }
    at = this.place(list, at);
    for (let ci = 0; ci < cells.length; ci++) {
      const c = cells[ci]; if (!grid.vis[c.grid]) continue; const e = c.start + c.n;
      if (c.level >= 0) { if (c.level < N) { let p = pos[c.level]; for (let i = c.start; i < e; i++) list[p++] = first + i; pos[c.level] = p; } continue; }
      for (let i = c.start; i < e; i++) {
        const l = lvl[i], w = t[i];
        if (w <= 0) { if (l < N) list[pos[l]++] = first + i; } else { if (l < N) putFade(list, pos[N + l]++, first + i, t, i, 0); if (from[i] < N) putFade(list, pos[N + from[i]]++, first + i, t, i, 128); }
      }
    }
    return at;
  }
  /** For other cameras: one level per visible cell by its distance to a point. Leaves the main view's state alone. */
  emitAll(list: Uint32Array, at: number, grid: Grid, x: number, y: number, z: number, scale: number): number {
    if (this.gone) return at;
    const { cells, nLevels: N, cnt, pos, first } = this, D = this.set.dist; cnt.fill(0);
    const level = (c: Cell) => { if (!grid.vis[c.grid]) return N; const d = grid.distance(c.grid, x, y, z); let l = 0; while (l < N && l < D.length && d > D[l] * scale) l++; return l; };
    for (const c of cells) { const l = level(c); if (l < N) cnt[l] += c.n; }
    at = this.place(list, at);
    for (const c of cells) { const l = level(c); if (l < N) { let p = pos[l]; for (let i = c.start, e = c.start + c.n; i < e; i++) list[p++] = first + i; pos[l] = p; } }
    return at;
  }
  private place(list: Uint32Array, at: number): number {
    const { cnt, pos, nLevels: N } = this, R = this.set.ranges;
    for (let k = 0; k < cnt.length; k++) {
      pos[k] = at; if (!cnt[k]) continue; const rs = R[k % N];
      for (let i = 0; i < rs.length; i++) { const b = k < N ? rs[i].batch : rs[i].batch.fade!; b.push(list, rs[i], cnt[k], at); }
      at += cnt[k];
    }
    return at;
  }
}

class Block {
  /** Distance to the camera when it was last in view. */ near = 0; cur = GONE; from = GONE; private fade = new Float32Array(1); gone = false; private kept = false; seen = -9; casters: THREE.Mesh[] = []; readonly sunLod: number;
  /** Stand-ins that finished art will replace throw no shadow: taking it out later would mean drawing the whole sun shadow again. */
  constructor(public set: BlockSet, public id: number, private root: THREE.Object3D, name: string, meshCasters: boolean) {
    this.sunLod = Math.min(set.shadowLod, set.ranges.length - 1); if (set.shadow && meshCasters) set.ranges[this.sunLod].forEach((r) => { if (r.batch.casts) this.casters.push(asCaster(new THREE.Mesh(casterGeometry(r, set.box.getBoundingSphere(new THREE.Sphere()), set.box), r.batch.material), name + ':block', set.by ? null : root)); });
  }
  /** The art did not come, so this stays. */
  keep() { this.kept = true; for (const c of this.casters) this.root.add(c); return this.casters; }
  emitSun(list: Uint32Array, at: number, pl: Float64Array): number {
    const a = this.set.box.min, b = this.set.box.max; if (this.gone || !this.set.shadow || (this.set.by && !this.kept) || !inView(pl, a.x, a.y, a.z, b.x, b.y, b.z)) return at;
    list[at] = this.id; for (const r of this.set.ranges[this.sunLod]) r.batch.sun?.push(list, r, 1, at); return at + 1;
  }
  private want(d: number, cur: number, h: number): number { const D = this.set.dist, N = this.set.ranges.length; let l = Math.max(0, cur); while (l < D.length && l < N && d > D[l] * (1 + h)) l++; while (l > 0 && d < D[l - 1] * (1 - h)) l--; return l >= N ? GONE : l; }
  update(pl: Float64Array, V: Float64Array, occ: Occlusion, frame: number, canFade: boolean, least: number): boolean {
    if (this.gone) return false;
    const t = this.fade, x = V[X], y = V[Y], z = V[Z], scale = V[SCALE], dtFade = V[STEP], a = this.set.box.min, b = this.set.box.max, was = this.cur, fresh = this.seen !== frame - 1 || dtFade < 0; let l = GONE;
    if (inView(pl, a.x, a.y, a.z, b.x, b.y, b.z) && !occ.hidden(a.x, b.y, a.z, b.x, b.z)) { this.seen = frame; this.near = boxDistance(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z); l = this.want(this.near / scale, fresh ? GONE : was, fresh ? 0 : HYST); if (l === 0 && this.set.soft) l = least; }
    else { this.cur = GONE; t[0] = 0; return was !== GONE; }
    if (fresh) t[0] = 0;
    if (t[0] > 0) { t[0] += dtFade; if (t[0] >= 1) t[0] = 0; return true; }
    if (l === was) return false;
    if (!fresh && canFade) { this.from = was; t[0] = 1e-4; } this.cur = l; return true;
  }
  emit(list: Uint32Array, at: number): number {
    if (this.gone) return at; const R = this.set.ranges;
    if (this.fade[0] > 0) {
      if (this.cur >= 0) { putFade(list, at, this.id, this.fade, 0, 0); for (const r of R[this.cur]) r.batch.fade!.push(list, r, 1, at); at++; }
      if (this.from >= 0) { putFade(list, at, this.id, this.fade, 0, 128); for (const r of R[this.from]) r.batch.fade!.push(list, r, 1, at); at++; }
    } else if (this.cur >= 0) { list[at] = this.id; for (const r of R[this.cur]) r.batch.push(list, r, 1, at); at++; }
    return at;
  }
  emitAll(list: Uint32Array, at: number, x: number, y: number, z: number, scale: number, pl: Float64Array | null): number {
    const a = this.set.box.min, b = this.set.box.max; if (this.gone || (pl && !inView(pl, a.x, a.y, a.z, b.x, b.y, b.z))) return at; const l = this.want(boxDistance(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z) / scale, GONE, 0); if (l < 0) return at;
    list[at] = this.id; for (const r of this.set.ranges[l]) r.batch.push(list, r, 1, at); return at + 1;
  }
}

/** Everything one layer hands over. */
export interface LayerDraw { name: string; pieces: PieceSet[]; blocks: BlockSet[]; batches: Batch[]; copies: THREE.DataTexture; canFade: boolean; /** Soft pieces do not show their finest level yet. */ wait?: boolean }

type Shown = { draw: LayerDraw; pieces: Pieces[]; blocks: Block[]; /** Its depth-only batches exist. */ sun: boolean; /** Its full version is drawn instead; the sun maps still use it. */ old: boolean; /** The sun maps do not use it yet. */ young: boolean };
/** What a shadow map should draw: `layer` null = the whole city; `quarter` 0 to 3 = only that part of the camera's picture, -1 = all of it. */
export type SunSource = (cam: THREE.Camera, depthFor: (m: THREE.Material) => THREE.Material | null, layer: string | null, quarter: number) => THREE.Scene | null;

/** The city seen from the sun, one draw per material: the same buffers, depth-only materials and a list of their own. */
class SunView {
  private scene = new THREE.Scene(); private batches: Batch[] = []; private list = listTexture(LIST_W); private heads = 0;
  private vis = new Uint8Array(0); private planes = new Float64Array(20); private pv = new THREE.Matrix4(); private part = new THREE.Matrix4(); private rows: Row[] = [];
  stats = { draws: 0, copies: 0, ms: 0 };
  constructor(private grid: Grid, private layers: Shown[]) { this.scene.matrixWorldAutoUpdate = false; this.scene.name = 'city casters'; }
  private take(l: Shown, depthFor: Parameters<SunSource>[1]) {
    const room = new Map<Batch, number>(); l.sun = true;
    for (const q of [...l.pieces, ...l.blocks]) if (q.set.shadow) for (const r of q.set.ranges[q.sunLod]) room.set(r.batch, (room.get(r.batch) ?? 0) + 1);
    for (const [b, n] of room) {
      const m = b.casts ? depthFor(b.material) : null; if (!m) continue;
      const s = (b.sun = new Batch(b.geometry, m, l.draw.copies)); s.name = b.name + ' sun'; s.reserve(n, this.heads); this.heads += n; this.batches.push(s); this.scene.add(s);
    }
    let copies = 0; for (const x of this.layers) copies += x.draw.copies.image.width * x.draw.copies.image.height / 4;
    const need = this.heads + copies; if (need > this.list.image.data!.length) { this.list.dispose(); this.list = listTexture(Math.ceil(need * 1.25)); }
    for (const b of this.batches) b._indirectTexture = this.list;
  }
  /** Makes the depth-only batches of new layers. The result is only good for compiling their programs early. */
  prepare(depthFor: Parameters<SunSource>[1]): THREE.Scene { for (const l of this.layers) if (!l.sun && !l.young) this.take(l, depthFor); return this.scene; }
  /** Forgets the batches of a layer that is gone. */
  drop(l: Shown) { const mine = new Set(l.draw.batches.map((b) => b.sun)); this.batches = this.batches.filter((b) => { if (mine.has(b)) this.scene.remove(b); return !mine.has(b); }); }
  draw: SunSource = (cam, depthFor, layer, quarter) => {
    const t0 = performance.now(); this.prepare(depthFor);
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (quarter >= 0) this.pv.premultiply(this.part.set(2, 0, 0, quarter & 1 ? -1 : 1, 0, 2, 0, quarter & 2 ? -1 : 1, 0, 0, 1, 0, 0, 0, 0, 1)); // that quarter fills the picture
    planesOf(this.pv, this.planes); const G = this.grid, B = G.box, pl = this.planes; if (this.vis.length < G.n) this.vis = new Uint8Array(G.n + 64); const vis = this.vis;
    for (let i = 0; i < G.n; i++) { const o = i * 6; vis[i] = inView(pl, B[o], B[o + 1], B[o + 2], B[o + 3], B[o + 4], B[o + 5]) ? 1 : 0; }
    for (const b of this.batches) b._multiDrawCount = 0; const list = this.list.image.data as unknown as Uint32Array; let n = this.heads;
    for (const l of this.layers) if (l.sun && (layer === null || l.draw.name === layer)) { for (const p of l.pieces) n = p.emitSun(list, n, vis); for (const b of l.blocks) n = b.emitSun(list, n, pl); }
    let draws = 0; for (const b of this.batches) if ((b.visible = b._multiDrawCount > 0)) draws++;
    uploadList(this.list, n, this.rows); this.stats.draws = draws; this.stats.copies = n - this.heads; this.stats.ms = performance.now() - t0;
    return draws ? this.scene : null;
  };
}

type Row = { start: number; count: number };
/** Only the rows in use travel to the card. three.js counts four numbers per texel here. */
function uploadList(t: THREE.DataTexture, n: number, rows: Row[]) {
  const need = Math.ceil(n / LIST_W); while (rows.length < need) rows.push({ start: rows.length * LIST_W * 4, count: 0 });
  t.updateRanges.length = 0; for (let i = 0; i < need; i++) { rows[i].count = LIST_W * 4; t.updateRanges.push(rows[i]); } t.needsUpdate = true;
}
function planesOf(pv: THREE.Matrix4, p: Float64Array) {
  const e = pv.elements;
  for (let k = 0; k < 5; k++) { // left, right, bottom, top, near
    const row = k < 2 ? 0 : k < 4 ? 1 : 2, s = k % 2 === 0 ? 1 : -1;
    const a = e[3] + s * e[row], b = e[7] + s * e[4 + row], c = e[11] + s * e[8 + row], d = e[15] + s * e[12 + row], l = Math.hypot(a, b, c) || 1;
    p[k * 4] = a / l; p[k * 4 + 1] = b / l; p[k * 4 + 2] = c / l; p[k * 4 + 3] = d / l;
  }
}

export class Instancer {
  /** `main`: the player's camera. */
  constructor(private main: THREE.PerspectiveCamera) {}
  readonly grid = new Grid(); readonly occlusion = new Occlusion();
  readonly layers: Shown[] = []; readonly sun = new SunView(this.grid, this.layers);
  /** false: the shadow pass asks `sun` instead. */ meshCasters = true;
  private batches: Batch[] = []; list = listTexture(LIST_W); private heads = 0; private copies = 0;
  private planes = new Float64Array(20); private view = new Float64Array(5);
  private pv = new THREE.Matrix4(); private last = new THREE.Matrix4(); private pos = new THREE.Vector3(); private lastPos = new THREE.Vector3();
  private dirty = true; private busy = false; private frame = 0; private away = false; private lastZoom = 1;
  private rows: Row[] = [];
  /** Multiplies every LOD distance (quality setting). */
  lodScale = 1;
  /** `parts` is filled by the renderer: pieces drawn inside the batches. */
  stats = { sets: 0, instances: 0, blocks: 0, batches: 0, drawn: 0, uploads: 0, cullMs: 0 };

  /** Sorts the copies into cells, uploads them, and shows the layer in one step at the end (`show` puts the batches into the scene).
   *  A layer of the same name that is there already is replaced in that step: this is its full version. */
  async add(draw: LayerDraw, casterRoot: THREE.Object3D, renderer: THREE.WebGLRenderer, slicer: Slicer, show: () => void) {
    const data = draw.copies.image.data as unknown as Float32Array, pieces: Pieces[] = [], blocks: Block[] = []; let id = 0;
    for (const s of draw.pieces) { pieces.push(new Pieces(s, id, this.grid, data, casterRoot, this.meshCasters)); id += s.count; await slicer.tick(); }
    for (const b of draw.blocks) {
      const q = id * 16; data[q] = data[q + 5] = data[q + 10] = data[q + 15] = 1; for (let j = 0; j < 3; j++) data[q + j * 4 + 3] = b.tint ? b.tint[j] : 1;
      blocks.push(new Block(b, id++, casterRoot, draw.name, this.meshCasters)); await slicer.tick();
    }
    draw.copies.needsUpdate = true; renderer.initTexture(draw.copies); await slicer.tick();
    // How many parts can each batch ever have at once?
    const room = new Map<Batch, number>(); for (const s of [...draw.pieces, ...draw.blocks]) for (const l of s.ranges) for (const r of l) room.set(r.batch, (room.get(r.batch) ?? 0) + 1);
    const first = this.layers.find((l) => l.draw.name === draw.name && !l.old);
    if (first) { first.old = true; const gone = new Set(first.draw.batches.flatMap((b) => [b, b.fade])); this.batches = this.batches.filter((b) => !gone.has(b)); draw.wait = true; }
    this.layers.push({ draw, pieces, blocks, sun: false, old: false, young: !!first }); this.copies += id; show();
    this.join(draw.batches.map((b) => [b, room.get(b) ?? 0] as const));
    this.stats.sets += pieces.length; this.stats.blocks += blocks.length; this.stats.instances += id;
  }
  addFades(draw: LayerDraw, fades: Batch[]) {
    draw.wait = false; this.dirty = true; if (!fades.length || this.layers.some((l) => l.old && l.draw === draw)) return;
    this.join(fades.map((f) => [f, draw.batches.find((b) => b.fade === f)!.room] as const)); draw.canFade = true;
  }
  /** All full versions are there: the sun maps change over to them, and the first versions leave the graphics card. True when the big map has to be drawn again. */
  settle(): boolean {
    let n = 0; for (let i = this.layers.length - 1; i >= 0; i--) { const l = this.layers[i]; l.young = false; if (!l.old) continue; this.layers.splice(i, 1); n++; this.sun.drop(l); this.stats.sets -= l.pieces.length; this.stats.blocks -= l.blocks.length; for (const p of l.pieces) this.stats.instances -= p.set.count; this.stats.instances -= l.blocks.length; for (const b of l.draw.batches) for (const q of [b, b.fade, b.sun]) q?.geometry.dispose(); l.draw.copies.dispose(); }
    return n > 0;
  }
  private join(list: (readonly [Batch, number])[]) {
    for (const [b, room] of list) { b.reserve(room, this.heads); this.heads += room; this.batches.push(b); }
    const need = this.heads + this.copies * 2;
    if (need > this.list.image.data!.length) { this.list.dispose(); this.list = listTexture(Math.ceil(need * 1.25)); }
    for (const b of this.batches) b._indirectTexture = this.list;
    this.stats.batches = this.batches.length; this.dirty = true;
  }
  /** The stand-ins of layer `by` leave for good. */
  replace(by: string) { let n = 0; for (const l of this.layers) for (const b of [...l.blocks, ...l.pieces]) if (b.set.by === by && !b.gone) { b.gone = true; n++; } if (n) this.dirty = true; return n; }
  /** They stay after all. Returns their shadow casters. */
  keep(by: string) { return this.layers.flatMap((l) => [...l.blocks, ...l.pieces].filter((b) => b.set.by === by && !b.gone).flatMap((b): THREE.Object3D[] => b.keep())); }
  /** For other cameras: draw the whole city around a point, with less detail. Off = back to the main camera's view. */
  all(on: boolean, camera: THREE.Camera, at?: THREE.Vector3) {
    this.away = on; if (!on) { this.dirty = true; this.cull(this.main, 0); return; }
    this.grid.vis.fill(1); this.others(at ?? this.pos.setFromMatrixPosition(camera.matrixWorld), 0.35, null);
  }
  private others(p: THREE.Vector3, scale: number, pl: Float64Array | null) {
    const list = this.begin(); let n = this.heads;
    for (const l of this.layers) if (!l.old) { for (const q of l.pieces) n = q.emitAll(list, n, this.grid, p.x, p.y, p.z, scale); for (const b of l.blocks) n = b.emitAll(list, n, p.x, p.y, p.z, scale, pl); }
    this.end(n); this.dirty = true;
  }
  invalidate() { this.dirty = true; }

  private begin() { for (const b of this.batches) b._multiDrawCount = 0; return this.list.image.data as unknown as Uint32Array; }
  private end(n: number) {
    for (const b of this.batches) b.visible = b._multiDrawCount > 0;
    uploadList(this.list, n, this.rows); this.stats.uploads++; this.stats.drawn = n - this.heads;
  }
  private write() {
    const list = this.begin(); let n = this.heads;
    for (const l of this.layers) if (!l.old) { const B = l.blocks; for (let i = 1; i < B.length; i++) { const b = B[i]; let j = i - 1; if (B[j].near <= b.near) continue; while (j >= 0 && B[j].near > b.near) { B[j + 1] = B[j]; j--; } B[j + 1] = b; } for (const p of l.pieces) n = p.emit(list, n, this.grid); for (const b of l.blocks) n = b.emit(list, n); }
    this.end(n);
  }

  private setPlanes() { planesOf(this.pv, this.planes); }

  cull(camera: THREE.PerspectiveCamera, dt: number) {
    const t0 = performance.now(), st = this.stats; st.uploads = 0; st.cullMs = 0;
    if (this.away) return;
    camera.updateMatrixWorld(); this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (camera !== this.main) { // a reflection picture or a photo from elsewhere; the next call with the main camera puts everything back
      const q = this.pos.setFromMatrixPosition(camera.matrixWorld); this.setPlanes(); this.occlusion.update(q.x, q.y, q.z); this.grid.update(this.planes, q.x, q.y, q.z, this.occlusion);
      this.others(q, 0.6 * this.lodScale, this.planes); return;
    }
    if (!this.dirty && !this.busy && this.pv.equals(this.last)) { this.frame++; for (const l of this.layers) { for (const s of l.pieces) for (const c of s.cells) if (c.seen === this.frame - 1) c.seen = this.frame; for (const b of l.blocks) if (b.seen === this.frame - 1) b.seen = this.frame; } return; }
    const dirty = this.dirty; this.last.copy(this.pv); this.dirty = false; this.frame++;
    this.pos.setFromMatrixPosition(camera.matrixWorld);
    this.setPlanes(); const p = this.planes, { x, y, z } = this.pos;
    // Narrow lenses (photo shots) keep detail further away; the speed zoom of play does not change LOD.
    const zoom = camera.fov < 50 ? Math.tan((35 * Math.PI) / 180) / Math.tan((camera.fov * Math.PI) / 360) : 1, scale = this.lodScale * zoom;
    // A cut, teleport or sudden zoom changes LOD at once instead of fading.
    const jumped = this.pos.distanceToSquared(this.lastPos) > 36 || Math.abs(zoom / this.lastZoom - 1) > 0.15; this.lastPos.copy(this.pos); this.lastZoom = zoom;
    this.occlusion.update(x, y, z); this.grid.update(p, x, y, z, this.occlusion);
    const V = this.view; V[X] = x; V[Y] = y; V[Z] = z; V[SCALE] = scale; V[STEP] = jumped ? -1 : Math.min(dt, 0.05) / FADE_TIME; let changed = false;
    for (const l of this.layers) {
      if (l.old) continue; const can = l.draw.canFade, least = l.draw.wait ? 1 : 0;
      for (const s of l.pieces) if (s.update(this.grid, V, this.frame, can, least)) changed = true;
      for (const b of l.blocks) if (b.update(p, V, this.occlusion, this.frame, can, least)) changed = true;
    }
    this.busy = changed;
    if (changed || dirty) this.write();
    st.cullMs = performance.now() - t0;
  }
}
