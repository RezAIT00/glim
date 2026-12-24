// Every number of the camera. Same shape as src/player/tuning.ts: change v, the rest is for the ?dev=1 panel. Owner: camera.
export interface Tune { v: number; min: number; max: number; step: number; unit: string; group: string; what: string }
const t = (group: string, v: number, unit: string, min: number, max: number, step: number, what: string): Tune => ({ v, min, max, step, unit, group, what });

export const CAMERA = {
  // Where the camera sits
  distance: t('Camera position', 4.5, 'm', 2.5, 8, 0.1, 'Distance behind the robot when standing or running slowly.'),
  height: t('Camera position', 1.85, 'm', 1, 3, 0.05, 'Height above the feet that the camera turns around. Higher puts the robot lower in the picture.'),
  restPitch: t('Camera position', -0.19, 'rad', -0.6, 0.2, 0.01, 'Up/down angle the camera returns to. Negative looks down.'),
  pitchMin: t('Camera position', -1.3, 'rad', -1.5, -0.5, 0.01, 'Steepest look down.'),
  pitchMax: t('Camera position', 0.95, 'rad', 0.2, 1.4, 0.01, 'Steepest look up.'),

  // Following
  followTime: t('Following', 0.11, 's', 0.03, 0.4, 0.01, 'How softly the camera follows sideways and forwards. Higher trails more.'),
  followLead: t('Following', 0.86, '0..1', 0, 1, 0.01, 'How much of the running speed the camera already expects. 1 = never trails.'),
  heightTimeGround: t('Following', 0.17, 's', 0.03, 0.6, 0.01, 'Softness up and down on the ground. Hides steps and kerbs.'),
  heightTimeAir: t('Following', 0.13, 's', 0.03, 0.6, 0.01, 'Softness up and down in the air.'),
  hopIgnore: t('Following', 0.9, 'm', 0, 2, 0.05, 'Height of a hop that does not move the view.'),
  maxLag: t('Following', 1.15, 'm', 0.3, 3, 0.05, 'The robot is never further than this from where the camera expects it.'),
  aheadSide: t('Following', 0.085, 's', 0, 0.3, 0.005, 'Looks this far ahead when running sideways across the picture.'),
  aheadMax: t('Following', 1.2, 'm', 0, 3, 0.05, 'Largest look ahead.'),
  aheadTime: t('Following', 0.38, 's', 0.05, 1.5, 0.01, 'How slowly the look ahead builds up.'),

  // Speed
  speedFrom: t('Speed', 7, 'm/s', 0, 15, 0.5, 'Speed at which the camera starts to pull back and widen.'),
  speedTo: t('Speed', 19, 'm/s', 8, 40, 0.5, 'Speed at which it is fully pulled back.'),
  speedDistance: t('Speed', 1.7, 'm', 0, 5, 0.1, 'Extra distance at full speed.'),
  speedFov: t('Speed', 13, 'deg', 0, 30, 0.5, 'Extra field of view at full speed.'),
  speedTime: t('Speed', 0.42, 's', 0.05, 1.5, 0.01, 'How slowly distance and field of view follow the speed.'),
  backDistance: t('Speed', 0.22, 's', 0, 0.6, 0.01, 'Extra distance when moving towards the camera, to see where you are going.'),
  leapDistance: t('Speed', 1.1, 'm', 0, 4, 0.1, 'Extra distance while flying in a super leap.'),

  // Turning by itself
  alignMouse: t('Turning by itself', 0.95, 'rad/s', 0, 4, 0.05, 'Fastest turn behind the direction of travel with keyboard and mouse.'),
  alignPad: t('Turning by itself', 1.7, 'rad/s', 0, 4, 0.05, 'The same with a gamepad.'),
  alignWait: t('Turning by itself', 0.9, 's', 0, 4, 0.05, 'It waits this long after you moved the view with the mouse.'),
  alignWaitPad: t('Turning by itself', 0.35, 's', 0, 4, 0.05, 'The same with a gamepad.'),
  alignEase: t('Turning by itself', 0.8, 's', 0.05, 3, 0.05, 'How gently it starts after the wait.'),
  alignWall: t('Turning by itself', 1.5, 'x', 0, 4, 0.1, 'Turns this much faster during a wall-run.'),
  pitchReturn: t('Turning by itself', 0.35, 'rad/s', 0, 2, 0.05, 'How fast the up/down angle returns to rest while running.'),
  recenterTime: t('Turning by itself', 0.1, 's', 0.03, 0.5, 0.01, 'Softness of the "centre the view" key.'),

  // Falling
  landingEdge: t('Falling', 0.8, '0..1', 0.3, 1, 0.01, 'The landing point is kept above this share of the lower half of the picture.'),
  fallTime: t('Falling', 0.165, 's', 0.05, 1, 0.01, 'How quickly the view tilts down to the landing point.'),
  fallBack: t('Falling', 0.42, 's', 0.05, 2, 0.01, 'How quickly it comes back up after landing.'),
  landLevel: t('Falling', 0, 'rad', -0.3, 1, 0.01, 'After a flight that looked down, the view comes back up to this angle at most, also if the player had looked up steeply to aim the leap.'),
  brim: t('Falling', 2.0, 'm', 0, 4, 0.1, 'Just landed behind a roof edge and the camera still outside over the drop: it stays at least this far above the roof, so no parapet comes in between.'),
  fallMax: t('Falling', 1.12, 'rad', 0, 1.4, 0.01, 'Steepest look down it chooses by itself.'),

  keepEdge: t('Falling', 0.72, '0..1', 0.3, 1, 0.01, 'The view turns by itself so that Glim is never further from the middle than this share of the picture.'),

  // Special moves
  wallShift: t('Moves', 0.75, 'm', 0, 2, 0.05, 'Shift to the open side during a wall-run.'),
  wallRoll: t('Moves', 0.06, 'rad', 0, 0.3, 0.005, 'Tilt of the picture during a wall-run, once a run has been finished.'),
  wallRollNew: t('Moves', 0.035, 'rad', 0, 0.3, 0.005, 'The same until the first finish: 2 degrees.'),
  airRoll: t('Moves', 0.5, 'x', 0, 1, 0.05, 'In the air and in falls this share is left of the tilt in turns and of the sideways shaking. Until the first finish there is neither.'),
  turnRoll: t('Moves', 0.004, 'rad per rad/s', 0, 0.03, 0.001, 'Tilt of the picture in fast turns, at most 0.02 (1.1 degrees). None until the first finish.'),
  moveTime: t('Moves', 0.2, 's', 0.05, 1, 0.01, 'How softly shift and tilt come and go.'),
  chargeDrop: t('Moves', 0.32, 'm', 0, 1, 0.01, 'The camera sinks this much while charging a leap.'),
  chargeClose: t('Moves', 0.7, 'm', 0, 2, 0.05, 'It comes this much closer while charging.'),
  chargeSide: t('Moves', 0.7, 'm', 0, 1.5, 0.02, 'It moves this far over the shoulder while charging, so the robot does not cover the target.'),
  chargeLook: t('Moves', 0.75, 'rad', 0, 1.1, 0.01, 'The picture looks up this much at most by itself when a leap aims at a roof above the picture. The aim itself does not change.'),
  chargeFov: t('Moves', 6, 'deg', 0, 20, 0.5, 'It zooms in this much while charging.'),
  chargeOpen: t('Moves', 20, 'deg', 0, 35, 0.5, 'The view opens by up to this much while charging, until the aimed roof edge and Glim are both in the picture.'),
  tremble: t('Moves', 0.0018, 'rad', 0, 0.01, 0.0002, 'Very fine trembling from the moment the charge is full until the leap is let go, before the shake setting.'),
  leapKick: t('Moves', 8, 'deg', 0, 25, 0.5, 'Sudden widening when the leap is let go.'),
  kickTime: t('Moves', 0.16, 's', 0.04, 0.6, 0.01, 'Length of that kick.'),
  settle: t('Moves', 200, 'm/s2', 60, 600, 10, 'Before a hard landing the camera brakes this hard and settles down behind Glim. More = it stays closer and stops more suddenly.'),
  leapLag: t('Moves', 1.2, 'm', 0, 3, 0.05, 'At a full leap Glim shoots ahead of the camera by this much more than usual, then the camera catches up.'),
  leapWide: t('Moves', 0.75, '0..1', 0, 1, 0.05, 'The view stays at least this wide until a leap lands (share of the extra width at full speed), so nothing moves at the top.'),
  leapShake: t('Moves', 0.5, '0..1', 0, 1, 0.05, 'Shake when a full leap is let go.'),
  slideDrop: t('Moves', 0.45, 'm', 0, 1.2, 0.05, 'The camera sinks this much while sliding.'),

  duckHeight: t('Moves', 0.66, 'm', 0.4, 1.5, 0.02, 'Height of the view while sliding under something low.'),

  // Impact
  dip: t('Impact', 0.021, 'm per m/s', 0, 0.08, 0.001, 'How far the camera sinks on landing, for each m/s of impact.'),
  dipMax: t('Impact', 0.42, 'm', 0, 1.2, 0.01, 'Largest sink on landing.'),
  dipSpeed: t('Impact', 15, 'rad/s', 5, 40, 0.5, 'How fast the sink swings back.'),
  dipDamp: t('Impact', 0.62, '0..1', 0.2, 1, 0.01, 'How little it swings past. 1 = not at all.'),
  dipRoll: t('Impact', 0.55, 'x', 0, 1, 0.05, 'Share of the sink that is left when you roll.'),
  shakeAngle: t('Impact', 0.02, 'rad', 0, 0.08, 0.001, 'Largest shake angle, before the shake setting.'),
  shakeFrom: t('Impact', 13, 'm/s', 3, 30, 0.5, 'Landings softer than this do not shake.'),
  buffet: t('Impact', 0.0016, 'rad', 0, 0.01, 0.0002, 'Fine trembling at very high speed (from 15 m/s, full at 26), before the shake setting.'),
  shakeFade: t('Impact', 2.2, '1/s', 0.5, 6, 0.1, 'How fast shaking dies away.'),

  calm: t('Impact', 0.3, 'x', 0, 1, 0.05, 'With reduced motion, only this share is left of shake, kicks, lean, sink and speed widening.'),

  // Walls
  radius: t('Walls', 0.21, 'm', 0.15, 0.5, 0.01, 'Free space kept around the camera.'),
  wallIn: t('Walls', 0.075, 's', 0.02, 0.4, 0.005, 'How quickly it comes closer when a wall is near. It takes more time when the wall is still far off.'),
  wallNear: t('Walls', 2.2, 'm', 0.5, 3, 0.1, 'A wall that only comes later never holds the camera closer than this: better to see the robot now.'),
  wallFree: t('Walls', 0.13, 's', 0.05, 1, 0.01, 'How quickly it comes out again while it is closer than that.'),
  wallOut: t('Walls', 0.5, 's', 0.05, 2, 0.01, 'How slowly it goes back out.'),
  wallHold: t('Walls', 0.18, 's', 0, 1, 0.01, 'It waits this long before going back out.'),
  predict: t('Walls', 0.42, 's', 0, 1, 0.01, 'How far into the future it looks for walls.'),
  orbit: t('Walls', 1.15, 'rad', 0, 1.2, 0.05, 'With a wall right behind, the camera swings along it by up to this angle to keep the robot in the picture. 0 = never.'),
  orbitFast: t('Walls', 0.11, 's', 0.03, 0.5, 0.01, 'How quickly it swings while it is squeezed against the robot. Otherwise it takes 0.22 s.'),
  orbitAim: t('Walls', 1.4, 'm', 0, 3, 0.1, 'While a leap is being charged it swings beside him only if the room behind is less than this.'),
  aimSwing: t('Walls', 1.35, 'rad', 0, 1.5, 0.05, 'The largest swing beside him while a leap is being charged with a wall at his back.'),
  aimView: t('Walls', 0.1, '', 0, 1, 0.05, 'How much of that swing the picture turns along. Little: Glim stays on one side of the picture and the target on the other.'),
  stay: t('Walls', 0.8, 'rad', 0, 1.2, 0.05, 'Turning the view into a wall: the camera stays up to this far behind where it still has room, instead of jumping forward. 0 = never.'),
  stayIn: t('Walls', 0.1, 's', 0.04, 0.4, 0.01, 'How quickly the arm shortens meanwhile. Then the camera slides in behind him.'),
  orbitNow: t('Walls', 1.5, 'm', 0.3, 20, 0.1, 'If something right behind him would cost the arm more than this at once, the camera goes beside it immediately.'),
  orbitFrom: t('Walls', 1.8, 'm', 0, 4, 0.1, 'It swings along the wall when the wall leaves less room than this behind the robot.'),
  orbitRun: t('Walls', 3, 'm', 0, 4, 0.1, 'The same in a wall-run, where there is always a wall close by.'),
  waitFor: t('Walls', 0.9, '0..1', 0.2, 1, 0.05, 'Something wide passes between: the camera waits behind it if this share of the distance is free again a moment later.'),
  blind: t('Walls', 0.14, 's', 0, 0.4, 0.01, 'It never waits longer than this behind something that hides the robot completely.'),
  travel: t('Walls', 0.05, 's', 0, 0.3, 0.01, 'When something comes between at once, the camera goes round it in this time for each metre (less for longer ways). 0 = it jumps.'),
  through: t('Walls', 1, 'x', 0, 2, 0.05, 'Without a free way round, the camera glides straight to the new place in this share of that time and skips only the wall itself. 0 = it jumps.'),
  flick: t('Walls', 1.2, '', 0, 3, 0.1, 'Movement that comes from the player turning the view quickly is followed at once. 0 smooths it like an obstacle.'),
  wallPush: t('Walls', 600, 'm/s2', 100, 5000, 50, 'Hardest pull towards the robot for a wall that is only expected. Lower is softer.'),
  doubt: t('Walls', 0.006, 's', 0, 0.1, 0.002, 'A wall it only expects must be seen this long before the camera reacts. Filters flickers.'),
  narrow: t('Walls', 0.5, 'm', 0.1, 1.2, 0.05, 'Posts and pillars narrower than this may pass in front of the camera.'),
  pots: t('Walls', 1.1, 'm', 0, 1.5, 0.05, 'The camera passes this far above a chimney: the pots on it (up to 0.6 m) are only in the picture, not in the collision world. 0 = it does not look.'),
  closeDrop: t('Walls', 0.55, 'm', 0, 1, 0.05, 'The view sinks to shoulder height when a wall pushes the camera near, so the robot stays in the picture.'),
  liftClose: t('Walls', 0.4, 'm', 0, 1.2, 0.05, 'The view rises this much when the camera is squeezed right against the robot.'),
  fadeFrom: t('Walls', 1.25, 'm', 0.4, 3, 0.05, 'Closer than this the robot starts to turn see-through.'),
  fadeTo: t('Walls', 0.6, 'm', 0.2, 2, 0.05, 'At this distance it is almost gone.'),

  // Standing about
  restSpeed: t('Standing', 3, 'm/s', 0, 8, 0.5, 'Slower than this he counts as standing about: then the camera also looks for a place where decks and fences do not cover him. 0 = never.'),
  restWait: t('Standing', 0.15, 's', 0, 1, 0.05, 'After so long.'),
  restTime: t('Standing', 0.24, 's', 0.05, 1, 0.01, 'How softly it goes there.'),

  // Cutscenes and photos
  blendIn: t('Cutscenes', 0.9, 's', 0, 4, 0.05, 'Time to move into a cutscene view.'),
  blendOut: t('Cutscenes', 0.75, 's', 0, 4, 0.05, 'Time to move back to the game.'),
  photoSpeed: t('Photo camera', 6, 'm/s', 0.5, 40, 0.5, 'Flying speed.'),
};
export type CameraTuning = typeof CAMERA;
