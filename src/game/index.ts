// Game module: rules, beacons, fireflies, ghost, title and finish. Implements GameApi. Owner: game. How to use it: docs/GAME.md.
import * as THREE from 'three';
import type { CreateModule, GameApi } from '../core/types';
import { BeaconViews } from './beacons';
import { FireflyViews } from './fireflies';
import { GhostView } from './ghost';
import { FLAMES, Rules } from './rules';
import { Stage } from './stage';
import { GAME } from './tuning';

const create: CreateModule = async (ctx) => {
  const A = ctx.services.assets, only = ctx.params.get('layers')?.split(','), city = !only || only.includes('greybox');
  const file = (p: string) => (city && A ? A.json(p).catch((e: unknown) => { ctx.warn('game', e); return null; }) : Promise.resolve(null));
  const [routeFile, collectFile] = await Promise.all([file('level/route.json'), file('level/collectibles.json')]);
  const rules = new Rules(ctx, routeFile, collectFile); if (!city) rules.noCourse();
  const beacons = new BeaconViews(ctx, rules), flies = new FireflyViews(ctx, rules), ghost = new GhostView(ctx, rules), stage = new Stage(ctx, rules);

  // ---- the shared interface, on the object other modules already hold
  const g = ctx.game as GameApi, call = <K extends 'startRun' | 'retry' | 'retryFromBeacon' | 'startFreeRoam' | 'toTitle'>(k: K) => { (g as any)[k] = () => rules[k](); };
  (['startRun', 'retry', 'retryFromBeacon', 'startFreeRoam', 'toTitle'] as const).forEach(call); g.setMode = (m) => rules.setMode(m);
  const live = (o: object, get: Record<string, () => unknown>) => Object.defineProperties(o, Object.fromEntries(Object.entries(get).map(([k, f]) => [k, { get: f, configurable: true, enumerable: true }])));
  live(g, { time: () => rules.time, flame: () => rules.flame, beacons: () => rules.beacons, nextBeacon: () => rules.next, collected: () => rules.found.size, collectTotal: () => rules.fireflies.length });
  const color = new THREE.Color(), service = {
    startOpening: () => rules.startOpening(), startTimed: () => rules.startTimed(), togglePause: () => rules.togglePause(), setFlameColor(id: string) { const ok = rules.setFlameColor(id); if (ok) tint(); return ok; },
    resetProgress() { rules.resetProgress(); ghost.reload(); tint(); }, startTrial: (i: number) => rules.startTrial(i), rules, tuning: GAME,
    startRun: g.startRun, retry: g.retry, retryFromBeacon: g.retryFromBeacon, startFreeRoam: g.startFreeRoam, toTitle: g.toTitle,
  };
  ctx.services.game = live(service, {
    phase: () => rules.phase, opening: () => rules.phase === 'opening', openingCount: () => rules.route.opening, failed: () => rules.phase === 'failed', sandbox: () => rules.sandbox, results: () => rules.results, medals: () => { const { silver, gold } = rules.route.medals; return { bronze: Infinity, silver, gold }; }, medal: () => rules.save.data.medal,
    best: () => rules.best, hasFinished: () => rules.save.data.finishes > 0, firstRun: () => rules.firstRun, hint: () => rules.hint, flameColors: () => rules.flames, flameColor: () => rules.flameColor, ghosts: () => ghost.choices, fireflyNear: () => flies.near, after: () => rules.after, ghost: () => ghost.choice, trials: () => rules.trialList, trial: () => rules.trial, trialOffer: () => rules.offer, lastTrial: () => rules.lastTrial, trialAgain: () => Math.max(0, rules.againT), routeFromFile: () => rules.fromFile,
  });
  (service as any).setGhost = (id: string) => ghost.choose(id);
  function tint() { const f = FLAMES.find((x) => x.id === rules.flameColor)!; color.set(f.color); if (f.id === 'amber') delete ctx.services.flameColor; else ctx.services.flameColor = color.clone(); beacons.orbColor.copy(color).multiplyScalar(1); }

  let alarm = 0;
  return {
    name: 'game',
    init() {
      if (rules.beacons.length) void ctx.world.add(BeaconViews.colliders(rules) as any, 'beacons');
      beacons.build(); flies.build(); stage.build(); tint();
      const moving = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape', 'KeyR', 'KeyP', 'Tab', 'Backquote']);
      addEventListener('keydown', (e) => { if ((rules.phase === 'failed' || rules.phase === 'done') && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !moving.has(e.code)) rules.anyKey = true; });
      addEventListener('pagehide', () => rules.flushGhost());
    },
    fixedUpdate(dt) { rules.fixedUpdate(dt); },
    update(dt) {
      const gd = ctx.time.gameDt; rules.update(dt); beacons.update(gd, dt); flies.update(gd); ghost.update(gd); stage.update(gd);
      // the picture darkens as the flame dies
      const P = ctx.render.post, low = GAME.lowAt.v, want = rules.phase === 'failed' ? 1 : rules.phase === 'run' && rules.flame < low ? (1 - rules.flame / low) * 0.55 : 0; alarm += (want - alarm) * (1 - Math.exp(-dt * (rules.phase === 'failed' ? 5 : 3)));
      if (alarm > 0.003 || P.vignette) { P.vignette = alarm < 0.003 ? 0 : alarm * 0.85; P.exposure = 1 - 0.2 * Math.max(0, alarm - 0.5) * 2; } // calm: back at the lamp, not the end of the game
      // until the interface exists: one press starts, one press plays again
      if (!ctx.services.ui && !document.getElementById('ui')?.childElementCount) { const k = ctx.services.input, m = g.mode; if ((m === 'title' || m === 'results') && k && (k.pressed('jump') || k.pressed('interact'))) { if (m === 'title') rules.startRun(); else rules.startTimed(); } }
    },
  };
};
export default create;
