// Sound module: loads the banks early, starts after the first key or click, follows settings, pause and hidden tab. Owner: audio. See docs/AUDIO.md.
import { Vector3, type Object3D } from 'three';
import type { CreateModule, GameContext } from '../core/types';
import { Engine, between, clamp, rnd, smooth, type BusName, type Voice } from './engine';
import { City } from './city';
import { Moves } from './moves';
import { Music } from './music';
import { A } from './tuning';

const TUNED = ['body', 'steps', 'moves', 'wind', 'city', 'game', 'music'] as const satisfies readonly BusName[];

/** Seconds from the start of the file to the burst of the fire: [lamp, great lamp]. */
const HIT = [0.095, 0.2];
/** Light, flame and sparks (game, fx) are at their height this long after `beaconFire`. */
const LIGHT = 0.08;

/** What the short slow motion at a lamp costs, plus half the time a far lamp needs to light up: the notes of the closing scene meet the lights. */
const LAG = 0.08;

const MEDAL = ['none', 'bronze', 'silver', 'gold', 'glim'];

/** Everything that sounds, on any audio context. Also used by the offline renderer. */
export class Sound {
  readonly e: Engine; readonly moves: Moves; readonly city: City; readonly music: Music; private medal = ''; private quiet = 0; private later: (Voice | null)[] = []; private lamps: { d: number; sides: number[] }[] = [];
  private fire: { index: number; great: boolean; pos: Vector3; left: number; sum: number; set: boolean; v: Voice | null } | null = null; private fly = 0.26; private fullAt = -9; private glowOn = false; private glowGap = 9; private greatAt = -99; private windows = Infinity; private trialWas: unknown = null; private lastTrial: unknown; private ghost: Object3D | null = null; private ghostD = 99; private ghostT = 0; private v = new Vector3();
  constructor(private ctx: GameContext, ac: BaseAudioContext) {
    this.e = new Engine(ac); this.moves = new Moves(ctx, this.e); this.city = new City(ctx, this.e, this.moves); this.music = new Music(ctx, this.e); const e = this.e, { bus } = ctx;
    bus.on('beaconLit', (b) => { e.play('lit_flick', { bus: 'game', send: 0.2, prio: 4 }); this.fire = { index: b.index, great: b.index === b.total - 1, pos: b.pos, left: this.fly + ctx.time.dt / 2, sum: 0, set: false, v: null }; });
    bus.on('beaconFire', (b) => { const f = this.fire; if (f && f.index === b.index && f.set) { if (Math.abs(f.sum - this.fly) > 0.04) this.fly = clamp(f.sum, 0.05, 1); } else this.ignite(b.index, b.great, b.pos, 0); this.fire = null; });
    // a roll in time that fills the waiting charge at once: two bright notes on top of the clean landing
    bus.on('chargeFull', () => { this.fullAt = e.ac.currentTime; });
    bus.on('land', (v) => { const t = e.ac.currentTime; if (v.perfect && t - this.fullAt < 0.02) [5, 7].forEach((d, i) => e.play('note', { v: this.music.fit(d, t + 0.13 + i * 0.09), rate: 2, at: 0.13 + i * 0.09, g: 0.5 + 0.12 * i, pan: -0.12 + 0.24 * i, bus: 'game', send: 0.45, prio: 4 })); });
    bus.on('collect', () => e.play('collect', { bus: 'game', lp: 3800, g: 0.95, send: 0.4, prio: 4 }));
    bus.on('flameOut', () => e.play('flame_out', { bus: 'game', send: 0.3, prio: 5 }));
    bus.on('uiHover', () => { if (e.ac.currentTime > this.quiet) e.play('ui_hover', { bus: 'ui', rate: 1 }); }); bus.on('uiClick', () => { if (!e.play('ui_click', { bus: 'ui' })) this.missed = performance.now(); });
    bus.on('runStart', () => e.play('ui_start', { bus: 'game', g: 0.8, send: 0.2, prio: 4 }));
// the answer of the city: the lamps along the Promenade light outwards from the great one, then the bridge glitters (same moments as in game/stage.ts)
    bus.on('mode', (m) => {
      if (m.to === 'finish') {
        const near = [1, 3, 4, 5, 6, 4, 5]; this.lamps.forEach((l, i) => { for (const s of l.sides) this.later.push(e.play('note', { v: near[Math.min(i, 6)], rate: i > 4 ? 2 : 1, at: 0.7 + LAG + l.d / 60 + (s > 0 ? 0.018 : 0), g: 0.42 * Math.pow(0.9, i), pan: s * Math.min(0.9, 0.25 + l.d / 110), bus: 'game', send: 0.6, prio: 4 }), e.play('lit_flick', { at: 0.7 + LAG + l.d / 60, g: 0.22 * Math.pow(0.85, i), pan: s * Math.min(0.9, 0.25 + l.d / 110), bus: 'game', send: 0.5, prio: 1 })); });
        for (let i = 0; i < 12; i++) this.later.push(e.play('note', { v: [6, 4, 3][Math.floor(rnd() * 3)], rate: 2, at: 1.4 + LAG + i * 0.21 + rnd() * 0.12, g: 0.1 + 0.07 * rnd(), pan: 0.1 + 0.07 * i, bus: 'game', send: 0.8, prio: 0 }));
        this.greatAt = e.ac.currentTime; this.windows = this.greatAt + 2.5;
      } else if (m.to === 'results' && this.medal) {
        // one note with every medal wick that lights up on the plate (ui: 0.55 s, then every 0.32 s), in the harmony of that bar of the finale
        const n = MEDAL.indexOf(this.medal); (n < 1 ? [3] : [2, 3, 6, 7].slice(0, n)).forEach((v, i, all) => { const end = i === all.length - 1; this.later.push(e.play('note', { v, at: 0.55 + i * 0.32, g: n < 1 ? 0.4 : 0.7 + 0.08 * i, pan: -0.2 + 0.13 * i, bus: 'ui', send: 0.35, prio: 5 })); if (end && n > 2) this.later.push(e.play('collect', { at: 0.6 + i * 0.32, g: 0.5, lp: 3800, bus: 'ui', send: 0.5, prio: 4 })); }); this.quiet = e.ac.currentTime + 0.5 + 0.32 * n; this.medal = '';
      }
    });
    bus.on('runFinish', (r) => { this.medal = r.medal; });
    // the cut to the railing: a flock goes up beside the lamp (fx: birds.lift)
    bus.on('respawn', (r) => { if (r.reason === 'teleport' && ctx.game.mode === 'finish' && e.ac.currentTime - this.greatAt < 5) [0, 0.14, 0.33].forEach((at, i) => this.later.push(e.play('wings', { at, g: 0.8 - 0.15 * i, rate: between(0.92, 1.08), pan: [-0.35, 0.3, 0.05][i], bus: 'city', send: 0.3, prio: 3 })));
      if (r.reason === 'restart') { this.windows = Infinity; for (const v of this.later) e.stop(v, 0.2); this.later.length = 0; } });
  }
  /** The lamp catches fire: roar, music stepping back for it, and the answer of the music, all from one moment. `at` = seconds until the roar starts. */
  private ignite(index: number, great: boolean, pos: Vector3, at: number) {
    const e = this.e, t = e.ac.currentTime + at; e.duck(A.duckBeacon.v * (great ? 1.4 : 1), 0.25, 1.1, t, great ? 0 : 0.7);
    this.music.answer(index, great, t + HIT[great ? 1 : 0]); return e.play(great ? 'great_fire' : 'beacon_fire', { at, g: great ? 1.5 : 1.6, bus: 'game', pos: great ? null : pos, ref: 14, send: 0.4, prio: 5 });
  }
  /** Light, fire and sound of a lamp in the same instant: the flame needs a fixed time from the chest to the lamp, so the roar can start ahead by its own rise and the delay of the sound card. */
  private aim(stop: boolean) {
    const f = this.fire; if (!f) return; const { time, game } = this.ctx;
    if (stop) { if (f.set && f.v) { this.e.stop(f.v, 0.02); f.set = false; f.v = null; } return; }
    f.sum += time.gameDt; f.left -= time.gameDt; if (f.set) { if (f.left < -0.5) this.fire = null; return; }
    const ac = this.e.ac as AudioContext, late = Math.min(0.12, (ac.baseLatency || 0) + (ac.outputLatency || 0)), lead = HIT[f.great ? 1 : 0] - LIGHT + late, wait = f.left / Math.max(0.2, time.scale) - lead;
    if (wait > time.dt * 1.5) return; if (game.beacons[f.index] && !game.beacons[f.index].lit) { this.fire = null; return; }
    f.set = true; f.v = this.ignite(f.index, f.great, f.pos, Math.max(0, wait));
  }
  /** The nearest firefly not found yet rings very softly each time it lights up: two tiny notes, its own pair, that fit the music. */
  private glow(dt: number) {
    const f = this.ctx.services.game?.fireflyNear as { pos: Vector3; distance: number; on: number } | null | undefined, m = this.ctx.game.mode; this.glowGap += dt;
    if (!f || f.distance > 20 || f.on < 0.4 || (m !== 'play' && m !== 'freeroam')) { this.glowOn = false; return; } if (this.glowOn || f.on < 0.6 || this.glowGap < 0.6) return;
    this.glowOn = true; this.glowGap = 0; const e = this.e, t = e.ac.currentTime, own = Math.abs(Math.round(f.pos.x / 6) + Math.round(f.pos.z / 6)) % 3, g = A.firefly.v * Math.sqrt(1 - f.distance / 20);
    [own + 2, own + 4].forEach((d, i) => e.play('note', { v: this.music.fit(Math.min(7, d), t + i * 0.12), rate: 2, at: i * 0.12, g: g * (i ? 0.7 : 1), lp: 5200, bus: 'game', pos: f.pos, ref: 8, send: 0.5, prio: 1 }));
  }
  /** Windows light up in Manhattan, 1.5 km away: a few drops of sound, high, soft and wide, in the harmony of that bar. */
  private skyline() {
    const e = this.e, t = e.ac.currentTime, m = this.ctx.game.mode; if (t < this.windows) return; this.windows = Infinity; if (m !== 'finish') return;
    for (let i = 0; i < 16; i++) { const at = 0.12 + 2.3 * Math.pow((i + rnd()) / 16, 0.8); this.later.push(e.play('note', { v: this.music.fit([5, 3, 7, 4, 5, 2][Math.floor(rnd() * 6)], t + at), rate: 2, at, g: 0.05 + 0.08 * Math.sin((Math.PI * (i + 0.5)) / 16), lp: 4200, pan: -0.75 + 1.3 * rnd(), bus: 'game', send: 0.9, prio: 0 })); }
  }
  /** Trials in free roam: a call when one starts; beaten or a new best time gets a closing chord after the phrase of the lamp. */
  private trials() {
    const g = this.ctx.services.game, e = this.e; if (!g) return; const now = g.trial ?? null, last = g.lastTrial ?? null; if (this.lastTrial === undefined) this.lastTrial = last;
    if (now && !this.trialWas) e.play('ui_start', { bus: 'game', g: 0.6, send: 0.2, prio: 4 }); this.trialWas = now; if (last === this.lastTrial) return; this.lastTrial = last; if (!last || this.ctx.game.mode !== 'freeroam') return;
    const t = e.ac.currentTime, at = this.music.onBeat(t + 1.25) - t, up = last.beat ? [0, 2, 3, 5, 7] : last.newBest ? [3, 5] : []; up.forEach((d, i) => e.play('note', { v: this.music.fit(d, t + at), rate: i > 2 ? 2 : 1, at: at + i * 0.045, g: 0.85 - 0.08 * i, pan: -0.24 + 0.12 * i, bus: 'game', send: 0.5, prio: 5 }));
    if (last.beat) { e.duck(4, 0.5, 1.2, t + at); e.play('collect', { at: at + 0.24, g: 0.55, lp: 3800, bus: 'game', send: 0.5, prio: 4 }); }
  }
  /** The ghost runs past, or you pass him: a breath of air at the moment he is nearest. */
  private pass(dt: number) {
    this.ghostT += dt; const m = this.ctx.game.mode; if (m !== 'play') return; if (!this.ghost) { if (this.ghostT > 1) { this.ghostT = 0; this.ghost = this.ctx.scene?.getObjectByName('ghost') ?? null; this.ghost = this.ghost?.getObjectByName('flame') ?? this.ghost; } return; }
    const whoosh = (d: number) => { if (d < 6 && this.ghostT > 1.5) { this.ghostT = 0; this.e.play('pass', { g: (0.35 + 0.65 * smooth(this.near, 1.5, 9)) * (1 - d / 7), rate: between(0.93, 1.07), pos: this.v, ref: 5, bus: 'game', send: 0.35, prio: 2 }); } this.near = 0; };
    // he fades out when you run through him: that is the pass as well
    let o: Object3D | null = this.ghost; for (; o; o = o.parent) if (!o.visible) { if (this.near > 1.5 && this.ghostD < 3) whoosh(this.ghostD); this.near = 0; this.ghostD = 99; return; }
    const d = this.v.setFromMatrixPosition(this.ghost.matrixWorld).distanceTo(this.ctx.player.renderPos), was = this.ghostD, v = (was - d) / Math.max(dt, 0.004); this.ghostD = d;
    if (was < 90) { if (v > 1.5) this.near = Math.min(12, Math.max(this.near * 0.97, v)); else if (v < 0 && this.near > 1.5) whoosh(d); }
  }
  private near = 0; private missed = -9999;
  /** Banks in the order they matter. */
  async load(url: (f: string) => string, decoder: BaseAudioContext) {
    await this.e.load(url, ['core1', 'core2'], decoder); if (performance.now() - this.missed < 400) this.e.play('ui_click', { bus: 'ui' }); this.e.addRooms(['ir_street', 'ir_garden', 'ir_roof']); this.moves.start(); // the key that woke the sound is heard as well
    await this.e.load(url, ['game1', 'game2'], decoder); await this.route().catch(() => { /* no lamps, no notes */ }); await Promise.all([this.e.load(url, ['city1', 'city2'], decoder).then(() => this.city.start()), this.music.load(url)]);
  }
  /** Lamps of the finale, grouped by distance from the great lamp. */
  private async route() {
    const r = await (await fetch(new URL('level/route.json', document.baseURI))).json(), g = r.beacons[r.beacons.length - 1].pos as number[], m = new Map<number, number[]>();
    for (const [x, , z] of r.finale?.lamps ?? []) { const d = Math.round(Math.hypot(x - g[0], z - g[2])); if (!m.has(d)) m.set(d, []); m.get(d)!.push(x < g[0] ? -1 : 1); } this.lamps = [...m].map(([d, sides]) => ({ d, sides })).sort((a, b) => a.d - b.d);
  }
  update(dt: number) {
    const { store, game } = this.ctx, s = store.settings, e = this.e, now = e.ac.currentTime, m = game.mode; e.volumes(s.volMaster, s.volMusic, s.volSfx, now);
    for (const n of TUNED) e.busLevel(n, A[n].v, now); e.echoLevel(A.reverb.v, now);
    const stop = m === 'paused' || m === 'boot'; e.worldLevel(stop ? 0 : m === 'results' ? 0.6 : 1, now); e.musicTone(m === 'paused' ? 650 : 20000, now); e.musicDim(m === 'paused' ? 0.4 : m === 'freeroam' ? 1 - 0.8 * this.city.radio : 1, now);
    this.aim(m === 'paused'); this.glow(dt); this.skyline(); this.trials(); this.pass(dt); this.moves.update(dt); this.city.update(dt, !stop); this.music.update(dt);
  }
}

const create: CreateModule = (ctx) => {
  const muted = ctx.params.get('mute') === '1' || typeof AudioContext === 'undefined'; let sound: Sound | null = null, ac: AudioContext | null = null, failed = false;
  if (muted) return { name: 'audio' };
  const url = (f: string) => new URL('audio/' + f, document.baseURI).href;
  // Fetch early into the browser's cache; decode and connect when the browser allows sound.
  const early = (async () => {
    const [bank, ...raw] = await Promise.all(['bank.json', 'core1.webm', 'core2.webm', 'game1.webm', 'game2.webm'].map((f) => fetch(url(f), { cache: 'no-cache' }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)));
    if (!bank || typeof OfflineAudioContext === 'undefined') return; try { Engine.earlyBank = JSON.parse(new TextDecoder().decode(bank)); } catch { return; }
    const oac = new OfflineAudioContext(2, 128, 48000); raw.forEach((b, i) => { if (!b) return; const p = oac.decodeAudioData(b); p.catch(() => { /* load() tries again */ }); Engine.early.set(['core1', 'core2', 'game1', 'game2'][i], p); });
  })().catch(() => { /* load() tries again */ });
  const wake = () => {
    if (failed) return;
    if (!ac) {
      try { ac = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 }); } catch { try { ac = new AudioContext(); } catch (e) { failed = true; ctx.warn('audio', e); return; } }
      sound = new Sound(ctx, ac); ctx.services.audio = { sound, ac, get level() { return ac!.state; } };
      early.then(() => sound!.load(url, ac!)).catch((e) => ctx.warn('audio load', e));
    }
    if (ac.state !== 'running' && !document.hidden) ac.resume().catch(() => { /* the next key tries again */ });
  };
  for (const t of ['pointerdown', 'mousedown', 'keydown', 'touchend'] as const) addEventListener(t, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!ac) return; if (document.hidden) void ac.suspend(); else void ac.resume().catch(() => {}); });
  ctx.bus.on('settings', () => { /* read every frame */ });
  return {
    name: 'audio',
    update(dt) { if (sound && ac!.state === 'running') sound.update(dt); else if (!ac && (navigator as any).userActivation?.hasBeenActive) wake(); },
    dispose() { void ac?.close(); },
  };
};
export default create;
