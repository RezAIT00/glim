// Every number of mouse and gamepad handling. Same shape as src/player/tuning.ts and src/camera/tuning.ts. Owner: camera.
export interface Tune { v: number; min: number; max: number; step: number; unit: string; group: string; what: string }
const t = (group: string, v: number, unit: string, min: number, max: number, step: number, what: string): Tune => ({ v, min, max, step, unit, group, what });

export const INPUT = {
  mouseSpeed: t('Mouse', 0.0021, 'rad/px', 0.0005, 0.006, 0.0001, 'How far the view turns for one pixel of mouse movement, before the sensitivity setting.'),
  mousePitch: t('Mouse', 0.88, 'x', 0.4, 1.2, 0.02, 'Up and down compared with left and right. A little lower feels steadier.'),
  padYaw: t('Gamepad', 3.5, 'rad/s', 1, 8, 0.1, 'Fastest turn with the right stick.'),
  padPitch: t('Gamepad', 2.1, 'rad/s', 0.5, 6, 0.1, 'Fastest up and down with the right stick.'),
  padCurve: t('Gamepad', 1.9, 'power', 1, 3, 0.05, 'Higher makes small stick movements finer.'),
  padTurbo: t('Gamepad', 0.55, 'x', 0, 1.5, 0.05, 'Extra turn speed after the stick is held at its edge.'),
  padTurboTime: t('Gamepad', 0.45, 's', 0.1, 1.5, 0.05, 'How long the extra turn speed takes to build up.'),
  padAim: t('Gamepad', 0.6, 'x', 0.2, 1, 0.05, 'The view turns slower by this much while a leap is being charged, for a steady aim.'),
  stickInner: t('Gamepad', 0.14, '0..1', 0.02, 0.35, 0.01, 'Stick travel ignored in the middle (worn sticks drift).'),
  stickOuter: t('Gamepad', 0.94, '0..1', 0.8, 1, 0.01, 'Stick travel that already counts as full.'),
  moveCurve: t('Gamepad', 1.25, 'power', 1, 2.5, 0.05, 'Higher gives finer slow walking with the left stick.'),
  triggerPress: t('Gamepad', 0.22, '0..1', 0.05, 0.6, 0.01, 'Trigger travel that counts as pressed.'),
  triggerRelease: t('Gamepad', 0.55, 'x of peak', 0.2, 0.9, 0.01, 'The trigger counts as released when it falls to this share of its deepest point.'),
  restartHold: t('Buttons', 0.75, 's', 0.4, 2, 0.05, 'Holding restart this long restarts the whole run.'),
  rumble: t('Gamepad', 0.7, 'x', 0, 1.5, 0.05, 'Strength of gamepad vibration.'),
};
export type InputTuning = typeof INPUT;
