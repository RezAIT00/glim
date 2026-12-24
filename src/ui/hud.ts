// What is on screen while playing: the lamp with the time, the beacon plate, the way to the next beacon, charge and hold-R. Owner: ui.
// Nothing here changes layout while playing: transforms and opacity only, digits are strips that slide.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { calm, clamp, clock, diff, ease, h, Mover, par, svg } from './dom';
import { keyFace, codeFor } from './keys';
import { Sign } from './sign';
import { Wick } from './wick';

class Digit { readonly el: HTMLElement; private strip = h('i'); private n = -1; constructor(max = 9) { for (let i = 0; i <= max; i++) { const s = h('span'); s.textContent = String(i); this.strip.append(s); } this.el = h('span', 'dig', this.strip); } set(n: number) { if (n === this.n) return; this.n = n; this.strip.style.transform = `translateY(${-n}em)`; } }
/** Nearer than this, and in plain sight, the lamp itself shows the way. Farther off the metres stay: a newcomer lost the thin beam against the sky. */
const NEAR = 25;
const V = new THREE.Vector3(), D = new THREE.Vector3(), C = new THREE.Vector3();
/** Heights above a lamp where its column of light is looked for. */
const TIGHT = 11, AGAIN = { name: 'Again' };
/** The dive from the Hotel Tower: the straight line to Columbia Heights leads past the diving board and down between the houses. LEVEL has measured the way that lands: to the end of the board, then to the roof in front of the lamp. */
const DIVE = { lamp: 'Columbia Heights', board: new THREE.Vector3(-3.2, 51.5, 63), roof: new THREE.Vector3(-50, 19, 66) };

/** One marker on the way: where it wants to be, where it is, and its small candle with the arrow. */
class Way {
  readonly el: HTMLElement; readonly wick = new Wick(1.5); private box: Mover; private arrow: Mover; private x = 0; private y = 0; o = 0; side = 1; over = false; off = false; private back = false; turn = 0; dist = 0; sx = 0; sy = 0;
  constructor(name: string, far?: HTMLElement) {
    const v = '<path d="M1.5 1L8 5L1.5 9" fill="none" stroke="#0d151e" stroke-opacity=".6" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M1.5 1L8 5L1.5 9" fill="none" stroke="#f5eedf" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>', arrow = h('div', 'arrow', svg('0 0 10 10', v), svg('0 0 10 10', v));
    this.wick.level(1); this.el = h('div', name, this.wick.el, arrow); if (far) this.el.append(far); this.box = new Mover(this.el); this.arrow = new Mover(arrow);
  }
  /** The lamp lies behind him: two arrows, a small turn is not enough. */
  behind(b: boolean) { if (b !== this.back) { this.back = b; this.el.classList.toggle('back', b); } }
  /** Glide to where it wants to be. A marker nobody sees yet starts there. `k`: its size. */
  step(em: number, dt: number, k = 1) {
    if (this.o < 0.02) { this.x = this.sx; this.y = this.sy; } else { const q = this.off ? 14 : 26; this.x = ease(this.x, this.sx, q, dt); this.y = ease(this.y, this.sy, q, dt); }
    const s = Math.sin(this.turn), c = Math.abs(Math.cos(this.turn)), r = em * (s > 0.1 && k === 1 ? Math.max(1.95, Math.min(1.5 / Math.max(c, 0.01), 2.2 / s) + 0.65) : 1.95); // outside the metres below the candle
    this.box.at(this.x, this.y, k); this.arrow.at(Math.cos(this.turn) * r, s * r, 1, this.turn); this.arrow.fade(this.off ? 1 : 0);
  }
  fade(to: number, dt: number) { this.o = ease(this.o, to, to > this.o ? 9 : 14, dt); if (this.o < 0.02 && !to) this.o = 0; this.box.fade(this.o); }
  farTo(y: number) { return Math.abs(y - this.y); }
  /** Go on from where the other one stands. */
  take(b: Way) { this.x = b.x; this.y = b.y; this.o = b.o; this.side = b.side; this.over = b.over; b.clear(); }
  clear() { this.o = 0; this.box.fade(0); }
}

export class Hud {
  readonly el = h('div', 'hud'); readonly wick = new Wick(TIGHT); readonly sign = new Sign();
  private meter: HTMLElement; private time: HTMLElement; private digits: Digit[] = []; private ten: Digit; private words = h('div', 'big soft');
  private foundT = 0; private phase: string | undefined; /** Size of the hint card while one is up (index.ts). */ card: () => { w: number; h: number } | null = () => null; /** Is a card up, or about to be? Then no sentence. */ busy: () => boolean = () => false; private way: Way; private then: Way; private cueWick: HTMLElement; private nextI = -1; private thenI = -1; private far = h('div', 'far soft'); private farN = -1; private hidden = true; private rayT = 0; private announce = 0; private rest = 0;
  private arc: Mover; private arcI: HTMLElement; private arcO = 0; private arcC = 0; private arcT = 0; private held = false; private arcK = -1; private ring: HTMLElement; private ringR: HTMLElement; private ringL: HTMLElement; private ringKey = h('span', 'key'); private ringO = 0; private ringK = -1;
  private found = h('div', 'found'); private foundText = h('span'); private shownTime = '?'; private em = 16; private flame = 1; private lampO: Mover; private w = 1; private hgt = 1; /** Left edge of the 2:1 frame, and the whole window. */ private left = 0; private all = 1; private full = false;
  private offer = h('div', 'offer soft'); private offerKey = h('span', 'key'); private offerName = h('span'); private offerTime = h('span', 'note'); private offered: unknown = null; private offerDev = ''; private lastTrial: unknown = null; private wonBefore = false; private parWas = 0;
  private tellText = h('div'); private tell = h('div', 'tell', this.tellText); private tellT = 0; private told = 0; private flyTold = false;
  constructor(private ctx: GameContext) {
    for (let i = 0; i < 4; i++) this.digits.push(new Digit(i === 1 ? 5 : 9)); this.ten = this.digits.shift()!;
    // m:ss.t with a second minute digit that only appears after ten minutes
    const [s1, s2, t1] = this.digits, m1 = this.ten, sep = (t: string) => { const e = h('b', 'sep'); e.textContent = t; return e; }; this.digits = [m1, s1, s2, t1];
    this.meter = h('div', 'meter', this.wick.el); this.time = h('div', 'time soft', h('b', '', m1.el), sep(':'), h('b', '', s1.el), h('b', '', s2.el), sep('.'), h('b', '', t1.el));
    const lamp = h('div', 'lamp', this.meter, this.time); this.lampO = new Mover(lamp);
    this.way = new Way('cue way1', this.far); this.then = new Way('cue then'); this.cueWick = this.way.wick.el;
    this.arcI = h('i'); const arc = h('div', 'arc', h('div', 'half', this.arcI), h('div', 'mark6')), half = arc.firstElementChild!; arc.style.fontSize = '100px'; this.arc = new Mover(arc);
    this.ringR = h('i'); this.ringL = h('i'); const what = h('span', 'what soft'); what.textContent = 'From the start'; this.ring = h('div', 'ring', h('div', 'spin', h('div', 'half', this.ringR), h('div', 'half l', this.ringL)), this.ringKey, what);
    this.found.append(h('div', 'soft', h('i', 'fly'), this.foundText));
    this.offer.append(this.offerKey, this.offerName, this.offerTime);
    this.el.append(lamp, this.tell, this.offer, this.sign.el, this.found, this.way.el, this.then.el, arc, this.ring);
    const bus = ctx.bus, S = ctx.services; this.told = Number(ctx.store.get('ui.flameTold', 0)) || 0; this.flyTold = !!ctx.store.get('ui.flyTold', 0);
    // The one sentence of the game, at the moment it becomes true: the flame starts to burn down. Until the first finished run, twice at most.
    bus.on('runStart', () => { if (ctx.game.mode !== 'play' || S.game?.hasFinished || this.told >= 2 || !ctx.store.settings.hints) return; this.tellLater = 8; });
    bus.on('beaconLit', () => { if (this.tellT > 0) this.tellT = 0.01; });
    bus.on('beaconLit', (e) => {
      const g = S.game, b = ctx.game.beacons[e.index]; if (!b) return; const lines: { text: string; warm?: boolean }[] = [];
      if (e.split > 0 && !g?.opening) { lines.push({ text: clock(e.split) }); if (e.delta !== null) lines.push({ text: diff(e.delta), warm: e.delta < 0 }); }
      if (g?.opening && ctx.game.beacons[e.index + 1] && !(ctx.game.beacons[e.index + 1] as any).opening) lines.push({ text: 'The clock starts' });
      if (e.index < e.total - 1) this.sign.show(b.name, `${e.index + 1} / ${e.total}`, lines, lines.length ? 3.2 : 2.6); // every lamp counts, the two teaching lamps too
      if (!calm()) this.meter.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { duration: 520, delay: 250, easing: 'ease-out' });
    });
    // The clock starts: the lamp and the time step forward once, so the eye learns where they live.
    bus.on('runStart', () => { if (calm()) return; this.time.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1.5)', offset: 0.35 }, { transform: 'none' }], { duration: 1300, easing: 'cubic-bezier(.4,0,.2,1)' }); this.meter.animate([{ transform: 'scale(1.3)' }, { transform: 'scale(1.3)', offset: 0.35 }, { transform: 'none' }], { duration: 1300, easing: 'cubic-bezier(.4,0,.2,1)' }); });
    bus.on('beaconNext', () => { this.announce = 3.4; this.rayT = 0; });
    bus.on('collect', (e) => { this.foundText.textContent = `Fireflies ${e.found} / ${e.total}`; this.foundT = 2.6; this.found.animate(calm() ? [{ opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }] : [{ opacity: 0, transform: 'translateY(.8em)' }, { opacity: 1, transform: 'none', offset: 0.1, easing: 'ease-out' }, { opacity: 1, transform: 'none', offset: 0.85 }, { opacity: 0, transform: 'translateY(-.5em)' }], { duration: 2600 }); });
    bus.on('chargeFull', () => { const jump = this.arcC < 0.9; this.full = true; arc.classList.add('full'); if (calm()) return; // a timed roll fills the rest at once: the ring jumps out, bright
      half.animate(jump ? [{ transform: 'scale(1.3)', filter: 'brightness(1.6)' }, { transform: 'none', filter: 'none' }] : [{ transform: 'scale(1.08)' }, { transform: 'none' }], { duration: jump ? 320 : 180, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
    const cost = h('span', 'cost'); this.time.append(cost);
    (bus.on as (n: string, f: (e: { seconds: number }) => void) => void)('retryCost', (e) => { cost.textContent = `+${e.seconds.toFixed(1)}`; cost.animate(calm() ? [{ opacity: 1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }] : [{ opacity: 0, transform: 'translateY(.5em)' }, { opacity: 1, transform: 'none', offset: 0.12 }, { opacity: 1, transform: 'none', offset: 0.75 }, { opacity: 0, transform: 'translateX(-.8em)' }], { duration: 1300, easing: 'ease-out' }); });
    bus.on('respawn', () => { this.way.o = this.then.o = 0; });
  }
  resize(w: number, hgt: number) { this.all = w; this.w = Math.min(w, 2 * hgt); this.hgt = hgt; this.left = (w - this.w) / 2; this.em = parseFloat(getComputedStyle(this.el).fontSize) || 16; }
  /** Screen x of a projected point, inside the frame. */
  private px(ndc: number) { return ((ndc + 1) / 2) * this.all - this.left; }
  /** Is anything between the eye (C) and the lamp, or a point `up` metres above it? */
  private blocked(p: THREE.Vector3, up: number) { D.copy(p); D.y += up; D.sub(C); const d = D.length(); return d > 3 && !!this.ctx.world.raycast(C, D.multiplyScalar(1 / d), d - 1.6, this.ctx.world.flagBit('nocam')); }
  /** Where on the screen the marker for a lamp belongs. */
  /** The big dive is over: he has touched the ground below the tower. From then on the arrow shows the lamp. In the air it shows where to land: whoever turns to the lamp there falls into the street. */
  private dived = false;
  private aim(m: Way, pos: THREE.Vector3) {
    const cam = this.ctx.camera, p = this.ctx.player, w = this.w, hh = this.hgt, em = this.em; C.setFromMatrixPosition(cam.matrixWorld); D.subVectors(pos, C); m.dist = D.length(); const under = D.y < -1.4 * Math.hypot(D.x, D.z);
    V.copy(pos).applyMatrix4(cam.matrixWorldInverse); const behind = V.z > -0.2, aside = V.x / (Math.hypot(V.x, V.z) || 1); V.copy(pos).project(cam); let x = (V.x * this.all) / w, y = V.y; m.behind(behind && !under); if (behind) x = aside; // beside the eye the projection may flip: only the side counts
    const off = behind || Math.abs(x) > 0.93 || y > 0.86 || y < -0.8; let sx: number, sy: number, turn = 0;
    if (off) { let ex: number, ey: number;
      if (behind && !under) { // Beside or behind: to the left or right edge. A lamp straight behind does not flip from side to side.
        if (m.side * x < -0.25) { m.side = -m.side; m.o = 0; } ex = m.side * 0.86; ey = -0.25; turn = Math.atan2(0.45, m.side);
      } else { // Ahead, only outside the picture: it stays in line with the lamp, and the arrow points from here to there. At the end of a leap that is straight down.
        if (behind) { V.copy(pos).applyMatrix4(cam.matrixWorldInverse); const f = cam.projectionMatrix.elements; x = (V.x * f[0] * 100 * this.all) / w; y = -Math.abs(V.y * f[5]) * 100; }
        const low = -0.8, far = clamp((-y - 1.2) / 1.5, 0, 1); ex = clamp(y < low ? x + ((x * low) / y - x) * far : x, -0.86, 0.86);
        const edge = clamp((Math.abs(ex) - 0.4) / 0.3, 0, 1); ey = clamp(y, low + 0.4 * edge * edge * (3 - 2 * edge), 0.62); // the lower corners belong to the flame and the hints
        m.side = ex < 0 ? -1 : 1; turn = Math.atan2((ey - y) * hh, (x - ex) * w);
      }
      sx = w / 2 + ex * (w / 2); sy = hh / 2 - ey * (hh / 2); }
    else { sx = w / 2 + (x * w) / 2; sy = hh / 2 - (y * hh) / 2; }
    // Straight behind Glim: over his hood, not on his back.
    let over = false; if (!off) { V.copy(p.renderPos); V.project(cam); const foot = hh / 2 - (V.y * hh) / 2, gx = this.px(V.x), z = V.z; V.copy(p.renderPos); V.y += p.height + 0.15; V.project(cam); const hood = hh / 2 - (V.y * hh) / 2 - 2.5 * em; if (z < 1 && Math.abs(sx - gx) < ((foot - hood) * 0.22 + 1.4 * em) * (m.over ? 1.25 : 1) && sy > hood && sy < foot + em) { sy = Math.max(hood, 3 * em); over = true; } }
    if (over !== m.over) { m.over = over; if (m.farTo(sy) > 4 * em) m.o = 0; } // it changes its place unseen, never sliding across his back
    // Never on top of something printed: below the plate at the top, above the card and the sentence at the bottom.
    const up = off && turn < -0.3 ? 2.7 : 1.9, down = off && turn > 0.3 && turn < 2.8 ? 3.5 : 2.3, mid = Math.abs(sx - w / 2) / em, plate = this.sign.size, card = this.card();
    const top = plate && mid < plate.w / 2 + 2 ? hh * 0.075 + plate.h * em : this.foundT > 0 && mid < 8 ? hh * 0.14 + 3 * em : 0; if (top) sy = Math.max(sy, top + up * em);
    if (card && sx > w - 5 * em - card.w - 1.6 * em) sy = Math.min(sy, hh - 4 * em - card.h - down * em); if (sx < 13.5 * em) sy = Math.min(sy, hh - 13 * em - down * em); /* the player's own candle and the clock */ if (this.tellT > 0 && sx < 37 * em) sy = Math.min(sy, hh - 6.4 * em - down * em);
    m.sx = sx; m.sy = sy; m.off = off; m.turn = turn;
  }
  /** One short sentence beside the candle. */
  private tellLater = 0;
  hush() { if (this.tellT > 0) this.tellT = 0.001; }
  /** A sentence is up. */
  get talking() { return this.tellT > 0; }
  say(text: string, seconds: number, high = false) { this.tell.classList.toggle('high', high); this.tellText.textContent = text; this.tellT = seconds; this.tell.classList.add('on'); }
  reset() { this.tellT = this.tellLater = 0; this.tell.classList.remove('on'); this.sign.hide(); this.arcO = this.ringO = 0; this.announce = 0; this.way.clear(); this.then.clear(); this.arc.fade(0); this.ring.style.opacity = '0'; }
  /** The flame is out: only the dark lamp stays. */
  out() { this.tellT = this.tellLater = 0; this.tell.classList.remove('on'); this.flame = 0; this.wick.level(0); this.meter.classList.remove('low'); this.sign.hide(); this.arcO = 0; this.arc.fade(0); this.ring.style.opacity = '0'; this.ringO = 0; }
  private clockTo(t: number) {
    const n = Math.floor(Math.max(0, t) * 10), s = Math.floor(n / 10), m = Math.min(9, Math.floor(s / 60)); const d = this.digits;
    d[0].set(m); d[1].set(Math.floor((s % 60) / 10)); d[2].set((s % 60) % 10); d[3].set(n % 10);
  }
  update(dt: number, on: boolean) {
    const { ctx } = this, g = ctx.game, G = ctx.services.game, p = ctx.player, input = ctx.services.input, phase = G?.phase as string | undefined;
    if (!on) return; this.sign.tick(dt); if (phase !== this.phase) { this.phase = phase; if (phase === 'ready' || phase === 'opening') this.sign.hide(); } // a new run: the plate of the last one comes down
    // ---- lamp and clock
    const free = g.mode === 'freeroam', trial = G?.trial as { time: number; par?: number; best?: number | null } | null | undefined, opening = !!G?.opening || phase === 'opening';
    this.flame += (g.flame - this.flame) * (1 - Math.exp(-(g.flame > this.flame ? 9 : 30) * dt)); this.wick.level(this.flame); this.wick.heat(p.charge);
    const low = !free && g.flame < 0.25 && g.flame > 0; if (low !== this.meter.classList.contains('low')) this.meter.classList.toggle('low', low);
    const wantTime = trial ? 'trial' : free || opening ? '' : 'run'; if (wantTime !== this.shownTime) { this.shownTime = wantTime; this.time.style.opacity = wantTime ? '1' : '0'; }
    if (wantTime) this.clockTo(trial ? trial.time : g.time);
    this.lampO.fade(free && !trial ? 0 : 1);
    if (this.tellT > 0 && (this.tellT -= dt) <= 0) this.tell.classList.remove('on');
    if (this.tellLater > 0) { this.tellLater -= dt; if (this.tellT <= 0 && !this.busy()) { this.tellLater = 0; ctx.store.set('ui.flameTold', ++this.told); this.say('Every lamp refills your flame', 4.2); } } // as soon as no card is up
    // Nobody knows that the green dots can be caught: said once, when the first one is near and in the picture.
    const fly = !this.flyTold && this.tellT <= 0 && !this.busy() && !g.collected && (G?.firstRun ?? !G?.hasFinished) && ctx.store.settings.hints ? G?.fireflyNear as { pos: THREE.Vector3; distance: number } | null | undefined : null;
    if (fly && fly.distance < 14) { V.copy(fly.pos).project(ctx.camera); if (V.z < 1 && Math.abs(V.x) < 0.7 && Math.abs(V.y) < 0.7) { this.flyTold = true; ctx.store.set('ui.flyTold', 1); this.say('Catch the fireflies', 4); } }
    // ---- free roam: a short timed run starts at this beacon, and how the last one went
    const off0 = free && !trial ? ((G?.trialAgain ?? 0) > 0 ? AGAIN : G?.trialOffer ?? null) : null, dev = ctx.input.device;
    if (off0 !== this.offered || (off0 && dev !== this.offerDev)) {
      this.offered = off0; this.offerDev = dev; this.offer.classList.toggle('on', !!off0);
      if (off0 === AGAIN) { keyFace(ctx, codeFor(ctx, 'restart'), this.offerKey); this.offerName.textContent = AGAIN.name; this.offerTime.textContent = ''; } else if (off0) { keyFace(ctx, codeFor(ctx, 'interact'), this.offerKey); this.offerName.textContent = off0.name; this.offerTime.textContent = off0.best !== null ? `Best ${clock(off0.best)}` : `Beat ${par(off0.par)}`; }
    }
    if (trial) { if (this.tell.classList.contains('high')) this.hush(); /* "No clock here" does not stand beside a clock */ this.parWas = trial.par ?? 0; this.wonBefore = (trial.best ?? Infinity) <= this.parWas; }
    const last = G?.lastTrial ?? null; if (last !== this.lastTrial) { this.lastTrial = last; if (last && free) this.sign.show(last.name, '', [{ text: clock(last.time) }, last.beat && !this.wonBefore ? { text: 'Beaten', warm: true } : last.beat === false && this.parWas && !this.wonBefore ? { text: `${(last.time - this.parWas).toFixed(1)} s too slow` } : last.newBest ? { text: 'New best', warm: true } : { text: diff(last.time - last.best) }], 4.2, last.beat); } // the flame in the hump burns only when the time was beaten

    // ---- the way to the next beacon
    const cam = ctx.camera, hh = this.hgt, b = !free || trial ? g.beacons[g.nextBeacon] : undefined, photo = ctx.services.camera?.photoOn, way = this.way, then = this.then; let show = 0, hint = 0;
    if (g.nextBeacon !== this.nextI) { if (this.thenI === g.nextBeacon && then.o > 0.02) { way.take(then); if (!calm()) this.cueWick.animate([{ transform: 'scale(.62)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' }); } this.nextI = g.nextBeacon; this.thenI = -1; } // the faint one becomes the real one, on the spot
    cam.updateMatrixWorld();
    if (b && !photo && (!b.lit || trial)) {
      this.announce = Math.max(0, this.announce - dt); this.foundT = Math.max(0, this.foundT - dt); if (p.pos.y > 47) this.dived = false; else if (p.grounded) this.dived = true;
      this.aim(way, b.name !== DIVE.lamp || this.dived ? b.pos : p.pos.y > 47 && p.pos.x > -2.5 ? DIVE.board : p.pos.x <= -2.5 ? DIVE.roof : b.pos); way.dist = C.distanceTo(b.pos);
      if ((this.rayT -= dt) <= 0) { this.rayT = 0.16; this.hidden = way.dist > NEAR || this.blocked(b.pos, 0); }
      // Standing still means looking for the way: show it again.
      this.rest = p.speed < 1.5 && p.charge <= 0 ? this.rest + dt : 0;
      const first = !!(G?.firstRun ?? !G?.hasFinished); show = first || way.off ? 1 : this.hidden ? 0.92 : way.dist < 5 ? 0 : this.rest > 1.8 ? 1 : this.announce > 0 ? Math.min(1, this.announce) : 0;
      way.step(this.em, dt); const m = way.dist < 20 ? Math.round(way.dist) : Math.round(way.dist / 5) * 5; if (m !== this.farN && show > 0) { this.farN = m; this.far.textContent = `${m} m`; }
      // Close to this lamp: small and faint, where it goes on afterwards.
      const a = G?.after as { index: number; k: number } | null | undefined, n = a && !trial && !first ? g.beacons[a.index] : undefined; // in the first run a second arrow only raises doubts about the first
      if (a && n) { this.thenI = a.index; this.aim(then, n.pos); if (Math.abs(then.sx - way.sx) < 3 * this.em && Math.abs(then.sy - way.sy) < 3.4 * this.em) then.sy = way.sy > 6.4 * this.em ? way.sy - 3.4 * this.em : way.sy + 4.4 * this.em; hint = (then.off ? 0.7 : 0.5) * a.k; /* at the edge it has to be found without looking for it */ then.step(this.em, dt, 0.62); }
    }
    way.fade(show, dt); then.fade(hint, dt);

    // ---- charge: a half ring beside Glim, from the boots up to the hood
    const ch = photo ? 0 : p.charge; if (ch > 0 || this.arcO > 0) { // also while it goes out: it stays on Glim, never behind in the air
      V.copy(p.renderPos); V.y += p.height * 0.55; const d = V.distanceTo(C.setFromMatrixPosition(cam.matrixWorld)); V.project(cam);
      this.arc.at(this.px(V.x), hh / 2 - (V.y * hh) / 2, clamp((0.98 / d) * (hh / 2) * cam.projectionMatrix.elements[5], 34, hh * 0.24) / 100);
    }
    if (ch > 0) {
      const k = Math.round(40 + ch * 100); if (k !== this.arcK) { this.arcK = k; this.arcI.style.transform = `rotate(${180 - k}deg)`; }
      this.arcT = ch < 1 && !p.grounded && ch - this.arcC < 1e-4 && ch > 0.3 ? this.arcT + dt : 0; this.arcC = ch; if (this.arcT > 0.06 !== this.held) { this.held = !this.held; this.arc.el.classList.toggle('held', this.held); }
      if (ch < 1 && this.full) { this.full = false; this.arc.el.classList.remove('full'); }
    }
    this.arcO = ease(this.arcO, ch > 0.02 ? 1 : 0, ch > 0 ? 24 : 32, dt); if (this.arcO < 0.02) this.arcO = 0; this.arc.fade(this.arcO);

    // ---- holding R for the whole run
    const r = input?.restartHold ?? 0, rs = r > 0.14 && !free ? 1 : 0;
    if (rs && this.ringO === 0) keyFace(ctx, codeFor(ctx, 'restart'), this.ringKey);
    const ro = ease(this.ringO, rs, 18, dt); this.ringO = ro < 0.02 ? 0 : ro; const o = Math.round(this.ringO * 50) / 50; if (o !== this.ringK) { this.ringK = o; this.ring.style.opacity = String(o); }
    if (rs) { const k = clamp((r - 0.14) / 0.86, 0, 1); this.ringR.style.transform = `rotate(${-180 * (1 - Math.min(1, k * 2))}deg)`; this.ringL.style.transform = `rotate(${-180 * (1 - clamp(k * 2 - 1, 0, 1))}deg)`; }
  }
}
