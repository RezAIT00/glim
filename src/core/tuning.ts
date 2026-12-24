// Finds every tuning file (src/<folder>/tuning.ts) and keeps changed values in the browser. Owner: engine.
// A tuning file exports objects like TUNING = { runSpeed: { v, min, max, step, unit, group, what }, ... }; code reads .v live.
import type { Store } from './types';
export interface Tune { v: number; min: number; max: number; step?: number; unit?: string; group?: string; what?: string; about?: string }
export interface TuneSet { id: string; items: Record<string, Tune>; defaults: Record<string, number> }

const files = import.meta.glob<Record<string, unknown>>('../*/tuning.ts');
let sets: Promise<TuneSet[]> | null = null;
const isTune = (x: any): x is Tune => !!x && typeof x === 'object' && typeof x.v === 'number' && typeof x.min === 'number' && typeof x.max === 'number';

export function tuneSets(store: Store): Promise<TuneSet[]> {
  return (sets ??= (async () => {
    const out: TuneSet[] = [];
    for (const [path, load] of Object.entries(files)) {
      const folder = path.split('/')[1]; if (folder === 'core') continue;
      let mod: Record<string, unknown>; try { mod = await load(); } catch { continue; }
      for (const val of Object.values(mod)) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const e = Object.entries(val); if (!e.length || !e.every(([, t]) => isTune(t))) continue;
        const items = val as Record<string, Tune>, info = (mod.TUNING_INFO as { key: string; value: number }[] | undefined);
        // Defaults come from the file itself, also when the owner has already applied saved values.
        const defaults = Object.fromEntries(e.map(([k, t]) => [k, info?.find((i) => i.key === k)?.value ?? (t as Tune).v]));
        out.push({ id: out.some((s) => s.id === folder) ? folder + '2' : folder, items, defaults });
      }
    }
    const first = ['player', 'camera', 'input'], rank = (s: TuneSet) => { const i = first.indexOf(s.id); return i < 0 ? 9 : i; };
    out.sort((a, b) => rank(a) - rank(b));
    const saved = store.get<Record<string, Record<string, number>>>('tune', {});
    for (const s of out) if (s.id !== 'player') for (const [k, v] of Object.entries(saved[s.id] ?? {})) if (s.items[k] && Number.isFinite(v)) s.items[k].v = v;
    return out;
  })());
}
export const changed = (s: TuneSet) => Object.fromEntries(Object.entries(s.items).filter(([k, t]) => Math.abs(t.v - s.defaults[k]) > 1e-9).map(([k, t]) => [k, +t.v.toFixed(5)]));
/** The player folder saves its own values. */
export function saveTunes(store: Store, all: TuneSet[]) { store.set('tune', Object.fromEntries(all.filter((s) => s.id !== 'player').map((s) => [s.id, changed(s)]).filter(([, c]) => Object.keys(c as object).length))); }
/** At start: only fetches the files when something was changed before. */
export function applySaved(store: Store) { if (Object.keys(store.get<object>('tune', {})).length) void tuneSets(store); }
