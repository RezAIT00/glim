// Loads and builds a layer away from the main thread, so the game keeps running smoothly meanwhile. Owner: engine.
import { fetchBytes } from '../fetchagain';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { InstanceSpec } from '../types';
import { unzip } from '../unzip';
import { LayerBuilder, type LayerBuild, type PackedLayer, type PackedNode } from './builder';
import { fetchInstances, prepareInstances } from './instances';
import { MaterialBox } from './materialbox';

export interface LayerJob { spec: LayerBuild; dir: string; /** What replaces nodes of this layer: [layer, pattern]. */ hides: [string, string][]; /** Nodes the layer's code wants to have. */ nodes: string[]; /** Let other downloads go first. */ later?: boolean }
export type LayerReply = { got: number; all: number; /** All files are here. */ in?: boolean } | { warn: string } | { error: string } | { done: PackedLayer; /** A small GLB with the layer's own materials, number n is X:n. */ materials: ArrayBuffer | null; nodes: Record<string, PackedNode>; /** Where copies stand (xf), for sounds and effects. */ instances: Record<string, InstanceSpec> };

const post = postMessage as (m: LayerReply, t?: Transferable[]) => void;
onmessage = async (e: MessageEvent<LayerJob>) => {
  const { spec, dir, hides, nodes: wanted, later } = e.data;
  try {
    const files = spec.models ?? [], sizes = files.map(() => [0, 0]); let last = 0;
    const get = async (f: string, i: number) => {
      const { r, b } = await fetchBytes(new URL(f, dir), { cache: 'no-cache', priority: later ? 'low' : 'auto' }, (n, total) => { sizes[i] = [n, total]; if (performance.now() - last > 60) { last = performance.now(); post({ got: sizes.reduce((a, s) => a + s[0], 0), all: sizes.reduce((a, s) => a + s[1], 0) }); } });
      if (!b || (r.headers.get('content-type') ?? '').includes('text/html')) { post({ warn: `${f} is missing` }); return null; } sizes[i] = [b.byteLength, b.byteLength]; return unzip(b, new URL(f, dir).href);
    };
    const [inst, ...bufs] = await Promise.all([spec.instances ? fetchInstances(new URL(spec.instances, dir).href) : null, ...files.map(get)]);
    const all = sizes.reduce((a, s) => a + s[1], 0); post({ got: all, all, in: true });
    if (spec.instances && !inst) post({ warn: `${spec.instances} is missing` }); if (inst) prepareInstances(inst);
    const box = new MaterialBox();
    const res = hides.map(([by, re]) => [by, new RegExp(re)] as const);
    const builder = new LayerBuilder({ warn: (warn) => post({ warn }), tick: async () => {}, hider: (n) => res.find(([, r]) => r.test(n))?.[0] ?? '' }, spec), loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    for (const [i, b] of bufs.entries()) if (b) await builder.addModel(await loader.parseAsync(box.take(b, new URL(files[i], dir).href), dir));
    const nodes: Record<string, PackedNode> = {}; for (const n of wanted) { const x = builder.node(n); if (x) nodes[n] = x; else post({ warn: `no node "${n}" for the layer code` }); }
    const done = await builder.build(inst ?? {}), materials = box.glb;
    const move = new Set<Transferable>(); for (const b of done.batches) { move.add(b.index.buffer as ArrayBuffer); for (const a of Object.values(b.verts)) move.add(a!.buffer as ArrayBuffer); }
    for (const p of done.pieces) for (const a of Object.values(p.sorted)) move.add(a.buffer as ArrayBuffer);
    const instances: Record<string, InstanceSpec> = {}; for (const [n, s] of Object.entries(inst ?? {})) { instances[n] = { xf: s.xf, lod: s.lod, lodDist: s.lodDist, shadow: s.shadow }; const b = (s.xf as unknown as Float32Array).buffer; if (b) move.add(b as ArrayBuffer); }
    if (materials) move.add(materials); post({ done, materials, nodes, instances }, [...move]);
  } catch (err) { post({ error: (err as Error).message }); }
};
