// Teaching hints: one key and Glim doing the move, just under the robot. Owner: ui.
import type { GameContext } from '../core/types';
import { h } from './dom';
import { drawMove, LEAP, MOVES, sizeCanvas } from './figure';
import { forward, keysFor } from './keys';

/** Names other modules use for the same move. */
export const ALIAS: Record<string, string> = { run: 'move', mantle: 'climb', superleap: 'leap', charge: 'leap', wallslide: 'walljump', awning: 'bounce', airhop: 'hop' };
/** One plain word to every picture: a beginner has never seen these moves. */
const WORDS: Record<string, string> = { move: 'Run', look: 'Look around', jump: 'Hold: jump higher', hop: 'Jump again in the air', wallrun: 'Run along the wall', walljump: 'Jump off the wall', vault: 'Keep running: over it', climb: 'Keep running: climb up', bounce: 'Bounce: land on it', slide: 'Slide under it', roll: 'Roll: keep your speed', dash: 'Dash in the air', restart: 'Back to your lamp' };

/** A card can be read before the next one comes: it stays this long, or until the player has used its key. */
const READ = 2.5, LONGER = 1, KEY: Record<string, string> = { jump: 'jump', hop: 'jump', wallrun: 'jump', walljump: 'jump', leap: 'charge', slide: 'slide', roll: 'slide', dash: 'dash', restart: 'restart' };

export class Hints {
  /** Seconds the card has been up, whether its key was used since, and what is wanted after it ('' = nothing, null = no change). */
  private up = 0; private used = false; /** Above 0: the player is doing this very move, the key is down or he is still in the air from it. */ private doing = 0; private live = false; private next: string | null = null;

  readonly el = h('div', 'hint soft'); private canvas = h('canvas'); private keys = h('div', 'keys'); private presses: HTMLElement[] = [];
  /** Until the first finished run: more time to read, and a card does not go at once because its key was hit by chance. */
  private get first() { const g = this.ctx.services.game as { firstRun?: boolean; hasFinished?: boolean } | undefined; return g?.firstRun ?? !g?.hasFinished; }
  private stays: HTMLElement[] = []; private id = ''; private t = 0; private lastDraw = 0; private hold = 0; private device = ''; private down = false; private lit = false;
  private still = matchMedia('(prefers-reduced-motion: reduce)');
  private card: { w: number; h: number } | null = null; private size: ReturnType<typeof sizeCanvas> | null = null;
  constructor(private ctx: GameContext) { this.el.append(h('div', '', this.canvas, this.keys)); }
  /** Size of the card in pixels while it is up. Measured once per card. */
  get box() { return this.id && !this.hold ? (this.card ??= { w: this.el.offsetWidth, h: this.el.offsetHeight }) : null; }
  /** A card is up, or one is just making room for the next. */
  get busy() { return !!this.id; }
  /** Was the key of the last card used while it was up? */
  get wasUsed() { return this.used; }
  /** The card that is up. */
  get which() { return this.hold ? '' : this.id; }
  /** The key of the card is down, or he is still in the air from it: now nothing may change. */
  get inUse() { return !!this.id && this.doing > 0; }
  /** The picture is measured once, not in every frame: asking for a size makes the browser lay out the page. */
  resize() { this.size = this.card = null; }
  /** `now`: it cannot wait, the card that is up makes room at once. */
  show(raw: string | null, now = false) {
    const id = raw ? ALIAS[raw] ?? raw : '';
    if (id && !MOVES[id] && id !== 'restart') return;
    if (!this.id || (this.hold && id)) { if (!this.id && id) this.open(id); else this.next = id; return; }
    if (id === this.id) { this.next = null; return; }
    this.next = id; if (now) { this.el.classList.remove('on'); this.hold = 0.12; } else this.turn();
  }
  /** Is the card read or used? Then it makes room. */
  private turn() {
    if (this.next === null || this.hold || this.doing > 0) return; const first = this.first, ends = this.id === 'move' || this.id === 'look' ? 1.2 : first ? READ + LONGER : READ;
    if (this.used && first && this.id !== 'restart' && this.id !== 'move' && this.id !== 'look' && this.up < 2.2) return;
    if (this.used || this.id === 'move' || this.id === 'look') { if (this.used || this.up >= ends) { this.el.classList.add('done'); this.hold = 0.45; } } // warm keys: that was it
    else if (this.up >= ends) { this.el.classList.remove('on'); this.hold = 0.2; }
  }
  private open(id: string) {
    this.up = this.doing = 0; this.used = this.live = false; this.next = null;
    this.id = id; this.t = 0; this.hold = 0; this.lastDraw = -1; this.size = this.card = null; this.device = this.ctx.input.device; this.el.classList.remove('done'); this.canvas.hidden = !MOVES[id]; this.el.classList.toggle('wide', id === 'leap');
    this.fill(); this.el.classList.add('on');
  }
  private fill() {
    this.card = null; this.down = false; const id = this.id, word = (t: string) => h('span', '', t), keys = this.keys; keys.classList.toggle('two-lines', id === 'leap'); this.stays = []; this.lit = false;
    const k = keysFor(this.ctx, id); this.presses = k.classList.contains('press') ? [k] : [...k.querySelectorAll<HTMLElement>('.press')];
    if (id === 'leap') { const w = forward(this.ctx); this.stays = [w]; keys.replaceChildren(h('div', '', word('Hold'), k), h('div', '', word('then'), w, word('and let go'))); } // in the order of doing. Forward from the start makes him run while he charges, and he flies the wrong way
    else keys.replaceChildren(k, ...(WORDS[id] ? [word(WORDS[id])] : []));
  }
  clear() { this.id = ''; this.hold = this.doing = 0; this.next = null; this.el.classList.remove('on', 'done'); }
  /** dt: time of the game, for the little figure. real: time of the player, for reading. */
  update(dt: number, real = dt) {
    if (!this.id) return;
    if (this.hold && (this.hold -= real) <= 0) { const n = this.next; this.clear(); if (n) this.open(n); return; }
    const p = this.ctx.player, held = !!KEY[this.id] && !!this.ctx.services.input?.held?.(KEY[this.id]);
    this.up += real; if (!this.used && this.up > 0.4 && held) this.used = true; if (held) this.doing = 0.12; else if (this.doing > 0 && p.grounded) this.doing -= real; this.turn(); // a moment longer: he leaves the ground just after the key
    if (this.device !== this.ctx.input.device) { this.device = this.ctx.input.device; this.fill(); }
    const m = MOVES[this.id]; if (!m) return; this.t += dt;
    // He is charging: the card goes with him, forward lights up when it is time for it, and he flies when the player flies.
    if (this.id === 'leap') { if (p.charge > 0) { this.live = true; this.t = LEAP.hold + Math.min(1, p.charge); } else if (this.live) { this.live = false; this.t = p.grounded ? 0 : LEAP.go; this.lastDraw = -1; } }
    if (Math.abs(this.t - this.lastDraw) < 0.03 && this.lastDraw >= 0) return; this.lastDraw = this.t;
    const c = (this.size ??= sizeCanvas(this.canvas)), t = this.still.matches && !this.live ? m.T * 0.45 : this.t % m.T; drawMove(c.g, this.id, t, c.w, c.h, c.dpr);
    let d = false; for (const [a, b] of m.press) if (t >= a && t < b) d = true;
    if (this.id === 'move') d = false; if (d !== this.down) { this.down = d; for (const p of this.presses) p.classList.toggle('down', d); }
    if (m.then) { const l = t >= m.then[0] - 1e-6 && t < m.then[1]; if (l !== this.lit) { this.lit = l; for (const w of this.stays) w.classList.toggle('down', l); } }
  }
}
