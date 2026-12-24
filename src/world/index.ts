// World loader: public/world/layers.json -> GLB models, instances, colliders and layer code. Owner: engine.
// Format: CONTRACT.md section 4, examples: docs/PIPELINE.md. A missing or broken layer is reported and skipped.
import { another, importAgain } from '../core/fetchagain';
import * as THREE from 'three';
import type { ColliderData, CreateLayerModule, GameContext, GameModule, InstanceSpec, LayerSpec, LoadedLayer } from '../core/types';
import { RL } from '../core/types';
import { swapPicture, type Assets } from '../core/assets';
import type { Slicer } from '../core/slicer';
import { buildGreybox } from '../core/world/greybox';
import { Instancer, type SunSource } from '../core/world/instancer';
import { Batch, copiesTexture, enableBatches, packedGeometry } from '../core/world/batch';
import { LayerBuilder, type LayerBuild, type PackedLayer, type PackedNode, type Resolve } from '../core/world/builder';
import { makeNode, prepareLater, resolver, showLayer, successor } from '../core/world/show';
import type { LayerJob, LayerReply } from '../core/world/layer.worker';
import { loadInstances } from '../core/world/instances';

interface LayerEntry { name: string; /** Nobody can play without it. */ required?: boolean; /** Worth waiting for, but not longer than `patience` seconds after the page opened. */ soon?: boolean; /** Leave out unless asked for with ?layers= */ off?: boolean; mb?: number; here?: () => void }

/** `nodes` in a layer module: which nodes it takes with layer.node() (none: []). Then the layer is built in the worker. */
const code = import.meta.glob<{ default: CreateLayerModule; nodes?: string[] | false }>(['./*.ts', '!./index.ts']);

export default function create(ctx: GameContext): GameModule {
  const assets = ctx.services.assets as Assets, slicer = ctx.services.slicer as Slicer;
  const root = new THREE.Group(); root.name = 'world'; root.matrixAutoUpdate = false; root.matrixWorldAutoUpdate = false;
  const casters = new THREE.Group(); casters.name = 'static casters'; casters.matrixAutoUpdate = false; casters.matrixWorldAutoUpdate = false;
  // Nothing in here moves, and the shadow pass collects the casters by itself: keep three.js from walking them every frame.
  casters.visible = false; casters.userData.noWarm = true; casters.updateMatrixWorld = root.updateMatrixWorld = () => {};
  const live = new THREE.Group(); live.name = 'layer code';
  ctx.scene.add(root, casters, live);
  const inst = new Instancer(ctx.camera), drawn = enableBatches(ctx.renderer, ctx.params.get('multidraw') === '0');
  const mods: GameModule[] = [], off = new Set<GameModule>(), layers: Record<string, LoadedLayer> = {};
  const applyQuality = () => { inst.lodScale = { low: 0.4, high: 1, ultra: 1.6 }[ctx.store.settings.quality] ?? 1; inst.invalidate(); };
  // The sun maps draw the city from the same batches, when the shadow pass knows how to ask for them.
  const sun = ctx.services.renderKit?.shadows as { city?: SunSource | null; addCity(layer: string): void; dirty: boolean; depthFor: Parameters<SunSource>[1] } | undefined, batched = !!sun && 'city' in sun && ctx.params.get('suncasters') !== '0';
  if (batched) { inst.meshCasters = false; sun!.city = inst.sun.draw; }
  inst.occlusion.enabled = ctx.params.get('occlusion') !== '0';
  applyQuality(); ctx.bus.on('settings', applyQuality);

  let readyDone!: () => void, loadedDone!: () => void, sharpDone!: () => void;
  ctx.services.worldReady = new Promise<void>((r) => (readyDone = r));
  ctx.services.worldLoaded = new Promise<void>((r) => (loadedDone = r));
  /** The city stands complete at worldLoaded; here its finest details and sharp pictures are in as well. */
  ctx.services.worldSharp = new Promise<void>((r) => (sharpDone = r));
  ctx.services.layers = layers;
  ctx.services.worldView = {
    /** Called by the main loop after all updates, just before drawing. */
    cull: (cam: THREE.PerspectiveCamera, dt: number) => inst.cull(cam, dt),
    /** For other cameras (environment cubes): all(true), draw, all(false). */
    all: (on: boolean, at?: THREE.Vector3) => inst.all(on, ctx.camera, at),
    stats: inst.stats, instancer: inst, /** `parts`: pieces drawn inside batches so far. */ drawn, /** What each layer turned into, for tools. */ report: {} as Record<string, string>,
  };

  // Progress in megabytes. Sizes in layers.json are estimates until a file starts arriving.
  const size = new Map<string, { got: number; all: number }>(); let playable = false, best = 0, near = 0, built = 0; const needed = new Set<string>();
  const report = () => {
    let got = 0, all = 0; for (const s of size.values()) { got += s.got; all += s.all; }
    const f = Math.max(best, all ? got / all : 0); best = f;
    // For the loading screen: arriving counts for most of it, building for the rest.
    let g = 0, a = 0; for (const n of needed) { const s = size.get(n); if (s) { g += s.got; a += s.all; } }
    const part = needed.size ? (0.75 * (a ? g / a : 0) + 0.25 * (built / needed.size)) : 0; near = playable ? 1 : Math.max(near, Math.min(0.99, part));
    ctx.bus.emit('loadProgress', { loaded: f * all, total: all, playable, ready: near });
  };

  // Finished art replaces grey stand-ins of other layers (layer.json "hides"). All layer.json files are read first, so
  // stand-ins can be kept apart from the start and taken out when the art is really there.
  const specs = new Map<string, Promise<LayerSpec | null>>(), hides: { by: string; layer: string; re: RegExp }[] = [], arrived = new Set<string>();
  const spec = (name: string) => { let p = specs.get(name); if (!p) specs.set(name, (p = assets.json<LayerSpec>(`world/${name}/layer.json`))); return p; };
  const readSpecs = async (names: string[]) => { names.forEach(spec); for (const n of names) {
    const s = await spec(n).catch(() => null);
    for (const h of s?.hides ?? []) { const i = h.indexOf('/'); if (i < 1) { ctx.warn(`layer ${n}`, `hides "${h}" must be "<layer>/<node>"`); continue; }
      hides.push({ by: n, layer: h.slice(0, i), re: new RegExp('^' + h.slice(i + 1).split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$') }); }
  } };
  const hiderOf = (layer: string) => { const mine = hides.filter((h) => h.layer === layer); return (node: string) => { const h = mine.find((x) => x.re.test(node)); return h && !failed.has(h.by) ? (arrived.has(h.by) ? 'gone' : h.by) : ''; }; };
  const replaceStandIns = (by: string) => { arrived.add(by); inst.replace(by); };
  const failed = new Set<string>(), keepStandIns = (by: string) => { failed.add(by); const c = inst.keep(by); if (batched) sun!.dirty = true; else if (c.length) ctx.render.refreshStaticShadow(c); };

  /** Collision of every layer goes in before play starts, also for layers whose pictures arrive later: building it takes too long for one frame. */
  const solids = new Map<string, Promise<ColliderData | null>>();
  const solid = (name: string) => { let p = solids.get(name); if (!p) { solids.set(name, (p = loadSolid(name))); p.catch(() => {}); } return p; };
  async function loadSolid(name: string): Promise<ColliderData | null> {
    // A bare colliders.json without layer.json is enough for a grey-box layer.
    const dir = `world/${name}/`, s = await spec(name), file = s ? s.colliders : 'colliders.json'; if (!file) return null;
    const col = await assets.json<ColliderData>(dir + file);
    if (!col) { if (s) ctx.warn(`layer ${name}`, `${file} is missing`); return null; }
    col.base = assets.url(dir); await ctx.world.add(col, name); if (col.prisms) inst.occlusion.add(col.prisms);
    return col;
  }

  /** A finished build has two versions of the heavy layers. The small one opens the game, the full one takes its place while the title is up (?lite=0: only the full ones). */
  const two = batched && ctx.params.get('lite') !== '0' && ctx.params.get('worker') !== '0' && typeof Worker !== 'undefined', firsts = new Map<string, { own: Map<string, THREE.Material>; resolve: Resolve }>();

  /** Fetching, decoding and merging in a worker. null = this layer needs the main thread (own code that takes nodes, or no workers here). */
  function inWorker(spec: LayerBuild, name: string, nodes: string[] | null, later: boolean, progress: (got: number, all: number) => void, here: () => void): Promise<{ packed: PackedLayer; own: Map<string, THREE.Material>; nodes: Record<string, PackedNode>; instances: Record<string, InstanceSpec> } | null> {
    const placed = spec.instances || !spec.place || spec.place.length; // a library layer is only there for layer.node()
    if (!nodes || !spec.models?.length || !placed || ctx.params.get('worker') === '0' || typeof Worker === 'undefined') return Promise.resolve(null);
    const tries = { n: 0, offline: 0 }, begin = (done: (r: Awaited<ReturnType<typeof inWorker>>) => void) => {
      let w: Worker, began = false; try { w = new Worker(new URL('../core/world/layer.worker.ts', import.meta.url), { type: 'module' }); } catch { done(null); return; }
      w.onerror = async (e) => {
        w.terminate(); if (!e.message && !began && tries.n < 4 && await another(tries)) return begin(done); // its program got lost on the way
        ctx.warn(`layer ${name}`, `worker: ${e.message || 'did not start'}, loading without it`); done(null);
      };
      w.onmessage = (e: MessageEvent<LayerReply>) => {
        const m = e.data; began = true;
        if ('got' in m) { progress(m.got, m.all); if (m.in) here(); return; } if ('warn' in m) return ctx.warn(`layer ${name}`, m.warn);
        w.terminate();
        if ('error' in m) { ctx.warn(`layer ${name}`, `worker: ${m.error}, loading without it`); return done(null); }
        // The layer's own materials come as a small GLB with their pictures; the normal loader makes them.
        void (async () => {
          const own = new Map<string, THREE.Material>();
          if (m.materials) { const g = await assets.gltf.parseAsync(m.materials, job.dir); (await g.parser.getDependencies('material') as THREE.Material[]).forEach((x, i) => own.set(`X:${i}`, x)); }
          done({ packed: m.done, own, nodes: m.nodes, instances: m.instances });
        })().catch((err) => { ctx.warn(`layer ${name} materials`, err); done(null); });
      };
      const job: LayerJob = { spec, dir: assets.url(`world/${name}/`), hides: hides.filter((h) => h.layer === name).map((h) => [h.by, h.re.source]), nodes, later }; w.postMessage(job);
    };
    return new Promise(begin);
  }

  /** `here` is called when the files have arrived, before they are decoded. */
  async function loadLayer(e: LayerEntry, here = () => {}) {
    const t0 = performance.now(), dir = `world/${e.name}/`;
    const slot = { got: 0, all: e.mb ?? 1 }; size.set(e.name, slot);
    try {
      const spec = (await specs.get(e.name)!) ?? { name: e.name, colliders: (await solid(e.name)) ? 'colliders.json' : '' };
      if (spec.colliders === '') throw new Error('no layer.json');
      const progress = (got: number, all: number) => { slot.got = got / 1e6; slot.all = Math.max(all / 1e6, lite?.mb ?? e.mb ?? 0, 0.01); report(); };
      const col = solid(e.name).catch((err) => { ctx.warn(`layer ${e.name} colliders`, err); return null; });
      const lite = two && !e.required ? spec.lite : undefined, load = spec.code ? code[`./${e.name}.ts`] : null, mod = load ? await importAgain(load).catch((err) => { ctx.warn(`layer ${e.name} code`, err); ctx.services.reopen?.(err, true); return null; }) : null;
      if (spec.code && !load) ctx.warn(`layer ${e.name}`, `src/world/${e.name}.ts is missing`);
      const ready = await inWorker(lite ? { ...spec, models: lite.models, cut: lite.cut } : spec, e.name, mod ? (mod.nodes === false ? [] : (mod.nodes ?? null)) : [], !e.required, progress, here); let builder: LayerBuilder | null = null, instances: Record<string, InstanceSpec> = ready?.instances ?? {}, packed = ready?.packed ?? null, resolve = resolver(ctx, ready?.own ?? new Map());
      if (lite && ready) firsts.set(e.name, { own: ready.own, resolve });
      if (!ready && spec.models?.length) {
        const sizes = spec.models.map(() => ({ got: 0, all: 0 }));
        const [list, gltfs] = await Promise.all([
          spec.instances ? loadInstances(assets.url(dir + spec.instances)) : null,
          Promise.all(spec.models.map((f, i) => assets.sharedGlb(dir + f, (got, all) => { sizes[i].got = got; sizes[i].all = all; progress(sizes.reduce((a, s) => a + s.got, 0), sizes.reduce((a, s) => a + s.all, 0)); }).catch((err) => { ctx.warn(`layer ${e.name}`, err); return null; }))),
        ]);
        if (spec.instances && !list) ctx.warn(`layer ${e.name}`, `${spec.instances} is missing`);
        if (gltfs.some(Boolean)) {
          instances = list ?? {}; builder = new LayerBuilder({ warn: (m) => ctx.warn(`layer ${e.name}`, m), tick: async () => { await slicer.tick(); }, hider: hiderOf(e.name) }, spec); resolve = resolver(ctx, builder.own);
          for (const g of gltfs) if (g) await builder.addModel(g);
          packed = await builder.build(instances);
        }
      }
      const solidData = await col, boxes: THREE.Object3D[] = [];
      if (!packed && solidData && !spec.models?.length) for (const m of buildGreybox(solidData, (x) => ctx.render.applyLighting(x))) { m.layers.enable(RL.staticCaster); m.castShadow = m.receiveShadow = true; m.updateMatrixWorld(true); boxes.push(m); }
      const casterRoot = await showLayer(ctx, slicer, inst, e.name, packed ?? { batches: [], pieces: [], blocks: [], names: [], summary: `${boxes.length} grey meshes` }, resolve, boxes, root, casters, () => playable);
      for (const by of arrived) replaceStandIns(by); for (const by of failed) keepStandIns(by);

      const made = new Map<string, THREE.BufferGeometry[]>(), kept: Record<string, PackedNode | null> = { ...ready?.nodes };
      const node = (n: string) => { if (builder) kept[n] ??= builder.node(n); else if (!kept[n]) ctx.warn(`layer ${e.name}`, `node("${n}"): add the name to "export const nodes = [...]" in src/world/${e.name}.ts`); const x = kept[n]; return x ? makeNode(n, x, resolve, made) : null; };
      const layer: LoadedLayer = { name: e.name, spec, base: assets.url(dir), root: new THREE.Group(), node, nodeNames: packed?.names ?? [], instances, colliders: solidData };
      layer.root.name = e.name; live.add(layer.root); layers[e.name] = layer;
      if (mod) try { const m = await mod.default(ctx, layer); m.name ||= e.name; await m.init?.(); m.resize?.(innerWidth, innerHeight); mods.push(m); } catch (err) { ctx.warn(`layer ${e.name} code`, err); }
      slot.got = slot.all; if (needed.has(e.name)) built++; report();
      if (batched) { try { await ctx.services.precompile?.(inst.sun.prepare(sun!.depthFor)); } catch (err) { ctx.warn(`layer ${e.name} shadow`, err); } sun!.addCity(e.name); }
      else if (!playable) ctx.render.refreshStaticShadow(casterRoot);
      else { // in portions, so no frame has to sort and draw a whole layer
        let part: THREE.Object3D[] = [], n = 0; const send = async () => { ctx.render.refreshStaticShadow(part); part = []; n = 0; await slicer.next(); };
        for (const c of [...casterRoot.children]) { part.push(c); n += (c as THREE.InstancedMesh).count ?? 1; if (n > 2500) await send(); } if (part.length) await send();
      }
      if (spec.models?.length && !packed?.batches.length) keepStandIns(e.name); else replaceStandIns(e.name);
      ctx.bus.emit('layerLoaded', { name: e.name });
      console.info(`layer ${e.name}: ${(ctx.services.worldView.report[e.name] = `${Math.round(performance.now() - t0)} ms${ready ? ' in a worker' : ''}, ${packed?.summary ?? ''}`)}`);
    } catch (err) { slot.got = slot.all; ctx.warn(`layer ${e.name}`, err); keepStandIns(e.name); }
    here(); return !!layers[e.name];
  }

  /** The full version of a layer that is already there in a small one: only its pictures and its geometry change, in one frame. */
  async function sharpen(e: LayerEntry) {
    const t0 = performance.now(), first = firsts.get(e.name)!, s = (await spec(e.name))!;
    try {
      const got = await inWorker({ ...s, soft: Object.keys(s.lite!.cut) }, e.name, [], true, () => {}, () => {}); if (!got) return;
      const { resolve, pictures } = successor(first, got.own, resolver(ctx, got.own));
      for (const [t, full] of pictures) { await slicer.next(); swapPicture(ctx.renderer, t, full); }
      await showLayer(ctx, slicer, inst, e.name, got.packed, resolve, [], root, casters, () => true); for (const by of arrived) inst.replace(by); for (const by of failed) inst.keep(by);
      console.info(`layer ${e.name} in full: ${(ctx.services.worldView.report[e.name] = `${Math.round(performance.now() - t0)} ms in a worker, ${got.packed.summary}`)}`);
    } catch (err) { ctx.warn(`layer ${e.name} in full`, err); }
  }
  /** Pictures: the low quality keeps the small ones for relief and shine, which saves a good part of the graphics memory. */
  const pictures = () => assets.ktx2.sharpen(ctx.renderer, slicer, (err) => ctx.warn('pictures', err), (url) => ctx.store.settings.quality === 'low' && /_(n|orm|x)\.ktx2$/.test(url));
  async function sharpenAll() {
    const list = entries.filter((e) => firsts.has(e.name)), lane = async () => { for (let e = list.shift(); e; e = list.shift()) await sharpen(e); };
    await Promise.all([pictures(), lane(), lane()]);
    if (inst.settle()) sun!.dirty = true;
    ctx.bus.on('settings', ({ key }) => { if (!key || key === 'quality') void pictures(); }); sharpDone();
  }

  let entries: LayerEntry[] = [];
  /** The programs of all layers, asked for while their files are still on the way: on a first visit the browser needs several seconds for them. */
  async function prepare(mats: Iterable<string>) {
    const group = new THREE.Group(), copies = copiesTexture(1), geo = [false, true].map((uv1) => packedGeometry({ verts: { position: new Float32Array(9), normal: new Int8Array(12), uv: new Float32Array(6), color: new Uint8Array(12), ...(uv1 && { uv1: new Float32Array(6) }) }, index: new Uint32Array(3) }, true)), sunny = new THREE.Scene(), fades: Batch[] = [];
    for (const key of mats) { const [id, uv1] = key.split('|'), g = geo[uv1 ? 1 : 0], m = ctx.render.material(id); group.add(new Batch(g, m, copies)); fades.push(new Batch(g, ctx.render.material(id, { fade: true }), copies)); const d = sun!.depthFor(m); if (d) sunny.add(new Batch(g, d, copies)); }
    try { await Promise.all([group, sunny].map((o) => ctx.services.precompile?.(o))); } catch (e) { ctx.warn('prepare', e); }
    // Those for crossfades come when play may begin: Chrome's store has room for about 85 programs, so some have to be made again at every start.
    void prepareLater(ctx, slicer, fades, async (list) => { const part = new THREE.Group(); part.add(...list); try { await ctx.services.precompile?.(part); } catch (e) { ctx.warn('prepare', e); } });
  }

  /** Without these nobody can play: the title does not come, the page says so and offers to load again (index.html). */
  const stop = (what: string[]): Promise<void> => { ctx.warn('world', 'cannot be played without ' + what.join(', ')); ctx.services.cannotPlay?.(); return new Promise(() => {}); };

  async function run() {
    const list = await assets.json<{ layers: LayerEntry[]; patience?: number }>('world/layers.json').catch((e) => { ctx.warn('layers.json', e); return null; });
    if (import.meta.env.PROD && !list) return stop(['layers.json']);
    entries = list?.layers ?? [];
    const want = ctx.params.get('layers');
    if (want !== null) {
      const names = want.split(',').map((s) => s.trim()).filter(Boolean);
      entries = names.map((n) => ({ ...(entries.find((l) => l.name === n) ?? { name: n }), required: true }));
    } else entries = entries.filter((l) => !l.off);
    for (const e of entries) { size.set(e.name, { got: 0, all: e.mb ?? 1 }); if (e.required || e.soon) needed.add(e.name); }
    slicer.budget = 30;
    for (const e of entries) spec(e.name);
    await readSpecs(entries.map((e) => e.name)); let small = false; const early = new Set<string>();
    if (two) for (const e of entries) { const l = e.required ? null : (await spec(e.name).catch(() => null))?.lite; if (l) { small = true; for (const m of l.models) { const f = m.split('/').pop()!; if ((await spec(e.name))!.models!.includes(f)) assets.small.set(`world/${e.name}/${f}`, `world/${m.slice(3)}`); } for (const m of l.mats) early.add(m); size.set(e.name, { got: 0, all: l.mb }); } }
    if (early.size) void prepare(early);
    const queue = (l: LayerEntry[], lanes: number) => { const one = async () => { for (let e = l.shift(); e; e = l.shift()) await loadLayer(e); }; return Promise.all(Array.from({ length: lanes }, one)); };
    const solids = Promise.all(entries.map((e) => solid(e.name).catch(() => null))), need = entries.filter((e) => e.required), here = Promise.all(need.map((e) => new Promise<void>((r) => (e.here = r)))), must = Promise.all(need.map((e) => loadLayer(e, e.here)));
    // The finished city is worth a few seconds of waiting. On a slow line the grey stand-ins open the game and the rest arrives while playing.
    // The rest of the city lets these files (and the robot) through first; from this PC that is a tenth of a second.
    const soon = here.then(() => assets.quiet()).then(() => queue(entries.filter((e) => e.soon && !e.required), small ? 8 : 4)), patience = Number(ctx.params.get('patience') ?? (small ? 90 : list?.patience ?? 12)) * 1000; // the small versions are always worth it: no hole in the city, ever
    await Promise.all([must, solids, ctx.services.modulesReady]);
    if (import.meta.env.PROD && want === null) { const gone: string[] = []; for (const e of need) { const l = layers[e.name], s = l?.spec, placed = s && (s.instances || !s.place || s.place.length); /* a library layer has no pieces of its own */ if (!l || (placed && failed.has(e.name)) || (s.colliders && !l.colliders)) gone.push(e.name); } if (gone.length) return stop(gone); }
    await Promise.race([soon, new Promise((r) => setTimeout(r, Math.max(0, patience - performance.now())))]);
    await ctx.services.firstUse?.settle();
    try { ctx.world.build(); } catch (e) { ctx.warn('world.build', e); }
    playable = true; report(); readyDone();
    // The rest arrives while playing: two at a time, in small slices.
    slicer.budget = 3; await soon; await queue(entries.filter((e) => !e.required && !e.soon), 2);
    report(); loadedDone(); await ctx.services.ready; await sharpenAll(); // nothing may compete with the first pictures
  }

  const guard = (m: GameModule, what: string, fn: () => void) => { if (off.has(m)) return; try { fn(); } catch (e) { ctx.warn(`layer ${m.name}.${what}`, e); off.add(m); } };
  return {
    name: 'world',
    init() { run().catch((e) => { ctx.warn('world', e); readyDone(); loadedDone(); sharpDone(); }); },
    fixedUpdate(dt) { for (const m of mods) if (m.fixedUpdate) guard(m, 'fixedUpdate', () => m.fixedUpdate!(dt)); },
    update(dt, a) { for (const m of mods) if (m.update) guard(m, 'update', () => m.update!(dt, a)); },
    resize(w, h) { for (const m of mods) if (m.resize) guard(m, 'resize', () => m.resize!(w, h)); },
  };
}
