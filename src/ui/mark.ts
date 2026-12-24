// The GLIM wordmark, drawn as strokes like routed sign letters. The foot of the L carries a burning wick: the I.
import { h, svg } from './dom';
import { Wick } from './wick';

const S = 17;
/** 296 x 100, baseline at 100. The wick stands at x 150 on the foot of the L, 19 wide. */
export const LETTERS =
  `<g fill="none" stroke="currentColor" stroke-width="${S}" stroke-linecap="round" stroke-linejoin="round">` +
  '<path d="M75.5 21.6A38 41.5 0 1 0 83.6 55H57"/><path d="M112.5 8.5V91.5H171"/><path d="M204.5 91.5V8.5L246 62L287.500 8.500V91.5"/></g>';
export function mark(cls = ''): { el: HTMLDivElement; wick: Wick } {
  const wick = new Wick(2.95);
  const el = h('div', 'mark ' + cls, svg('0 0 296 100', LETTERS, 'm-letters'), h('div', 'm-i', wick.el));
  el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'GLIM');
  return { el, wick };
}
