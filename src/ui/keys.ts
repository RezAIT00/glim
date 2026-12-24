// Keys, mouse buttons and pad buttons as small cream enamel plates, for the device in use. Owner: ui.
import type { GameContext } from '../core/types';
import { h, svg } from './dom';

const MOUSE = (part: string) => svg('0 0 25 31', `<path d="M3 12a9.500 9.500 0 0 1 19 0v7a9.500 9.500 0 0 1-19 0z" fill="none" stroke="currentColor" stroke-width="2.6"/>${part}`);
const FILL: Record<string, string> = {
  Mouse0: '<path d="M4 12a8.500 8.500 0 0 1 7.400-8.400V13H4z" fill="currentColor"/>', Mouse2: '<path d="M21 12a8.500 8.500 0 0 0-7.400-8.400V13H21z" fill="currentColor"/>',
  Mouse1: '<rect x="10.200" y="6" width="4.600" height="8" rx="2.300" fill="currentColor"/>', move: '<path d="M12.500 8v6" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/>',
};
const NAMES: Record<string, string> = { Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse' };
const ROUND = new Set(['Pad0', 'Pad1', 'Pad2', 'Pad3']);
// A PlayStation pad has the same button numbers but other signs on them.
const SHAPE: Record<string, string> = { Pad0: '<path d="M6 6L18 18M18 6L6 18"/>', Pad1: '<circle cx="12" cy="12" r="7.200"/>', Pad2: '<path d="M5.500 5.500H18.500V18.500H5.500Z"/>', Pad3: '<path d="M12 4.500L19.500 17.500H4.500Z"/>' };
const SHAPE_NAME: Record<string, string> = { Pad0: 'Cross', Pad1: 'Circle', Pad2: 'Square', Pad3: 'Triangle' }, SONY: Record<string, string> = { Pad4: 'L1', Pad5: 'R1', Pad6: 'L2', Pad7: 'R2', Pad8: 'Share', Pad9: 'Options', Pad10: 'L3', Pad11: 'R3' };
const sony = () => { for (const p of navigator.getGamepads?.() ?? []) if (p?.connected) return /054c|dualsense|dualshock|playstation|^wireless controller/i.test(p.id ?? ''); return false; };

type InputApi = { bindings: Record<string, string[]>; label(c: string): string };
export const codeFor = (ctx: GameContext, action: string, pad = ctx.input.device === 'gamepad'): string | null => {
  const l = (ctx.services.input as InputApi | undefined)?.bindings?.[action]; if (!l) return null;
  return l.find((c) => c.startsWith('Pad') === pad) ?? null;
};
export function keyFace(ctx: GameContext, code: string | null, el: HTMLElement = h('span', 'key')): HTMLElement {
  el.replaceChildren(); el.classList.remove('round', 'bare');
  if (!code) { el.textContent = '–'; return el; }
  const label = (ctx.services.input as InputApi | undefined)?.label(code) ?? code;
  if (FILL[code]) { el.append(MOUSE(FILL[code])); el.classList.add('bare'); el.setAttribute('aria-label', NAMES[code]); }
  else if (code.startsWith('Pad') && (SHAPE[code] || SONY[code]) && sony()) { if (SHAPE[code]) { el.append(svg('0 0 24 24', `<g fill="none" stroke="currentColor" stroke-width="2.800" stroke-linecap="round" stroke-linejoin="round">${SHAPE[code]}</g>`)); el.classList.add('round'); el.setAttribute('aria-label', SHAPE_NAME[code]); } else { el.textContent = SONY[code]; el.removeAttribute('aria-label'); } }
  else { el.textContent = label; if (ROUND.has(code)) el.classList.add('round'); el.removeAttribute('aria-label'); }
  return el;
}
const stick = (letter: string) => { const e = h('span', 'key round press'); e.textContent = letter; e.setAttribute('aria-label', letter === 'L' ? 'Left stick' : 'Right stick'); return e; };
/** The plate for going forward: the stick on a gamepad. */
export const forward = (ctx: GameContext) => { if (ctx.input.device === 'gamepad') return stick('L'); const k = keyFace(ctx, codeFor(ctx, 'forward')); k.classList.add('press'); return k; };
/** The plate or plates for one hint. */
export function keysFor(ctx: GameContext, id: string): HTMLElement {
  const pad = ctx.input.device === 'gamepad', one = (a: string) => { const k = keyFace(ctx, codeFor(ctx, a)); k.classList.add('press'); return k; };
  if (id === 'look') { if (pad) return stick('R'); const k = h('span', 'key bare press', MOUSE(FILL.move)); k.setAttribute('aria-label', 'Mouse'); return k; }
  // The one move nobody guesses: show the mouse button and the key, so either hand finds it.
  if (id === 'leap' && !pad) { const l = (ctx.services.input as InputApi | undefined)?.bindings?.charge?.filter((c) => !c.startsWith('Pad')) ?? [], m = l.find((c) => c.startsWith('Mouse')), k = l.find((c) => !c.startsWith('Mouse')); if (m && k) return h('span', 'two', ...[m, k].map((c) => { const e = keyFace(ctx, c); e.classList.add('press'); return e; })); }
  if (id === 'move') { if (pad) return stick('L'); return h('span', 'pad4', one('forward'), one('left'), one('back'), one('right')); }
  if (id === 'vault' || id === 'climb' || id === 'bounce') return pad ? stick('L') : one('forward');
  return one(({ jump: 'jump', hop: 'jump', leap: 'charge', wallrun: 'jump', walljump: 'jump', slide: 'slide', roll: 'slide', dash: 'dash', restart: 'restart' } as Record<string, string>)[id] ?? 'jump');
}
