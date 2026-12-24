// Player module: runs the movement controller each fixed step. Owner: movement.
import type { CreateModule } from '../core/types';
import type { World } from '../physics/world';
import { Controller, wrap } from './controller';
import { createStandin } from './standin';
import { loadTuning, resetTuning, setTuning, T, TUNING, TUNING_INFO } from './tuning';

const create: CreateModule = (ctx) => {
  loadTuning(ctx.store);
  const p = ctx.player, c = new Controller({ input: ctx.input, player: p, world: () => ctx.world as World, cam: ctx.cam, bus: ctx.bus });
  let prevYaw = p.yaw, standin: (() => void) | null = null;
  ctx.services.tuning = { info: TUNING_INFO, table: TUNING, values: T, set: setTuning, reset: resetTuning };
  /** For camera, fx and ui: the live leap arc while charging, and the controller itself for tools. */
  ctx.services.leapAim = c.aim;
  ctx.services.controller = c;
  // A teleport or a restart moves the player from outside: forget speed, buffers and timers.
  ctx.bus.on('respawn', (e) => { if (e.reason !== 'fell') { c.reset(); prevYaw = p.yaw; } });
  return {
    name: 'player',
    init() { standin = createStandin(ctx, c); },
    fixedUpdate(dt) { prevYaw = p.yaw; c.step(dt); },
    update(_dt, alpha) { p.renderYaw = prevYaw + wrap(p.yaw - prevYaw) * alpha; standin?.(); },
  };
};
export default create;
