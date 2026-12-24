// Tiny DOM helpers. Owner: ui.
type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls;
  for (const k of kids) if (k) e.append(k);
  return e;
}
export function svg(viewBox: string, inner: string, cls = ''): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" class="${cls}" aria-hidden="true" focusable="false">${inner}</svg>`;
  return t.content.firstChild as SVGSVGElement;
}
/** The player asked the system for less motion. */
const less = matchMedia('(prefers-reduced-motion: reduce)');
export const calm = () => less.matches;
/** Writes a style only when it changed: comparing numbers is cheaper than touching the DOM. */
/** A time to beat: whole seconds, or with the tenth it needs. */
export const par = (t: number) => clock(t, t % 1 ? 1 : 0);
export class Mover {
  private x = NaN; private y = NaN; private r = NaN; private s = NaN; private o = NaN;
  constructor(readonly el: HTMLElement) {}
  at(x: number, y: number, s = 1, r = 0) {
    x = Math.round(x * 4) / 4; y = Math.round(y * 4) / 4; s = Math.round(s * 500) / 500; r = Math.round(r * 500) / 500;
    if (x === this.x && y === this.y && s === this.s && r === this.r) return;
    this.x = x; this.y = y; this.s = s; this.r = r;
    this.el.style.transform = `translate3d(${x}px,${y}px,0)${r ? ` rotate(${r}rad)` : ''}${s !== 1 ? ` scale(${s})` : ''}`;
  }
  fade(o: number) { o = Math.round(o * 50) / 50; if (o === this.o) return; this.o = o; this.el.style.opacity = String(o); this.el.style.visibility = o > 0 ? 'visible' : 'hidden'; }
}
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const ease = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

/** 1:02.34 (hundredths) */
export function clock(t: number, digits = 2): string {
  if (!Number.isFinite(t)) return '–';
  const k = 10 ** digits, n = Math.round(Math.max(0, t) * k), s = Math.floor(n / k), m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}${digits ? '.' + String(n % k).padStart(digits, '0') : ''}`;
}
/** Difference with a real minus sign: −0.81, +1.20 */
export const diff = (d: number) => (d < 0 ? '\u2212' : '+') + (Math.abs(d) >= 60 ? clock(Math.abs(d), 1) : Math.abs(d).toFixed(2));
