// Every number that shapes how Glim moves, in one place. Owner: movement.
// Each line: value, unit, smallest, largest, group, what it does in plain words.
// Values can be changed while playing: TUNING.runSpeed.v = 10, or the ?dev=1 panel. Changes are kept under store key "tuning".
import type { Store } from '../core/types';

type Row = readonly [value: number, unit: string, min: number, max: number, group: string, about: string];

const SPEC = {
  // ---- running
  runSpeed: [9, 'm/s', 5, 14, 'Run', 'Running speed when you have no flow yet.'],
  flowSpeed: [15, 'm/s', 9, 24, 'Run', 'Running speed with a full flow meter.'],
  startSpeed: [3.6, 'm/s', 0, 9, 'Run', 'Speed you get on the very first step from standing.'],
  accelLow: [36, 'm/s2', 10, 150, 'Run', 'How hard Glim pushes off at low speed.'],
  accelHigh: [7, 'm/s2', 1, 40, 'Run', 'How hard Glim keeps pushing near top speed.'],
  stopDecel: [44, 'm/s2', 5, 120, 'Run', 'Braking when you let go of the stick.'],
  skidDecel: [80, 'm/s2', 10, 200, 'Run', 'Braking when you push the opposite way.'],
  skidPush: [0.45, 'x', 0, 1, 'Run', 'Share of the old speed Glim pushes off with after turning right round.'],
  turnLow: [16, 'rad/s', 3, 40, 'Run', 'Turning speed when slow.'],
  turnHigh: [4.6, 'rad/s', 1, 15, 'Run', 'Turning speed at full flow speed. Turning bends momentum.'],
  turnSharp: [0.6, 'x', 0, 2, 'Run', 'Turns of more than about 35 degrees go this much quicker at speed.'],
  wallTurn: [0.8, 'x', 0, 1, 'Run', 'Speed kept when Glim drifts into a wall while steering another way, or catches a corner. 0 = off.'],
  turnLoss: [0.07, 'per rad', 0, 0.6, 'Run', 'Share of speed lost for each radian turned at speed.'],
  overDrag: [0.75, '1/s', 0, 4, 'Run', 'How fast speed above your top speed fades on the ground.'],
  overDragMin: [1.2, 'm/s2', 0, 10, 'Run', 'Smallest fade of extra speed on the ground.'],
  slopeGain: [0.35, 'x', 0, 1, 'Run', 'How much running downhill speeds you up.'],
  stepHeight: [0.46, 'm', 0.1, 0.7, 'Run', 'Kerbs and stairs up to this height are simply run over.'],

  // ---- flow
  flowRun: [0.1, '1/s', 0, 1, 'Flow', 'Flow gained each second by just running fast.'],
  flowRunCap: [0.55, '0..1', 0, 1, 'Flow', 'Plain running fills the meter only up to here. Moves do the rest.'],
  flowOver: [0.045, '1/m', 0, 0.3, 'Flow', 'Extra speed (from leaps and rolls) turns into flow at this rate.'],
  flowMove: [0.1, '0..1', 0, 0.5, 'Flow', 'Flow for each clean move: vault, wall-jump, wall-run, mantle.'],
  flowRoll: [0.2, '0..1', 0, 0.6, 'Flow', 'Flow for a perfectly timed roll.'],
  flowDrain: [0.55, '1/s', 0, 3, 'Flow', 'Flow lost each second when slow.'],
  flowBonk: [0.3, '0..1', 0, 1, 'Flow', 'Flow lost when you run flat into a wall or land badly.'],

  // ---- jump
  jumpSpeed: [14.4, 'm/s', 6, 25, 'Jump', 'Upward speed of a jump.'],
  gravity: [31, 'm/s2', 12, 60, 'Jump', 'Gravity on the way up.'],
  gravityFall: [35, 'm/s2', 12, 70, 'Jump', 'Gravity on the way down.'],
  apexBand: [3.6, 'm/s', 0, 8, 'Jump', 'Near the top (slower than this, up or down) held jumps float a little.'],
  apexGravity: [0.52, 'x', 0.2, 1, 'Jump', 'Gravity at the top of a held jump, as a share.'],
  jumpCut: [2.7, 'x', 1, 6, 'Jump', 'Extra gravity after letting go of jump early. Bigger = lower tap jump.'],
  maxFall: [46, 'm/s', 15, 90, 'Jump', 'Fastest fall.'],
  fastFall: [30, 'm/s2', 0, 90, 'Jump', 'Extra gravity while slide is held in the air.'],
  airAccel: [27, 'm/s2', 0, 80, 'Jump', 'Steering strength in the air.'],
  airCoast: [3.5, 'm/s2', 0, 20, 'Jump', 'Slowing in the air with no stick input, for exact landings.'],
  airBackAccel: [5, 'm/s2', 0, 80, 'Jump', 'How gently he starts to drift back after that.'],
  airBack: [2.5, 'm/s', 0, 30, 'Jump', 'Pulling back in the air stops Glim, then he drifts back no faster than this.'],
  hopGain: [0.6, 'm/s', 0, 5, 'Jump', 'Jumping straight on from a landing gains this much, up to your running top speed.'],
  airTop: [24, 'm/s', 12, 60, 'Jump', 'Speed above this fades in the air (not during a leap, which flies the arc shown).'],
  airOverDrag: [0.6, '1/s', 0, 4, 'Jump', 'How fast speed above airTop fades in the air.'],
  airJump: [12, 'm/s', 4, 22, 'Jump', 'Upward speed of the flame hop (jump again in the air).'],
  hopTurn: [0.65, '0..1', 0, 1, 'Jump', 'How much the flame hop turns your motion towards the stick.'],

  // ---- forgiveness
  coyote: [0.13, 's', 0, 0.3, 'Forgiveness', 'You can still jump this long after running off an edge.'],
  jumpBuffer: [0.15, 's', 0, 0.4, 'Forgiveness', 'A jump pressed this long before landing still counts.'],
  wallCoyote: [0.18, 's', 0, 0.4, 'Forgiveness', 'You can still wall-jump this long after leaving the wall.'],
  balance: [0.7, 'm', 0, 1.2, 'Forgiveness', 'Running along a wall top or roof edge: how far to the side Glim looks for floor to stay on. 0 = off.'],
  edgeStop: [170, 'm/s2', 0, 400, 'Forgiveness', 'Letting go of the stick (or pulling back) near a drop brakes up to this hard, so Glim stops on the roof instead of sliding off. 0 = off.'],
  ledgePop: [0.46, 'm', 0, 0.8, 'Forgiveness', 'Feet this much below an edge are lifted onto it.'],
  headSlip: [0.42, 'm', 0, 0.8, 'Forgiveness', 'A head that clips a corner on the way up slips around it by up to this much.'],
  memory: [0.45, 's', 0, 1.2, 'Forgiveness', 'Speed blocked by a wall comes back if you clear its top within this time.'],
  lift: [1.5, 'm', 0, 2, 'Forgiveness', 'A jump that clears an edge anyway, but would bump into it first, is hurried over it by up to this much. 0 = off.'],
  liftSpeed: [19, 'm/s', 8, 40, 'Forgiveness', 'Fastest rise while that happens.'],
  magnetReach: [0.16, 'x', 0, 0.4, 'Forgiveness', 'Landings missed by up to this share of your speed are gently corrected.'],
  magnetBack: [0.32, 'x', 0, 0.6, 'Forgiveness', 'The same for jumps that would sail over a small platform into the deep: shortened by up to this share.'],
  magnetAccel: [15, 'm/s2', 0, 40, 'Forgiveness', 'Strength of that gentle correction.'],

  dodge: [1, 'm', 0, 1.5, 'Forgiveness', 'Poles, trunks and corners are curved around when a side-step of up to this much clears them. 0 = off.'],

  autoDuck: [1, '0/1', 0, 1, 'Forgiveness', 'Running at something that hangs low, with room below: Glim ducks under it without the slide key (which does it earlier and faster).'],

  // ---- mid-air dash
  dashSpeed: [18, 'm/s', 8, 40, 'Dash', 'Speed of the flame dash.'],
  dashAdd: [4, 'm/s', 0, 15, 'Dash', 'Always at least this much faster than before.'],
  dashTime: [0.17, 's', 0.05, 0.5, 'Dash', 'Length of the burst. Gravity is off during it.'],
  dashLift: [2.6, 'm/s', 0, 10, 'Dash', 'Upward speed at the end of the burst.'],
  dashKeep: [2.5, 'm/s', 0, 10, 'Dash', 'Speed gained that stays after the burst.'],
  dashTop: [20.5, 'm/s', 10, 40, 'Dash', 'A dash never leaves you with more speed than this (unless you were faster already), so dashes do not add up.'],
  dashGround: [3, 'm/s', 0, 15, 'Dash', 'On the ground a dash takes you at most this much above your running top speed, so real moves stay faster than hammering the key.'],
  dashMinExit: [13, 'm/s', 5, 25, 'Dash', 'Slowest speed after the burst.'],
  dashCooldown: [0.55, 's', 0, 4, 'Dash', 'Pause between dashes on the ground. A press during the pause waits for its end.'],

  // ---- super leap
  chargeTime: [0.62, 's', 0.1, 2, 'Leap', 'Time to a full charge.'],
  leapMin: [14, 'm/s', 5, 25, 'Leap', 'Launch speed of a barely charged leap.'],
  leapFlat: [26.5, 'm/s', 12, 50, 'Leap', 'Launch speed of a full leap aimed low and far.'],
  leapUp: [32, 'm/s', 12, 55, 'Leap', 'Launch speed of a full leap aimed high.'],
  leapGravity: [28, 'm/s2', 12, 60, 'Leap', 'Gravity during a leap.'],
  leapRunAdd: [0.32, 'x', 0, 1, 'Leap', 'Share of running speed added to the leap.'],
  leapAngleBase: [47, 'deg', 20, 75, 'Leap', 'Launch angle when the camera looks level.'],
  leapAngleGain: [1.15, 'x', 0, 3, 'Leap', 'How much looking up or down changes the launch angle.'],
  leapAngleMin: [30, 'deg', 10, 60, 'Leap', 'Flattest launch.'],
  leapAngleMax: [79, 'deg', 45, 89, 'Leap', 'Steepest launch.'],
  leapAssist: [15, 'deg', 0, 30, 'Leap', 'The launch angle may bend this much to reach the roof you look at.'],
  leapRoof: [1, '0/1', 0, 1, 'Leap', 'A charged leap straight at a house front aims for its roof even when the camera looks level.'],
  leapRoofPower: [1.15, 'x', 1, 1.5, 'Leap', 'A leap that aims at a roof may be this much stronger than a normal full one.'],
  leapScramble: [3.6, 'm', 0, 6, 'Leap', 'The aim counts on this much running and pulling up above the top of the arc.'],
  leapLate: [0.4, 's', 0, 1.5, 'Leap', 'A leap charged on the ground and let go this long after running off the edge still has full power, then it fades to the mid-air power.'],
  leapAirPower: [0.6, 'x', 0, 1, 'Leap', 'Charge allowed when leaping from mid-air (uses the mid-air move).'],
  leapWall: [1.1, 'm', 0, 3, 'Leap', 'Leaping with a house wall this close in front goes straight up that wall.'],
  leapBrush: [9, 'm/s', 0, 60, 'Leap', 'A leap still rising faster than this does not turn into a side wall-run when it brushes a wall.'],
  chargeAir: [0.6, 'x', 0.2, 1, 'Leap', 'In the air the charge fills up to here. The ground, a wall or a timed roll does the rest.'],

  // ---- walls
  wallReach: [0.5, 'm', 0.1, 1.2, 'Wall', 'How far from the body a wall can be caught.'],
  wallTime: [1.6, 's', 0.3, 5, 'Wall', 'Longest wall-run.'],
  wallMinSpeed: [4.5, 'm/s', 1, 12, 'Wall', 'Slowest speed that starts a wall-run.'],
  wallSpeed: [10.5, 'm/s', 5, 25, 'Wall', 'Wall-runs pull you up to at least this speed.'],
  wallAccel: [12, 'm/s2', 0, 60, 'Wall', 'How fast that happens.'],
  wallCarry: [17, 'm/s', 8, 40, 'Wall', 'Speed from a wall-jump that the next wall-run takes over, at most.'],
  wallLift: [4.6, 'm/s', 0, 12, 'Wall', 'Upward speed at the start of a wall-run.'],
  wallLiftMax: [7, 'm/s', 0, 15, 'Wall', 'Most upward speed carried into a wall-run.'],
  wallGravity: [6, 'm/s2', 0, 40, 'Wall', 'Gravity at the start of a wall-run.'],
  wallGravityEnd: [13, 'm/s2', 0, 60, 'Wall', 'Gravity at the end of a wall-run.'],
  wallExitLift: [3.2, 'm/s', 0, 10, 'Wall', 'Small push up when the wall ends under you.'],
  wallBeside: [2, 'm', 0, 10, 'Wall', 'Flying along a wall without steering into it still starts a wall-run when the landing would be this much lower than the take-off. 0 = off.'],
  wallExitHelp: [1, '0/1', 0, 1, 'Wall', 'Lets go of the wall at the last moment that still lands on the platform beside it, when staying on would drop Glim past it.'],
  climbSpeed: [7.5, 'm/s', 0, 20, 'Wall', 'Speed of running straight up a wall.'],
  climbCarry: [0.5, 'x', 0, 1.5, 'Wall', 'Share of the running speed above 5 m/s that turns into extra climbing speed.'],
  climbTime: [0.24, 's', 0, 1.5, 'Wall', 'How long that lasts.'],
  runUpMax: [5.4, 'm', 2.7, 9, 'Wall', 'Running flat at a wall: edges up to this height are reached without pressing jump.'],
  runUpFast: [0.3, 'x', 0, 1, 'Wall', 'Running flat at a wall with full flow goes up this much faster.'],
  wallSlide: [4.5, 'm/s', 0, 20, 'Wall', 'Fall speed while pressed against a wall. Rises after half a second.'],
  wallJumpUp: [13.2, 'm/s', 5, 25, 'Wall', 'Upward speed of a wall-jump.'],
  wallJumpOut: [9.5, 'm/s', 2, 20, 'Wall', 'Speed away from the wall.'],
  wallJumpSteer: [0.7, 'rad', 0, 1.5, 'Wall', 'How far the stick can bend a wall-jump.'],

  wallAgain: [0.55, 'x', 0, 1, 'Wall', 'Push off the same spot of the same wall again without coming down: this share of the usual height, and no new mid-air move. Keeps hammering jump from climbing towers.'],

  // ---- vault, mantle, ledge
  vaultMax: [1.6, 'm', 0.6, 2, 'Climb', 'Obstacles up to this height are vaulted without slowing.'],
  vaultLook: [0.095, 's', 0, 0.3, 'Climb', 'How early a vault starts, as time before touching.'],
  vaultMinSpeed: [6.5, 'm/s', 2, 15, 'Climb', 'Slowest speed through a vault.'],
  pushTime: [0.05, 's', 0, 0.5, 'Climb', 'Running straight at a wall within reach: Glim pulls up by itself after touching it this long.'],
  wedgeTime: [0.4, 's', 0.2, 3, 'Climb', 'Holding a direction this long without getting anywhere (wedged between small things): Glim climbs the wall, steps round the thing or hops over it by himself.'],
  vaultJump: [1.06, 'x', 0.7, 1.6, 'Climb', 'Jump strength when jumping out of a vault.'],
  reach: [2.65, 'm', 1.5, 4, 'Climb', 'Highest edge above the feet that hands can catch.'],
  mantleSpeed: [9.5, 'm/s', 2, 25, 'Climb', 'Speed of pulling up over an edge.'],
  mantleRush: [0.35, 'x', 0, 1.5, 'Climb', 'Arriving at full speed makes a pull-up this much quicker.'],
  overhang: [1.3, 'm', 0, 2.5, 'Climb', 'Cornices and balconies up to this deep are climbed round when running up the wall below them.'],
  mantleKeep: [0.92, 'x', 0, 1.2, 'Climb', 'Share of your speed that survives a pull-up.'],
  mantleMinExit: [5.5, 'm/s', 0, 15, 'Climb', 'Slowest speed after a pull-up.'],

  // ---- slide and landing
  slideBoost: [2.8, 'm/s', 0, 10, 'Slide', 'Speed added when a slide starts.'],
  slideDrag: [4.2, 'm/s2', 0, 30, 'Slide', 'Slowing during a slide on flat ground.'],
  slideSlope: [1, 'x', 0, 2, 'Slide', 'How much a slope drives the slide.'],
  slideTurn: [2.1, 'rad/s', 0, 10, 'Slide', 'Steering while sliding.'],
  slideHeight: [0.9, 'm', 0.7, 1.4, 'Slide', 'Body height while sliding or rolling.'],
  crawlSpeed: [4.5, 'm/s', 1, 9, 'Slide', 'Speed under a low gap when the slide has run out.'],
  rollWindow: [0.24, 's', 0.05, 0.6, 'Landing', 'Press slide this long before touching down for a perfect roll.'],
  rollLate: [0.1, 's', 0, 0.3, 'Landing', 'Press slide this long after touching down and it is still a perfect roll.'],
  rollImpact: [9.5, 'm/s', 3, 30, 'Landing', 'Softest landing that becomes a roll (below it you slide).'],
  rollGain: [0.24, 'x', 0, 1, 'Landing', 'Share of fall speed a perfect roll turns into running speed.'],
  rollCap: [21, 'm/s', 9, 40, 'Landing', 'A roll cannot push you above this speed.'],
  rollTime: [0.4, 's', 0.1, 1, 'Landing', 'Length of a roll.'],
  hardImpact: [21, 'm/s', 5, 50, 'Landing', 'Landings harder than this cost some speed without a roll.'],
  hardKeep: [0.82, 'x', 0, 1, 'Landing', 'Speed kept in such a landing.'],
  heavyImpact: [27.5, 'm/s', 8, 70, 'Landing', 'Landings harder than this make Glim stumble without a roll.'],
  heavyKeep: [0.4, 'x', 0, 1, 'Landing', 'Speed kept in a stumble.'],
  heavyTime: [0.4, 's', 0, 1.5, 'Landing', 'Length of a stumble. Jump, dash and leap cut it short.'],
  heavyCancel: [0.13, 's', 0, 1, 'Landing', 'Earliest moment the next move cuts a stumble short.'],

  // ---- world
  bounceSpeed: [17, 'm/s', 5, 40, 'World', 'Upward speed from an awning.'],
  bounceHeld: [21.5, 'm/s', 5, 45, 'World', 'Upward speed from an awning when jump is held or just pressed.'],
  bounceGrow: [0.2, 'x', 0, 1, 'World', 'Each further bounce without touching a floor is this much stronger, so nobody is trapped on an awning.'],
  bounceForward: [1.5, 'm/s', 0, 10, 'World', 'Forward speed gained on an awning.'],
  softDrag: [5, '1/s', 0, 20, 'World', 'How strongly branches slow you.'],
  softSpeed: [9, 'm/s', 0, 30, 'World', 'Branches never slow you below this.'],
} as const satisfies Record<string, Row>;

export type TuningKey = keyof typeof SPEC;
export interface TuningInfo { key: TuningKey; value: number; unit: string; min: number; max: number; group: string; about: string }

export const TUNING_INFO: TuningInfo[] = (Object.keys(SPEC) as TuningKey[]).map((key) => {
  const [value, unit, min, max, group, about] = SPEC[key] as Row; return { key, value, unit, min, max, group, about };
});
/** Live values. Read these in the controller every step; write them through setTuning. */
export const T = Object.fromEntries(TUNING_INFO.map((i) => [i.key, i.value])) as Record<TuningKey, number>;

/** The same live values in the shape the ?dev=1 panel reads: TUNING.runSpeed.v, .min, .max, .step, .unit, .group, .what */
export interface TuningEntry { v: number; min: number; max: number; step: number; unit: string; group: string; what: string }
export const TUNING = Object.fromEntries(TUNING_INFO.map((i) => {
  const span = i.max - i.min, step = span > 40 ? 0.5 : span > 8 ? 0.1 : 0.01;
  const e = { min: i.min, max: i.max, step, unit: i.unit, group: i.group, what: i.about } as TuningEntry;
  Object.defineProperty(e, 'v', { enumerable: true, get: () => T[i.key], set: (x: number) => setTuning(i.key, x) });
  return [i.key, e];
})) as Record<TuningKey, TuningEntry>;

let store: Store | null = null;
let overrides: Partial<Record<TuningKey, number>> = {};
export function loadTuning(s: Store) {
  store = s; overrides = {};
  const o = s.get<Record<string, unknown>>('tuning', {});
  for (const i of TUNING_INFO) { const v = o?.[i.key]; if (typeof v === 'number' && isFinite(v)) { T[i.key] = Math.min(i.max, Math.max(i.min, v)); overrides[i.key] = T[i.key]; } }
}
export function setTuning(key: TuningKey, value: number, save = true) {
  const i = TUNING_INFO.find((x) => x.key === key); if (!i || !isFinite(value)) return;
  T[key] = Math.min(i.max, Math.max(i.min, value));
  if (T[key] === i.value) delete overrides[key]; else overrides[key] = T[key];
  if (save) store?.set('tuning', overrides);
}
export function resetTuning(key?: TuningKey) {
  for (const i of TUNING_INFO) if (!key || i.key === key) { T[i.key] = i.value; delete overrides[i.key]; }
  store?.set('tuning', overrides);
}
