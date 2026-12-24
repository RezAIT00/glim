// Renders a recorded play (run.json from tools/play.mjs) through the real sound code, without the game. Owner: audio.
// Used by pipeline/audio/render.mjs. Never part of the build: nothing imports it.
import * as THREE from 'three';
import { createBus } from '../../core/bus';
import type { GameContext, MoveState } from '../../core/types';
import { World } from '../../physics/world';
import create, { Sound } from '../index';
import { A } from '../tuning';

const b64 = (f: Float32Array) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
interface Opt { from?: number; to?: number; beacons?: { t: number; i: number; great?: boolean }[]; extra?: { t: number; type: string; e: any }[]; mode?: string; solo?: string[]; flame?: [number, number][]; colliders?: string; lit?: number; flow?: number; settings?: Record<string, number>; /** real layers: their instances give the emitters */ layers?: string[]; /** no recording: stand here, looking to the river */ stand?: [number, number, number]; /** live test: nothing but one dry tick for each contact, so that every start can be seen */ pulse?: boolean; seconds?: number; /** a firefly here, blinking as in game/fireflies.ts */ firefly?: [number, number, number] }
async function setup(run: any, opt: Opt, make: (dur: number) => BaseAudioContext) {
  if (opt.stand) { const [x, y, z] = opt.stand, n = opt.seconds ?? 12; run = { summary: { seconds: n }, events: [], states: ['idle'], ticks: [[0, 0, x, y, z, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1]], frames: [[0, 0, x, y + 2.2, z + 4, 0, -0.1, -1]] }; }
  const errors: string[] = [], v = () => new THREE.Vector3(), bus = createBus((w, e) => errors.push(w + ': ' + ((e as Error)?.stack ?? e)));
  const from = opt.from ?? 0, to = opt.to ?? run.summary.seconds, dur = to - from, oac = make(dur);
  let world: any = { ready: false, raycast: () => null, flagBit: () => 0 };
  if (opt.colliders) { const w = new World() as any; for (const u of opt.colliders.split(',')) await w.add(await (await fetch(u)).json(), u); w.build(); world = w; }
  const layers: Record<string, any> = {}; for (const l of opt.layers ?? []) layers[l] = { instances: await (await fetch(`/world/${l}/instances.json`)).json().catch(() => ({})) };
  const player: any = { pos: v(), prevPos: v(), renderPos: v(), vel: v(), speed: 0, yaw: 0, state: 'idle', grounded: true, surface: 'asphalt', wallSide: 0, charge: 0, flow: 0, moveT: 0, radius: 0.34, height: 1.7, airTime: 0 };
  const ctx = { bus, player, camera: new THREE.PerspectiveCamera(), world, game: { mode: opt.mode ?? 'play', flame: 1, beacons: [], nextBeacon: 0, time: 0 }, store: { settings: { volMaster: 0.8, volMusic: 0.6, volSfx: 0.9, ...(opt.settings ?? {}) } }, time: { now: 0, dt: 1 / 60, gameDt: 1 / 60, scale: 1 }, services: { layers, game: { get fireflyNear() { if (!opt.firefly) return null; const q = v().fromArray(opt.firefly), b = 0.5 + 0.5 * Math.sin(ctx.time.now * 2.4), distance = q.distanceTo(player.pos); return distance < 25 ? { pos: q, distance, on: b * b * (3 - 2 * b) } : null; } } }, warn: (w: string, e: any) => errors.push(w + ': ' + (e?.stack ?? e)) } as unknown as GameContext;
  if (opt.solo) for (const k of ['body', 'steps', 'moves', 'wind', 'city', 'music', 'game', 'reverb'] as const) if (!opt.solo.includes(k)) A[k].v = -90;
  const sound = new Sound(ctx, oac); sound.e.log = [];
  if (opt.pulse) { const p = sound.e.play.bind(sound.e); let last = -1; sound.e.play = (n, o) => { if (!/^(step_|hand_|land_mid|jump$)/.test(n) || oac.currentTime === last) return null; last = oac.currentTime; return p('tick', { g: 1, bus: 'steps' }); }; }
  await sound.load((f) => new URL('/audio/' + f, location.href).href, oac); await (sound.music as any).preload?.();
  const ticks: number[][] = run.ticks, frames: number[][] = run.frames, evs: any[] = [...run.events.map((e: any) => ({ ...e }))], states: string[] = run.states, asked: { type: string; t: number; at: number }[] = [];
  for (const b of opt.beacons ?? []) { const pos = v(); evs.push({ t: b.t, type: 'beaconLit', index: b.i, total: Math.max(...opt.beacons!.map((x) => x.i)) + 1, pos, split: 0, delta: null }, { t: b.t + 0.26, type: 'beaconFire', index: b.i, great: !!b.great, pos: null }); }
  for (const x of opt.extra ?? []) evs.push({ t: x.t, type: x.type, ...x.e }); evs.sort((a, b) => a.t - b.t);
  if (opt.lit) (sound.music as any).lit = opt.lit;
  let part = ''; const parts: unknown[] = []; let ti = 0, fi = 0, ei = 0; while (ei < evs.length && evs[ei].t < from) ei++; let lastSwitch = '';
  if (opt.mode === 'title' || opt.mode === 'play' || !opt.mode) bus.emit('mode', { from: 'boot', to: (opt.mode ?? 'play') as any });
  const step = (t: number) => {
    const T = t + from; while (ti < ticks.length - 1 && ticks[ti + 1][1] <= T) ti++; while (fi < frames.length - 1 && frames[fi + 1][0] <= T) fi++; const k = ticks[ti], f = frames[fi];
    if (k) { player.prevPos.copy(player.pos); player.pos.set(k[2], k[3], k[4]); player.vel.set(k[5], k[6], k[7]); player.speed = k[8]; player.state = states[k[9]] as MoveState; player.grounded = !!k[10]; player.charge = k[11]; player.flow = opt.flow ?? k[12]; player.yaw = k[13]; player.moveT = k[14]; player.renderPos.copy(player.pos); }
    if (f) { ctx.camera.position.set(f[2], f[3], f[4]); ctx.camera.lookAt(f[2] + f[5], f[3] + f[6], f[4] + f[7]); ctx.camera.updateMatrixWorld(); }
    if (opt.flame) { let fl = 1; for (const [a, b] of opt.flame) if (T >= a) fl = b; ctx.game.flame = fl; }
    while (ei < evs.length && evs[ei].t <= T) {
      const e = evs[ei++], d: any = { ...e }; for (const n of ['pos', 'normal', 'dir']) if (Array.isArray(d[n])) d[n] = v().fromArray(d[n]); d.pos ??= player.pos.clone(); if (e.surface) { if (e.type === 'land' || e.type === 'slideStart' || e.type === 'footstep') player.surface = e.surface; }
      if (e.type === 'wallrunStart') player.wallSide = e.side; if (e.type === 'mode') { ctx.game.mode = e.to; lastSwitch = e.to; } asked.push({ type: e.type, t: e.t - from, at: oac.currentTime }); bus.emit(e.type, d);
    }
    ctx.time.now = T; sound.update(1 / 60); const mi = sound.music.info; if (mi.part !== part) parts.push([+t.toFixed(2), (part = mi.part), +mi.startAt.toFixed(2), Object.entries(mi.on).filter((x) => x[1] > 0.1).map((x) => x[0]).join(' ')]);
  };
  return { step, dur, oac, sound, errors, asked, parts, get lastSwitch() { return lastSwitch; } };
}
async function render(run: any, opt: Opt) {
  const S = await setup(run, opt, (d) => new OfflineAudioContext(2, Math.ceil(d * 48000), 48000)), { step, dur, sound, errors, asked, lastSwitch } = S, oac = S.oac as OfflineAudioContext;
  const N = Math.floor(dur * 60); let cost = 0;
  for (let i = 0; i < N; i++) { const t = i / 60; void oac.suspend(t).then(async () => { const a = performance.now(); try { step(t); } catch (e) { errors.push(String((e as Error).stack)); } cost += performance.now() - a; const w = (sound.music as any).pending?.(); if (w) await w; await oac.resume(); }); }
  const t0 = performance.now(), out = await oac.startRendering();
  (window as any).__OUT = [out.getChannelData(0), out.getChannelData(1)];
  return { seconds: dur, renderMs: performance.now() - t0, stepMs: cost / N, errors, asked, log: sound.e.log, parts: S.parts, music: sound.music.info, lastSwitch, city: sound.city.info };
}
/** The same in real time on a real audio device: what comes out is recorded with the clock of the audio hardware, next to the moment each event was sent. */
async function live(run: any, opt: Opt) {
  const S = await setup(run, opt, () => new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })), ac = S.oac as AudioContext, rec: [number, Float32Array][] = []; let first = -1;
  await ac.audioWorklet.addModule(URL.createObjectURL(new Blob(['registerProcessor("rec", class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage([currentFrame, i[0][0].slice()]); return true; } })'], { type: 'text/javascript' })));
  const w = new AudioWorkletNode(ac, 'rec', { channelCount: 1, channelCountMode: 'explicit' }); w.port.onmessage = (e) => { if (first < 0) first = e.data[0]; rec.push([e.data[0], e.data[1]]); }; S.sound.e.out.connect(w); await ac.resume(); await new Promise((r) => setTimeout(r, 300));
  const t0 = performance.now(), cost: number[] = [], gaps: number[] = []; let last = t0, dt = 0; while (dt < S.dur) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); gaps.push(n - last); last = n; dt = (n - t0) / 1000; const a = performance.now(); try { S.step(dt); } catch (e) { S.errors.push(String((e as Error).stack)); } cost.push(performance.now() - a); const p = (S.sound.music as any).pending?.(); if (p) await p; }
  await new Promise((r) => setTimeout(r, 300)); const x = new Float32Array(rec[rec.length - 1][0] - first + 128); for (const [f, r] of rec) x.set(r, f - first); // silent blocks are not sent, so each one goes where its frame number says
  const y = cost.slice().sort((a, b) => a - b), base = first / 48000;
  // first moment after each event at which the level rises clearly above what was there before
  const rows = S.asked.filter((e) => opt.extra?.[0]?.type === 'probe' ? true : ['footstep', 'land', 'jump', 'handplant'].includes(e.type)).map((e) => { const a = Math.round((e.at - base) * 48000); let q = 0; for (let i = Math.max(0, a - 480); i < a; i++) q = Math.max(q, Math.abs(x[i])); let i = a; const th = Math.max(q * 1.8, 0.004); while (i < a + 4800 && Math.abs(x[i] ?? 0) < th) i++; return { type: e.type, ms: i < a + 4800 ? (i - a) / 48 : null }; });
  const r = { state: ac.state, seconds: S.dur, errors: S.errors, baseLatency: ac.baseLatency * 1000, outputLatency: ac.outputLatency * 1000, cost: { mean: y.reduce((a, b) => a + b, 0) / y.length, p99: y[Math.floor(y.length * 0.99)], max: y.at(-1) }, frame: gaps.reduce((a, b) => a + b, 0) / gaps.length, rows, dropped: 0 };
  let gapsAudio = 0; void gapsAudio; const loadE = S.sound.e.voices.length; await ac.suspend(); const s1 = ac.state; await ac.close(); return { ...r, voicesAtEnd: loadE, suspended: s1 };
}
/** The module as the game uses it: start only after a gesture, pause, hidden tab, volume, mute. Returns [what, as expected?, detail]. */
async function rules(gesture: () => Promise<void>) {
  const base = document.createElement('base'); base.href = '/'; document.head.append(base); Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false }, configurable: true }); // the test tool itself counts as a gesture
  const out: [string, boolean, string][] = [], warned: string[] = [], v = () => new THREE.Vector3(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const make = (q: string) => ({ bus: createBus((w, e) => warned.push(w + ' ' + e)), player: { pos: v(), prevPos: v(), renderPos: v(), vel: v(), speed: 0, yaw: 0, state: 'idle', grounded: true, surface: 'asphalt', wallSide: 0, charge: 0, flow: 0 }, camera: new THREE.PerspectiveCamera(), world: { ready: false, raycast: () => null, flagBit: () => 0 }, game: { mode: 'title', flame: 1, beacons: [], nextBeacon: 0 }, store: { settings: { volMaster: 0.8, volMusic: 0.6, volSfx: 0.9 } }, time: { now: 0, dt: 1 / 60, gameDt: 1 / 60, scale: 1 }, services: {} as any, params: new URLSearchParams(q), warn: (w: string, e: any) => warned.push(w + ' ' + e) }) as any;
  const silent = make('mute=1'), ms = create(silent) as any; ms.update?.(1 / 60); const ctx = make(''), mod = (await create(ctx)) as any; let run = true; void (async () => { while (run) { await wait(16); mod.update(1 / 60); } })();
  await wait(400); out.push(['nothing starts before a click or key', !ctx.services.audio, String(!!ctx.services.audio)]);
  // the first key: how long until something is heard, and is the start smooth
  let t0 = 0; const once = () => { t0 = performance.now(); }; addEventListener('keydown', once, { capture: true, once: true }); addEventListener('mousedown', once, { capture: true, once: true }); const click = () => ctx.bus.emit('uiClick', {}); addEventListener('mousedown', click, { once: true }); addEventListener('keydown', click, { once: true });
  const trace: [number, number][] = []; await gesture(); t0 ||= performance.now(); { const e = ctx.services.audio.sound.e, m = e.ac.createAnalyser(), w = new Float32Array(1024); m.fftSize = 1024; e.out.connect(m); while (performance.now() - t0 < 3500) { m.getFloatTimeDomainData(w); trace.push([performance.now() - t0, w.reduce((q, x) => Math.max(q, Math.abs(x)), 0)]); await wait(8); } m.disconnect(); }
  const first = trace.find((x) => x[1] > 0.002)?.[0] ?? -1, top1 = Math.max(...trace.filter((x) => x[0] < 1200).map((x) => x[1])), top2 = Math.max(...trace.map((x) => x[1])); out.push(['the first key is heard at once', first >= 0 && first < 160, `${first.toFixed(0)} ms after the key`]); out.push(['a smooth start, no bang', top1 < 0.4, `loudest in the first 1.2 s ${(20 * Math.log10(top1)).toFixed(0)} dB, in 3.5 s ${(20 * Math.log10(top2)).toFixed(0)} dB, music from ${(trace.find((x) => x[0] > 350 && x[1] > 0.01)?.[0] ?? -1).toFixed(0)} ms`]);
  const a = ctx.services.audio, ac = a?.ac as AudioContext; out.push(['runs after the first key', ac?.state === 'running', ac?.state]); out.push(['?mute=1 makes no sound engine', !silent.services.audio, '']);
  const an = ac.createAnalyser(); an.fftSize = 32768; a.sound.e.out.connect(an); const d = new Float32Array(32768), level = () => { an.getFloatTimeDomainData(d); return 10 * Math.log10(d.reduce((s, x) => s + x * x, 0) / d.length + 1e-12); }, mode = (to: string) => { const from = ctx.game.mode; ctx.game.mode = to; ctx.bus.emit('mode', { from, to }); };
  await wait(1500); const title = level(); out.push(['title plays the calm music', title > -45 && a.sound.music.info.mode === 'calm', title.toFixed(1) + ' dB ' + a.sound.music.info.part]);
  mode('play'); for (let i = 0; i < 12; i++) { ctx.bus.emit('footstep', { foot: i & 1, pos: v(), normal: v(), surface: 'brick', speed: 10, wall: false }); await wait(170); } const play = level(); out.push(['the run plays', play > -40 && a.sound.music.info.mode === 'run', play.toFixed(1) + ' dB ' + a.sound.music.info.part]);
  mode('paused'); await wait(1300); const steps = a.sound.e.voices.length, p0 = level(); ctx.bus.emit('footstep', { foot: 0, pos: v(), normal: v(), surface: 'brick', speed: 10, wall: false }); out.push(['pause: music far back, no new steps', p0 < play - 6 && a.sound.e.voices.length <= steps, p0.toFixed(1) + ' dB']);
  mode('play'); await wait(900); ctx.store.settings.volMusic = 0; ctx.store.settings.volSfx = 0; await wait(1400); const q = level(); out.push(['both volumes at 0 are silent', q < -80, q.toFixed(1) + ' dB']); ctx.store.settings.volMusic = 0.6; ctx.store.settings.volSfx = 0.9;
  Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); await wait(300); out.push(['hidden tab: stopped', ac.state === 'suspended', ac.state]); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); await wait(300); out.push(['back again: runs', ac.state === 'running', ac.state]);
  mode('title'); await wait(600); out.push(['back to the title: calm again', a.sound.music.info.mode === 'calm', a.sound.music.info.mode]); out.push(['no warnings', !warned.length, warned.join(' | ').slice(0, 300)]); run = false; mod.dispose?.(); return out;
}
/** How many dB Chrome's compressor adds to a quiet signal. */
async function calibrate() {
  const o = new OfflineAudioContext(1, 48000, 48000), s = o.createOscillator(), g = o.createGain(), c = o.createDynamicsCompressor(); g.gain.value = 0.02; c.threshold.value = -7; c.knee.value = 5; c.ratio.value = 14; c.attack.value = 0.002; c.release.value = 0.14; s.connect(g).connect(c).connect(o.destination); s.start(); const b = (await o.startRendering()).getChannelData(0); let m = 0; for (let i = 24000; i < 48000; i++) m = Math.max(m, Math.abs(b[i])); return 20 * Math.log10(m / 0.02);
}
/** Where a sound really starts in the decoded bank, against the map: codec delay. */
async function codec(names: string[]) {
  const o = new OfflineAudioContext(2, 48000, 48000), man = await (await fetch('/audio/bank.json')).json(), out: any[] = [], bufs: Record<string, AudioBuffer> = {};
  for (const n of names) { const s = man.sounds[n], b = (bufs[s.b] ??= await o.decodeAudioData(await (await fetch('/audio/' + man.banks[s.b].file)).arrayBuffer())), d = b.getChannelData(0); for (const [st, du] of s.v) { const a = Math.round((st - 0.03) * 48000), e = Math.round((st + du) * 48000); let pk = 0; for (let i = a; i < e; i++) pk = Math.max(pk, Math.abs(d[i])); let i = a; while (i < e && Math.abs(d[i]) < pk * 0.05) i++; out.push([n, +((i / 48000 - st) * 1000).toFixed(2)]); } }
  return { lengths: Object.fromEntries(Object.entries(bufs).map(([k, b]) => [k, [b.length / 48000, man.banks[k].s]])), out };
}
Object.assign(window, { render, live, rules: () => rules(async () => { await (window as any).press(); }), calibrate, codec, chunk: (c: number, a: number, n: number) => b64((window as any).__OUT[c].slice(a, a + n)), READY: true });
