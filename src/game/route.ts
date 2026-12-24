// The route file: what LEVEL writes, checked and completed with defaults. Format: docs/GAME.md. Owner: game.
export interface Spot { pos: [number, number, number]; yaw: number }
export type BeaconKind = 'post' | 'roof' | 'great';
export interface BeaconSpec {
  name: string; pos: [number, number, number]; yaw: number; kind: BeaconKind; opening: boolean;
  radius: number | null; above: number | null; below: number | null; par: number; respawn: Spot | null;
}
export interface HintSpec { id: string; pos: [number, number, number]; radius: number; height: number; /** Teach it even if the player happened to do it before. */ repeat: boolean }
export interface TrialSpec { name: string; from: number; to: number; par: number; best?: number | null }
export interface MedalTimes { bronze: number; silver: number; gold: number; glim: number }
export interface Route {
  id: string; start: Spot; beacons: BeaconSpec[]; hints: HintSpec[]; trials: TrialSpec[]; medals: MedalTimes;
  title: { pos: [number, number, number]; target: [number, number, number]; fov: number } | null;
  /** Where Glim stands behind the title. */ stand: Spot | null;
  finale: { lamps: [number, number, number][]; look: number | null };
  /** Beacons that belong to the opening; the clock starts at the last of them. */
  opening: number;
}
/** The times to beat on the real course, measured on 24 December 01:03 on the final feel (docs/decisions/game.md). They count before the ones in route.json, so times and rules always change together. */
export const TIMES = {
  medals: { bronze: 210, silver: 115, gold: 80, glim: 60 } as MedalTimes,
  trials: { 'Hicks Roofs': 11, 'Garden Dash': 10.5, 'Willow Roofs': 6.5, 'Hotel Tower': 14, 'The Long Dive': 9.5 } as Record<string, number>,
  /** The course they were measured on: first and last lamp and how many there are. */ course: ['Love Lane', 'The Great Lamp', 16] as const,
};
export interface FireflySpec { id: string; pos: [number, number, number]; name: string }

const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const vec = (x: unknown): [number, number, number] | null => (Array.isArray(x) && x.length >= 3 && x.slice(0, 3).every((v) => typeof v === 'number' && Number.isFinite(v)) ? [x[0], x[1], x[2]] : null);
const spot = (x: any): Spot | null => { const p = vec(x?.pos); return p ? { pos: p, yaw: num(x.yaw, 0) } : null; };
/** Other spellings of hint ids -> the ones the interface draws. */
const HINT_NAMES: Record<string, string> = { run: 'move', mantle: 'climb' };
/** Heights of the wick over the foot of the lamp. */
export const WICK: Record<BeaconKind, number> = { post: 2.93, roof: 1.53, great: 4.79 };

/** Short id of the course: best times and ghosts only count for the course they were run on. */
export function routeId(b: { pos: number[] }[], start: number[]): string {
  let h = 2166136261; for (const p of [start, ...b.map((x) => x.pos)]) for (const v of p) { h ^= Math.round(v * 2) & 0xffff; h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function readRoute(raw: any, warn: (m: string) => void): Route | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.beacons)) return null;
  const beacons: BeaconSpec[] = [];
  raw.beacons.forEach((b: any, i: number) => {
    const pos = vec(b?.pos); if (!pos) { warn(`beacon ${i} has no position`); return; }
    const last = i === raw.beacons.length - 1, kind: BeaconKind = b.kind === 'great' || last ? 'great' : b.kind === 'post' || b.kind === 'roof' ? b.kind : pos[1] > 5 ? 'roof' : 'post';
    beacons.push({ name: typeof b.name === 'string' ? b.name : `Beacon ${i + 1}`, pos, yaw: num(b.yaw, 0), kind, opening: !!b.opening, radius: typeof b.radius === 'number' ? b.radius : null, above: typeof b.above === 'number' ? b.above : null, below: typeof b.below === 'number' ? b.below : null, par: Math.max(2, num(b.par, 0)), respawn: spot(b.respawn) });
  });
  if (beacons.length < 2) { warn('the route needs at least two beacons'); return null; }
  let opening = 0; while (opening < beacons.length - 1 && beacons[opening].opening) opening++;
  if (beacons.some((b, i) => b.opening && i >= opening)) warn('opening beacons must come first');
  const start = spot(raw.start) ?? { pos: [...beacons[0].pos] as [number, number, number], yaw: 0 };
  // Without a given time: a beginner covers about 6.5 m of straight line a second, more slowly when it goes up.
  beacons.forEach((b, i) => { if (b.par > 2) return; const a = i ? beacons[i - 1].pos : start.pos; b.par = Math.max(5, Math.hypot(b.pos[0] - a[0], b.pos[2] - a[2]) / 6.5 + Math.max(0, b.pos[1] - a[1]) * 0.35 + 1.5); });
  const S = beacons.slice(opening).reduce((t, b) => t + b.par, 0), real = beacons[0].name === TIMES.course[0] && beacons[beacons.length - 1].name === TIMES.course[1] && beacons.length === TIMES.course[2], m = real ? TIMES.medals : raw.medals ?? {};
  const medals = { bronze: num(m.bronze, Math.round(S * 1.17)), silver: num(m.silver, Math.round(S * 0.78)), gold: num(m.gold, Math.round(S * 0.56)), glim: num(m.glim, Math.round(S * 0.4)) };
  const hints = (Array.isArray(raw.hints) ? raw.hints : []).flatMap((h: any) => { const p = vec(h?.pos); return p && typeof h.id === 'string' ? [{ id: HINT_NAMES[h.id] ?? h.id, repeat: h.repeat === true, pos: p, radius: num(h.radius, 6), height: num(h.height, 4) }] : []; });
  const trials = (Array.isArray(raw.trials) ? raw.trials : []).flatMap((t: any) => (beacons[t?.from] && beacons[t?.to] && t.to > t.from ? [{ name: String(t.name ?? 'Trial'), from: t.from, to: t.to, par: num((real ? TIMES.trials[t.name] : null) ?? t.par, beacons.slice(t.from + 1, t.to + 1).reduce((s, b) => s + b.par, 0) * 0.5) }] : []));
  const tp = vec(raw.title?.pos), tt = vec(raw.title?.target);
  return {
    id: routeId(beacons, start.pos), start, beacons, hints, trials, medals, opening,
    title: tp && tt ? { pos: tp, target: tt, fov: num(raw.title.fov, 40) } : null,
    // where Glim stands behind the title; the parapet of the hotel tower, looking at Manhattan and the bridge
    stand: spot(raw.title?.stand) ?? { pos: [13, 49.88, 58.42], yaw: -0.42 },
    finale: { lamps: (Array.isArray(raw.finale?.lamps) ? raw.finale.lamps : []).map(vec).filter(Boolean) as [number, number, number][], look: typeof raw.finale?.look === 'number' ? raw.finale.look : null },
  };
}
export function readFireflies(raw: any): FireflySpec[] {
  const seen = new Set<string>(), out: FireflySpec[] = [];
  for (const f of Array.isArray(raw?.fireflies) ? raw.fireflies : []) { const p = vec(f?.pos); if (!p || typeof f.id !== 'string' || seen.has(f.id)) continue; seen.add(f.id); out.push({ id: f.id, pos: p, name: typeof f.name === 'string' ? f.name : '' }); }
  return out;
}
