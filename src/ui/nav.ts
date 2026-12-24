// Menus with keyboard and gamepad. One rule: exactly one thing has the focus, and it is always visible. Owner: ui.
import type { GameContext } from '../core/types';

const SILENT = /^(Tab|F\d|Shift|CapsLock|NumLock|ScrollLock|PrintScreen|ContextMenu|Audio|Media|Volume|Dead|Backquote)/;
/** A key that says "go on" on a screen without a choice. */
export const goesOn = (e: KeyboardEvent) => !(e.repeat || e.ctrlKey || e.metaKey || e.altKey || SILENT.test(e.code) || /^(Arrow|Escape|Control|Alt|Meta)/.test(e.code));
/** Things that react to left and right themselves (sliders, choices). */
export type Adjust = HTMLElement & { adjust?: (dir: -1 | 1) => void };
export class Nav {
  root: HTMLElement | null = null; private back: (() => void) | null = null; private padWas = 0; private rep = 0; private repDir = ''; private armed = false;
  /** Any key that is not a menu move (title screen). */
  other: (() => void) | null = null;
  /** Gamepad B where the keyboard's Esc is handled by the game itself (pause). */
  padBack: (() => void) | null = null;
  /** The next key belongs to someone else (rebinding). */
  captive = false;
  /** Nothing can be chosen yet: the results have just appeared and the player is still pressing his moves. */
  deaf = false;
  private quiet = 0;
  // A mouse that only lies there marks nothing. It takes over the mark once it has really moved, since the page opened or since the last key.
  private awake = false; private x = NaN; private y = NaN; private restX = NaN; private restY = NaN; /** The mouse set the mark last. */ private byMouse = false;
  constructor(private ctx: GameContext, private host: HTMLElement) {
    addEventListener('pointermove', (e) => {
      this.x = e.clientX; this.y = e.clientY; if (this.awake || !this.root) return; if (Number.isNaN(this.restX)) { this.restX = this.x; this.restY = this.y; return; }
      if (Math.hypot(this.x - this.restX, this.y - this.restY) < 5) return; this.awake = true; host.classList.add('mouse'); this.point(e.target);
    }, { capture: true, passive: true });
    host.addEventListener('focusin', () => { if (performance.now() > this.quiet) ctx.bus.emit('uiHover', {}); });
    host.addEventListener('pointerover', (e) => { if (this.awake) this.point(e.target); });
    host.addEventListener('click', (e) => { if (this.deaf) { e.stopPropagation(); e.preventDefault(); } }, { capture: true });
    host.addEventListener('click', (e) => { if ((e.target as Element).closest?.('button,input')) ctx.bus.emit('uiClick', {}); });
    addEventListener('keydown', (e) => this.key(e));
  }
  private point(at: EventTarget | null) { const t = (at as Element | null)?.closest?.<HTMLElement>('[data-nav]'); if (!t || !this.root?.contains(t)) return; this.byMouse = true; this.host.classList.remove('by-keys'); if (document.activeElement !== t && !t.contains(document.activeElement)) t.focus({ preventScroll: true }); }
  private rest() { this.awake = this.byMouse = false; this.restX = this.x; this.restY = this.y; this.host.classList.remove('mouse'); }
  /** A key or the pad moves the mark: the mouse is out of it until it moves again. */
  private keys() { this.rest(); this.host.classList.add('by-keys'); }
  open(root: HTMLElement | null, first?: HTMLElement | null, back: (() => void) | null = null, other: (() => void) | null = null) {
    this.rest(); this.host.classList.remove('by-keys'); this.root = root; this.back = back; this.padBack = null; this.other = other; this.armed = false; this.quiet = performance.now() + 60;
    if (root) (first ?? this.items()[0])?.focus({ preventScroll: true }); else (document.activeElement as HTMLElement | null)?.blur?.();
  }
  private items(): HTMLElement[] { return this.root ? [...this.root.querySelectorAll<HTMLElement>('[data-nav]')].filter((e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled) : []; }
  /** Move to the nearest item in that direction, by where things are on the screen. */
  private go(dx: number, dy: number) {
    const all = this.items(), cur = document.activeElement?.closest?.<HTMLElement>('[data-nav]'); if (!all.length) return;
    if (!cur || !this.root!.contains(cur)) { all[0].focus({ preventScroll: true }); return; }
    const a = cur.getBoundingClientRect(), ax = dy && !dx ? a.left + Math.min(a.width / 2, 30) : (a.left + a.right) / 2, ay = (a.top + a.bottom) / 2; let best: HTMLElement | null = null, score = Infinity;
    for (const e of all) { if (e === cur) continue; const b = e.getBoundingClientRect(), bx = dy && !dx ? b.left + Math.min(b.width / 2, 30) : (b.left + b.right) / 2, by = (b.top + b.bottom) / 2, along = (bx - ax) * dx + (by - ay) * dy, off = Math.abs((bx - ax) * dy) + Math.abs((by - ay) * dx); if (along < 4 || (dx && off > a.height * 1.2)) continue; const s = along + off * 2.2; if (s < score) { score = s; best = e; } }
    // At the end of a line go round.
    if (!best) { const i = all.indexOf(cur), f = dx + dy > 0 ? 1 : -1; best = all[(i + f + all.length) % all.length]; }
    best.focus({ preventScroll: true });
  }
  private move(dir: 'l' | 'r' | 'u' | 'd') {
    this.keys();
    const cur = document.activeElement?.closest?.<Adjust>('[data-nav]');
    if ((dir === 'l' || dir === 'r') && cur?.adjust && this.root?.contains(cur)) { cur.adjust(dir === 'l' ? -1 : 1); return; }
    this.go(dir === 'l' ? -1 : dir === 'r' ? 1 : 0, dir === 'u' ? -1 : dir === 'd' ? 1 : 0);
  }
  /** `go`: the key that is printed beside "Play". Wherever the mouse has put the mark, it plays; only a mark set by keys is chosen with it. */
  private press(go = false) { if (this.deaf) return; if (go && this.byMouse && this.other) { this.other(); return; } const cur = document.activeElement as HTMLElement | null; if (cur && this.root?.contains(cur)) { if (cur.matches('button')) cur.click(); else (cur as Adjust).adjust?.(1); } else if (this.other) this.other(); else this.items()[0]?.focus({ preventScroll: true }); }
  private key(e: KeyboardEvent) {
    if (!this.root || this.captive || e.ctrlKey || e.metaKey || e.altKey) return;
    const d = ({ ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'u', ArrowDown: 'd' } as const)[e.code as 'ArrowLeft'];
    if (d) { e.preventDefault(); this.move(d); return; }
    if (e.code === 'Escape') { if (!e.repeat && this.back) { e.preventDefault(); this.back(); } return; }
    if (e.code === 'Tab') this.keys(); if (SILENT.test(e.code)) return;
    if (e.repeat) { if (e.code === 'Space' || e.code === 'Enter') e.preventDefault(); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') { e.preventDefault(); this.press(e.code === 'Space'); return; }
    if (this.other) { if (!this.deaf) this.other(); return; }
    const w = ({ KeyA: 'l', KeyD: 'r', KeyW: 'u', KeyS: 'd' } as const)[e.code as 'KeyA']; if (w) this.move(w);
  }
  /** Gamepad, once per frame while a menu is open. */
  update(dt: number) {
    if (!this.root) return; let bits = 0, x = 0, y = 0;
    const pads = navigator.getGamepads?.(); if (pads) for (const p of pads) if (p?.connected) { for (let i = 0; i < Math.min(16, p.buttons.length); i++) if (p.buttons[i].pressed) bits |= 1 << i; if (Math.abs(p.axes[0]) > Math.abs(x)) x = p.axes[0]; if (Math.abs(p.axes[1]) > Math.abs(y)) y = p.axes[1]; }
    // Buttons still held from before the menu opened do not count.
    if (!this.armed) { this.padWas = bits; if (!bits) this.armed = true; }
    const hit = bits & ~this.padWas; this.padWas = bits; if (this.captive) return;
    const dir = bits & 4096 || y < -0.6 ? 'u' : bits & 8192 || y > 0.6 ? 'd' : bits & 16384 || x < -0.6 ? 'l' : bits & 32768 || x > 0.6 ? 'r' : '';
    if (dir) { this.ctx.input.device = 'gamepad'; if (dir !== this.repDir) { this.repDir = dir; this.rep = 0.38; this.move(dir); } else if ((this.rep -= dt) <= 0) { this.rep = 0.11; this.move(dir); } } else this.repDir = '';
    if (hit) this.ctx.input.device = 'gamepad';
    if (hit & 1) this.press(true); else if (hit & 2) { if (!this.deaf) (this.back ?? this.padBack)?.(); } else if (hit & 0b1000001111111100 && this.other && !(hit & 0xf000)) this.other();
  }
}
