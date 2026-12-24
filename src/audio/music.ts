// The score. Sections of eight bars, each split into instruments; the run decides which section comes next and which instruments play. Owner: audio.
// Every section rings out over the start of the next one, so there are no seams. Composed and rendered in pipeline/audio/music.py.
import type { GameContext } from '../core/types';
import { Engine, Glide, between, clamp } from './engine';

interface Section { bars: number; /** seconds until the next section starts */ len: number; /** seconds with the ring-out */ dur: number; /** instrument -> file */ stems: Record<string, string>; /** for every half bar: beacon notes that would grate */ rubs?: number[][] }
interface Score { bpm: number; beat: number; bar: number; /** seconds of lead-in before the first bar line of every file */ pre?: number; sections: Record<string, Section> }
const LOOK = 0.35;
/** Instruments in the order in which the beacons bring them in: [stem, beacons lit, flow that brings it in earlier]. */
const ENTER: [string, number, number][] = [['piano', 0, 0], ['bass', 1, 0.35], ['brush', 2, 0.3], ['pluck', 3, 0.55], ['strings', 5, 0.8], ['clarinet', 7, 0.92], ['horn', 10, 2]];

/** Who plays the calm pieces, pass after pass. */
const GROUPS = [['piano', 'harp'], ['piano', 'harp', 'strings'], ['piano', 'clarinet', 'strings'], ['piano'], ['piano', 'harp', 'strings', 'clarinet'], ['harp', 'strings', 'clarinet']];

export class Music {
  private score: Score | null = null; private raw = new Map<string, ArrayBuffer>(); private url: (f: string) => string = (f) => f;
  private bufs = new Map<string, AudioBuffer | Promise<AudioBuffer | null> | null>(); private group: string[] = ['piano', 'harp']; private pass = 0; private sounding = new Set<string>(); private stems = new Map<string, { node: GainNode; g: Glide; on: number }>();
  private live: { src: AudioBufferSourceNode; end: number }[] = []; private fades: GainNode; private top: GainNode; private part = ''; private startAt = 0; private nextAt = 0; private nextPart = ''; private mode: 'off' | 'calm' | 'run' | 'final' = 'off'; private last = '';
  private heartAt = 0; private low = false; private last1 = false; private lift: Glide; private lit = 0; private count = 0; private total = 14; private cue = ''; private cut = false; private wide = false;
  constructor(private ctx: GameContext, private e: Engine) {
    this.top = e.ac.createGain(); this.top.connect(e.bus.music); this.lift = new Glide(this.top.gain, 1.2); this.fades = e.ac.createGain(); this.fades.connect(this.top); const { bus } = ctx;
    bus.on('mode', () => this.pickMode()); // a new run keeps the music going and only thins it out again; the clock often starts in the middle of the opening
    bus.on('runStart', () => { this.low = false; this.lit = ctx.game.nextBeacon || this.lit; if (this.mode !== 'run') this.go('run', 0.25, true); });
    bus.on('flameLow', () => { this.low = true; this.heartAt = 0; }); bus.on('beaconLit', (b) => { this.low = false; this.lit = Math.max(this.lit, b.index + 1); this.total = b.total; this.last1 = this.lit >= b.total - 1; if (this.lit >= b.total - 2 && ctx.game.mode !== 'freeroam') { this.wide = true; if (this.part !== 'D1') this.cue = 'D1'; } });
    bus.on('flameOut', () => { this.low = false; this.silence(1.4); this.mode = 'off'; }); bus.on('respawn', (r) => { if (r.reason !== 'restart') return; this.low = false; this.last1 = false; this.lit = ctx.game.nextBeacon || 0; this.count = 0; this.cue = ''; this.wide = this.lit >= this.total - 2; if (this.mode !== 'run') this.pickMode(); });
  }
  async load(url: (f: string) => string) {
    this.url = url; const r = await fetch(url('music.json'), { cache: 'no-cache' }); const text = r.ok ? await r.text() : ''; if (!text.startsWith('{')) return; this.score = JSON.parse(text) as Score;
    for (const n in this.score.sections) for (const s in this.score.sections[n].stems) if (!this.stems.has(s)) { const node = this.e.ac.createGain(); node.gain.value = 0; node.connect(this.fades); this.stems.set(s, { node, g: new Glide(node.gain, 0.35), on: 0 }); }
    this.pickMode(); for (const n of ['C1', 'A1', 'C2', 'A2', 'B1', 'F1', 'D1']) for (const f of Object.values(this.score.sections[n]?.stems ?? {})) await this.fetch(f).catch((e) => this.ctx.warn('music ' + f, e));
  }
  /** How loud an instrument should be now, 0..1. */
  private level(n: string): number {
    let on = this.sounding.has(n) ? 1 : 0; const flow = this.ctx.player.flow;
    if (on && this.part !== 'F1' && this.part[0] !== 'C') { const e = ENTER.find((x) => x[0] === n); on = !e || this.lit >= e[1] || flow > e[2] ? 1 : 0; if (n === 'brush') on *= 0.55 + 0.45 * clamp(flow * 1.3); if (this.low && n !== 'piano' && n !== 'strings') on *= 0.25; }
    return on;
  }
  private async fetch(f: string) { if (!this.raw.has(f)) { const r = await fetch(this.url(f), { cache: 'no-cache' }); if (!r.ok) throw new Error('HTTP ' + r.status); this.raw.set(f, await r.arrayBuffer()); } return this.raw.get(f)!; }
  /** True once every wanted instrument of a section is decoded. Only the section that plays and the one after it are kept. */
  private ready(n: string): boolean {
    let ok = true; const st = this.score!.sections[n].stems;
    for (const k in st) { if (!this.wanted(n, k)) continue; const f = st[k], b = this.bufs.get(f); if (b instanceof AudioBuffer || b === null) continue; ok = false; if (b) continue;
      this.bufs.set(f, this.fetch(f).then((d) => this.e.ac.decodeAudioData(d.slice(0))).then((a) => { this.bufs.set(f, a); return a; }).catch((e) => { this.ctx.warn('music ' + f, e); this.bufs.set(f, null); return null; })); }
    return ok;
  }
  /** Instruments that can come in during this section. The calm pieces are played by a different small group each time. */
  private wanted(n: string, stem: string): boolean {
    if (n === 'F1') return true; if (n[0] === 'C') return this.group.includes(stem);
    const e = ENTER.find((x) => x[0] === stem); return !e || this.lit >= e[1] - 2 || this.ctx.player.flow > e[2] - 0.35;
  }
  private pickMode() {
    const m = this.ctx.game.mode; if (m === 'title' || m === 'freeroam') { if (this.mode !== 'calm') this.go('calm', 0.8, this.mode === 'off'); } else if (m === 'play' && this.mode !== 'run') this.go('run', 0.5, true); else if (m === 'results' && this.mode === 'off') this.go('calm', 2, true); else if (m === 'boot') this.silence(0.5);
  }
  private go(mode: 'calm' | 'run' | 'final', fade: number, now: boolean) {
    if (this.mode === mode && mode !== 'run') return; this.mode = mode; this.nextPart = ''; this.cue = ''; this.cut = false; this.count = 0; const t = this.e.ac.currentTime;
    if (now || !this.part) { this.silence(fade); this.nextAt = t + fade * 0.8; this.part = ''; }
  }
  private silence(fade: number, t = this.e.ac.currentTime) { for (const l of this.live) { try { l.src.stop(t + fade * 1.6); } catch { /* over */ } } const old = this.fades, node = this.e.ac.createGain(); old.gain.setTargetAtTime(0, t, fade / 3); setTimeout(() => old.disconnect(), (fade + t - this.e.ac.currentTime) * 1000 + 1500); node.connect(this.top); this.fades = node; for (const s of this.stems.values()) { const n = this.e.ac.createGain(); n.gain.value = 0; n.connect(node); s.node = n; s.g = new Glide(n.gain, 0.35); s.on = 0; } this.live.length = 0; this.part = ''; }
  /** The great lamp: the finale's first chord falls on the burst of its fire. */
  private finale(hit: number) { this.mode = 'final'; this.nextPart = ''; this.cue = ''; this.cut = false; this.count = 0; this.silence(0.2, hit - 0.03); this.nextAt = hit; }
  /** What comes next: the theme, its answer, the shadow (B). The wide part (D) is kept for the tower roof, two lamps before the end: from there it is a dive of about 17 s to the great lamp, whatever the time before. */
  private choose(): string {
    if (this.mode === 'calm') return this.last === 'C1' ? 'C2' : 'C1'; if (this.mode === 'final') return 'F1';
    const n = this.count++; if (this.wide) return this.last === 'D1' && !this.last1 ? 'A2' : 'D1'; const seq = ['A1', 'A2', 'B1', 'A2']; return seq[n % seq.length];
  }
  /** Time of the next bar line. */
  private bar(t: number) { const s = this.score!; if (!this.part) return t; return this.startAt + Math.ceil((t - this.startAt + 0.02) / s.bar) * s.bar; }

  update(dt: number) {
    const s = this.score, ac = this.e.ac, t = ac.currentTime; if (!s || this.mode === 'off') return;
    if (!this.nextPart) {
      this.nextPart = this.choose(); if (this.nextPart[0] === 'C') this.group = GROUPS[this.pass++ % GROUPS.length];
      for (const k of [...this.bufs.keys()]) if (!k.includes(this.nextPart + '_') && !(this.part && k.includes(this.part + '_')) && !k.includes('F1_')) this.bufs.delete(k);
    }
    if (this.last1 && this.mode === 'run') this.ready('F1');   // one lamp to go: have the finale at hand
    if (this.lit >= this.total - 3 && this.mode === 'run' && this.part !== 'D1') this.ready('D1');
    // the wide part does not wait for the end of the section: it cuts in on the next bar line
    if (this.cue && this.mode === 'run') { if (!this.part || this.part === this.cue) { if (!this.part) this.nextPart = this.cue; this.cue = ''; } else if (this.ready(this.cue)) { const at = this.bar(t + 0.25); this.cut = this.nextAt - at > s.bar * 0.5; if (this.cut) this.nextAt = at; this.nextPart = this.cue; this.cue = ''; this.count = 1; } }
    const b = this.ready(this.nextPart);
    if (t > this.nextAt - LOOK && b) {
      // on time, or as soon as it is there
      const pre = s.pre ?? 0, at = Math.max(this.nextAt, t + 0.03 + pre), sec = s.sections[this.nextPart]; for (let i = this.live.length - 1; i >= 0; i--) if (this.live[i].end < t) this.live.splice(i, 1);
      if (this.cut) { this.cut = false; this.silence(0.3, at - 0.02); }
      const fresh = !this.part;
      this.sounding.clear();
      for (const n in sec.stems) { const a = this.bufs.get(sec.stems[n]); if (!(a instanceof AudioBuffer)) continue; const src = ac.createBufferSource(); src.buffer = a; src.connect(this.stems.get(n)!.node); src.start(at - pre); this.live.push({ src, end: at + sec.dur }); this.sounding.add(n); }
      this.last = this.part = this.nextPart; this.startAt = at; this.nextAt = at + sec.len; this.nextPart = ''; if (this.mode === 'final') { this.mode = 'calm'; this.last1 = false; }
      if (fresh) for (const [n, st] of this.stems) { st.on = this.level(n); st.node.gain.setValueAtTime(st.on, t); st.g.to(st.on, t); }   // nothing before it: the first chord comes at full strength
    }
    // a lone piano is lifted a little, so that running does not bury it
    let n = 0; for (const st of this.stems.values()) n += st.on > 0.1 ? 1 : 0; this.lift.to(this.part === 'F1' ? 1.12 : this.part[0] === 'C' ? 1 : 1.5 - 0.5 * clamp((n - 1) / 5), t);
    // instruments come and go on bar lines
    if (!s.sections[this.part]) return;
    for (const [n, st] of this.stems) {
      const v = this.level(n); if (Math.abs(v - st.on) > 0.03) { const at = this.bar(t); st.g.to(v, Math.max(t, v > st.on ? at - 0.25 : at), 0.25); st.on = v; }
    }
    // the low flame beats in time with the music
    if (this.low && this.ctx.game.mode === 'play') { const every = this.ctx.game.flame < 0.1 ? s.beat : s.beat * 2; if (!this.heartAt || this.heartAt < t - 1) this.heartAt = this.startAt + Math.ceil((t - this.startAt) / s.beat) * s.beat; if (t > this.heartAt - 0.12) { this.e.play('heart', { at: Math.max(0, this.heartAt - t), g: 0.7 + 0.6 * (1 - this.ctx.game.flame / 0.25), bus: 'game', prio: 3 }); this.heartAt += every; } }
  }
  /** The answer to a lamp: a phrase that climbs with every lamp of the chain, from the first half beat after the burst of fire (`hit`, audio clock). The great lamp gets the finale itself. */
  answer(i: number, great: boolean, hit: number) {
    if (great && this.ctx.game.mode !== 'freeroam' && this.score) { this.finale(hit); return; }
    const e = this.e, t = e.ac.currentTime, beat = (this.score?.beat ?? 0.6) / 2; let at = hit - t; if (this.part && this.score) at = Math.max(0, Math.ceil((hit - 0.03 - this.startAt) / beat) * beat + this.startAt - t);
    const base = Math.min(3, Math.floor(i / 4)), shapes = [[0, 2, 4, 5], [0, 3, 4, 7], [2, 4, 5, 7], [0, 2, 5, 7]], up = shapes[i % 4];
    for (let k = 0; k < up.length; k++) { const when = t + at + k * beat * (k === 3 ? 1 : 0.5), deg = this.fit(Math.min(7, up[k]), when), oct = base > 1 && k > 1 ? 2 : 1; e.play('note', { v: deg, rate: oct, at: at + k * beat * (k === 3 ? 1 : 0.5) + between(0, 0.008), g: (0.78 + 0.15 * k) / Math.sqrt(oct), pan: -0.3 + 0.2 * k, bus: 'game', send: 0.45, prio: 4 }); }
  }
  /** The nearest beacon note that belongs to the harmony at that moment. */
  fit(deg: number, when: number): number {
    const sec = this.score?.sections[this.part], bad = sec?.rubs?.[clamp(Math.floor((when - this.startAt) / (this.score!.bar / 2)), 0, sec.rubs.length - 1)]; if (!bad) return deg;
    for (const d of [0, -1, 1, -2, 2]) { const n = deg + d; if (n >= 0 && n < 8 && !bad.includes(n)) return n; } return deg;
  }
  /** The first beat of the running piece at or after this moment. */
  onBeat(t: number): number { const s = this.score; return this.part && s ? this.startAt + Math.ceil((t - this.startAt) / s.beat) * s.beat : t; }
  /** For the offline renderer: wait until the next section is decoded. */
  pending(): Promise<unknown> | null { const p = [...this.bufs.values()].filter((b) => b instanceof Promise); return p.length ? Promise.all(p) : null; }
  /** For tests. */
  get info() { return { mode: this.mode, part: this.part, startAt: this.startAt, nextAt: this.nextAt, lit: this.lit, on: Object.fromEntries([...this.stems].map(([n, s]) => [n, +s.on.toFixed(2)])) }; }
}
