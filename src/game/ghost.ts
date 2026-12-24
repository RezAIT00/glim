// The ghost: your best run, or a maker's run, beside you. Recording happens in rules.ts. Owner: game.
import type { GameContext } from '../core/types';
import type { Rules } from './rules';
import { readGhost, type GhostData } from './save';

type Maker = 'bronze' | 'gold' | 'light';
const MAKERS: Maker[] = ['bronze', 'gold', 'light'];
export class GhostView {
  private ctx: GameContext; private rules: Rules; private makers: Record<string, GhostData | null> = {}; private asked = false; choice: string;
  /** The makers' runs that fit this course. Only their times come with the game (public/game/ghosts.json), the run itself when somebody chooses it. */
  private list: Partial<Record<Maker, number>> = {}; private splits: Partial<Record<Maker, number[]>> = {}; private loading = new Set<string>();
  constructor(ctx: GameContext, rules: Rules) { this.ctx = ctx; this.rules = rules; const c = ctx.store.get<unknown>('ghostChoice', 'best'); this.choice = MAKERS.includes(c as Maker) ? (c as Maker) : 'best'; }
  /** The robot module comes after this one, so everything waits for the first frame. */
  private ask() {
    this.asked = true; const g = this.ctx.services.robotGhost, A = this.ctx.services.assets; if (!g) return; this.rules.loadGhost(g.stride); if (!this.rules.fromFile || !A) return;
    A.json('game/ghosts.json').then((d: any) => { for (const id of MAKERS) if (d?.[id]?.route === this.rules.route.id && d[id].time > 1) { this.list[id] = d[id].time; if (Array.isArray(d[id].splits)) this.splits[id] = d[id].splits; } this.rules.makerSplits = this.splits.gold ?? null; this.rules.lightTime = this.list.light ?? 0; this.rules.rival = this.splits[this.choice as Maker] ?? null; this.fetch(this.choice); }).catch(() => {});
  }
  private fetch(id: string) {
    const g = this.ctx.services.robotGhost, A = this.ctx.services.assets; if (!g || !A || !(id in this.list) || this.makers[id] || this.loading.has(id)) return; this.loading.add(id);
    A.json(`game/ghost-${id}.json`).then((d: unknown) => { this.makers[id] = readGhost(d, this.rules.route.id, g.stride); if (!this.makers[id]) delete this.list[id as Maker]; }).catch((e: unknown) => this.ctx.warn('ghost', e)).finally(() => this.loading.delete(id));
  }
  reload() { const g = this.ctx.services.robotGhost; if (g) { g.hide(); this.rules.loadGhost(g.stride); } }
  /** "The Lamplighter", far beyond the last medal, shows himself to whoever has won that one. */
  get choices() { return ['best', 'bronze', 'gold', ...(this.rules.save.data.medal === 'glim' ? ['light'] : [])].map((id) => ({ id, time: id === 'best' ? this.rules.bestGhost?.time ?? null : this.list[id as Maker] ?? null })).filter((x) => x.time !== null || x.id === 'best'); }
  choose(id: string) { if (!this.choices.some((x) => x.id === id)) return; this.choice = id; this.rules.rival = this.splits[id as Maker] ?? null; this.ctx.store.set('ghostChoice', id); this.fetch(id); }
  /** The one asked for, or else your own best. On a very first run there is none. */
  get data(): GhostData | null { return (this.choice === 'best' ? null : this.makers[this.choice]) ?? this.rules.bestGhost; }
  private shown = false;
  update(gameDt: number) {
    if (!this.asked) this.ask(); const g = this.ctx.services.robotGhost, R = this.rules; if (!g) return; const on = this.ctx.store.settings.ghost && !R.sandbox && R.phase === 'run', d = on ? this.data : null;
    if (!d || !g.showAt(d.track, R.time, d.rate, gameDt)) { if (this.shown) { g.hide(); this.shown = false; } return; } this.shown = true;
  }
}
