// The mixer: banks, voices, loops, busses, echo, ducking, limiter. Knows nothing about the game. Owner: audio.
// Works on a live AudioContext and on an OfflineAudioContext (pipeline/audio/render.mjs renders recorded plays with the same code).
import type { Vector3 } from 'three';

export type BusName = 'body' | 'steps' | 'moves' | 'wind' | 'city' | 'game' | 'ui' | 'music';
interface Bank { rate: number; banks: Record<string, { file: string; s: number }>; sounds: Record<string, { b: string; loop: boolean; v: [number, number, number][] }> }
export interface PlayOpts { g?: number; rate?: number; at?: number; pan?: number; bus?: BusName; send?: number; lp?: number; pos?: Vector3 | null; ref?: number; v?: number; prio?: number }

const db = (x: number) => Math.pow(10, x / 20);
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const smooth = (x: number, a: number, b: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export { db };
/** Its own random numbers, so the simulation's stay untouched and offline renders repeat. */
let seed = 20261224;
export const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const between = (a: number, b: number) => a + (b - a) * rnd();

/** An AudioParam that is only touched when its target really moved. No garbage, few automation events. */
export class Glide {
  private last = NaN;
  constructor(private p: AudioParam, private tc = 0.06, private rel = 0.015) {}
  to(v: number, now: number, tc = this.tc) {
    if (!Number.isFinite(v) || Math.abs(v - this.last) <= Math.max(1e-4, Math.abs(this.last) * this.rel)) return;
    this.last = v; this.p.setTargetAtTime(v, now, tc);
  }
}

/** A sound that runs all the time and is shaped every frame. */
export class Loop {
  readonly gain: GainNode; readonly lp: BiquadFilterNode; private g: Glide; private r: Glide; private f: Glide; private base: number;
  readonly src: AudioBufferSourceNode;
  constructor(e: Engine, name: string, out: AudioNode, opts: { send?: number; tc?: number; phase?: number } = {}) {
    const ac = e.ac, s = e.bank!.sounds[name], [start, dur, g] = s.v[0], buf = e.buffers.get(s.b)!;
    this.src = ac.createBufferSource(); this.src.buffer = buf; this.src.loop = true; this.src.loopStart = start; this.src.loopEnd = start + dur;
    this.lp = ac.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 20000; this.lp.Q.value = 0.4;
    this.gain = ac.createGain(); this.gain.gain.value = 0; this.base = g;
    this.src.connect(this.lp).connect(this.gain).connect(out);
    if (opts.send) { const w = ac.createGain(); w.gain.value = opts.send; this.gain.connect(w).connect(e.echo); }
    this.g = new Glide(this.gain.gain, opts.tc ?? 0.06); this.r = new Glide(this.src.playbackRate, 0.05); this.f = new Glide(this.lp.frequency, 0.06);
    this.src.start(0, start + dur * (opts.phase ?? rnd()));
  }
  set(level: number, now: number, rate = 1, lp = 20000, tc?: number) { this.g.to(level < 0.0008 ? 0 : Math.min(level, 6) * this.base, now, tc); if (level >= 0.0008) { this.r.to(clamp(rate, 0.05, 4), now); this.f.to(clamp(lp, 20, 20000), now); } }
  stop(now: number) { this.gain.gain.setTargetAtTime(0, now, 0.05); this.src.stop(now + 0.4); }
}

export interface Voice { src: AudioBufferSourceNode; gain: GainNode; prio: number; from: number; end: number; name: string }
const MAX_VOICES = 40;

export class Engine {
  /** Decoded before the first key: a browser lets nothing sound before that, but it may prepare. */
  static readonly early = new Map<string, Promise<AudioBuffer>>(); static earlyBank: Bank | null = null;
  bank: Bank | null = null; readonly buffers = new Map<string, AudioBuffer>();
  readonly bus = {} as Record<BusName, GainNode>;
  /** Everything of the world: fades out in the pause menu. */
  readonly world: GainNode; readonly echo: GainNode; readonly master: GainNode; readonly out: AudioNode;
  private busG = {} as Record<BusName, Glide>; private sfx: GainNode; private mus: GainNode; private vol: [Glide, Glide, Glide]; private worldG: Glide;
  private duckCity: GainNode; private duckMusic: GainNode; private hushCity: GainNode; private hushMusic: GainNode; private hushC: Glide; private hushM: Glide; private echoG: Glide; private dimG: Glide; private dim: GainNode; private musicLp: BiquadFilterNode; private musicLpG: Glide;
  private rooms: { g: Glide; node: GainNode }[] = []; readonly voices: Voice[] = []; private lastVar = new Map<string, number>();
  /** Test log: [name, asked at (context time), start (context time)]. Kept short. */
  log: { name: string; asked: number; start: number; perf: number; v: number; rate: number; g: number }[] | null = null;

  constructor(readonly ac: BaseAudioContext) {
    const G = (v = 1) => { const g = ac.createGain(); g.gain.value = v; return g; };
    this.master = G(0); this.sfx = G(); this.mus = G(); this.world = G(); this.echo = G(); this.duckCity = G(); this.duckMusic = G(); this.hushCity = G(); this.hushMusic = G(); this.dim = G(); this.dimG = new Glide(this.dim.gain, 0.15); this.echoG = new Glide(this.echo.gain, 0.1); this.hushC = new Glide(this.hushCity.gain, 0.09); this.hushM = new Glide(this.hushMusic.gain, 0.12);
    this.musicLp = ac.createBiquadFilter(); this.musicLp.type = 'lowpass'; this.musicLp.frequency.value = 20000; this.musicLp.Q.value = 0.3; this.musicLpG = new Glide(this.musicLp.frequency, 0.25);
    for (const n of ['body', 'steps', 'moves', 'wind', 'city', 'game', 'ui', 'music'] as BusName[]) { this.bus[n] = G(); this.busG[n] = new Glide(this.bus[n].gain, 0.1); }
    for (const n of ['body', 'steps', 'moves', 'wind'] as BusName[]) this.bus[n].connect(this.world);
    this.bus.city.connect(this.duckCity).connect(this.hushCity).connect(this.world); this.bus.game.connect(this.world); this.world.connect(this.sfx); this.bus.ui.connect(this.sfx);
    this.bus.music.connect(this.duckMusic).connect(this.hushMusic).connect(this.dim).connect(this.musicLp).connect(this.mus); this.sfx.connect(this.master); this.mus.connect(this.master);
    // Limiter: a fast compressor that only sees peaks, its automatic make-up gain taken back, then a soft ceiling at -1 dB.
    const c = ac.createDynamicsCompressor(); c.threshold.value = -7; c.knee.value = 5; c.ratio.value = 14; c.attack.value = 0.002; c.release.value = 0.14;
    const back = G(db(-LIMIT_MAKEUP)), ceil = ac.createWaveShaper(), n = 4097, curve = new Float32Array(n), top = db(-1.4), knee = 0.62;
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x) * 2; curve[i] = Math.sign(x) * (a < knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee))); }
    ceil.curve = curve; ceil.oversample = '4x'; const half = G(0.5);
    this.master.connect(c).connect(back).connect(half).connect(ceil).connect(ac.destination); this.out = ceil;
    this.vol = [new Glide(this.master.gain, 0.05), new Glide(this.mus.gain, 0.05), new Glide(this.sfx.gain, 0.05)]; this.worldG = new Glide(this.world.gain, 0.07);
  }

  // ---- loading
  /** Fetch and decode banks. Decoding runs on the browser's own thread. */
  async load(url: (f: string) => string, keys: string[], decoder: BaseAudioContext = this.ac) {
    if (!this.bank) this.bank = Engine.earlyBank ?? (await (await fetch(url('bank.json'), { cache: 'no-cache' })).json()) as Bank;
    await Promise.all(keys.map(async (k) => {
      const b = this.bank!.banks[k]; if (!b || this.buffers.has(k)) return;
      const had = await Engine.early.get(k)?.catch(() => null); if (had && had.sampleRate === this.ac.sampleRate) { Engine.early.delete(k); this.seal(k, had); this.buffers.set(k, had); return; }
      const r = await fetch(url(b.file), { cache: 'no-cache' }); if (!r.ok) throw new Error(`${b.file}: HTTP ${r.status}`);
      const buf = await decoder.decodeAudioData(await r.arrayBuffer()); this.seal(k, buf); this.buffers.set(k, buf);
    }));
  }
  /** The codec changes the end and the start of a loop a little differently. The last 20 ms are blended into what stands just before the start, so the seam is one unbroken wave. */
  private seal(key: string, buf: AudioBuffer) {
    const sr = buf.sampleRate, n = Math.round(0.02 * sr);
    for (const name in this.bank!.sounds) { const s = this.bank!.sounds[name]; if (s.b !== key || !s.loop) continue; for (const [st, du] of s.v) { const a = Math.round(st * sr), e = Math.round((st + du) * sr); if (a < n || e > buf.length) continue; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) { const u = (i + 1) / n; d[e - n + i] = d[e - n + i] * (1 - u) + d[a - n + i] * u; } } } }
  }
  has(name: string) { const s = this.bank?.sounds[name]; return !!s && this.buffers.has(s.b); }
  /** A sound cut out into a buffer of its own (echo impulses). */
  cut(name: string): AudioBuffer {
    const s = this.bank!.sounds[name], src = this.buffers.get(s.b)!, a = Math.round(s.v[0][0] * src.sampleRate), n = Math.round(s.v[0][1] * src.sampleRate), out = this.ac.createBuffer(src.numberOfChannels, n, src.sampleRate);
    for (let c = 0; c < src.numberOfChannels; c++) { const d = out.getChannelData(c), f = src.getChannelData(c); for (let i = 0; i < n; i++) d[i] = f[a + i] * s.v[0][2]; } return out;
  }
  /** Echo of the place: one impulse per kind of space, blended by setRoom. */
  addRooms(names: string[]) {
    for (const n of names) {
      const c = this.ac.createConvolver(), g = this.ac.createGain(); g.gain.value = 0; c.normalize = false; c.buffer = this.cut(n);
      this.echo.connect(g).connect(c).connect(this.world); this.rooms.push({ g: new Glide(g.gain, 0.35), node: g });
    }
  }
  setRoom(i: number, level: number, now: number) { this.rooms[i]?.g.to(level < 0.004 ? 0 : level, now); }

  // ---- levels
  volumes(master: number, music: number, sfx: number, now: number) { const k = (v: number) => (v <= 0 ? 0 : Math.pow(v, 1.6)); this.vol[0].to(k(master) * 1.13, now); this.vol[1].to(k(music) * 2.26, now); this.vol[2].to(k(sfx) * 1.18, now); }
  busLevel(n: BusName, dB: number, now: number) { this.busG[n].to(db(dB), now); }
  worldLevel(v: number, now: number) { this.worldG.to(v, now); }
  musicTone(hz: number, now: number) { this.musicLpG.to(hz, now); }
  musicDim(v: number, now: number) { this.dimG.to(v, now); }
  echoLevel(dB: number, now: number) { this.echoG.to(db(dB), now); }
  /** Music and city step back, wait, and return. */
  duck(dB: number, hold: number, back: number, now: number, music = 1) {
    for (const [n, k] of [[this.duckCity, 1], [this.duckMusic, music]] as const) { const p = n.gain; p.cancelScheduledValues(now); p.setTargetAtTime(db(-dB * k), now, 0.02); p.setTargetAtTime(1, now + hold, back / 3); }
  }
  /** A second, slow level on city and music: the hush at the top of a leap. 1 = normal. */
  hush(v: number, now: number) { this.hushC.to(v, now); this.hushM.to(0.4 + 0.6 * v, now); }

  // ---- one-shots
  play(name: string, o: PlayOpts = {}): Voice | null {
    const s = this.bank?.sounds[name]; const buf = s && this.buffers.get(s.b); if (!s || !buf) return null;
    const level = o.g ?? 1; if (level < 0.004) return null;
    const ac = this.ac, now = ac.currentTime, n = s.v.length, prio = o.prio ?? 1;
    // a variation that was not just used
    let i = o.v ?? -1; if (i < 0) { const last = this.lastVar.get(name) ?? -1; i = n > 1 ? Math.floor(rnd() * (last < 0 ? n : n - 1)) : 0; if (last >= 0 && i >= last && n > 1) i++; this.lastVar.set(name, i); }
    const [start, dur, g] = s.v[Math.min(i, n - 1)], rate = o.rate ?? 1, t = now + (o.at ?? 0);
    // voice limit: drop the least important one that is closest to its end
    for (let k = this.voices.length - 1; k >= 0; k--) if (this.voices[k].end < now) this.voices.splice(k, 1);
    let busy = 0; for (const v of this.voices) if (v.from < now + 0.3) busy++; // what is only planned for later does not count yet
    if (busy >= MAX_VOICES && t < now + 0.3) { let w = -1; for (let k = 0; k < this.voices.length; k++) if (this.voices[k].from < now + 0.3 && this.voices[k].prio <= prio && (w < 0 || this.voices[k].prio < this.voices[w].prio || (this.voices[k].prio === this.voices[w].prio && this.voices[k].end < this.voices[w].end))) w = k; if (w < 0) return null; this.stop(this.voices[w], 0.01); this.voices.splice(w, 1); }
    const src = ac.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    const gain = ac.createGain(); gain.gain.value = level * g; let node: AudioNode = src;
    if (o.lp && o.lp < 18000) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; f.Q.value = 0.3; node = node.connect(f); }
    node = node.connect(gain);
    if (o.pos) { const p = ac.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = o.ref ?? 4; p.rolloffFactor = 1; p.positionX.value = o.pos.x; p.positionY.value = o.pos.y; p.positionZ.value = o.pos.z; node = node.connect(p); }
    else if (o.pan) { const p = ac.createStereoPanner(); p.pan.value = clamp(o.pan, -1, 1); node = node.connect(p); }
    node.connect(this.bus[o.bus ?? 'moves']); const send = o.send ?? 0; let w: GainNode | null = null;
    if (send > 0) { w = ac.createGain(); w.gain.value = send; node.connect(w).connect(this.echo); }
    src.start(t, start, dur); const v: Voice = { src, gain, prio, from: t, end: t + dur / rate, name }; this.voices.push(v);
    src.onended = () => { node.disconnect(); src.disconnect(); w?.disconnect(); };
    if (this.log) { this.log.push({ name, asked: now, start: t, perf: performance.now(), v: i, rate, g: level }); if (this.log.length > 9000) this.log.splice(0, 1000); }
    return v;
  }
  stop(v: Voice | null, fade = 0.04) { if (!v) return; const now = this.ac.currentTime; try { v.gain.gain.cancelScheduledValues(now); v.gain.gain.setTargetAtTime(0, now, fade / 3); v.src.stop(now + fade * 1.6); } catch { /* already over */ } v.end = Math.min(v.end, now + fade); }
}
/** What Chrome's compressor adds by itself for the settings above, in dB. Measured with pipeline/audio/render.mjs --calibrate. */
export const LIMIT_MAKEUP = 2.96;
