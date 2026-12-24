// Settings, controls, credits. One column of plain rows; what you change is visible in the city beside it at once. Owner: ui.
import type { GameContext, Settings } from '../core/types';
import { calm, h } from './dom';
import { drawMove, MOVES, sizeCanvas } from './figure';
import { codeFor, keyFace } from './keys';
import { CREDITS } from './credits';
import type { Adjust, Nav } from './nav';

export interface Page { el: HTMLElement; first(): HTMLElement | null; /** Before it is shown. */ open(): void; update?(dt: number): void; /** Goes one step back inside the page. False: leave the page. */ back?(): boolean }
export const link = (text: string, run: () => void, cls = '') => { const b = h('button', 'link soft ' + cls, text); b.type = 'button'; b.dataset.nav = ''; b.onclick = run; return b; };

const GHOSTS: Record<string, string> = { best: 'Your best run', bronze: 'Bronze', gold: 'Gold', light: 'The Lamplighter' };

// ---- rows
type Row = HTMLElement & { refresh(): void };
function row(name: string, control: HTMLElement, adjust: (d: -1 | 1) => void, refresh: () => void, role: string): Row {
  const e = h('div', 'set soft', h('span', '', name), control) as unknown as Row & Adjust; e.dataset.nav = ''; e.tabIndex = 0; e.setAttribute('role', role); e.setAttribute('aria-label', name); e.adjust = (d) => { adjust(d); }; e.refresh = refresh; return e;
}
function words<T>(ctx: GameContext, name: string, options: [string, T][] | (() => [string, T][]), get: () => T, set: (v: T) => void): Row {
  const box = h('div', 'words'); let list: [string, T][] = [], bs: HTMLButtonElement[] = [];
  const build = () => { const l = typeof options === 'function' ? options() : options; if (bs.length && l.length === list.length && l.every(([t], i) => t === list[i][0])) return; list = l; bs = l.map(([t, v]) => { const b = h('button', '', t); b.type = 'button'; b.tabIndex = -1; b.setAttribute('role', 'radio'); b.onclick = () => { set(v); paint(); }; return b; }); box.replaceChildren(...bs); };
  const at = () => Math.max(0, list.findIndex(([, v]) => v === get())), paint = () => { build(); const i = at(); bs.forEach((b, k) => b.setAttribute('aria-checked', String(k === i))); };
  return row(name, box, (d) => { const i = at(), n = list.length === 2 ? 1 - i : Math.min(list.length - 1, Math.max(0, i + d)); if (n !== i) { set(list[n][1]); paint(); ctx.bus.emit('uiClick', {}); } }, paint, 'radiogroup');
}
function slider(name: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, text: (v: number) => string): Row {
  const i = h('input'), o = h('output'); i.type = 'range'; i.min = String(min); i.max = String(max); i.step = String(step); i.tabIndex = -1; i.setAttribute('aria-label', name);
  const paint = () => { const v = get(); i.value = String(v); i.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`); o.textContent = text(v); r.setAttribute('aria-valuetext', text(v)); };
  i.oninput = () => { set(+i.value); paint(); };
  const r = row(name, h('div', 'slide', i, o), (d) => { const v = Math.min(max, Math.max(min, Math.round((get() + d * step) / step) * step)); set(+v.toFixed(4)); paint(); }, paint, 'slider'); return r;
}

export function settingsPage(ctx: GameContext, back: () => void, flame: () => void): Page {
  const S = ctx.store.settings, set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => { if (S[k] === v) return; S[k] = v; ctx.store.saveSettings(k); }, onOff: [string, boolean][] = [['On', true], ['Off', false]], pc = (v: number) => `${Math.round(v * 100)}%`;
  const el = h('section', 'page'), body = h('div', 'body'), rows: Row[] = [];
  const group = (...r: (Row | null)[]) => r.filter(Boolean).forEach((x, i) => { if (!i && rows.length) x!.classList.add('first'); rows.push(x!); body.append(x!); });
  const res = ctx.services.setResolution as ((v: 'auto' | number) => void) | undefined;
  group(
    words(ctx, 'Quality', [['Low', 'low'], ['High', 'high'], ['Ultra', 'ultra']], () => S.quality, set('quality')),
    res ? words<'auto' | number>(ctx, 'Resolution', [['Auto', 'auto'], ['100%', 1], ['85%', 0.85], ['70%', 0.7]], () => ctx.services.resolution ?? 'auto', (v) => res(v)) : null,
    slider('Field of view', 60, 100, 1, () => S.fov, set('fov'), (v) => `${v}°`),
    words(ctx, 'Motion blur', onOff, () => S.motionBlur, set('motionBlur')),
    // Untouched, the system's own wish for less motion decides (camera reads settings.calm).
    words(ctx, 'Camera motion', [['Normal', false], ['Calm', true]], () => (S as { calm?: boolean }).calm ?? calm(), (v) => { (S as { calm?: boolean }).calm = v; ctx.store.saveSettings('calm'); }),
    slider('Camera shake', 0, 1.5, 0.1, () => S.shake, set('shake'), pc),
    document.documentElement.requestFullscreen ? words(ctx, 'Full screen', onOff, () => !!document.fullscreenElement, (v) => { (v ? document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => (navigator as any).keyboard?.lock?.(['Escape'])) : document.exitFullscreen()).catch(() => {}); }) : null,
  );
  group(
    slider('Mouse speed', 0.2, 3, 0.05, () => S.sensitivity, set('sensitivity'), (v) => v.toFixed(2)),
    slider('Stick speed', 0.2, 3, 0.05, () => S.padSensitivity, set('padSensitivity'), (v) => v.toFixed(2)),
    words(ctx, 'Look up and down', [['Normal', false], ['Inverted', true]], () => S.invertY, set('invertY')),
    words(ctx, 'Hints', onOff, () => S.hints, set('hints')),
    words(ctx, 'Display', [['Everything', false], ['Clean', true]], () => (S as { clean?: boolean }).clean ?? false, (v) => { (S as { clean?: boolean }).clean = v; ctx.store.saveSettings('clean'); }), // for your own films and pictures
    words<string>(ctx, 'Ghost', () => [['Off', ''], ...(((ctx.services.game?.ghosts ?? []) as { id: string }[]).map((g): [string, string] => [GHOSTS[g.id] ?? g.id, g.id])), ...(ctx.services.game?.ghosts?.length ? [] : [['Your best run', 'best'] as [string, string]])],
      () => (S.ghost ? ctx.services.game?.ghost ?? 'best' : ''), (v) => { if (v) ctx.services.game?.setGhost?.(v); set('ghost')(!!v); }),
  );
  // Flame colours, earned with fireflies.
  const dots = h('div', 'dots'), G = () => ctx.services.game, colours = () => (G()?.flameColors ?? []) as { id: string; name: string; color: string; need: number; unlocked: boolean }[];
  const pick = (id: string) => { G()?.setFlameColor?.(id); paintDots(); flame(); };
  const paintDots = () => { const on = G()?.flameColor; dots.replaceChildren(...colours().map((c) => { const b = h('button'); b.type = 'button'; b.tabIndex = -1; b.disabled = !c.unlocked; b.style.setProperty('--c', c.color); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(c.id === on)); b.setAttribute('aria-label', c.name); b.title = c.unlocked ? c.name : `${c.need} fireflies`; b.onclick = () => pick(c.id); return b; }));
    const l = colours(), i = l.findIndex((c) => !c.unlocked), next = l[i], have = ctx.game.collected; if (next) { const b = dots.children[i] as HTMLElement; b.classList.add('soon'); b.style.setProperty('--k', `${Math.min(1, have / next.need) * 100}%`); dots.append(h('span', 'note', `${have} / ${next.need} fireflies`)); } // the next one fills up
    flameRow.hidden = colours().length < 2; };
  const flameRow = row('Flame', dots, (d) => { const l = colours().filter((c) => c.unlocked), i = l.findIndex((c) => c.id === G()?.flameColor), n = l[i + d]; if (n) { pick(n.id); ctx.bus.emit('uiClick', {}); } }, paintDots, 'radiogroup'); rows.push(flameRow); body.append(flameRow);
  group(slider('Sound', 0, 1, 0.05, () => S.volMaster, set('volMaster'), pc), slider('Music', 0, 1, 0.05, () => S.volMusic, set('volMusic'), pc), slider('Effects', 0, 1, 0.05, () => S.volSfx, set('volSfx'), pc));
  document.addEventListener('fullscreenchange', () => rows.forEach((r) => r.refresh()));

  const foot = h('div', 'row'); let asking = false;
  const plain = () => { asking = false; foot.replaceChildren(link('Back', back), h('span', 'gap'), link('Reset progress', ask)); };
  const ask = () => { asking = true; const keep = link('Keep it', () => { plain(); (foot.lastChild as HTMLElement).focus(); }); foot.replaceChildren(h('span', 'soft', 'Erase times, medals and fireflies?'), h('span', 'gap'), keep, link('Erase', () => { (G()?.resetProgress ?? (ctx.game as any).resetProgress)?.call(G() ?? ctx.game); plain(); paintDots(); flame(); (foot.firstChild as HTMLElement).focus(); })); keep.focus(); };
  plain(); el.append(body, foot);
  return { el, first: () => rows[0], open() { plain(); for (const r of rows) try { r.refresh(); } catch (e) { ctx.warn('settings, ' + r.getAttribute('aria-label'), e); } /* one bad row never keeps the page shut */ }, back() { if (!asking) return false; plain(); (foot.lastChild as HTMLElement).focus(); return true; } };
}

const LIST: [id: string, name: string, how: string, actions: string[]][] = [
  ['move', 'Run', '', ['forward', 'left', 'back', 'right']], ['jump', 'Jump', 'hold for higher', ['jump']], ['hop', 'Air hop', 'jump again', ['jump']],
  ['leap', 'Super leap', 'hold, then W, let go', ['charge']], ['dash', 'Dash', 'in the air', ['dash']], ['slide', 'Slide', 'under things', ['slide']],
  ['wallrun', 'Wall-run', 'jump at a wall', ['jump']], ['climb', 'Climb', 'run at a ledge', ['forward']], ['roll', 'Roll', 'as you land', ['slide']],
];
export function controlsPage(ctx: GameContext, nav: Nav, back: () => void, opening: () => void): Page {
  const el = h('section', 'page wide'), grid = h('div', 'moves'), more = h('div', 'more'), keys: { b: HTMLButtonElement; a: string }[] = [], pics: { c: HTMLCanvasElement; id: string }[] = []; let t = 0, last = -1, device = '';
  const input = () => ctx.services.input, still = matchMedia('(prefers-reduced-motion: reduce)');
  const plate = (a: string) => {
    const b = h('button', 'key'); b.type = 'button'; b.dataset.nav = ''; keys.push({ b, a });
    b.onclick = async () => {
      const inp = input(); if (!inp || nav.captive) return; nav.captive = true; b.classList.add('wait'); b.replaceChildren('Press'); 
      const code: string | null = await inp.capture(); if (code) { const pad = code.startsWith('Pad'), keep = (inp.bindings[a] as string[]).filter((c) => c.startsWith('Pad') !== pad); inp.setBinding(a, pad ? [...keep, code] : [code, ...keep]); }
      b.classList.remove('wait'); paint(); setTimeout(() => (nav.captive = false), 120);
    }; return b;
  };
  const how: Record<string, HTMLElement> = {}, sticks: [HTMLElement, HTMLElement][] = [], paint = () => { const pad = ctx.input.device === 'gamepad'; for (const [a, b] of sticks) { a.hidden = pad; b.hidden = !pad; } for (const k of keys) if (k.a === 'photo') k.b.parentElement!.hidden = pad; for (const k of keys) { keyFace(ctx, codeFor(ctx, k.a), k.b); k.b.title = 'Change'; } const w = pad ? 'the stick' : (ctx.services.input as unknown as { label?(c: string): string })?.label?.(codeFor(ctx, 'forward', false) ?? '') || 'W'; how.leap.textContent = `hold, then ${w}, let go`; };
  for (const [id, name, text, acts] of LIST) { how[id] = h('span', 'note', text); const c = h('canvas'); pics.push({ c, id }); const ks = acts.map(plate), box = acts.length > 1 ? h('span', 'pad4', ...ks) : ks[0], st = acts.includes('forward') ? h('span', 'key round') : null; if (st) { st.textContent = 'L'; st.setAttribute('aria-label', 'Left stick'); sticks.push([box, st]); } grid.append(h('div', 'move soft', c, h('div', '', h('p', '', h('b', '', name), text ? how[id] : null), box, st))); }
  for (const [a, name] of [['restart', 'Back to your lamp, hold for the start'], ['recenter', 'Look ahead'], ['interact', 'Start a trial'], ['pause', 'Pause'], ['photo', 'Photo camera']] as const) more.append(h('div', 'soft', plate(a), h('span', '', name)));
  el.append(h('div', 'body', grid, more), h('div', 'row', link('Back', back), link('Play the opening again', opening), h('span', 'gap'), link('Reset keys', () => { input()?.resetBindings(); paint(); })));
  return { el, first: () => el.querySelector<HTMLElement>('.row .link'), open() { t = 0; last = -1; device = ctx.input.device; paint(); }, back: () => nav.captive,
    update(dt) { t += dt; if (device !== ctx.input.device) { device = ctx.input.device; paint(); } if (t - last < 0.032 && last >= 0) return; if (still.matches && last >= 0) return; last = t; for (const { c, id } of pics) { const s = sizeCanvas(c); drawMove(s.g, id, still.matches ? MOVES[id].T * 0.45 : t, s.w, s.h, s.dpr); } } };
}
export function creditsPage(back: () => void): Page {
  const el = h('section', 'page'), text = h('div', 'credits soft'); for (const [a, b] of CREDITS) text.append(h('p', '', h('b', '', a), h('br'), b));
  el.append(h('div', 'body', text), h('div', 'row', link('Back', back))); return { el, first: () => el.querySelector<HTMLElement>('.link'), open() {} };
}
