// Lowers the resolution of the 3D picture a little when the graphics card cannot hold 60 fps. Owner: engine.
// The render module applies it: ctx.services.setRenderScale(s). ?res=0.8 fixes it, ?res=1 switches this off; the player
// can do the same in the settings: ctx.services.setResolution('auto' | 0.7), ctx.services.resolution.
import type { GameContext } from './types';
const STEPS = [1, 0.9, 0.8, 0.7, 0.62];
export class DynamicResolution {
  level = 0; private over = 0; private under = 0; private hold = 0; private fixed: number | null;
  constructor(private ctx: GameContext) {
    const r = Number(ctx.params.get('res')), S = ctx.services, saved = () => { const v = ctx.store.settings.resolution; return typeof v === 'number' ? Math.min(1, Math.max(0.5, v)) : null; };
    this.fixed = r > 0 ? Math.min(1, Math.max(0.4, r)) : saved(); S.renderScale = this.fixed ?? 1; S.resolution = this.fixed ?? 'auto';
    S.setResolution = (v: 'auto' | number) => { ctx.store.settings.resolution = v; ctx.store.saveSettings('resolution'); this.apply(saved()); };
    ctx.bus.on('settings', () => { if (!(r > 0) && saved() !== this.fixed) this.apply(saved()); });
  }
  private apply(v: number | null) { this.fixed = v; this.level = this.over = this.under = this.hold = 0; const S = this.ctx.services; S.resolution = v ?? 'auto'; S.renderScale = v ?? 1; if (v === null) S.setRenderScale?.(1); }
  frame(frameMs: number, gpuMs: number, cpuMs: number) {
    const set = this.ctx.services.setRenderScale as ((s: number) => void) | undefined; if (!set) return;
    if (this.fixed !== null) { if (this.hold === 0) { set(this.fixed); this.hold = 1; } return; }
    // Loading, hidden tabs and automatic tests are no measure.
    if (frameMs > 250 || navigator.webdriver || this.ctx.game.mode === 'boot') return;
    if (this.hold > 0) { this.hold -= frameMs; return; }
    // Only the graphics card is helped by fewer pixels.
    if (gpuMs > 15 && frameMs > 17.5 && cpuMs < 14) { this.over += frameMs; this.under = 0; } else { this.over = Math.max(0, this.over - frameMs * 2); if (gpuMs > 0 && gpuMs < 9.5) this.under += frameMs; else this.under = 0; }
    if (this.over > 700 && this.level < STEPS.length - 1) this.go(this.level + 1, set, 1500);
    else if (this.under > 8000 && this.level > 0) this.go(this.level - 1, set, 4000);
  }
  private go(l: number, set: (s: number) => void, hold: number) { this.level = l; this.over = this.under = 0; this.hold = hold; this.ctx.services.renderScale = STEPS[l]; set(STEPS[l]); }
}
