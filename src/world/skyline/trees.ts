// Plants TREES' own models (public/world/trees/*.glb) in the waterfront park below the railing and in the streets of the ring. Owner: skyline.
import * as THREE from 'three';
import type { GameContext } from '../../core/types';
import type { Assets } from '../../core/assets';
import { bakeGeometry } from '../../core/world/geometry';

/** One material per pool of plants. A slot is one sort of plant: `crown` = middle height, radius, half height, 1 leaves 1.8 grass; `sort` = which model of the pool it uses; `bark` = colour of its wood. */
export interface Slots { crown: THREE.Vector4[]; sort: Float32Array; bark: THREE.Vector3[] }
export type PlantMat = (s: Slots) => THREE.ShaderMaterial;
export const SLOTS = 8;
const BARK: Record<string, THREE.Vector3> = { ivy_ground: new THREE.Vector3(.030, .035, .020), bark_plane: new THREE.Vector3(.235, .215, .165), bark_rough: new THREE.Vector3(.105, .085, .068) };

/** [x, y, z, height, random, kind, look]: kind 0 or none = park tree, 1 = street tree of the ring; bushes: 2 small leaves, 3 big, 4 tall grass, 5 middle leaves, 6 hydrangea, 7 barberry, 8 grass with seed heads, 9 big and upright, 10 ground cover. look = colour * 10 + how closed in it stands (0..9), then how much broader than its sort it is (1 if left out) */
type Spot = number[];
/** levels: node, its file, and the pool that draws it. Far levels share a pool: a single draw call holds all sorts, and each plant shows only the model of its own sort. dist: where the next level takes over */
interface Sort { file: string; kind: number; dist: number[]; levels: { node: string; wood?: string; file: string; pool: string; /** at most so many triangles of leaves */ thin?: number }[] }
const tree = (file: string, n: string, mid: string, far: string): Sort => ({ file, kind: 0, dist: [90, 170, 300], levels: [{ node: n + '_L1', wood: n + '_L2', file, pool: n }, { node: mid + '_L2', file, pool: mid + '_mid' }, { node: far, file: 'far', pool: 'far' }, { node: far + '_L1', file: 'far', pool: 'farthest' }] });
/** `n` may name a second choice after a bar: it stands in while TREES' file does not have the first. Far away one model does for several sorts (a draw call carries every model of its pool for every plant), and `thin` leaves out leaf cards */
const lv = (a: string, l: string) => a.split('|').map((b) => b + l).join('|');
const bush = (n: string, kind: number, near: string): Sort => ({ file: 'plants', kind, dist: [36, 78], levels: [{ node: lv(n, '_L1'), file: 'plants', pool: near }, { node: 'leafy_1_L2', file: 'plants', pool: 'low far' }, { node: 'leafy_1_L2', file: 'plants', pool: 'low farthest', thin: 56 }] });
const big = (n: string, kind: number, near: string): Sort => ({ file: 'plants', kind, dist: [44], levels: [{ node: lv(n, '_L1'), file: 'plants', pool: near }, { node: lv(n, '_L2'), file: 'plants', pool: 'big far', thin: 130 }] });
const reed = (n: string, kind: number): Sort => ({ file: 'plants', kind, dist: [42], levels: [{ node: lv(n, '_L1'), file: 'plants', pool: 'grass' }, { node: lv(n, '_L2'), file: 'plants', pool: 'grass far' }] });
const SORTS: Sort[] = [
  tree('plane', 'plane_1', 'plane_1', 'far_plane'), tree('locust', 'locust_1', 'locust_1', 'far_locust'), tree('plane', 'plane_3', 'plane_1', 'far_plane'), tree('locust', 'locust_3', 'locust_1', 'far_locust'), tree('linden', 'linden_1', 'linden_1', 'far_linden'), tree('pinoak', 'pinoak_2', 'pinoak_2', 'far_pinoak'),
  bush('shrub_1', 2, 'shrub a'), bush('shrub_2', 2, 'shrub b'), bush('leafy_1', 5, 'leafy a'), bush('leafy_2', 5, 'leafy b'), bush('hydrangea_1', 6, 'hydrangea'), bush('barberry_1|shrub_2', 7, 'barberry'), bush('leafy_1', 10, 'leafy a'),
  big('bigshrub_1', 3, 'big a'), big('bigshrub_3|bigshrub_1', 9, 'big b'), reed('tallgrass_1', 4), reed('tallgrass_2|tallgrass_1', 8),
  ...['far_plane', 'far_locust', 'far_pinoak', 'far_linden'].map((n): Sort => ({ file: 'far', kind: 1, dist: [], levels: [{ node: n + '_L1', file: 'far', pool: 'ring ' + n }] })),
];
/** leaf cards must lie on the atlas (0..1 with a little slack); raw packed integers would show one texel per card */
const leafUv = (g: THREE.BufferGeometry) => { const u = g.attributes.uv; if (!u) return false; for (let i = 0; i < u.count; i += 7) if (Math.abs(u.getX(i)) > 3 || Math.abs(u.getY(i)) > 3) return false; return true; };
/** colours of the bushes, times the leaf in the atlas (agreed with TREES): middle, dark evergreen, yellow green, red, straw, grey green */
const LOOK = [[.80, .87, .60], [.56, .66, .46], [1.0, 1.0, .52], [1.65, .36, .60], [1.12, .97, .63], [.80, .90, .95]];
/** width of a bush for each metre of height, compared with its model, for the flat ground cover */
const FLAT = 3.4;
/** outer edge of the Promenade (public/world/greybox/colliders.json: x -175 to 210, z -0.25, top 0.15), taken a little too small */
const DECK = { x0: -172, x1: 207, y: -.1, z: -.2 };
interface Part { geo: THREE.BufferGeometry; leaf: boolean; bark: string }
/** The same plant with fewer leaf cards: whole cards go, evenly spread, and the others grow, so that it keeps its density */
const thin = (g: THREE.BufferGeometry, most: number) => {
  const I = g.index!.array, n = I.length / 3; if (n <= most) return g; const P = g.attributes.position, up = Int32Array.from({ length: P.count }, (_, i) => i), top = (a: number) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  for (let i = 0; i < I.length; i += 3) { up[top(I[i + 1])] = top(I[i]); up[top(I[i + 2])] = top(I[i]); }
  const cards = new Map<number, number[]>(); for (let i = 0; i < I.length; i += 3) { const r = top(I[i]), c = cards.get(r); if (c) c.push(i); else cards.set(r, [i]); } if (cards.size < 6) return g;
  const all = [...cards.values()], step = n / most, ix: number[] = [], pos = new Float32Array(P.array as Float32Array), grow = Math.min(1.75, Math.sqrt(step));
  for (let k = 0; Math.floor(k) < all.length; k += step) { const c = all[Math.floor(k)], own = new Set<number>(), m = [0, 0, 0]; for (const i of c) for (let j = 0; j < 3; j++) { ix.push(I[i + j]); own.add(I[i + j]); } for (const v of own) for (let j = 0; j < 3; j++) m[j] += P.getComponent(v, j) / own.size; for (const v of own) for (let j = 0; j < 3; j++) pos[v * 3 + j] = m[j] + (P.getComponent(v, j) - m[j]) * grow; }
  const o = new THREE.BufferGeometry(); for (const a in g.attributes) o.setAttribute(a, g.attributes[a]); o.setAttribute('position', new THREE.BufferAttribute(pos, 3)); o.setIndex(ix); o.computeBoundingBox(); return o;
};

/** Leaves and wood of one or more models in one geometry. aKind: x = 1 leaf 0 wood, y = which model of the pool */
class Pool {
  readonly slots: Slots = { crown: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 1, 1, 1)), sort: new Float32Array(SLOTS), bark: Array.from({ length: SLOTS }, () => new THREE.Vector3()) };
  mesh!: THREE.InstancedMesh; n = 0; cap = 0; private used = 0; private models = new Map<string, { id: number; parts: Part[] }>();
  constructor(readonly name: string) {}
  /** a sort joins: gives back its slot */
  join(node: string, parts: Part[], crown: THREE.Vector4, plants: number) {
    if (this.used >= SLOTS) throw new Error(`too many sorts in the pool ${this.name}`);
    let m = this.models.get(node); if (!m) this.models.set(node, (m = { id: this.models.size, parts }));
    const s = this.used++; this.slots.crown[s].copy(crown); this.slots.sort[s] = m.id; this.slots.bark[s].copy(BARK[(parts.find((p) => p.bark === 'ivy_ground') ?? parts.find((p) => !p.leaf))?.bark ?? ''] ?? BARK.bark_rough); this.cap += plants; return s;
  }
  build(mk: PlantMat) {
    const all = [...this.models.values()].flatMap((m) => m.parts.map((p) => ({ ...p, id: m.id }))), nv = all.reduce((a, p) => a + p.geo.attributes.position.count, 0), ni = all.reduce((a, p) => a + p.geo.index!.count, 0);
    const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 4), uv = new Float32Array(nv * 2), kind = new Uint8Array(nv * 4), ix = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni); let v = 0, i = 0;
    for (const p of all) { const g = p.geo, c = g.attributes.position.count, I = g.index!.array; pos.set(g.attributes.position.array, v * 3); nor.set(g.attributes.normal.array as Int8Array, v * 4); uv.set(g.attributes.uv.array, v * 2); for (let k = 0; k < c; k++) { kind[(v + k) * 4] = p.leaf ? 1 : 0; kind[(v + k) * 4 + 1] = p.id; } for (let k = 0; k < I.length; k++) ix[i++] = I[k] + v; v += c; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aKind', new THREE.BufferAttribute(kind, 4)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4));
    const o = (this.mesh = new THREE.InstancedMesh(g, mk(this.slots), this.cap)); o.name = this.name; o.count = 0; o.frustumCulled = false; o.matrixAutoUpdate = false; o.userData.noShadow = o.userData.gxOwn = true; o.renderOrder = 30; return o;
  }
  put(m: Float32Array, t: Float32Array, i: number, slot: number) { const k = this.n++, a = this.mesh.instanceMatrix.array as Float32Array, b = this.mesh.geometry.attributes.aTint.array as Float32Array; for (let j = 0; j < 16; j++) a[k * 16 + j] = m[i * 16 + j]; for (let j = 0; j < 3; j++) b[k * 4 + j] = t[i * 4 + j]; b[k * 4 + 3] = slot + t[i * 4 + 3]; }
  done() { const o = this.mesh, t = o.geometry.attributes.aTint as THREE.BufferAttribute; o.count = this.n; o.visible = this.n > 0; if (!this.n) return; for (const [a, k] of [[o.instanceMatrix, 16], [t, 4]] as [THREE.BufferAttribute, number][]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * k); a.needsUpdate = true; } }
}
interface Kind { dist: number[]; to: { pool: Pool; slot: number }[] }
/** many plants: place, matrix, colour, sort, height; the order from near to far; old = to be sorted again for the present picture */
interface Bed { n: number; P: Float32Array; M: Float32Array; T: Float32Array; S: Uint8Array; H: Float32Array; order: Uint16Array; far: Float32Array; pools: Pool[]; from: number[]; old: boolean }
/** The leaf atlas of the shared material, or null while it is still loading or missing: without its cut-out every leaf card is a solid square. */
const atlasOf = (m: THREE.Material): THREE.Texture | null => { const t = m.userData.gx?.uniforms?.mMap?.value as THREE.Texture | undefined; return ((t?.image as { width?: number } | undefined)?.width ?? 0) > 1 ? t! : null; };
export class Grove {
  private leaf?: THREE.Material; private map: Record<string, THREE.IUniform> = {}; private late = 0; private warn?: () => void;
  readonly root = new THREE.Group(); readonly park = new THREE.Group(); readonly ring = new THREE.Group(); private at = new THREE.Vector3(1e9, 0, 0); private box = new THREE.Box3(new THREE.Vector3(-700, -18, -310), new THREE.Vector3(700, 3, -15)); private fr = new THREE.Frustum(); private pm = new THREE.Matrix4();
  private park0?: Bed; private ring0?: Bed; private kinds: Kind[] = []; private turn = new THREE.Quaternion(); private wide = 1; private eye = new THREE.Quaternion(); private back = new THREE.Quaternion(); private fov = 0; private v = new THREE.Vector3();
  /** plants outside the picture are not drawn (false only for measuring) */
  cull = true;
  /** false while the whole park is behind houses (set by the layer) */
  seen = true;
  constructor() { this.root.name = 'far trees'; this.root.add(this.park, this.ring); this.root.visible = false; }
  /** `leafMaps` (colour, normals, shade: named as in RENDER's leaf material) are filled as soon as the atlas is there */
  async load(ctx: GameContext, list: Spot[], mk: PlantMat, leafMaps: Record<string, THREE.IUniform>) {
    const assets = ctx.services.assets as Assets, files = new Map<string, THREE.Object3D>(); await Promise.all([...new Set(SORTS.flatMap((s) => s.levels.map((l) => l.file)))].map(async (f) => { const g = await assets.sharedGlb(`world/trees/${f}.glb`, undefined, true); g.scene.updateMatrixWorld(true); files.set(f, g.scene); }));
    this.map = leafMaps; const cache = new Map<string, Part[]>(), pools = new Map<string, Pool>();
    const named = (file: string, node: string) => { const n = node.split('|').find((a) => files.get(file)!.getObjectByName(a)); if (!n) throw new Error(`${node} is missing in ${file}.glb`); return n; };
    const parts = (file: string, node: string) => {
      node = named(file, node); let p = cache.get(node); if (p) return p; const n = files.get(file)!.getObjectByName(node)!;
      const inv = n.matrixWorld.clone().invert(); p = []; n.traverse((o: any) => { if (!o.isMesh) return; const bark = o.material.name.replace(/^M_/, ''); p!.push({ geo: bakeGeometry(o.geometry, inv.clone().multiply(o.matrixWorld), false), leaf: bark === 'leaves', bark }); });
      if (p.some((q) => q.leaf && !leafUv(q.geo))) throw new Error(`${node}: leaf coordinates do not fit the atlas`);
      // a straight far trunk must end inside its crown
      if (file === 'far') { const b = new THREE.Box3(); for (const q of p) if (q.leaf) b.union(q.geo.boundingBox!); const top = b.min.y + (b.max.y - b.min.y) * .5; for (const q of p) if (!q.leaf) { const a = q.geo.attributes.position; for (let i = 0; i < a.count; i++) if (a.getY(i) > top) a.setY(i, top); } }
      cache.set(node, p); return p;
    };
    const mine: { at: Spot[]; tall: number; k: Kind; ring: boolean }[] = [];
    for (const s of SORTS) {
      const same = SORTS.filter((q) => q.kind === s.kind), i = same.indexOf(s), at = list.filter((t) => (t[5] ?? 0) === s.kind && Math.floor(t[4] * 397) % same.length === i); if (!at.length) continue;
      const first = parts(s.levels[0].file, s.levels[0].node), box = new THREE.Box3(); let tall = 0; for (const p of first) { tall = Math.max(tall, p.geo.boundingBox!.max.y); if (p.leaf) box.union(p.geo.boundingBox!); }
      // one crown for all levels, so that a plant keeps its light when it changes level
      const crown = new THREE.Vector4((box.max.y + box.min.y) / 2, Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * .47, (box.max.y - box.min.y) * .49, s.kind === 4 || s.kind === 8 ? 1.8 : 1);
      // the nearest trees stand 25 m away: full leaves on the simpler wood of the next level. Ring trees are too far for wood
      const k: Kind = { dist: s.dist, to: s.levels.map((l) => { let p = parts(l.file, l.node); if (l.wood) p = [...p.filter((q) => q.leaf), ...parts(l.file, l.wood).filter((q) => !q.leaf)]; if (s.kind === 1) p = p.filter((q) => q.leaf); if (l.thin) p = p.filter((q) => q.leaf).map((q) => ({ ...q, geo: thin(q.geo, l.thin!) })); let pool = pools.get(l.pool); if (!pool) pools.set(l.pool, (pool = new Pool(l.pool))); return { pool, slot: pool.join(named(l.file, l.node), p, crown, at.length) }; }) };
      mine.push({ at, tall, k, ring: s.kind === 1 });
    }
    for (const p of pools.values()) (p.name.startsWith('ring') ? this.ring : this.park).add(p.build(mk));
    const Mx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const lay = (list: { t: Spot; tall: number }[], M: Float32Array, T: Float32Array) => list.forEach(({ t, tall }, i) => {
      const k = t[3] / tall, a = (t[4] * 7919) % 1, b = (t[4] * 104729) % 1, c = .80 + .36 * b, low = (t[5] ?? 0) > 1;
      if (low) { // bushes lean and spread each in its own way: no two outlines alike
        const look = Math.floor((t[6] ?? 0) / 10), n = look === 4 ? LOOK[4].map((v, j) => v + (LOOK[0][j] - v) * .75 * b * b) : LOOK[look] ?? LOOK[0], f = (t[5] === 10 ? FLAT : 1) * (t[7] ?? 1); q.setFromEuler(e.set((a - .5) * .34, a * 6.283, (b - .5) * .34)); Mx.compose(p.set(t[0], t[1], t[2]), q, s.set(k * f * (.74 + .60 * b), k, k * f * (.74 + .60 * a))).toArray(M, i * 16);
        T.set([c * n[0] * (1.06 - .12 * a), c * n[1], c * n[2] * (.9 + .2 * a), ((t[6] ?? 0) % 10) * .1], i * 4); return;
      }
      const gold = .34 * a ** 5; q.setFromEuler(e.set((a - .5) * .10, a * 6.283, (b - .5) * .10)); Mx.compose(p.set(t[0], t[1], t[2]), q, s.set(k * (.86 + .30 * b), k, k * (.86 + .30 * a))).toArray(M, i * 16); T.set([c * (1 + gold), c, c * (.98 - gold * .6), 0], i * 4);
    });
    const bed = (ring: boolean): Bed => {
      const all = mine.filter((r) => r.ring === ring).flatMap((r) => { this.kinds.push(r.k); const id = this.kinds.length - 1; return r.at.map((t) => ({ t, tall: r.tall, id })); }), n = all.length, M = new Float32Array(n * 16), T = new Float32Array(n * 4); lay(all, M, T);
      return { n, M, T, S: Uint8Array.from(all, (a) => a.id), P: Float32Array.from(all.flatMap((a) => a.t.slice(0, 3))), H: Float32Array.from(all, (a) => a.t[3] * (a.t[5] === 10 ? 3.4 : (a.t[5] ?? 0) > 1 ? 1.25 * Math.max(1, a.t[7] ?? 1) : 1)), order: Uint16Array.from({ length: n }, (_, i) => i), far: new Float32Array(n), pools: [...pools.values()].filter((a) => a.name.startsWith('ring') === ring), from: [1e9, 1e9], old: true };
    };
    this.park0 = bed(false); this.ring0 = bed(true);
    this.leaf = ctx.render.material('leaves'); this.warn = () => ctx.warn('skyline trees', 'the leaf atlas never arrived, park trees stay hidden');
    this.root.updateMatrixWorld(true); this.aim(ctx.camera); this.sort(this.park0, true); this.sort(this.ring0, false);
  }
  /** remembers from where and which way the plants are looked at */
  private aim(cam: THREE.PerspectiveCamera) { this.at.setFromMatrixPosition(cam.matrixWorld); cam.getWorldQuaternion(this.eye); this.back.copy(this.eye).invert(); this.fov = cam.fov; this.wide = cam.aspect; this.park0!.old = this.ring0!.old = true; }
  /** hands every plant in the picture to the level that suits its distance, near ones first: what stands behind them is then hidden before its leaves cost anything */
  private sort(b: Bed, near: boolean) {
    const { P, M, T, S, H, far: D } = b, { x, y, z } = this.at, v = this.v; b.old = false;
    if (near) for (let i = 0; i < b.n; i++) D[i] = Math.hypot(P[i * 3] - x, P[i * 3 + 1] - y, P[i * 3 + 2] - z);
    if (near && Math.hypot(x - b.from[0], z - b.from[1]) > 14) { b.from = [x, z]; b.order.sort((p, q) => D[p] - D[q]); }
    // the picture with 8 degrees to spare on every side, as two pairs of planes in the camera's own space
    const av = this.fov * Math.PI / 360, ah = Math.atan(Math.tan(av) * this.wide) + .14, ch = Math.cos(ah), sh = Math.sin(ah), cv = Math.cos(av + .14), sv = Math.sin(av + .14);
    for (const p of b.pools) p.n = 0;
    // what the deck of the Promenade hides from an eye above it. The eye may come .7 m nearer or higher before the next sorting (see update)
    const ey = y + .7, ez = z - .7, deck = near && this.cull && y > .3 && ez > DECK.z + .5;
    for (const i of b.order) {
      if (deck) { const h = H[i], pz = P[i * 3 + 2] - h * .85, k = (pz - ez) / (DECK.z - ez); if (k > 1 && P[i * 3 + 1] + h * 1.1 < ey + (DECK.y - ey) * k) { const dx = P[i * 3] - x, cx = x + dx / k, r = h * .85 / k * (1 + 2 * Math.abs(dx / (pz - ez))) + 4; if (cx - r > DECK.x0 && cx + r < DECK.x1) continue; } }
      if (this.cull) { const h = H[i], r = h * .85; v.set(P[i * 3] - x, P[i * 3 + 1] + h * .5 - y, P[i * 3 + 2] - z).applyQuaternion(this.back); if (Math.abs(v.x) * ch + v.z * sh > r || Math.abs(v.y) * cv + v.z * sv > r) continue; }
      const k = this.kinds[S[i]]; let l = 0; while (l < k.dist.length && D[i] > k.dist[l]) l++; const { pool, slot } = k.to[l]; pool.put(M, T, i, slot);
    }
    for (const p of b.pools) p.done();
  }
  update(cam: THREE.PerspectiveCamera) {
    // rather no trees than solid squares: nothing is drawn before the atlas with the leaf shapes is there
    if (!this.root.visible) { if (!this.leaf) return; const t = atlasOf(this.leaf); if (t) this.root.visible = true; else { if (++this.late === 1800) this.warn?.(); return; } }
    const u = this.leaf!.userData.gx.uniforms as Record<string, THREE.IUniform>; for (const k in this.map) if (u[k]?.value) this.map[k].value = u[k].value;   // the three maps arrive one by one
    cam.updateMatrixWorld(); this.seen = this.fr.setFromProjectionMatrix(this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)).intersectsBox(this.box);
    if (this.v.setFromMatrixPosition(cam.matrixWorld).distanceTo(this.at) > (this.at.z < 40 && this.at.y > .3 ? .65 : 3) || cam.getWorldQuaternion(this.turn).angleTo(this.eye) > .09 || Math.abs(cam.fov - this.fov) > 4 || cam.aspect !== this.wide) this.aim(cam);
    if (this.seen && this.park0!.old) this.sort(this.park0!, true); if (this.ring.visible && this.ring0!.old) this.sort(this.ring0!, false);
  }
}
