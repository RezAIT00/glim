// Boot, fixed-step loop, module host. Owner: engine. How modules plug in: docs/ENGINE.md.
import { downloads, heard, importAgain } from './fetchagain'; // first: from here on a lost file is asked for again
import * as THREE from 'three';
import { Assets } from './assets';
import { createBus } from './bus';
import { DynamicResolution } from './dynres';
import { FirstUse } from './firstuse';
import { GpuTimer } from './gputimer';
import { ORDER, loaders } from './modules';
import { notice, phoneNotice } from './notice';
import { Slicer } from './slicer';
import { applySaved } from './tuning';
import type { GameContext, GameModule, Settings, Store, TestHandle } from './types';

const STEP = 1 / 120;
/** Longest frame that is simulated in full: 0.1 s. After a longer hitch the game goes on where it was. */
const MAX_DT = 0.1;
const params = new URLSearchParams(location.search);
const errors: string[] = [];
const seen = new Map<string, number>();
const warn = (where: string, err: unknown) => {
  const m = `[${where}] ${err instanceof Error ? err.message : String(err)}`, n = (seen.get(m) ?? 0) + 1; seen.set(m, n);
  if (n > 3) return; // the same problem every frame is one problem
  errors.push(m); console.error(m, err);
};
addEventListener('error', (e) => errors.push(`[window] ${e.message}`));
addEventListener('unhandledrejection', (e) => errors.push(`[promise] ${e.reason?.message ?? e.reason}`));

function makeRenderer() {
  try {
    // The render module draws into its own targets, so the canvas itself needs no smoothing, depth or stencil.
    return new THREE.WebGLRenderer({ antialias: !loaders.render, stencil: false, powerPreference: 'high-performance' });
  } catch (e) {
    notice('No 3D graphics here', 'Glim needs WebGL 2. Please try a current version of Chrome, Edge or Firefox, and check that hardware acceleration is switched on.');
    throw e;
  }
}
const renderer = makeRenderer();
const sharpness = () => Math.min(devicePixelRatio, 1.5);
renderer.setPixelRatio(sharpness());
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.AgXToneMapping;
// Asking for the log of a shader waits for the compiler (1.7 s of the first start). The finished game asks only with ?dev=1.
renderer.debug.checkShaderErrors = import.meta.env.DEV || params.has('dev');
renderer.info.autoReset = false;
// A program that is thrown away while the browser still links it brings an error into the console, so deleting waits a little.
{ const gl = renderer.getContext(), del = gl.deleteProgram.bind(gl); gl.deleteProgram = (p: WebGLProgram | null) => { if (p) setTimeout(() => del(p), 10000); }; }
// three.js writes a material's name into its program. Many materials share one, and the first to come gives the name, so the same program had
// another text at nearly every start and the browser could not use the one it had stored. ?names=1 keeps the names, for tools.
if (!params.has('names')) { const gl = renderer.getContext(), set = gl.shaderSource.bind(gl); gl.shaderSource = (s: WebGLShader, text: string) => set(s, text.replace(/#define SHADER_NAME .*/, '')); }
document.getElementById('view')!.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 6000);
const bus = createBus(warn);
const v = () => new THREE.Vector3();

const defaults: Settings = {
  quality: 'high', sensitivity: 1, padSensitivity: 1, invertY: false, fov: 70, shake: 1, motionBlur: true,
  volMaster: 0.8, volMusic: 0.6, volSfx: 0.9, ghost: true, hints: true,
};
const store: Store = {
  settings: { ...defaults },
  get(key, fallback) { try { const s = localStorage.getItem('glim.' + key); return s == null ? fallback : JSON.parse(s); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('glim.' + key, JSON.stringify(value)); } catch { /* private mode */ } },
  saveSettings(key) { store.set('settings', store.settings); bus.emit('settings', { key }); },
};
// Saved settings may be old or damaged: only values of the right kind count, and numbers stay in the range of the settings page.
const RANGE: Record<string, [number, number]> = { fov: [60, 100], sensitivity: [0.2, 3], padSensitivity: [0.2, 3], shake: [0, 1.5], volMaster: [0, 1], volMusic: [0, 1], volSfx: [0, 1], resolution: [0.5, 1] };
for (const [k, v] of Object.entries(store.get<Record<string, unknown> | null>('settings', {}) ?? {})) {
  const own = store.settings as unknown as Record<string, unknown>, r = RANGE[k];
  if (r) { if (typeof v === 'number' && Number.isFinite(v)) own[k] = Math.min(r[1], Math.max(r[0], v)); else if (k === 'resolution' && v === 'auto') own[k] = v; }
  else if (k === 'quality' ? v === 'low' || v === 'high' || v === 'ultra' : typeof v === 'boolean') own[k] = v;
}
const q = params.get('quality'); if (q === 'low' || q === 'high' || q === 'ultra') store.settings.quality = q;

let seed = 1234567;
const rng = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const slicer = new Slicer(), assets = new Assets(renderer);
// Simple stand-ins. The real modules replace the fields of ctx in their create() or init().
const nullGlow = (pos: THREE.Vector3, _c: THREE.Color, intensity: number) => ({ pos, intensity, remove() {} });
const greyMats = new Map<string, THREE.Material>();
const ctx: GameContext = {
  renderer, scene, camera, bus, params, rng, store, warn, services: { assets, slicer },
  input: {
    move: new THREE.Vector2(), look: new THREE.Vector2(), jump: false, jumpPressed: false, jumpReleased: false,
    charge: false, chargePressed: false, chargeReleased: false, slide: false, slidePressed: false, dashPressed: false,
    interactPressed: false, restartPressed: false, pausePressed: false, recenterPressed: false, device: 'keyboard',
  },
  world: {
    ready: false, flagBit: () => 0, raycast: () => null, spherecast: () => null, resolveCapsule: () => false,
    overlapCapsule: () => false, add: () => 0, remove() {}, build() {},
  },
  player: {
    pos: v(), prevPos: v(), renderPos: v(), vel: v(), speed: 0, yaw: 0, renderYaw: 0, state: 'idle', stateTime: 0,
    prevState: 'idle', grounded: true, airTime: 0, groundNormal: new THREE.Vector3(0, 1, 0), surface: 'asphalt',
    wallNormal: v(), wallSide: 0, ledge: v(), ledgeNormal: v(), moveT: 0, charge: 0, flow: 0, turnRate: 0, airMoves: 1,
    landing: null, landingTime: 0, height: 1.7, radius: 0.34, locked: false,
  },
  cam: { yaw: 0, pitch: -0.1, fov: 70, override: null, shake() {} },
  render: {
    material: (id) => { let m = greyMats.get(id); if (!m) greyMats.set(id, (m = new THREE.MeshStandardMaterial({ name: id, color: 0x9a8f84 }))); return m; },
    applyLighting: (m) => m,
    addDynamicCaster() {}, removeDynamicCaster() {}, refreshStaticShadow() {},
    sunDir: new THREE.Vector3(-0.732, 0.559, -0.389).normalize(), sunColor: new THREE.Color(1, 0.86, 0.68), skyColor: new THREE.Color(0.55, 0.7, 1),
    addGlow: nullGlow, post: { speed: 0, vignette: 0, flash: 0, blur: 0, exposure: 1 },
    stats: { fps: 0, cpuMs: 0, gpuMs: 0, calls: 0, triangles: 0 },
  },
  game: {
    mode: 'boot', setMode(m) { const from = ctx.game.mode; ctx.game.mode = m; bus.emit('mode', { from, to: m }); },
    startRun() { ctx.game.setMode('play'); }, retry() {}, retryFromBeacon() {}, startFreeRoam() { ctx.game.setMode('freeroam'); }, toTitle() {},
    time: 0, flame: 1, beacons: [], nextBeacon: 0, collected: 0, collectTotal: 0,
  },
  time: { now: 0, dt: 0, gameDt: 0, alpha: 0, tick: 0, scale: 1 },
};

// ---- modules. One that throws is switched off and reported; the rest goes on.
const mods: GameModule[] = [];
const off = new Set<GameModule>();
const fail = (m: GameModule, what: string, e: unknown) => { warn(`${m.name}.${what}`, e); off.add(m); };

let resolveReady!: () => void, resolveLoaded!: () => void;
const ready = new Promise<void>((r) => (resolveReady = r)), loaded = new Promise<void>((r) => (resolveLoaded = r)); ctx.services.ready = ready;
let frozen = false, viewCam: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;

function fixed() {
  ctx.player.prevPos.copy(ctx.player.pos);
  for (let i = 0; i < mods.length; i++) { const m = mods[i]; if (m.fixedUpdate && !off.has(m)) try { m.fixedUpdate(STEP); } catch (e) { fail(m, 'fixedUpdate', e); } }
  ctx.time.tick++; ctx.time.now = ctx.time.tick * STEP;
}

function resize() {
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight), p = sharpness(); if (p !== renderer.getPixelRatio()) renderer.setPixelRatio(p); // browser zoom, or another monitor
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  for (const m of mods) if (m.resize && !off.has(m)) try { m.resize(w, h); } catch (e) { fail(m, 'resize', e); }
}
addEventListener('resize', resize);
(function watch() { matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { resize(); watch(); }, { once: true }); })();

// ---- the loop
const timer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext), dynres = new DynamicResolution(ctx);
let last = -1, acc = 0, running = false, lost = false, frames = 0, firstUse: FirstUse | null = null;
const perf = { frame: 0, cpu: 0, sim: 0, update: 0, draw: 0, steps: 0 };
ctx.services.perf = perf;

function frame(now: number) {
  requestAnimationFrame(frame);
  if (lost) return;
  // Frozen by a test: nothing moves or draws until step() or freeze(false). Loading still goes on.
  if (frozen) { last = -1; slicer.release(); return; }
  const t0 = performance.now();
  // `last` is unset after the tab was hidden: that gap is not game time.
  const real = last < 0 ? STEP * 2 : (now - last) / 1000, dt = Math.min(Math.max(real, 0), MAX_DT); last = now;
  // Input is sampled right before the simulation, so a key press acts on the very next step.
  ctx.services.sampleInput?.(dt);
  let n = 0;
  if (ctx.game.mode !== 'paused') {
    acc += dt * ctx.time.scale;
    while (acc >= STEP) { fixed(); acc -= STEP; n++; ctx.services.clearPressed?.(); }
  }
  const t1 = performance.now();
  present(dt, ctx.game.mode === 'paused' ? 0 : dt * ctx.time.scale, t1);
  const t2 = performance.now(), s = ctx.render.stats;
  perf.steps = n; perf.sim = t1 - t0; perf.cpu = t2 - t0; perf.frame = real * 1000;
  s.cpuMs += (perf.cpu - s.cpuMs) * 0.1; if (real > 0) s.fps += (1 / real - s.fps) * 0.1;
  if (!ctx.services.ownGpuTimer) s.gpuMs = timer.ms;
  dynres.frame(real * 1000, s.gpuMs, perf.cpu);
  slicer.release();
}
function present(dt: number, gameDt: number, t = performance.now()) {
  const a = frozen ? 1 : acc / STEP;
  ctx.time.alpha = a; ctx.time.dt = dt; ctx.time.gameDt = gameDt;
  ctx.player.renderPos.lerpVectors(ctx.player.prevPos, ctx.player.pos, a);
  for (let i = 0; i < mods.length; i++) { const m = mods[i]; if (m.update && !off.has(m)) try { m.update(dt, a); } catch (e) { fail(m, 'update', e); } }
  if (viewCam) {
    camera.position.copy(viewCam.pos); camera.up.set(0, 1, 0); camera.fov = viewCam.fov; camera.updateProjectionMatrix(); camera.lookAt(viewCam.target);
  }
  // The camera is final now: pack what it can see, then draw.
  try { ctx.services.worldView?.cull(camera, gameDt || dt); } catch (e) { warn('cull', e); }
  const t1 = performance.now(); perf.update = t1 - t;
  try { firstUse?.check(); } catch (e) { warn('first use', e); firstUse = null; }
  renderer.info.reset();
  const time = !ctx.services.ownGpuTimer; if (time) timer.begin();
  try { if (ctx.services.renderFrame) ctx.services.renderFrame(dt); else renderer.render(scene, camera); } catch (e) { warn('renderFrame', e); }
  if (time) timer.end();
  ctx.render.stats.calls = renderer.info.render.calls; ctx.render.stats.triangles = renderer.info.render.triangles;
  perf.draw = performance.now() - t1; frames++;
}

// A hidden tab gets no frames. Coming back continues exactly where it stopped (input releases all keys and pauses).
document.addEventListener('visibilitychange', () => { last = -1; acc = 0; });

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); lost = true; ctx.services.contextLost = true;
  if (ctx.game.mode === 'play' || ctx.game.mode === 'freeroam') ctx.game.setMode('paused');
  notice('The graphics card took a break', 'The browser lost its connection to the graphics card. Your progress is saved. Reloading brings the city back.', [{ label: 'Reload', run: () => location.reload() }]);
});

const handle: TestHandle = {
  ctx, ready, loaded, errors,
  teleport(x, y, z, yaw) {
    const p = ctx.player; p.pos.set(x, y, z); p.prevPos.copy(p.pos); p.renderPos.copy(p.pos); p.vel.set(0, 0, 0);
    if (yaw !== undefined) { p.yaw = p.renderYaw = yaw; ctx.cam.yaw = yaw; }
    bus.emit('respawn', { reason: 'teleport', pos: p.pos });
  },
  view(pos, target, fov) { viewCam = pos ? { pos: new THREE.Vector3(...(pos as [number, number, number])), target: new THREE.Vector3(...((target ?? [0, 1, 0]) as [number, number, number])), fov: fov ?? 60 } : null; if (frozen && running) present(0, 0); },
  freeze(on) { frozen = on; acc = 0; last = -1; },
  step(n) {
    ctx.services.sampleInput?.(n * STEP);
    for (let i = 0; i < n; i++) { fixed(); ctx.services.clearPressed?.(); }
    present(n * STEP, n * STEP);
  },
  snapshot() {
    const p = ctx.player;
    return { tick: ctx.time.tick, mode: ctx.game.mode, pos: p.pos.toArray(), vel: p.vel.toArray(), speed: p.speed, yaw: p.yaw, state: p.state, grounded: p.grounded, charge: p.charge, flow: p.flow, flame: ctx.game.flame, time: ctx.game.time, stats: { ...ctx.render.stats }, errors: errors.length };
  },
};
(window as any).__GLIM__ = handle;

/** A part of the program that got lost on the way cannot be asked for alone: the page opens again (index.html, at most six times). */
type Page = { glimAgain?: (done?: boolean, optional?: boolean) => void; glimLost?: { (final?: boolean): void; final?: boolean; hide(done?: boolean): void } };
const { glimAgain: again, glimLost: missing } = window as Page;
/** `optional`: one can play without it. Otherwise the page says so when all tries are used up, and play does not begin. */
const reopen = (e: unknown, optional = false) => { if ((e as { usedUp?: boolean } | null)?.usedUp) { if (!optional) missing?.(true); } else if (import.meta.env.PROD && /imported module|module script|preload/i.test(String((e as Error)?.message))) again?.(false, optional); };
if (import.meta.env.PROD) {
  // While loading: nothing new for 45 seconds although something is awaited -> the page says so. The words go away when the line comes back.
  let over = false; void ready.then(() => { over = true; missing?.hide(true); });
  const look = () => { if (over) return; if (downloads.quiet >= 45) missing?.(); else missing?.hide(); setTimeout(look, 1000); }; look();
  try { const seen = new PerformanceObserver((l) => { if (over) seen.disconnect(); else if (l.getEntries().some((e) => (e as PerformanceResourceTiming).initiatorType !== 'css' /* the font of those words */ && ((e as PerformanceResourceTiming).responseStatus ?? 0) > 0)) heard(); }); seen.observe({ type: 'resource' }); } catch { /* then only our own downloads count */ }
}

async function boot() {
  ctx.services.downloads = downloads; ctx.services.reopen = reopen; ctx.services.cannotPlay = () => missing?.(true);
  // The interface has a nicer version; the plain one works when that cannot load.
  await (await importAgain(() => import('../ui/phone')).then((p) => p.phoneNotice, () => phoneNotice))();
  // Fetch every module at once, then create them in order.
  const skip = new Set((params.get('off') ?? '').split(',')); // ?off=fx,audio: which module is it?
  const got = await Promise.all(ORDER.map((name) => skip.has(name) || !loaders[name] ? null : importAgain(loaders[name]!).catch((e) => { warn('load ' + name, e); reopen(e, name === 'fx' || name === 'audio'); return null; })));
  const made = new Map<string, GameModule>(), started = new Set<GameModule>();
  const make = async (name: typeof ORDER[number]) => { const g = got[ORDER.indexOf(name)]; if (!g || made.has(name)) return; try { const m = await importAgain(async () => g.default(ctx)); m.name ||= name; made.set(name, m); } catch (e) { warn('create ' + name, e); reopen(e); } };
  const start = async (m: GameModule | undefined) => { if (!m || started.has(m)) return; started.add(m); try { await m.init?.(); } catch (e) { warn(m.name + '.init', e); } };
  // The city takes longest, so it starts loading first, next to the robot and everything else. It waits for `modulesReady` before play.
  let modulesReady!: () => void; ctx.services.modulesReady = new Promise<void>((r) => (modulesReady = r));
  const early = () => { if (!running) { slicer.release(); requestAnimationFrame(early); } }; requestAnimationFrame(early);
  await make('physics'); await make('render');
  // Nothing is drawn before its program is ready (?firstuse=0 switches that off).
  if (params.get('firstuse') !== '0') { const g = (firstUse = new FirstUse(renderer, scene, camera, () => ctx.services.renderKit?.post?.main ?? null)), pre = ctx.services.precompile; ctx.services.firstUse = g; if (pre) ctx.services.precompile = async (o: THREE.Object3D) => { await pre(o); await g.prepared(o); }; }
  await make('world'); await start(made.get('render')); await start(made.get('world'));
  for (const n of ORDER) await make(n);
  for (const n of ORDER) if (made.has(n)) mods.push(made.get(n)!); // updates keep their order
  applySaved(store);
  if (params.has('dev')) import('./dev').then((d) => d.default(ctx, errors)).catch((e) => warn('dev panel', e));
  for (const m of [...mods]) await start(m);
  modulesReady();
  // The browser makes programs for its own drawing too (masks, blurs, gradients of title and display): 0.28 s on a first visit. The UI shows them once behind the loading screen.
  const pages = Promise.resolve().then(() => ctx.services.uiWarm?.()).catch((e) => warn('ui warm', e));
  if (!scene.children.some((o) => (o as THREE.Light).isLight) && !ctx.services.renderFrame) { // no render module yet
    const sun = new THREE.DirectionalLight(ctx.render.sunColor, 3.2); sun.position.copy(ctx.render.sunDir).multiplyScalar(100);
    scene.add(sun, new THREE.HemisphereLight(0xa8c4e8, 0x8a7a68, 1.6)); scene.background = new THREE.Color(0x9db8d6);
  }
  resize();
  if (!running) { running = true; requestAnimationFrame(frame); }
  // The world module reports loading through these services; without it we are ready at once.
  (ctx.services.worldReady ?? Promise.resolve()).then(async () => {
    const tp = params.get('tp')?.split(',').map(Number); if (tp && tp.length >= 3 && tp.every(Number.isFinite)) handle.teleport(tp[0], tp[1], tp[2], tp[3]);
    // Until the game module sets a start, stand on Columbia Heights, looking along it.
    else if (!loaders.game && ctx.services.layers?.greybox) handle.teleport(0, 0.2, 51, Math.PI / 2);
    await Promise.race([pages, new Promise((r) => setTimeout(r, 1500))]);
    // The first pictures of the whole city send much to the graphics card: draw them behind the loading screen.
    for (let from = frames, t0 = performance.now(); !frozen && (frames < from + 4 || firstUse?.stats.held) && performance.now() - t0 < 3000;) await new Promise((r) => setTimeout(r, 10));
    if (missing?.final) return; // something is missing without which nobody can play
    document.getElementById('boot')?.remove(); resolveReady(); again?.(true);
    if (ctx.game.mode === 'boot') ctx.game.setMode(params.has('skip') ? 'play' : 'title');
  });
  (params.has('early') ? ready : Promise.all([ctx.services.worldLoaded, ctx.services.worldSharp, ready])).then(() => resolveLoaded()); // ?early=1: tests begin while the full files still arrive
}
boot().catch((e) => { warn('boot', e); reopen(e); });
