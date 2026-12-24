// What is kept in the browser: progress, best run, ghost. Every field is checked when read, so a damaged or old save never breaks the game. Owner: game.
import type { Store } from '../core/types';
export const SAVE_VERSION = 1;
export type Medal = 'none' | 'bronze' | 'silver' | 'gold' | 'glim';
export const MEDALS: Medal[] = ['none', 'bronze', 'silver', 'gold', 'glim'];
export interface Best { route: string; time: number; splits: number[]; medal: Medal }
export interface SaveData {
  v: number; opening: boolean; runs: number; finishes: number; best: Best | null;
  /** Best medal ever, on any version of the course. */ medal: Medal;
  mastered: Record<string, number>; fireflies: string[]; color: string; trials: Record<string, number>;
  /** Changes when the progress is reset, so an old tab does not bring it back. */ era: number;
}
export interface GhostData { v: number; route: string; time: number; rate: number; stride: number; track: number[] }

const fresh = (): SaveData => ({ v: SAVE_VERSION, opening: false, runs: 0, finishes: 0, best: null, medal: 'none', mastered: {}, fireflies: [], color: 'amber', trials: {}, era: 0 });
const pos = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
const map = (x: any) => { const o: Record<string, number> = {}; if (x && typeof x === 'object' && !Array.isArray(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) o[k] = v; return o; };
export function clean(raw: any): SaveData {
  const s = fresh(); if (!raw || typeof raw !== 'object' || typeof raw.v !== 'number' || raw.v > SAVE_VERSION) return s;
  s.opening = raw.opening === true; s.runs = pos(raw.runs); s.finishes = pos(raw.finishes); s.era = pos(raw.era); s.mastered = map(raw.mastered); s.trials = map(raw.trials);
  if (MEDALS.includes(raw.medal)) s.medal = raw.medal;
  if (typeof raw.color === 'string') s.color = raw.color;
  if (Array.isArray(raw.fireflies)) s.fireflies = [...new Set(raw.fireflies.filter((x: unknown) => typeof x === 'string'))] as string[];
  const b = raw.best;
  if (b && typeof b === 'object' && typeof b.route === 'string' && pos(b.time) > 1 && Array.isArray(b.splits) && b.splits.every((x: unknown, i: number) => pos(x) > 0 && (!i || (x as number) >= b.splits[i - 1]) && (x as number) <= b.time + 0.01)) s.best = { route: b.route, time: b.time, splits: b.splits.slice(), medal: MEDALS.includes(b.medal) ? b.medal : 'none' };
  return s;
}
export class Save {
  data: SaveData; private store: Store;
  constructor(store: Store) { this.store = store; this.data = clean(store.get<unknown>('save', null)); }
  write() { this.sync(); this.store.set('save', this.data); }
  /** The game may be open in several tabs: take over what another one has saved since, so nobody's progress is lost. */
  sync() {
    const d = this.data, o = clean(this.store.get<unknown>('save', null)); if (o.era > d.era) { Object.assign(d, o); return; } if (o.era < d.era) return;
    d.opening ||= o.opening; d.runs = Math.max(d.runs, o.runs); d.finishes = Math.max(d.finishes, o.finishes); if (MEDALS.indexOf(o.medal) > MEDALS.indexOf(d.medal)) d.medal = o.medal;
    if (o.best && (!d.best || (o.best.route === d.best.route && o.best.time < d.best.time))) d.best = o.best;
    for (const [k, v] of Object.entries(o.mastered)) d.mastered[k] = Math.max(d.mastered[k] ?? 0, v); for (const [k, v] of Object.entries(o.trials)) d.trials[k] = Math.min(d.trials[k] ?? Infinity, v);
    if (o.fireflies.some((f) => !d.fireflies.includes(f))) d.fireflies = [...new Set([...d.fireflies, ...o.fireflies])];
  }
  ghost(route: string, stride: number): GhostData | null { return readGhost(this.store.get<unknown>('ghost', null), route, stride); }
  /** Not when the progress was reset in another tab meanwhile. */
  writeGhost(g: GhostData | null) { if (g && clean(this.store.get<unknown>('save', null)).best?.time !== g.time) return; this.store.set('ghost', g); }
  /** Progress only; settings and key bindings stay. */
  reset() { const era = Math.max(this.data.era, clean(this.store.get<unknown>('save', null)).era) + 1; this.data = { ...fresh(), era }; this.store.set('save', this.data); this.writeGhost(null); }
}
export function readGhost(g: any, route: string, stride: number): GhostData | null {
  if (!g || g.v !== SAVE_VERSION || g.route !== route || g.stride !== stride || !(pos(g.time) > 1) || !(pos(g.rate) > 0) || !Array.isArray(g.track)) return null;
  if (g.track.length < stride * 2 || g.track.length % stride || !g.track.every((x: unknown) => typeof x === 'number' && Number.isFinite(x))) return null;
  return g as GhostData;
}
