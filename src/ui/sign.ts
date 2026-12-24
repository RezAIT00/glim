// The beacon plate: an old Brooklyn enamel street sign with its hump, drawn to the width of the name. Owner: ui.
import { h } from './dom';

/** Outline of the plate, inset by d. Origin: middle of the top edge of the bar. */
function outline(w: number, hgt: number, hw: number, hh: number, r: number, d: number): string {
  const x = w / 2 - d, t = d, b = hgt - d, c = hw / 2 - d * 0.6, k = hh - d, q = Math.max(1, r - d);
  return `M${-x + q} ${t}H${-c - hh * 0.32}C${-c + hh * 0.1} ${t} ${-c + hh * 0.12} ${-k} ${-c * 0.36} ${-k}H${c * 0.36}C${c - hh * 0.12} ${-k} ${c - hh * 0.1} ${t} ${c + hh * 0.32} ${t}H${x - q}` +
    `A${q} ${q} 0 0 1 ${x} ${t + q}V${b - q}A${q} ${q} 0 0 1 ${x - q} ${b}H${-x + q}A${q} ${q} 0 0 1 ${-x} ${b - q}V${t + q}A${q} ${q} 0 0 1 ${-x + q} ${t}Z`;
}
export class Sign {
  readonly el = h('div', 'sign'); private art = h('div', 'art'); private meter = document.createElement('canvas').getContext('2d')!;
  private anim: Animation | null = null; private still = matchMedia('(prefers-reduced-motion: reduce)');
  constructor() { this.el.append(this.art); }
  /** Units: 100 = 1em of the interface. */
  draw(name: string, top: string, lines: { text: string; warm?: boolean }[] = [], burning = true): string {
    this.meter.font = '680 150px "Glim Sign"'; const up = name.toUpperCase(), tw = this.meter.measureText(up).width + up.length * 9, w = Math.max(lines.length > 1 ? 780 : 620, tw + 330), H = lines.length ? 396 : 262, hw = top.length > 3 ? 560 : 330, hh = 128;
    const screw = (x: number) => `<circle cx="${x}" cy="${H / 2}" r="27" fill="#6d3f22" opacity=".55"/><circle cx="${x}" cy="${H / 2}" r="17" fill="#c9bea6"/><path d="M${x - 11} ${H / 2 + 6}L${x + 11} ${H / 2 - 6}" stroke="#6b6250" stroke-width="5"/>`;
    this.box = { w: w / 100, h: (H + hh) / 100 }; return `<svg viewBox="${-w / 2} ${-hh} ${w} ${H + hh}" style="width:${w / 100}em;height:${(H + hh) / 100}em;margin-left:${-w / 200}em" aria-hidden="true"><path d="${outline(w, H, hw, hh, 34, 0)}" fill="#14263a"/><path d="${outline(w, H, hw, hh, 34, 19)}" fill="none" stroke="#f5eedf" stroke-width="9" stroke-linejoin="round"/>` +
      screw(-w / 2 + 86) + screw(w / 2 - 86) + `<g fill="#f5eedf" text-anchor="middle" font-family="Glim Sign"><text y="185" font-size="150" font-weight="680" letter-spacing="9">${up.replace(/[<&]/g, '')}</text>${top ? `<text y="-6" font-size="98" font-weight="640">${top.replace(/[<&]/g, '')}</text>` : '<path d="M0 -98C26 -66 36 -46 36 -28A36 36 0 0 1 -36 -28C-36 -46 -20 -62 0 -98Z" transform="translate(0 14)" ' + (burning ? 'fill="var(--flame)"/>' : 'fill="none" stroke="#f5eedf" stroke-width="9" opacity=".6"/>')}` + (lines.length ? `<text y="322" font-size="122" font-weight="620" style="font-variant-numeric:tabular-nums">${lines.map((l, i) => `<tspan${i ? ' dx="52"' : ''}${l.warm ? ' fill="var(--flame)"' : ''}>${l.text}</tspan>`).join('')}</text>` : '') + '</g></svg>';
  }
  /** Width and height below its top edge in em, while it can be read. */
  get size() { return this.left > 0 ? this.box : null; }
  private left = 0;
  /** Counted in the time of the game, so that it also holds while a film or a test steps through the frames. */
  tick(dt: number) { this.left -= dt; }
  private box = { w: 0, h: 0 };
  show(name: string, top: string, lines: { text: string; warm?: boolean }[], seconds = 3, burning = true) {
    this.art.innerHTML = this.draw(name, top, lines, burning); this.left = seconds;
    this.anim?.cancel(); const T = seconds * 1000, still = this.still.matches;
    this.anim = this.el.animate(still ? [{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }] : [
      { opacity: 0, transform: 'translateY(-1.1em) rotate(-2.2deg)', easing: 'cubic-bezier(.2,.9,.3,1)' }, { opacity: 1, transform: 'translateY(0) rotate(1.3deg)', offset: 0.085, easing: 'ease-in-out' },
      { transform: 'rotate(-.7deg)', offset: 0.17, easing: 'ease-in-out' }, { transform: 'rotate(.3deg)', offset: 0.25, easing: 'ease-in-out' }, { opacity: 1, transform: 'none', offset: 0.33 }, { opacity: 1, transform: 'none', offset: 0.88 }, { opacity: 0, transform: 'translateY(-.4em)' }], { duration: T, fill: 'none' });
  }
  hide() { this.anim?.cancel(); this.anim = null; this.left = 0; }
}
