// The wick: the letter I of the wordmark, the loading light, the flame meter and the medals are all this one thing.
// It works in units of its own width (1em). Only transforms and opacity change while playing.
import { h, svg, clamp } from './dom';

// Flame tip, 100 units wide like the column. Its foot (y 100) sits on top of the column.
const TIP = 'M0 104C-9 62 4 34 30 4C45-14 55-40 53-70C82-44 109 12 109 58C109 76 105 92 100 104Z';
const CORE = 'M27 104C22 80 34 60 48 42C55 32 59 20 58 6C74 28 84 56 81 78C80 90 77 98 73 104Z';

export class Wick {
  readonly el: HTMLDivElement;
  private col: HTMLDivElement; private tip: HTMLDivElement; private body: HTMLDivElement;
  private shown = -1; private white = -1;
  /** tall: height of the full column in widths. */
  constructor(readonly tall: number, cls = '') {
    this.col = h('div', 'w-col'); this.body = h('div', 'w-glass', this.col);
    this.tip = h('div', 'w-tip', svg('-20 -80 140 186', `<path class="w-o" d="${TIP}"/><path class="w-f" d="${TIP}"/><path class="w-c" d="${CORE}"/>`));
    this.el = h('div', 'wick ' + cls, h('div', 'w-halo'), this.body, this.tip);
    this.el.style.height = `${tall}em`; this.level(0);
  }
  /** 0 = out, 1 = full. */
  level(v: number) {
    v = clamp(v, 0, 1); const k = Math.round(v * 400) / 400; if (k === this.shown) return; this.shown = k;
    const drop = (1 - k) * this.tall;
    this.col.style.transform = `translateY(${drop.toFixed(3)}em)`;
    // The last of the oil: the flame itself gets small before it goes.
    const s = k <= 0 ? 0 : 0.62 + 0.38 * Math.min(1, k / 0.22);
    this.tip.style.transform = `translateY(${drop.toFixed(3)}em) scale(${s.toFixed(3)})`;
    this.el.classList.toggle('w-out', k <= 0);
  }
  /** 0 = flame colour, 1 = white hot. */
  heat(v: number) { const k = Math.round(clamp(v, 0, 1) * 20) / 20; if (k === this.white) return; this.white = k; this.el.style.setProperty('--hot', String(k)); }
}
