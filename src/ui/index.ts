// The face of the game: loading, title, in play, pause, results, settings. Owner: ui. How to use it from other modules: docs/UI.md.
import * as THREE from 'three';
import './style.css';
import type { CreateModule, GameContext, GameMode } from '../core/types';
import { calm, clamp, clock, diff, ease, h, par } from './dom';
import { Aim } from './aim';
import { setFlame } from './figure';
import { ALIAS, Hints } from './hints';
import { Hud } from './hud';
import { codeFor, keyFace } from './keys';
import { mark } from './mark';
import { goesOn, Nav } from './nav';
import { controlsPage, creditsPage, link, settingsPage, type Page } from './pages';
import { TitleCam } from './titlecam';
import { Wick } from './wick';

const MEDALS = ['bronze', 'silver', 'gold', 'glim'], NAMES: Record<string, string> = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', glim: 'Glim' };

const HEAD = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const create: CreateModule = (ctx: GameContext) => {
  const S = ctx.services, bus = ctx.bus, host = document.getElementById('ui') ?? document.body.appendChild(Object.assign(h('div'), { id: 'ui' }));
  if (ctx.params.get('ui') === '0') { host.hidden = true; return { name: 'ui' }; }
  const G = () => S.game as any, shade = (n: string) => h('div', 'shade ' + n), foot = shade('foot'), side = shade('side'), all = shade('all'), night = shade('night');
  const frame = h('div', 'frame'), hud = new Hud(ctx), hints = new Hints(ctx), nav = new Nav(ctx, host), cam = new TitleCam(ctx), aim = new Aim(ctx);

  // ---- title (also the loading screen: the same letters in the same place, the wick fills up)
  const logo = mark(), best = h('div', 'note soft'), titleRow = h('div', 'row'), goal = h('div', 'goal note soft', 'Carry the flame to the river. Light every lamp on the way.'), title = h('div', 'stage boot-in', logo.el, goal, titleRow);
  const play = link('', () => curtain(() => ctx.game.startRun()), 'play'), playKey = h('span', 'key'); play.append(playKey, h('span', '', 'Play'), h('small', '', 'Light the Heights')); play.setAttribute('aria-label', 'Play');
  titleRow.append(play, link('Free roam', () => curtain(() => ctx.game.startFreeRoam())), link('Settings', () => openPage(settings)), link('Controls', () => openPage(controls)), link('Credits', () => openPage(credits)), h('span', 'gap'), best);
  // ---- pause
  const pauseBig = h('div', 'big soft'), pauseRow = h('div', 'row'), races = h('div', 'races'), flies = h('span', 'note soft'), pause = h('div', 'stage', pauseBig, races, pauseRow), resume = link('Resume', () => resumeGame());
  const lastBeacon = link('Back to your lamp', () => { ctx.game.retryFromBeacon(); });
  const again = link('From the start', () => ctx.game.retry()), roam = link('Free roam', () => curtain(() => ctx.game.startFreeRoam()));
  pauseRow.append(resume, lastBeacon, again, roam, link('Settings', () => openPage(settings)), link('Controls', () => openPage(controls)), link('Title', () => curtain(() => ctx.game.toTitle())), h('span', 'gap'), flies);
  // ---- results
  const wicks = h('div', 'wicks soft'), resBig = h('div', 'big soft'), resGoal = h('div', 'next soft'), resAside = h('div', 'aside soft'), resAgain = link('Again', () => ctx.game.retry());
  const results = h('div', 'stage', wicks, resBig, resGoal, h('div', 'row', resAgain, link('Free roam', () => curtain(() => ctx.game.startFreeRoam())), link('Settings', () => openPage(settings)), link('Title', () => curtain(() => ctx.game.toTitle()))), resAside);
  // ---- the flame went out
  const failKey = h('span', 'key'), fail = h('div', 'failed soft', h('div', 'what', 'Your flame went out'), h('div', 'row', failKey, h('span', '', 'Back to your last lamp')));

  const settings = settingsPage(ctx, () => closePage(), paintFlame), controls = controlsPage(ctx, nav, () => closePage(), () => { closePage(true); curtain(() => (G()?.startOpening ?? ctx.game.startRun).call(G() ?? ctx.game)); }), credits = creditsPage(() => closePage());
  const grab = h('div', 'grab', h('div', '', keyFace(ctx, 'Mouse0'), h('span', '', 'Click')));
  hud.card = () => hints.box; hud.busy = () => hints.busy || mine > 0; frame.append(hud.el, hints.el, grab, fail, title, pause, results, settings.el, controls.el, credits.el); host.append(all, foot, side, night, frame);
  night.classList.add('on'); title.classList.add('on');
  // The still of the title picture that has been up since the first second (boot.html) moves behind the letters; the live city fades in over it.
  const still = document.querySelector<HTMLElement>('#boot .still'); if (still) night.append(still, h('div', 'shade foot on'));

  // ---- pages on top of title, pause or results
  let page: Page | null = null, opener: HTMLElement | null = null, holdPause = 0;
  /** A fault in what a page or screen shows is reported and never stops the way in or out of it. */
  const safe = (what: string, f: () => void) => { try { f(); } catch (e) { ctx.warn('ui ' + what, e); } };
  function openPage(p: Page) { opener = document.activeElement as HTMLElement; safe('page', () => p.open()); page?.el.classList.remove('on'); page = p; p.el.classList.add('on'); stageOf()?.classList.remove('on'); nav.open(p.el, p.first(), pageBack); shades(); hold(); }
  function pageBack() { if (page?.back?.()) return; closePage(); }
  function closePage(silent = false) { if (!page) return; page.el.classList.remove('on'); page = null; holdPause = 3; if (silent) return; const s = stageOf(); s?.classList.add('on'); focusStage(opener); shades(); hold(); }
  function hold() { S.uiPage = !!page; S.holdPause = !!page || holdPause > 0; S.input?.suspend('ui', !!page || screen === 'title'); }

  // ---- which screen
  type Screen = 'load' | 'title' | 'play' | 'pause' | 'results' | 'none';
  let screen: Screen = 'load', before: GameMode = 'play';
  const stageOf = () => ({ load: title, title, pause, results } as Record<string, HTMLElement>)[screen];
  const screenFor = (m: GameMode): Screen => (m === 'boot' ? 'load' : m === 'title' ? (loaded ? 'title' : 'load') : m === 'paused' ? 'pause' : m === 'results' ? 'results' : m === 'finish' ? 'none' : 'play');
  function shades() { const menu = screen === 'title' || screen === 'pause' || screen === 'results'; foot.classList.toggle('on', menu && !page); side.classList.toggle('on', !!page); if (page) side.classList.toggle('wide', page === controls); foot.classList.toggle('tall', screen === 'results'); all.classList.toggle('on', (screen === 'pause' && !page)); }
  function focusStage(el?: HTMLElement | null) {
    const pads = { title: null, pause: resumeGame, results: null } as Record<string, (() => void) | null>;
    if (screen === 'title') nav.open(title, play, null, () => curtain(() => ctx.game.startRun())); else if (screen === 'pause') nav.open(pause, el ?? resume, null); else if (screen === 'results') nav.open(results, el ?? resAgain, null); else nav.open(null);
    nav.padBack = pads[screen] ?? null;
  }
  function go(to: Screen) {
    if (to === screen) return; stageOf()?.classList.remove('on'); if (page) { page.el.classList.remove('on'); page = null; } screen = to; stageOf()?.classList.add('on');
    if (to === 'title') { safe('title', paintBest); setTimeout(() => { if (screen === 'title') cam.start(); }, 300); } else cam.stop();
    if (to === 'pause') safe('pause', paintPause); results.classList.toggle('late', to === 'results'); if (to === 'results') safe('results', paintResults);
    if (to !== 'play') hints.clear(); hud.el.classList.toggle('on', to === 'play'); document.body.style.cursor = to === 'play' ? 'none' : '';
    focusStage(); nav.deaf = to === 'results'; shades(); hold();
  }
  function resumeGame() { ctx.game.setMode(before); }
  /** A blink of dark between two places in the city. */
  let closing = 0;
  function curtain(fn: () => void) {
    if (closing) return; const o = ctx.cam.override as { blendOut?: number } | null; if (o) o.blendOut = 0; // a cut in the dark, no flight through the houses. Said now: the camera reads it while the shot still runs.
    night.style.transitionDuration = '.15s'; night.classList.add('on', 'cut'); closing = window.setTimeout(() => { closing = 0; fn(); night.style.transitionDuration = '.45s'; requestAnimationFrame(() => requestAnimationFrame(() => night.classList.remove('on'))); }, 170); }

  // ---- contents
  const medalWicks = (n: number, of: number) => { const box = h('span', 'medals'); for (let i = 0; i < of; i++) { const w = new Wick(2.3, i < n ? 'm-' + MEDALS[i] : ''); w.level(i < n ? 1 : 0); box.append(w.el); } return box; };
  function paintBest() {
    const b = G()?.best as { time: number; medal: string } | null | undefined; best.replaceChildren(); if (!b) { best.textContent = 'Press any key'; return; }
    const n = MEDALS.indexOf(b.medal) + 1; best.append(`Best ${clock(b.time)}`, medalWicks(n, Math.max(3, n))); best.setAttribute('aria-label', `Best ${clock(b.time)}, ${NAMES[b.medal] ?? 'no medal'}`);
  }
  /** Free roam: every time trial with the time to beat and the player's own. Choosing one goes there; its clock waits for the first step. */
  function paintRaces(free: boolean) {
    const g = G(), list = (free ? g?.trials ?? [] : []) as { name: string; from: number; to: number; par: number; best?: number | null }[], saved = g?.rules?.save?.data?.trials as Record<string, number> | undefined, id = g?.rules?.route?.id;
    races.hidden = !list.length; races.replaceChildren(...list.map((t, i) => {
      const mine = t.best ?? saved?.[`${id}:${t.from}-${t.to}`] ?? null, won = mine !== null && mine <= t.par, w = new Wick(2.3); w.level(won ? 1 : 0); const b = link('', () => curtain(() => { ctx.game.setMode('freeroam'); G()?.startTrial?.(i); }), 'race');
      b.append(w.el, h('span', '', t.name), h('span', 'note', `Beat ${par(t.par)}`), h('span', won ? 'warm' : 'note', mine === null ? '' : clock(mine))); b.setAttribute('aria-label', `${t.name}, beat ${par(t.par)}${mine === null ? '' : `, your best ${clock(mine)}`}`); return b; }));
    flies.textContent = free && ctx.game.collectTotal ? `Fireflies ${ctx.game.collected} / ${ctx.game.collectTotal}` : '';
  }
  function paintPause() { const free = before === 'freeroam', g = G(); paintRaces(free); pauseBig.textContent = free ? 'Free roam' : g?.opening || g?.phase === 'opening' ? 'Paused' : clock(ctx.game.time); roam.hidden = free; again.hidden = free; }
  let steps: { at: number; run: () => void }[] = [], resT = 0;
  function paintResults() {
    resT = 0; const g = G(), r = g?.results as { time: number; medal: string; prevBest: number | null; newBest: boolean; splits: number[]; bestSplits: number[] | null; names?: string[]; collected: number; collectTotal: number; goal?: { title: string; detail: string | null }; nextMedal?: { name: string; time: number } | null } | null; if (!r) { resBig.textContent = clock(ctx.game.time); return; }
    const got = MEDALS.indexOf(r.medal) + 1, M = { ...(r.nextMedal ? { [r.nextMedal.name]: r.nextMedal.time } : {}), ...(g.medals ?? {}) } as Record<string, number>; steps = []; wicks.replaceChildren();
    for (let i = 0; i < Math.max(got >= 3 ? 4 : 3, got); i++) { // the fourth shows itself once gold is won
      const w = new Wick(2.6), id = MEDALS[i], t = h('span', '', NAMES[id], h('br'), Number.isFinite(M[id]) ? clock(M[id], 0) : '\u00a0'), one = h('div', 'one off', w.el, t); wicks.append(one);
      if (i < got) steps.push({ at: 0.55 + i * 0.32, run: () => { one.classList.remove('off'); w.level(1); if (id === 'glim') w.heat(0.6); one.classList.add('lit', 'm-' + id); if (!calm()) w.el.animate([{ transform: 'scale(1,.7)' }, { transform: 'scale(1.1,1.25)' }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.2,.9,.3,1)' }); bus.emit('uiHover', {}); } });
    }
    const d = r.prevBest !== null ? r.time - r.prevBest : null; resBig.replaceChildren(h('span', '', clock(r.time)));
    const line = r.newBest ? (d === null ? 'Your first run' : `New best, ${Math.abs(d).toFixed(2)} faster`) : d !== null ? `${diff(d)} to your best` : ''; const word = h('b', got ? 'm-' + r.medal : '', NAMES[r.medal] ?? ''), side = h('small', '', word, h('span', r.newBest ? 'warm' : 'note', line)); resBig.append(side);
    // What you won comes with its candle, and what to aim at next comes last.
    word.style.opacity = '0'; steps.push({ at: 0.55 + Math.max(0, got - 1) * 0.32, run: () => { word.style.opacity = ''; if (!calm()) word.animate([{ transform: 'translateX(-.35em)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'ease-out' }); } });
    const goal = r.goal; resGoal.replaceChildren(); resGoal.classList.remove('on'); resGoal.hidden = !goal; if (goal) { resGoal.append(h('b', '', goal.title.replace(/\b(bronze|silver|gold|glim)$/, (m) => NAMES[m])), h('span', 'note', goal.detail ?? '')); steps.push({ at: 1.1 + Math.max(0, got - 1) * 0.32, run: () => resGoal.classList.add('on') }); }
    const T = h('table', 'splits'); r.splits.forEach((s, i) => { const b = r.bestSplits?.[i], x = b !== undefined ? s - b : null, c = h('td', x !== null && x < 0 ? 'warm' : 'note', x === null ? '' : diff(x)); T.append(h('tr', '', h('td', 'note', r.names?.[i] ?? ctx.game.beacons[i]?.name ?? ''), h('td', '', clock(s, 1)), c)); });
    const lit = ctx.game.beacons.filter((b) => b.lit).length; T.append(h('tr', 'sum', h('td', 'note', 'Lamps'), h('td', '', `${lit} / ${ctx.game.beacons.length}`), h('td')));
    if (r.collectTotal) T.append(h('tr', '', h('td', 'note', 'Fireflies'), h('td', '', `${r.collected} / ${r.collectTotal}`), h('td'))); resAside.replaceChildren(T);
  }
  function paintFlame() { const l = G()?.flameColors as { id: string; color: string }[] | undefined, c = l?.find((x) => x.id === G().flameColor)?.color ?? '#FFB454'; host.style.setProperty('--flame', c); setFlame(c); aim.colour(new THREE.Color(c)); }

  /** Behind the loading picture: every kind of drawing the title and the display use, once, almost invisible. The browser makes its programs for them now and not in the first second of the title. ENGINE calls it. */
  S.uiWarm = async () => {
    if (loaded || screen !== 'load') return; const pic = () => new Promise<void>((r) => { const t = setTimeout(r, 150); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
    try { host.classList.add('warming'); hud.sign.show('Love Lane', '1 / 16', [{ text: '0:00.00' }, { text: '+0.00', warm: true }], 9); hints.show('leap'); hints.update(0.01); logo.el.classList.add('lit'); for (let i = 0; i < 4; i++) await pic(); }
    finally { host.classList.remove('warming'); hud.sign.hide(); hints.clear(); if (!loaded) logo.el.classList.remove('lit'); }
  };

  // ---- events
  let need = 0, shown = 0, loaded = false; const usual = clamp(Number(ctx.store.get('ui.loadTime', 0)) || 13, 2, 60);
  /** The candle grows over the whole real wait: half by what has arrived, half by how long it took last time. It never stands still and never goes back. */
  const candle = () => { const t = performance.now() / 1000 / usual, byTime = t < 1 ? 0.9 * t : 0.9 + 0.08 * (1 - Math.exp(1 - t)); return Math.max(shown, 0.5 * Math.min(1, need) + 0.5 * byTime); };
  /** The wick fills with what has really arrived. Until the game's own loop runs (the modules start one after the other for 2 s) it has its own clock: an empty candle looks like a stop. */
  let own = true, was = 0, photo = false;
  function fill(dt: number) {
    const m = ctx.game.mode; if (loaded) return; padEager(); if (early) shown = 1;
    if (m !== 'boot') need = 1; shown = need >= 1 ? Math.min(1, ease(shown, 1.02, 7, dt)) : ease(shown, candle(), 4, dt); logo.wick.level(Math.max(0.03, shown));
    if (m !== 'boot' && (shown >= 0.995 || m !== 'title')) { loaded = true; logo.wick.level(1); title.classList.remove('boot-in'); logo.el.classList.add('lit'); night.classList.remove('on'); paintFlame(); ctx.store.set('ui.loadTime', +(performance.now() / 1000).toFixed(1)); if (still) setTimeout(() => night.replaceChildren(), 1700); }
  }
  /** The city is there and only the wick still fills up (up to 1 s): an eager player presses exactly now. The key counts, and the wick is full at once. */
  let early = false, padB = true; const eager = () => { if (!loaded && screen === 'load' && ctx.game.mode === 'title') early = true; };
  addEventListener('keydown', (e) => { if (goesOn(e)) eager(); }); addEventListener('click', eager);
  const padEager = () => { const b = [...(navigator.getGamepads?.() ?? [])].some((p) => p?.connected && p.buttons.some((x) => x.pressed)); if (b && !padB) eager(); padB = b; };
  const alone = (t: number) => { if (!own || loaded) return; if (ctx.game.mode === 'boot') fill(was ? Math.min(0.1, (t - was) / 1000) : 0); was = t; requestAnimationFrame(alone); };
  logo.wick.level(0.03); requestAnimationFrame(alone);
  bus.on('loadProgress', (e) => { const r = (e as { ready?: number }).ready; need = Math.max(need, Math.min(0.96, e.playable ? 1 : r ?? (e.total ? (e.loaded / e.total) * 0.94 : 0))); }); // full only when the city is really there: everything has arrived about 2 s before that
  bus.on('mode', ({ from, to }) => { if (to === 'paused') before = from === 'freeroam' ? 'freeroam' : 'play'; });
  bus.on('hint', (e) => { if (e.id && !ctx.store.settings.hints) return; if (mine > 0) { if (e.id) waiting = e.id; return; } ask(e.id); }); // never a card and a sentence at the same time: the card of a move comes first
  const cleanScreen = () => host.classList.toggle('clean', ctx.params.get('ui') === 'film' || !!(ctx.store.settings as { clean?: boolean }).clean); cleanScreen();
  bus.on('settings', () => { if (!ctx.store.settings.hints) hints.clear(); cleanScreen(); });
  addEventListener('click', (e) => { if (screen === 'title' && !page && !(e.target as Element).closest?.('[data-nav],[data-ui]')) curtain(() => ctx.game.startRun()); });
  S.worldReady?.then?.(() => setTimeout(() => aim.warm(), 60));

  const api = { hint: (id: string | null) => hints.show(id), sign: (name: string, top = '') => hud.sign.show(name, top, []), get screen() { return page ? 'page' : screen; } }; S.ui = api;
  // ---- the moments when a new player would not know what helps. GAME sees them (`coach`), a card or a sentence answers.
  const bot = navigator.webdriver && !ctx.params.has('lock'); let looseT = 0, grabbing = false, /** seconds one of these cards still stands; the rules' own card waits */ mine = 0, waiting: string | null = null, fallen = false, lost = Number(ctx.store.get('ui.fallHints', 0)) || 0, airT = 0, pushT = 0, /** the last leap was let go under a roof */ roofed = false, /** how many of the counted short leaps were such */ roofs = 0, turnT = 0, turnN = 0;
  // One place for every card of a move. GAME asks for one; it comes only if it can help now: not the same again for a minute, three times a run, and never for a move he has done well twice.
  // The super leap is for somebody who stands or has missed, with nothing close above him. Whoever has missed may see it again after 20 s.
  const last: Record<string, number> = {}, times: Record<string, number> = {}; let playT = 0, asked = '', stood = 0, missed = false, above = false, /** seconds something has been close above him; -1: nobody has looked yet */ aboveT = -1, rayT = 0, wasUp = '', upT = 0;
  const lookUp = () => { rayT = 0.12; HEAD.copy(ctx.player.pos); HEAD.y += ctx.player.height * 0.9; aboveT = ctx.world.raycast(HEAD, UP, 6) ? (aboveT < 0 ? 1 : aboveT + 0.12) : 0; above = aboveT > 0.2; }; // the first look decides at once, or the card would flash up under a ceiling
  const may = (id: string) => {
    if (!id || id === 'move' || id === 'look' || id === 'restart') return !!id; const leap = id === 'leap', again = leap && missed, g = G(); if (leap && aboveT < 0) lookUp();
    if (leap && (above || !(again ? ctx.player.grounded : stood > 0.3))) return false; if (playT - (last[id] ?? -1e9) < (again ? 20 : 60) || (!again && (times[id] ?? 0) >= 3)) return false;
    return leap || g?.phase === 'opening' || (g?.rules?.save?.data?.mastered?.[id] ?? 0) < 2;
  };
  // The one place nobody gets on without the leap: the foot of the tower, on the way to the lamp high over it (BEGINNER 05:57). Whoever gets nowhere there for 3 s sees the card, whatever was shown before.
  // On the lowest boards (1.8 m under the lamp's roof, wood over his head) it is R, back to the lamp, from where he sees the way up. The world lets him through those boards from below, so no ray finds them: the height tells. On the ramps the usual rules hold.
  let stay = 0, low = false, tower = ''; const FROM = new THREE.Vector3();
  const atTower = (dt: number) => {
    const g = ctx.game, p = ctx.player.pos, a = g.beacons[g.nextBeacon - 1]?.pos, b = g.beacons[g.nextBeacon]?.pos, r = G();
    if (!a || !b || g.mode !== 'play' || r?.phase !== 'run' || r?.firstRun === false || b.y - a.y < 25 || p.y > a.y - 0.3 || p.y < a.y - 4.5 || Math.hypot(p.x - a.x, p.z - a.z) > 26) stay = 0; // a: the flame of the lamp, 1.5 m over its roof and just below the first landing
    else if (!stay || Math.hypot(p.x - FROM.x, p.z - FROM.z) > 3) { FROM.copy(p); stay = dt; } else stay += dt; low = !!stay && p.y < a!.y - 2.5;
  };
  function ask(id: string | null, now = false) { asked = id ? ALIAS[id] ?? id : ''; if (tower) return; const yes = !!asked && (hints.which === asked || (may(asked) && !(asked === 'leap' && hints.busy))); /* the leap never waits behind another card: by then he may be running (cards() brings it) */ if (yes) hud.hush(); hints.show(yes ? asked : null, now); }
  bus.on('beaconLit', () => { missed = false; }); bus.on('runStart', () => { missed = false; for (const k in times) times[k] = 0; });
  bus.on('mode', ({ from }) => { if (from === 'title') for (const k in last) { delete last[k]; times[k] = 0; } }); // a new game, perhaps a new player
  function cards(dt: number) {
    const p = ctx.player, up = hints.which; playT += dt; stood = p.grounded && (p.speed < 1.5 || p.charge > 0) ? stood + dt : 0; if (G()?.rules?.again) missed = true;
    if (up) { last[up] = playT; if (up !== wasUp) { times[up] = (times[up] ?? 0) + 1; upT = 0; if (up === 'leap') missed = false; } upT += dt; } else if (wasUp && upT < 2 && !hints.wasUsed) { last[wasUp] = -1e9; times[wasUp]--; } wasUp = up; // hardly up and not used: it does not count
    atTower(dt); const stuck = stay > 2.8; if (asked !== 'leap' && up !== 'leap' && !stuck) aboveT = -1; else if (aboveT < 0 || (rayT -= dt) <= 0) lookUp();
    if (stuck && mine <= 0) { const id = above || low ? 'restart' : 'leap'; if (p.grounded && !hints.inUse && up !== id) { tower = id; hud.hush(); hints.show(id, true); } return; }
    if (tower && !hints.inUse) { tower = ''; ask(G()?.hint ?? null); return; } if (aboveT < 0) return;
    if (up === 'leap') { if (above && !hints.inUse) hints.show(null, true); } else if (mine <= 0 && !hints.busy && may('leap')) { hud.hush(); hints.show('leap'); }
  }
  let due: (() => void) | null = null; const when = (f: () => void) => { if (hints.inUse) due = f; else { due = null; f(); } }; // no card goes while its key is down or he is still in the air from it: then the next one waits
  const cut = (id: string, s: number) => when(() => { hud.hush(); mine = s; waiting = null; hints.show(id, true); }), done = (now = false) => { hud.hush(); mine = 0; const g = S.game?.hint as string | null | undefined; ask(g ?? waiting, now); if (!g && waiting) ask(null); waiting = null; };
  (bus.on as (n: string, f: (e: { id: string; count: number; first: boolean }) => void) => void)('coach', (e) => {
    if (e.id !== 'flameLow') missed = true; if (!ctx.store.settings.hints || screen !== 'play') return; const first = !!(G()?.firstRun ?? !G()?.hasFinished);
    if (e.id === 'flameLow') { if (e.first && first) when(() => { mine = 5; waiting = null; hints.show(null, true); hud.say('Your flame is low. Reach a lamp.', 5); }); } // this one cannot wait: a card goes, and comes back after it
    else if (e.id === 'deepFall') { if (lost < (first ? 9 : 3)) { fallen = true; ctx.store.set('ui.fallHints', ++lost); cut('restart', 4.5); } } // R at once. After he has used it three times he knows it
    else if (e.id === 'shortLeap') { if (e.count <= 1) roofs = 0; if (roofed || above) roofs++; else if (first && e.count - roofs <= 3 && pushT < airT * 0.5) cut('leap', 4.5); } // straight up and down, and he did not hold forward: whoever ran against a wall, or hit a roof with his head, needs no such card, and a roof does not count
  });
  bus.on('mode', ({ from, to }) => { if (to !== 'freeroam' || from === 'paused' || !ctx.store.settings.hints || ctx.store.get('ui.roamTold', 0)) return; ctx.store.set('ui.roamTold', 1); setTimeout(() => { if (ctx.game.mode === 'freeroam') hud.say('No clock here. Catch the fireflies.', 6, true); }, 900); }); // free roam: said once, what it is for
  bus.on('jump', (e) => { if (e.kind === 'leap') { airT = pushT = 0; roofed = !!(S.leapAim as { blocked?: boolean } | undefined)?.blocked; } });
  bus.on('respawn', (e) => { stay = 0; if (e.reason === 'restart' && fallen) { lost += 2; ctx.store.set('ui.fallHints', lost); } fallen = false; due = null; if (e.reason === 'fell') missed = true; if (mine > 0) done(true);
    if (e.reason === 'restart' && ctx.game.mode === 'play' && G()?.phase === 'run' && G()?.firstRun && ctx.store.settings.hints && !ctx.store.get('ui.turnTold', 0)) { turnT = 0.9; turnN = 0; } }); // once: R is the best key of the game, and nobody says that it also turns him
  function help(dt: number, on: boolean) {
    // The mouse is free (after Esc the browser wants a click first): say so.
    const I = S.input, loose = on && !bot && ctx.input.device === 'keyboard' && I?.locked === false && !I.lockRefused; looseT = loose ? looseT + dt : 0; if (looseT > 0.8 !== grabbing) { grabbing = !grabbing; grab.classList.toggle('on', grabbing); }
    if (!ctx.player.grounded) { airT += dt; if (ctx.input.move?.lengthSq() > 0.1) pushT += dt; }
    if (due) { if (!on) due = null; else if (!hints.inUse) { const f = due; due = null; f(); } }
    if (mine > 0 && ((mine -= dt) <= 0 || !on)) done();
    if (on && ctx.store.settings.hints) cards(dt);
    if (turnT > 0 && (turnT -= dt) <= 0 && on) { if (hud.busy() || hud.talking) turnT = ++turnN < 5 ? 0.5 : 0; /* too late now: at the next R */ else { ctx.store.set('ui.turnTold', 1); hud.say('Now you face the next lamp.', 3.5); } }
  }
  let titleDev = '', failing = false, colourT = 0, colourId: string | undefined;
  return {
    name: 'ui',
    init() { hud.resize(innerWidth, innerHeight); document.fonts?.load('600 20px "Glim Sign"').catch(() => {}); },
    resize(w, hgt) { hud.resize(w, hgt); hints.resize(); },
    update(dt) {
      const m = ctx.game.mode;
      own = false; fill(dt);
      const want = screenFor(m); if (want !== screen) go(want); if (early && screen === 'title') { early = false; curtain(() => ctx.game.startRun()); }
      const pic = !!S.camera?.photoOn; if (pic !== photo) { photo = pic; host.classList.toggle('photo', pic); } // photos are of the city: nothing of ours is in them
      if (holdPause > 0 && --holdPause === 0) hold();
      if (screen === 'title' && titleDev !== ctx.input.device) keyFace(ctx, codeFor(ctx, 'jump', (titleDev = ctx.input.device) === 'gamepad'), playKey);
      if ((colourT -= dt) < 0) { colourT = 2; const c = G()?.flameColor; if (c !== colourId) { colourId = c; paintFlame(); } }
      const out = !!G()?.failed && m === 'play'; if (out !== failing) { failing = out; fail.classList.toggle('on', out); if (out) hud.out(); if (out) { hints.clear(); keyFace(ctx, codeFor(ctx, 'jump'), failKey); } shades(); }
      cam.update(dt); nav.update(dt); hud.update(dt, screen === 'play' && !failing); if (hud.el.classList.contains('out') !== failing) hud.el.classList.toggle('out', failing);
      help(dt, screen === 'play' && !failing && !page); aim.update(dt, screen === 'play' && !failing); if (screen === 'play') hints.update(ctx.time.gameDt || dt, dt); page?.update?.(dt);
      if (screen === 'results') { resT += dt; if (nav.deaf && resT >= 0.9) { nav.deaf = false; results.classList.remove('late'); } while (steps.length && resT >= steps[0].at) steps.shift()!.run(); }
    },
  };
};
export default create;
