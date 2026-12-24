// Loudness and behaviour of the sound, by ear-independent numbers. Owner: audio. Shown in ?dev=1.
// Volumes are in decibels on top of the balance in public/audio/bank.json.
type Row = readonly [value: number, unit: string, min: number, max: number, group: string, what: string];
const SPEC = {
  body: [-2, 'dB', -24, 12, 'Mix', 'Glim himself: servos, springs, rattles, flame.'],
  steps: [0, 'dB', -24, 12, 'Mix', 'Footsteps and hands.'],
  moves: [0, 'dB', -24, 12, 'Mix', 'Jumps, landings, leaps, slides.'],
  wind: [-3.5, 'dB', -24, 12, 'Mix', 'Wind from speed and height.'],
  city: [0, 'dB', -24, 12, 'Mix', 'City around you.'],
  music: [0, 'dB', -24, 12, 'Mix', 'Music.'],
  game: [0, 'dB', -24, 12, 'Mix', 'Beacons, fireflies, flame warnings.'],
  reverb: [0, 'dB', -24, 12, 'Mix', 'Echo of streets and gardens.'],
  duckLeap: [7, 'dB', 0, 24, 'Mix', 'How far music and city step back for a full super leap.'],
  duckBeacon: [6.5, 'dB', 0, 24, 'Mix', 'The same when a beacon catches fire.'],
  firefly: [0.32, '0..1', 0, 1, 'Mix', 'How loud the nearest firefly rings when it lights up.'],
  apexHush: [0.65, '0..1', 0, 1, 'Leap', 'How quiet the world gets at the top of a super leap.'],
  windSpeed: [27, 'm/s', 10, 60, 'Wind', 'Speed at which the wind is at its loudest.'],
  windHeight: [22, 'm', 5, 80, 'Wind', 'Height at which the breeze on a roof is at its strongest.'],
} as const satisfies Record<string, Row>;
export type AudioKey = keyof typeof SPEC;
export const A = Object.fromEntries(Object.entries(SPEC).map(([k, [v, unit, min, max, group, what]]) => [k, { v, unit, min, max, step: max - min > 20 ? 0.5 : 0.05, group, what }])) as Record<AudioKey, { v: number; unit: string; min: number; max: number; step: number; group: string; what: string }>;
