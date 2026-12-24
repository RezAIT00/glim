// Everything about light and the final picture. Implements RenderApi. Owner: render.
import * as THREE from 'three';
import type { GameContext, GameModule, RenderApi } from '../core/types';
import { U, LIGHT, SKY, MAX_GLOWS, setData } from './uniforms';
import { patch, patchDefaults } from './patch';
import { SunShadows } from './shadows';
import { Sky } from './sky';
import { Post } from './post';
import { Materials } from './materials';
import { PassTimer } from './timer';
import { COMMON } from './glsl';
import { loadVolume, loadGround } from './volume';
import { Probes } from './probes';

patchDefaults();

export default function create(ctx: GameContext): GameModule {
  const { renderer, scene, camera } = ctx, q = ctx.store.settings.quality;
  renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = false; renderer.info.autoReset = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // the final pass writes display values itself
  const sky = new Sky(renderer, 12), shadows = new SunShadows(renderer, scene, q), post = new Post(renderer, q), mats = new Materials(ctx, q), timer = new PassTimer(renderer);
  const probes = new Probes(ctx, sky, () => [...shadows.dynamicRoots(), ...(ctx.services.noReflect ?? [])]);
  scene.add(sky.mesh); scene.background = null;
  const stats = ctx.render.stats as RenderApi['stats'] & { passes?: Record<string, number> };

  const glows: { pos: THREE.Vector3; color: THREE.Color; intensity: number; radius: number; remove(): void }[] = [];
  const clones = new WeakMap<THREE.Material, THREE.Material>();
  const noBlur = ctx.params.get('blur') === '0';   // for looking at edges in motion
  const eased = { speed: 0, vignette: 0, flash: 0, blur: 0, exposure: 1 };
  const api: RenderApi = {
    material: (id, opts) => mats.get(id, opts),
    applyLighting(m: THREE.Material, opts?: { fade?: boolean }) {
      const std = (m as any).isMeshStandardMaterial && m.name.startsWith('X_');
      if (opts?.fade) { let c = clones.get(m); if (!c) { c = m.clone(); if (std) mats.own(c as THREE.MeshStandardMaterial, true); else patch(c, { mask: true, fade: true, colour: 'diffuseColor.rgb *= gxTint.rgb;' }); clones.set(m, c); } return c; }
      if (m.userData.gx || (m as any).isShaderMaterial || !(m as any).isMaterial) return m;
      return std ? mats.own(m as THREE.MeshStandardMaterial, false) : patch(m, {});
    },
    addDynamicCaster: (o) => shadows.addDynamic(o), removeDynamicCaster: (o) => shadows.removeDynamic(o),
    refreshStaticShadow(added?: THREE.Object3D | THREE.Object3D[]) { if (added) shadows.add(added); else shadows.dirty = true; },
    sunDir: U.gxSunDir.value.clone(), sunColor: new THREE.Color(...(LIGHT.sunIrradiance as [number, number, number])).multiplyScalar(1 / LIGHT.sunIrradiance[0]),
    skyColor: new THREE.Color(...(SKY.R0sky as [number, number, number])).multiplyScalar(2),
    addGlow(pos, color, intensity, radius) { const g = { pos: pos.clone(), color: color.clone(), intensity, radius, remove() { const i = glows.indexOf(g); if (i >= 0) glows.splice(i, 1); } }; glows.push(g); return g; },
    post: { speed: 0, vignette: 0, flash: 0, blur: 0, exposure: 1, distort: null as THREE.Texture | null, get w() { return post.w; }, get h() { return post.h; }, get scale() { return post.scale; } } as RenderApi['post'], stats,   // distort, w, h, scale: for the hot air of fx
  };
  ctx.render = api;

  const S = ctx.services; S.ownGpuTimer = true;
  /** For modules that write their own shaders (water, flame, glass): bind these uniforms and include this GLSL. */
  S.light = { uniforms: U, glsl: COMMON, patch };
  S.renderKit = { sky, shadows, post, uniforms: U, probes, mats };
  S.setRenderScale = (s: number) => { post.scale = Math.min(1, Math.max(.5, s)); };
  S.precompile = async (o: THREE.Object3D) => { const old = renderer.getRenderTarget(); renderer.setRenderTarget(post.main); try { await renderer.compileAsync(o, camera, scene); } finally { renderer.setRenderTarget(old); } };

  const size = new THREE.Vector2();
  const resize = () => { renderer.getDrawingBufferSize(size); post.resize(size.x, size.y); };
  const views: Record<string, number> = { ambient: 1, shadow: 2, indirect: 3, albedo: 4, normal: 5, mask: 6 };
  U.gxDbg.value.x = views[ctx.params.get('view') ?? ''] ?? 0;

  const packGlows = () => {
    const P = camera.position; let n = 0;
    if (glows.length > MAX_GLOWS) glows.sort((a, b) => a.pos.distanceToSquared(P) / (a.radius * a.radius) - b.pos.distanceToSquared(P) / (b.radius * b.radius));
    for (const g of glows) { if (n >= MAX_GLOWS) break; if (g.intensity <= 0) continue; setData(52 + n * 2, g.pos.x, g.pos.y, g.pos.z, g.radius); setData(53 + n * 2, g.color.r * g.intensity, g.color.g * g.intensity, g.color.b * g.intensity); n++; }
    U.gxGlowN.value = n;
  };
  S.renderFrame = (dt: number) => {
    renderer.getDrawingBufferSize(size); if (size.x !== post.w || size.y !== post.h) post.resize(size.x, size.y);
    timer.frame(); U.gxTime.value = performance.now() / 1000 % 3600;
    for (const k of Object.keys(eased) as (keyof typeof eased)[]) { const r = k === 'flash' ? 30 : 9; eased[k] += (api.post[k] - eased[k]) * (1 - Math.exp(-r * dt)); }
    // a camera shutter: hardly there when strolling, clear at full flow; modules can add to it
    const v = ctx.player.speed, vy = Math.abs(ctx.player.vel.y), sp = Math.min(1, Math.max(0, (Math.hypot(v, vy * .7) - 5) / 14));
    const blur = ctx.store.settings.motionBlur && !noBlur ? Math.min(1, .22 + sp * .6 + eased.blur) : 0;
    U.gxMe.value = Math.min(1, Math.max(0, S.camera?.fade ?? 1));
    { const s = Math.min(1, Math.max(0, (4 - v) / 2.5)), k = U.gxStill; k.value += (s - k.value) * (1 - Math.exp(-dt * 8)); if (k.value < .01 && s === 0) k.value = 0; }   // about .3 s
    { // only for the player's own camera, never for a picture taken from somewhere else
      const s = S.camera?.see as THREE.Vector4 | undefined; if (s) { U.gxSee.value.copy(s); if (Math.hypot(s.x - camera.position.x, s.y - camera.position.y, s.z - camera.position.z) > 14) U.gxSee.value.w = 0; }
    }
    post.distort = (api.post as { distort?: THREE.Texture | null }).distort ?? null;   // hot air, from fx
    post.ghost = ((S.camera as { fade?: number } | undefined)?.fade ?? 1) < .97;
    packGlows();
    timer.mark('shadow'); shadows.update(ctx.player.renderPos, camera);
    if (probes.pending) { timer.mark('probes'); probes.step(); }
    timer.mark('scene'); S.fxPrepass?.(renderer, camera); post.begin(camera); renderer.setRenderTarget(post.main); renderer.clear(true, true, true); renderer.render(scene, camera);
    post.finish(camera, dt, U.gxTime.value, ctx.player.renderPos, { ...eased, blur }, (n) => timer.mark(n));
    timer.end(); renderer.setRenderTarget(null);
    stats.gpuMs = timer.total; stats.passes = timer.ms;
  };
  ctx.bus.on('respawn', () => post.cut());
  const quality = () => { post.setQuality(ctx.store.settings.quality); U.gxDbg.value.z = post.p.shadowTaps; U.gxDbg.value.w = ctx.store.settings.quality === 'low' ? 1 : 0; }; quality(); ctx.bus.on('settings', quality);

  /** Baked light: the real one from public/bake, or the rough stand-in made from the grey boxes. */
  const base = import.meta.env.BASE_URL, bake = import.meta.env.DEV && ctx.params.get('bake') || base + 'bake/';   // ?bake=/work/bake/all/out/ to look at a trial
  const loadLight = async () => {
    let real = false;
    if (!ctx.params.has('nobake')) {
      // a build has a coarse copy (first.json, a quarter of the bytes) so that play can start; the real light follows while playing
      const full = () => loadVolume(renderer, bake), soon = import.meta.env.PROD && ctx.params.get('lite') !== '0';
      try { if (soon && (real = await loadVolume(renderer, bake, 'first'))) void (ctx.services.ready as Promise<void>).then(full).catch((e) => ctx.warn('render.volume', e)); else real = await full(); } catch (e) { ctx.warn('render.volume', e); }
      if (!real) try { await loadVolume(renderer, base + 'render/bake/'); } catch (e) { ctx.warn('render.volume', e); }
      try { await loadGround(renderer, bake); } catch (e) { ctx.warn('render.ground', e); }
    }
  };

  const light = Promise.all([loadLight(), sky.ready.catch((e) => ctx.warn('render.sky', e))]);   // starts now, in parallel with the world
  return {
    name: 'render',
    async init() { resize(); post.acc = ctx.params.get('acc') !== '0'; await post.warm(camera).catch((e) => ctx.warn('render.warm', e)); probes.warm(); if (ctx.params.has('rtest')) { shadows.area = { x: [-40, 40], z: [-330, -270], y: [-1, 16] }; (await import('./testscene')).buildTest(ctx); } 
      // reflections are photographed once everything stands in its place
      setTimeout(() => void Promise.all([light, ctx.services.worldLoaded, mats.ready]).then(async () => {
        for (let i = 0; i < 100 && mats.pending; i++) await new Promise((r) => setTimeout(r, 100));
        if (!ctx.params.has('noprobes')) probes.request(); }), 0);
    },
    resize,
  };
}
