// Every number of the game rules. Owner: game. Read live (.v), sliders in ?dev=1.
type Row = readonly [value: number, unit: string, min: number, max: number, group: string, what: string];
const SPEC = {
  reach: [7, 'm', 1, 12, 'Beacons', 'How near you must pass a beacon or its beam to light it (sideways). The route file can make it wider for one beacon.'],
  reachSpeed: [0.15, 'm per m/s', 0, 0.5, 'Beacons', 'Above 8 m/s the reach grows with your speed (at most 2.5 m), so a lamp you fly past still lights.'],
  reachAbove: [20, 'm', 1, 40, 'Beacons', 'Flying through the beam lights the lamp up to this height above its foot. Not the great lamp: there you land.'],
  near: [3.5, 'm', 0, 12, 'Beacons', 'Inside the reach the flame waits until Glim is this near, turns away or the next number is over: so it is him who lights the lamp. The split counts from entering.'],
  nearWait: [0.35, 's', 0, 2, 'Beacons', 'It waits this long at most; less above 9 m/s, not at all from 14 on, so that a fast runner still sees it catch fire.'],
  reachBelow: [0.7, 'm', 0, 10, 'Beacons', 'The same downwards.'],
  reachUnder: [4, 'm', 0, 10, 'Beacons', 'Whoever runs or falls past beside the roof, up to this far below the foot of the lamp, still lights it if no wall is between him and the flame.'],
  flyTime: [0.26, 's', 0.05, 1, 'Beacons', 'Time the small flame needs from the chest to the lamp.'],
  slowScale: [0.45, 'x', 0.05, 1, 'Beacons', 'Slow motion when a beacon is touched. 1 = none.'],
  slowHold: [0.03, 's', 0, 0.3, 'Beacons', 'How long the slow motion holds.'],
  slowOut: [0.09, 's', 0, 0.6, 'Beacons', 'How long it takes to be at full speed again.'],
  fireScale: [0.3, 'x', 0.05, 1, 'Beacons', 'Slow motion when the lamp catches fire: a small pause for breath. 1 = none.'],
  fireHold: [0.06, 's', 0, 0.5, 'Beacons', 'How long that slow motion holds.'],
  fireOut: [0.26, 's', 0, 1, 'Beacons', 'How long it takes to be at full speed again.'],
  firstHold: [0.4, 's', 0, 2, 'Beacons', 'So much longer at the very first lamp of a new player.'],

  burnBase: [16, 's', 2, 120, 'Flame', 'A full flame lasts this long, plus the next number times the time a beginner needs for the leg.'],
  burnPar: [1.1, 'x', 0, 5, 'Flame', 'See above. Higher = more forgiving.'],
  refill: [0.75, '0..1', 0, 1, 'Flame', 'Flame gained by lighting a beacon.'],
  lowAt: [0.25, '0..1', 0, 1, 'Flame', 'Below this the flame counts as low (warning light and sound).'],
  assist: [0.65, 'x', 0.1, 1, 'Flame', 'How fast the flame burns until the first finished run. 1 = as always.'],
  mercy: [0.8, 'x', 0.1, 1, 'Flame', 'Each time the flame goes out on a leg it burns this much slower there.'],
  mercyFalls: [3, '', 0, 20, 'Flame', 'First run only: after this many deep falls on the way to one lamp every further one slows the flame there like a flame that went out.'],
  openingFloor: [0.35, '0..1', 0, 1, 'Flame', 'In the opening the flame never falls below this.'],
  retryFlame: [0.8, '0..1', 0.1, 1, 'Flame', 'Flame you have at least after going back to a beacon.'],

  retrySpeed: [8, 'm/s', 0, 15, 'Retry', 'Speed after going back to a beacon, if you are already pushing forward.'],
  retryCost: [1, 's', 0, 10, 'Retry', 'Time added to the clock of a timed run for going back to a beacon. Without it R would be a free teleport to every lamp.'],
  retryFlow: [0.35, '0..1', 0, 1, 'Retry', 'Flow after going back to a beacon.'],
  trialAgain: [8, 's', 0, 60, 'Retry', 'This long after a time trial in free roam, the retry key starts the same trial once more.'],
  failDelay: [0.3, 's', 0, 2, 'Retry', 'Keys are ignored this long after the flame went out, so a jump does not skip the moment.'],

  readTime: [1.8, 's', 0.3, 6, 'Hints', 'A card stays at least this long, even when its move is already done.'],
  needLeap: [2.4, 's', 0.2, 20, 'Hints', 'The next lamp is high above a player who has never leapt: the card of the super leap comes after this long, wherever he is.'],
  needAgain: [5, 's', 0.5, 30, 'Hints', 'The same for a player who has leapt before, but has not come nearer for this long. Until the first finished run.'],
  needRoll: [15, 'm/s', 5, 60, 'Hints', 'Falling faster than this, a player who has never rolled gets the card of the roll (five times at most).'],

  deepFall: [6, 'm', 2, 30, 'Hints', 'Landing this far below the ground he last stood on, with the next lamp high above him, counts as a deep fall (signal for the interface; the second one brings the card of the super leap).'],
  shortLeap: [3, 'm', 0.5, 10, 'Hints', 'A super leap that lands this near to where it began, and no higher, went nowhere (signal for the interface).'],

  climbGain: [3, 'm', 0.5, 15, 'Hints', 'A super leap at a lamp high above that ends with him standing less than this much higher was a failed try. The second one on the way to the same lamp brings the card of the super leap.'],

  finishCut: [1.7, 's', 0.3, 5, 'Finish', 'After this long the closing picture cuts from the burning lamp to Glim at the railing.'],
  finishTime: [7.6, 's', 0.5, 15, 'Finish', 'Length of the closing shot before the results appear.'],
  finishSkip: [3, 's', 0, 15, 'Finish', 'From here on any key goes on to the results. Not earlier: players still press keys when they land.'],
  fireflyReach: [2, 'm', 0.5, 5, 'Fireflies', 'How near you must be to catch a firefly.'],
  columnGlow: [1, 'x', 0, 4, 'Look', 'Brightness of the light columns over beacons.'],
} as const satisfies Record<string, Row>;
export type GameKey = keyof typeof SPEC;
export const GAME = Object.fromEntries(Object.entries(SPEC).map(([k, [v, unit, min, max, group, what]]) => [k, { v, unit, min, max, step: max - min > 40 ? 0.5 : max - min > 8 ? 0.1 : 0.005, group, what }])) as Record<GameKey, { v: number; unit: string; min: number; max: number; step: number; group: string; what: string }>;
