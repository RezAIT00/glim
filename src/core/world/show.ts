// Puts a built layer on the screen: materials, programs, buffers, then everything at once. Owner: engine.
import * as THREE from 'three';
import type { GameContext } from '../types';
import type { Slicer } from '../slicer';
import { samePictures } from '../assets';
import { Batch, copiesTexture, packedGeometry } from './batch';
import type { PackedLayer, PackedNode, Resolve } from './builder';
import type { Instancer, LayerDraw } from './instancer';
import { warmGeometry } from './warm';

/** Flat pictures lying on something (X_..._decal): pulled a hair towards the camera, drawn before glass, no shadow. */
const DECAL = /^X_.*decal/i;

/** Shared materials by their name, a layer's own ones from `own`. */
export function resolver(ctx: GameContext, own: Map<string, THREE.Material>): Resolve {
  const lit = new Map<string, THREE.Material>();
  return (key) => {
    if (key.startsWith('M_')) { const id = key.slice(2); return { mat: ctx.render.material(id), fadeMat: () => ctx.render.material(id, { fade: true }) }; }
    const src = own.get(key)!; let m = lit.get(key);
    if (!m) { if (DECAL.test(src.name)) { src.polygonOffset = true; src.polygonOffsetFactor = -2; src.polygonOffsetUnits = -12; src.depthWrite = false; } lit.set(key, (m = ctx.render.applyLighting(src))); }
    return { mat: m, fadeMat: () => (ctx.render.applyLighting as (m: THREE.Material, o?: object) => THREE.Material)(src, { fade: true }) };
  };
}

/** The full version of a layer keeps the materials of its first version, so nothing has to be compiled and what the layer's
 *  code did to them stays. Only their pictures change: `pictures` are pairs of the one in use and the sharp one. */
export function successor(first: { own: Map<string, THREE.Material>; resolve: Resolve }, own: Map<string, THREE.Material>, fresh: Resolve): { resolve: Resolve; pictures: Map<THREE.Texture, THREE.Texture> } {
  const names = new Map([...first.own].map(([k, m]) => [m.name, k]));
  return { pictures: samePictures(first.own.values(), own.values()), resolve: (key) => { const m = own.get(key), k = m && names.get(m.name); return k === undefined ? fresh(key) : first.resolve(k); } };
}

/** A fresh copy of a node with the game's materials; copies share their geometry. */
export function makeNode(name: string, n: PackedNode, resolve: Resolve, made: Map<string, THREE.BufferGeometry[]>): THREE.Object3D {
  const g = new THREE.Group(); g.name = name; let geos = made.get(name); if (!geos) made.set(name, (geos = n.parts.map((p) => packedGeometry(p, true))));
  n.parts.forEach((p, i) => { const m = new THREE.Mesh(geos[i], resolve(p.mat).mat); m.castShadow = m.receiveShadow = true; g.add(m); });
  new THREE.Matrix4().fromArray(n.matrix).decompose(g.position, g.quaternion, g.scale); return g;
}

let lane: Promise<unknown> = Promise.resolve();
/** Programs that nobody waits for, such as those for crossfades: from half a second after play may begin, two at a time, so that no frame feels them. */
export function prepareLater(ctx: GameContext, slicer: Slicer, list: Batch[], compile: (list: Batch[]) => Promise<void>): Promise<void> {
  const job = lane.then(async () => {
    if (!started) { await ctx.services.ready; await new Promise((r) => setTimeout(r, 500)); started = true; }
    for (let i = 0; i < list.length; i += 2) { await slicer.next(); const first = compile([list[i]]); if (list[i + 1]) { await slicer.next(); await compile([list[i + 1]]); } await first; }
  });
  lane = job.catch(() => {}); return job;
}
let started = false;

export async function showLayer(ctx: GameContext, slicer: Slicer, inst: Instancer, name: string, p: PackedLayer, resolve: Resolve, extra: THREE.Object3D[], root: THREE.Group, casters: THREE.Group, playing: () => boolean): Promise<THREE.Group> {
  const group = new THREE.Group(), casterRoot = new THREE.Group(); group.name = name; casterRoot.name = name + ' casters';
  for (const g of [group, casterRoot]) { g.matrixAutoUpdate = false; g.matrixWorldAutoUpdate = false; } for (const o of extra) group.add(o);
  const copies = copiesTexture(p.blocks.length + p.pieces.reduce((a, s) => a + s.count, 0));
  const batches = p.batches.map((b) => { const q = new Batch(packedGeometry(b), resolve(b.mat).mat, copies); q.name = `${name}:${q.material.name || b.mat}`; if (DECAL.test(q.material.name)) { q.renderOrder = -5; q.casts = false; } else if (q.material.alphaTest > 0 && !q.material.transparent) q.renderOrder = 10; /* leaves cost most: walls and cars in front of them come first */ return q; });
  // The layer's own pictures, one a frame.
  const pics = new Set<THREE.Texture>(); for (const b of batches) if (!b.material.name.startsWith('M_')) for (const v of Object.values(b.material)) if ((v as THREE.Texture | null)?.isTexture) pics.add(v as THREE.Texture);
  for (const t of pics) { ctx.renderer.initTexture(t); await (playing() ? slicer.next() : slicer.tick()); }
  const compile = async (list: Batch[]) => {
    if (!list.length) return; const probe = new THREE.Group(); probe.add(...list);
    const f = ctx.services.precompile as ((o: THREE.Object3D) => Promise<void>) | undefined;
    try { await (f ? f(probe) : ctx.renderer.compileAsync(probe, ctx.camera, ctx.scene)); } catch (e) { ctx.warn(`layer ${name} compile`, e); }
    probe.clear();
  };
  // Preparing a program takes a millisecond or two: while playing, a few materials a frame.
  for (let i = 0; i < batches.length;) { const k = playing() ? 4 : batches.length; await compile(batches.slice(i, i + k)); i += k; if (playing()) await slicer.next(); }
  await warmGeometry(ctx.renderer, slicer, batches.map((b) => b.geometry), () => (playing() ? 2.5e6 : 60e6));
  const range = ([b, start, count]: [number, number, number]) => ({ batch: batches[b], start, count });
  const draw: LayerDraw = { name, batches, copies, canFade: false,
    pieces: p.pieces.map((s) => ({ ...s, name: `${name}:${s.name}`, center: new THREE.Vector3().fromArray(s.center), ranges: s.ranges.map((l) => l.map(range)) })),
    blocks: p.blocks.map((b) => ({ ...b, ranges: b.ranges.map((l) => l.map(range)), box: new THREE.Box3(new THREE.Vector3().fromArray(b.box), new THREE.Vector3().fromArray(b.box, 3)) })) };
  await inst.add(draw, casterRoot, ctx.renderer, slicer, () => { const first = root.children.find((g) => g.name === name); if (first) root.remove(first); if (batches.length) group.add(...batches); root.add(group); casters.add(casterRoot); });
  // Crossfades need a second program per material. They come when play may begin; until they are there LOD switches at once.
  const fades = p.batches.map((b, i) => (b.fades ? i : -1)).filter((i) => i >= 0);
  if (!fades.length) inst.addFades(draw, []); else void (async () => {
    await (ctx.services.ready as Promise<void> | undefined); await slicer.next();
    const list = fades.map((i) => { const b = batches[i], f = new Batch(b.geometry, resolve(p.batches[i].mat).fadeMat(), copies); f.name = b.name + ' fade'; f.renderOrder = b.renderOrder; b.fade = f; return f; });
    await prepareLater(ctx, slicer, list, compile); group.add(...list); inst.addFades(draw, list);
  })();
  return casterRoot;
}
