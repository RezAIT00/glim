// Builds one layer: picks nodes out of its GLBs, sorts them into repeated pieces and blocks of neighbours, and joins
// everything that shares a material. Knows nothing about the game, so it runs in a worker (layer.worker.ts) as well.
// show.ts puts the result on the screen. Owner: engine.
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { InstanceSpec, LayerSpec } from '../types';
import { bakeGeometry } from './geometry';
import { sortCopies, type SortedCopies } from './cells';
import { BatchPacker, type PackedBatch, type PackedRange, type PackedVerts, type Part } from './batch';

interface RawPrim { geo: THREE.BufferGeometry; local: THREE.Matrix4; mat: THREE.Material; name: string }
interface RawNode { name: string; obj: THREE.Object3D; world: THREE.Matrix4; file: number }
interface Piece { name: string; levels: Part[][]; dist: number[]; matrices: Float32Array; tint: Float32Array | null; shadow: boolean; shadowLod: number; center: THREE.Vector3; radius: number; by: string; soft: boolean }
interface Block { levels: Part[][]; dist: number[]; box: THREE.Box3; tint: Float32Array | null; shadow: boolean; shadowLod: number; by: string; soft: boolean }

/** What the builder hands over: numbers and names only. */
export interface PackedLayer {
  batches: PackedBatch[];
  pieces: { name: string; ranges: PackedRange[][]; dist: number[]; count: number; sorted: SortedCopies; shadow: boolean; shadowLod: number; center: number[]; radius: number; by: string; /** Its finest level comes in softly, see LayerBuild. */ soft: boolean }[];
  blocks: { ranges: PackedRange[][]; dist: number[]; box: number[]; tint: Float32Array | null; shadow: boolean; shadowLod: number; by: string; soft: boolean }[];
  names: string[]; summary: string;
}
/** One node for layer code, not part of the drawn layer. */
export interface PackedNode { matrix: number[]; parts: { mat: string; verts: PackedVerts; index: Uint32Array }[] }
export interface BuildHost {
  warn(msg: string): void; tick(): Promise<void>;
  /** '' = nobody replaces this node, 'gone' = already replaced, otherwise the layer that will. */
  hider(node: string): string;
}
/** Two rounds of the same layer (pipeline/lib/lite.mjs). `cut`: pieces that came without their finest level, with the levels they do
 *  have. `soft`: the full version, which starts at the level its first version could show and fades to the finest from there. */
export interface LayerBuild extends LayerSpec { cut?: Record<string, string[]>; soft?: string[] }
export type Resolve = (key: string) => { mat: THREE.Material; fadeMat: () => THREE.Material };

const MERGE_CELL = 32;
/** Which level throws the shadow when instances.json does not say: the second one for anything detailed (a car: 6,000 triangles
 *  instead of 29,000). Big pieces keep the first, because a flattened wall would shade its own windows. */
const shadowLevel = (levels: Part[][], radius: number) => (levels.length > 1 && radius < 4 && levels[0].reduce((a, p) => a + p.geo.index!.count / 3, 0) > 600 ? 1 : 0);

export class LayerBuilder {
  readonly names: string[] = [];
  /** Materials that belong to this layer alone, by key. Shared ones have the key M_<id>. */
  readonly own = new Map<string, THREE.Material>();
  private nodes = new Map<string, RawNode>();
  private baked = new Map<string, THREE.BufferGeometry>();
  private pieces: Piece[] = []; private blocks: Block[] = [];
  /** One-off pieces with LOD, waiting to be grouped with their neighbours. */
  private singles: { set: Piece; at: THREE.Vector3 }[] = [];
  private told = new Set<string>();
  private n = { nodes: 0, copies: 0, tris: 0 };
  private cut: Map<string, string[]>; private soft: Set<string>;
  constructor(private host: BuildHost, private spec: LayerBuild) { this.cut = new Map(Object.entries(spec.cut ?? {})); this.soft = new Set(spec.soft); }
  private once(msg: string) { if (this.told.has(msg)) return; this.told.add(msg); this.host.warn(msg); }

  private files = 0;
  /** Kits may share names: the file that comes first in `models` wins. */
  async addModel(gltf: GLTF) {
    const file = this.files++; gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const name = o.userData.name as string | undefined; if (!name || o === gltf.scene) return; // parts of a node have no name of their own
      const old = this.nodes.get(name); if (old) { if (old.file === file) this.once(`two nodes are called "${name}", the first one is used`); return; }
      this.nodes.set(name, { name, obj: o, world: o.matrixWorld, file }); this.names.push(name);
    });
    await this.host.tick();
  }

  private find(name: string): RawNode | undefined { return this.nodes.get(name) ?? this.nodes.get(THREE.PropertyBinding.sanitizeNodeName(name)); }

  /** The meshes under a node, with their transform relative to it. `free`: the node's own position in the file is ignored. */
  private prims(node: RawNode, free = false): RawPrim[] {
    const inv = node.world.clone().invert(), out: RawPrim[] = [];
    node.obj.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const local = inv.clone().multiply(m.matrixWorld);
      // A quantized mesh straight on the node keeps its unpacking transform in the node itself.
      if (free && o === node.obj && !(m.geometry.attributes.position.array instanceof Float32Array)) local.copy(node.world);
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      out.push({ geo: m.geometry, local, mat, name: mat.name || '' });
    });
    return out;
  }

  private key(p: RawPrim): string {
    const name = p.name.replace(/\.\d{3}$/, ''); if (name.startsWith('M_')) return name;
    if (!name.startsWith('X_')) this.once(`material "${p.name || '(no name)'}" is neither M_<id> nor X_<layer>_<name>; used as it is`);
    const key = `X:${p.mat.userData.gx ?? p.mat.uuid}`; if (!this.own.has(key)) { p.mat.vertexColors = false; this.own.set(key, p.mat); } // COLOR_0 holds masks, not paint
    return key;
  }

  private bake(p: RawPrim, m: THREE.Matrix4, own: boolean): THREE.BufferGeometry {
    const key = `${p.geo.uuid}|${m.elements.map((x) => x.toFixed(6)).join()}`;
    let g = this.baked.get(key);
    if (!g) {
      g = bakeGeometry(p.geo, m, own); this.baked.set(key, g);
      if (g.userData.madeUv) this.once(`meshes without UVs got box-projected metre UVs (first: material ${p.name})`);
    }
    return g;
  }

  /** A node for layer code. */
  node(name: string): PackedNode | null {
    const n = this.find(name); if (!n) return null;
    return { matrix: n.world.toArray(), parts: this.prims(n).map((p) => {
      const mat = this.key(p), a = this.bake(p, p.local, mat[0] === 'X').attributes, get = (k: string) => a[k].array as any;
      return { mat, verts: { position: get('position'), normal: get('normal'), uv: get('uv'), color: get('color'), ...(a.uv1 ? { uv1: get('uv1') } : {}) }, index: Uint32Array.from(this.bake(p, p.local, mat[0] === 'X').index!.array) };
    }) };
  }

  async build(instances: Record<string, InstanceSpec>): Promise<PackedLayer> {
    const shadowDefault = this.spec.shadow !== false, lodNames = new Set<string>(), tick = () => this.host.tick();
    for (const n of this.names) if (/_L[1-9]$/.test(n) && this.find(n.replace(/_L[1-9]$/, ''))) lodNames.add(n);
    for (const s of Object.values(instances)) for (const l of s.lod ?? []) lodNames.add(l);

    // 1. Repeated pieces.
    for (const [name, spec] of Object.entries(instances)) {
      const node = this.find(name); if (!node) { this.once(`instances.json: no node "${name}" in the GLB`); continue; }
      const count = spec.xf.length / 10; if (this.host.hider(name) === 'gone') continue;
      if (!count || count % 1) { if (count % 1) this.once(`instances.json: "${name}" needs 10 numbers per copy`); continue; }
      if (spec.tint && spec.tint.length < count * 3) this.once(`instances.json: "${name}" needs 3 tint numbers per copy, tints ignored`);
      this.piece(name, node, spec.matrices!, spec.tint && spec.tint.length >= count * 3 ? (spec.tint as Float32Array) : null, spec, shadowDefault);
      this.n.copies += count; await tick();
    }

    // 2. Nodes drawn once.
    const patterns = this.spec.place ?? (this.spec.instances ? [] : ['*']);
    const res = patterns.map((s) => new RegExp('^' + s.split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'));
    const taken = new Set<THREE.Object3D>(), used = new Set(Object.keys(instances)), once: RawNode[] = [];
    for (const name of this.names) {
      if (lodNames.has(name) || name.startsWith('COL_') || !res.some((r) => r.test(name))) continue;
      const node = this.find(name)!; let up = node.obj.parent, inside = false; while (up) { if (taken.has(up)) { inside = true; break; } up = up.parent; }
      if (inside || (used.has(name) && !this.spec.place?.includes(name)) || this.host.hider(name) === 'gone') continue;
      taken.add(node.obj); once.push(node);
    }
    for (let i = 0; i < patterns.length; i++) if (patterns[i] !== '*' && !this.names.some((n) => res[i].test(n))) this.once(`layer.json: place "${patterns[i]}" matches no node`);

    // The same mesh standing in many places is better off as copies.
    const repeated = new Map<string, RawNode[]>(), single: RawNode[] = [];
    for (const node of once) {
      const cut = this.cut.get(node.name), ps = this.prims(cut ? this.find(cut[0]) ?? node : node); if (!ps.length) continue;
      this.n.nodes++;
      if (this.find(node.name + '_L1') && !this.host.hider(node.name)) { this.piece(node.name, node, new Float32Array(node.world.elements), null, {}, shadowDefault, true); continue; }
      if (cut || this.host.hider(node.name)) { single.push(node); continue; }
      const key = ps.map((p) => p.geo.uuid + p.name).join(); const l = repeated.get(key); if (l) l.push(node); else repeated.set(key, [node]);
    }
    for (const l of repeated.values()) {
      const verts = this.prims(l[0]).reduce((a, p) => a + p.geo.attributes.position.count, 0);
      if (l.length >= 6 && verts * l.length > 20_000) {
        const mats = new Float32Array(l.length * 16); l.forEach((n, i) => n.world.toArray(mats, i * 16));
        this.piece(l[0].name, l[0], mats, null, {}, shadowDefault, true); this.n.copies += l.length;
      } else single.push(...l);
      await tick();
    }

    // Everything else is grouped by neighbourhood.
    const cells = new Map<string, Block>();
    for (const node of single) {
      const by = this.host.hider(node.name);
      for (const p of this.prims(this.cut.has(node.name) ? this.find(this.cut.get(node.name)![0]) ?? node : node)) {
        const mat = this.key(p), geo = bakeGeometry(p.geo, node.world.clone().multiply(p.local), mat[0] === 'X'); await tick();
        if (geo.userData.madeUv) this.once(`meshes without UVs got box-projected metre UVs (first: node ${node.name})`);
        const c = geo.boundingSphere!.center, big = geo.boundingSphere!.radius > MERGE_CELL, key = big ? geo.uuid : `${by}|${Math.floor(c.x / MERGE_CELL)}|${Math.floor(c.z / MERGE_CELL)}`;
        let b = cells.get(key); if (!b) { cells.set(key, (b = { levels: [[]], dist: [], box: new THREE.Box3(), tint: null, shadow: shadowDefault, shadowLod: 0, by, soft: false })); this.blocks.push(b); }
        b.levels[0].push({ geo, mat }); b.box.union(geo.boundingBox!); this.n.tris += geo.index!.count / 3;
      }
    }
    await this.mergeSingles();
    return this.pack();
  }

  /** One-off pieces with LOD become blocks: neighbours with the same tint change level together. */
  private async mergeSingles() {
    const cells = new Map<string, Piece[]>();
    for (const { set, at } of this.singles) {
      const near = set.levels.length > 1 ? Math.round(set.dist[0] / 10) : 'x', k = `${Math.floor(at.x / MERGE_CELL)}|${Math.floor(at.z / MERGE_CELL)}|${near}|${+set.shadow}|${set.shadowLod}|${set.by}|${+set.soft}|${set.levels.length}|${set.tint ? [...set.tint].map((x) => x.toFixed(2)).join() : ''}`;
      const l = cells.get(k); if (l) l.push(set); else cells.set(k, [set]);
    }
    this.singles = [];
    for (const list of cells.values()) {
      const first = list[0], box = new THREE.Box3(), levels: Part[][] = first.levels.map(() => []);
      for (const set of list) {
        const m = new THREE.Matrix4().fromArray(set.matrices);
        for (let l = 0; l < levels.length; l++) for (const p of set.levels[l]) { const geo = bakeGeometry(p.geo, m, !!p.geo.attributes.uv1); levels[l].push({ mat: p.mat, geo }); if (!l) box.union(geo.boundingBox!); await this.host.tick(); }
      }
      this.blocks.push({ levels, dist: first.dist.slice(0, levels.length - 1).map((_, i) => Math.max(...list.map((s) => s.dist[i]))), box, tint: first.tint, shadow: first.shadow, shadowLod: first.shadowLod, by: first.by, soft: first.soft });
    }
  }

  private piece(name: string, node: RawNode, matrices: Float32Array, tint: Float32Array | null, spec: Partial<InstanceSpec>, shadowDefault: boolean, inPlace = false) {
    // Without its finest level a piece starts at the second one; distances and shadow stay those of the whole piece.
    const levels: Part[][] = [], box = new THREE.Box3(), cut = this.cut.get(name), less = cut ? 1 : 0;
    const chain = cut ?? [name, ...(spec.lod ?? [1, 2, 3].map((i) => `${name}_L${i}`).filter((n) => this.find(n)))];
    for (const [li, n] of chain.entries()) {
      const src = li || cut ? this.find(n) : node; if (!src) { this.once(`"${name}": LOD node "${n}" is missing`); continue; }
      const list = this.prims(src, !inPlace).map((p) => { const mat = this.key(p), geo = this.bake(p, p.local, mat[0] === 'X'); if (!li) box.union(geo.boundingBox!); return { geo, mat }; });
      if (list.length) levels.push(list);
    }
    if (!levels.length) { this.once(`node "${name}" has no mesh`); return; }
    const center = box.getCenter(new THREE.Vector3()), radius = box.getSize(new THREE.Vector3()).length() / 2;
    // Default distances grow with the size of the piece. Anything smaller than about a pixel is not drawn.
    const n = levels.length + less; let dist = spec.lodDist?.slice() ?? Array.from({ length: n - 1 }, (_, i) => Math.max(12, radius * 14) * (i + 1) ** 1.6);
    dist = dist.slice(0, n); while (dist.length < n - 1) dist.push((dist[dist.length - 1] ?? 20) * 2);
    if (dist.length < n) dist.push(Math.max(radius * 620, (dist[dist.length - 1] ?? 0) * 1.5));
    if (less) dist.shift();
    const set: Piece = { name, levels, dist, matrices, tint, shadow: spec.shadow ?? shadowDefault, shadowLod: Math.max(0, (spec.shadowLod ?? (cut ? 1 : shadowLevel(levels, radius))) - less), center, radius, by: this.host.hider(name), soft: this.soft.has(name) && levels.length > 1 };
    // A few big one-off pieces (a whole house front) are not worth a set of their own: group them with their neighbours.
    if (matrices.length <= 48 && radius > 1.2) for (let i = 0; i < matrices.length; i += 16) {
      this.singles.push({ set: { ...set, matrices: matrices.slice(i, i + 16), tint: tint ? tint.slice((i / 16) * 3, (i / 16) * 3 + 3) : null }, at: center.clone().applyMatrix4(new THREE.Matrix4().fromArray(matrices, i)) });
    } else this.pieces.push(set);
    this.n.tris += (matrices.length / 16) * levels[0].reduce((a, p) => a + p.geo.index!.count / 3, 0);
  }

  private async pack(): Promise<PackedLayer> {
    const packer = new BatchPacker();
    const pieces = this.pieces.map((s) => ({ name: s.name, ranges: s.levels.map((l) => l.map((p) => packer.add([p], true))), dist: s.dist, count: s.matrices.length / 16, sorted: sortCopies(s.matrices, s.tint, s.center, s.radius), shadow: s.shadow, shadowLod: s.shadowLod, center: s.center.toArray(), radius: s.radius, by: s.by, soft: s.soft }));
    const blocks = this.blocks.map((b) => ({ ranges: b.levels.map((l) => { const m = new Map<string, Part[]>(); for (const p of l) { const q = m.get(p.mat); if (q) q.push(p); else m.set(p.mat, [p]); } return [...m.values()].map((g) => packer.add(g, b.levels.length > 1)); }), dist: b.dist, box: [...b.box.min.toArray(), ...b.box.max.toArray()], tint: b.tint, shadow: b.shadow, shadowLod: b.shadowLod, by: b.by, soft: b.soft }));
    this.pieces = []; this.blocks = []; this.baked.clear();
    const batches = await packer.join({ tick: () => this.host.tick() }), n = this.n;
    return { batches, pieces, blocks, names: this.names, summary: `${n.nodes} placed nodes in ${blocks.length} blocks, ${pieces.length} repeated pieces, ${n.copies} copies, ${(n.tris / 1e6).toFixed(2)} M triangles, ${batches.length} batches` };
  }
}
