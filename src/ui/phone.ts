// The polite word for phones and tablets. Needs nothing else, so it can come before any download. Owner: ui.
import './style.css';
import { h } from './dom';
import { mark } from './mark';

/** Resolves when the player wants to try anyway; null when this is a computer. */
export function phoneNotice(): Promise<void> | null {
  const q = new URLSearchParams(location.search), touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if ((!touchOnly && q.get('phone') !== 'show') || (q.has('phone') && q.get('phone') !== 'show')) return null;
  const host = document.getElementById('ui') ?? document.body.appendChild(Object.assign(h('div'), { id: 'ui' }));
  return new Promise((done) => {
    const m = mark('lit'), go = h('button', 'link', 'Try it here anyway'); m.wick.level(1); go.type = 'button';
    const el = h('div', 'phone', m.el, h('p', '', 'Glim leaps from roof to roof, and needs room to run.'), h('p', 'note', 'Please open this page on a computer, with a keyboard and mouse or a gamepad.'), go);
    go.onclick = () => { el.remove(); done(); }; host.append(el);
  });
}
