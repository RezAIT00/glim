// Every number that shapes how Glim is animated. Owner: animation. Same shape as src/player/tuning.ts.
// None of these change how the game plays, only how it looks.
type Row = readonly [value: number, unit: string, min: number, max: number, group: string, about: string];

const SPEC = {
  // ---- running
  stride: [1, 'x', 0.6, 1.5, 'Run', 'Step length. Bigger = fewer, longer steps.'],
  bob: [1, 'x', 0, 2.5, 'Run', 'How much the body rises and falls with each step.'],
  armSwing: [1, 'x', 0, 2, 'Run', 'How far the arms swing.'],
  hipTwist: [1, 'x', 0, 2.5, 'Run', 'How much hips and shoulders turn against each other.'],
  lean: [1, 'x', 0, 2, 'Run', 'Forward lean at speed.'],
  leanAccel: [0.55, 'deg per m/s2', 0, 2, 'Run', 'Extra lean while speeding up, and leaning back while braking.'],
  leanAccelMax: [20, 'deg', 0, 40, 'Run', 'Most extra lean from speeding up or braking.'],
  leanTurn: [0.30, 'x', 0, 1, 'Run', 'How much Glim leans into turns.'],
  leanTurnMax: [24, 'deg', 0, 45, 'Run', 'Most lean in a turn.'],
  leanFreq: [3.2, 'Hz', 0.5, 10, 'Run', 'How quickly the lean follows.'],
  strideVary: [0.08, 'x', 0, 0.3, 'Run', 'Small differences from step to step, so it never looks like a loop.'],
  yawHalf: [0.03, 's', 0, 0.3, 'Run', 'The body turns after the controls with this small delay. Position never lags.'],
  skidDecel: [24, 'm/s2', 5, 100, 'Run', 'Braking harder than this shows a skid.'],
  // ---- weight
  landSquash: [0.5, 'x', 0, 1.5, 'Weight', 'Share of the landing speed that goes into the legs.'],
  landFreq: [2.6, 'Hz', 0.5, 8, 'Weight', 'Stiffness of the leg springs on landing.'],
  landDamp: [0.72, '0..1', 0.2, 1.5, 'Weight', 'Below 1 the body bounces back a little too far.'],
  landMax: [0.44, 'm', 0.1, 0.6, 'Weight', 'Deepest crouch from a landing.'],
  torsoSquash: [0.16, 'x', 0, 0.5, 'Weight', 'Share of the landing that squeezes the belly bellows.'],
  // ---- blending
  blendFast: [0.035, 's', 0.01, 0.2, 'Blending', 'Half-time of quick changes: jump, dash, wall-jump.'],
  blendMove: [0.055, 's', 0.01, 0.3, 'Blending', 'Half-time of normal changes: landing, slide, wall-run.'],
  blendSlow: [0.11, 's', 0.02, 0.5, 'Blending', 'Half-time of calm changes: stopping, idling.'],
  pivotMax: [42, 'deg', 10, 90, 'Feet', 'How far the body may turn over a foot on the ground while running before that foot lets go.'],
  servo: [0.62, '0..1', 0.3, 1, 'Blending', 'Below 1 arms and head go a little too far and settle, like good servos.'],
  // ---- looking
  lookFreq: [2.4, 'Hz', 0.5, 8, 'Head', 'How fast the head turns to what it looks at.'],
  curiousMax: [12, 'm/s', 0, 30, 'Head', 'Up to this speed he has an eye for fireflies and pigeons near by.'],
  lookTurn: [0.22, 's', 0, 1, 'Head', 'In turns the head looks this far ahead in time.'],
  // ---- leap
  trembleHz: [23, 'Hz', 5, 50, 'Leap', 'Speed of the trembling at full charge.'],
  tremble: [1, 'x', 0, 3, 'Leap', 'Strength of the trembling at full charge.'],
  flipTime: [0.72, 's', 0.3, 1.5, 'Leap', 'Length of the somersault in long leaps.'],
  flipMinAir: [1.35, 's', 0.6, 4, 'Leap', 'Leaps with less air time than this do not flip.'],
  diveFlip: [0.56, 's', 0.3, 1, 'Leap', 'Length of the somersault at the end of a deep drop.'],
  pullPart: [0.76, 'x', 0.4, 0.86, 'Climb', 'Share of a pull-up in which the body rises to the edge (the capsule is quicker).'],
  rollRoom: [0.62, 'm', 0.3, 1.2, 'Climb', 'Room his body keeps to a wall ahead while his feet come forward in a roll.'],
  rollBack: [0.3, 'm', 0, 0.5, 'Climb', 'So far he stays behind at most for that.'],
  seeAhead: [0.14, 's', 0, 0.4, 'Climb', 'So long before a vault the body gets ready for it.'],
  reachEarly: [0.065, 's', 0, 0.2, 'Climb', 'So long before a vault the hand leaves for the edge.'],
  climbLag: [0.07, 's', 0, 0.2, 'Climb', 'How long the body lags behind at the start of a vault or pull-up, so it has weight.'],
  reachTime: [0.36, 's', 0.1, 0.8, 'Leap', 'How long before touchdown the legs reach for the ground.'],
  // ---- soft parts
  scarfStiff: [26, '1/s2', 0, 300, 'Soft parts', 'How much the scarf wants to hang in its shape.'],
  scarfBend: [900, '1/s2', 0, 2000, 'Soft parts', 'How stiff the cloth is between its links. Low = it curls up.'],
  scarfMax: [105, 'deg', 30, 180, 'Soft parts', 'How far a link of the scarf may swing up from hanging straight down.'],
  scarfDrag: [6.5, '1/s', 0, 20, 'Soft parts', 'Air drag on the scarf. More = streams out more.'],
  chainDrag: [0.45, '1/s', 0, 20, 'Soft parts', 'Air drag on the pull chain.'],
  chainRub: [11, '1/s', 0, 40, 'Soft parts', 'Friction in the links of the pull chain. More = it stops swinging sooner.'],
  chainMax: [58, 'deg', 10, 120, 'Soft parts', 'How far the pull chain may swing before it meets the lamp shade.'],
  hoodFreq: [5.2, 'Hz', 1, 15, 'Soft parts', 'Stiffness of the spring under the hood.'],
  hoodDamp: [0.2, '0..1', 0.02, 1, 'Soft parts', 'Lower = the hood wobbles longer.'],
  flameWind: [0.018, 'rad per m/s', 0, 0.1, 'Soft parts', 'How far the flame leans back with speed.'],
  hoodGain: [0.0042, 'rad per m/s2', 0, 0.02, 'Soft parts', 'How strongly bumps shake the hood.'],
  // ---- light
  flameGlow: [2.6, 'x', 0, 12, 'Light', 'Brightness of the chest flame material.'],
  flameLight: [1.0, 'x', 0, 20, 'Light', 'Brightness of the light the flame throws on the surroundings.'],
  flameRadius: [3.5, 'm', 1, 15, 'Light', 'Reach of that light.'],
  flameAhead: [0.7, 'm', 0, 2, 'Light', 'How far in front of the chest that light sits, so it does not flood his own body.'],
  eyeGlow: [2.2, 'x', 0, 10, 'Light', 'Brightness of the eyes.'],
  chargeGlow: [3.2, 'x', 1, 8, 'Light', 'How much brighter flame and eyes get at full charge.'],
  // ---- idle
  idleAct: [3.6, 's', 1, 20, 'Idle', 'Time standing still before Glim starts to do something.'],
  idleShift: [7, 's', 2, 30, 'Idle', 'How long the weight stays on one leg.'],
  shiftFreq: [2.2, 'Hz', 0.5, 12, 'Idle', 'How quickly the weight goes over the standing foot before the other one lifts.'],
  finaleCheer: [1.7, 's', 0.3, 6, 'Idle', 'At the end: how long Glim cheers before he strolls to the railing.'],
  finaleWalk: [1.5, 'm/s', 0.6, 3, 'Idle', 'At the end: how fast he strolls there (faster when it is far).'],
  idleGap: [2.6, 's', 0.5, 20, 'Idle', 'Pause between the small things Glim does.'],
} as const satisfies Record<string, Row>;

export type TuningKey = keyof typeof SPEC;
export interface TuningInfo { key: TuningKey; value: number; unit: string; min: number; max: number; group: string; about: string }
export const TUNING_INFO: TuningInfo[] = (Object.keys(SPEC) as TuningKey[]).map((key) => {
  const [value, unit, min, max, group, about] = SPEC[key] as Row; return { key, value, unit, min, max, group, about };
});
/** Live values. */
export const T = Object.fromEntries(TUNING_INFO.map((i) => [i.key, i.value])) as Record<TuningKey, number>;
export function setTuning(key: TuningKey, value: number) {
  const i = TUNING_INFO.find((x) => x.key === key); if (!i || !isFinite(value)) return;
  T[key] = Math.min(i.max, Math.max(i.min, value));
}
/** The same live values in the shape the ?dev=1 panel reads. */
export interface TuningEntry { v: number; min: number; max: number; step: number; unit: string; group: string; what: string }
export const TUNING = Object.fromEntries(TUNING_INFO.map((i) => {
  const span = i.max - i.min, step = span > 40 ? 0.5 : span > 8 ? 0.1 : span > 0.6 ? 0.01 : 0.001;
  const e = { min: i.min, max: i.max, step, unit: i.unit, group: i.group, what: i.about } as TuningEntry;
  Object.defineProperty(e, 'v', { enumerable: true, get: () => T[i.key], set: (x: number) => setTuning(i.key, x) });
  return [i.key, e];
})) as Record<TuningKey, TuningEntry>;
export function resetTuning(key?: TuningKey) { for (const i of TUNING_INFO) if (!key || i.key === key) T[i.key] = i.value; }
