// Strength of every effect. Shown in the ?dev=1 panel. Owner: fx.
type Row = readonly [value: number, unit: string, min: number, max: number, group: string, about: string];
const SPEC = {
  dust: [1, 'x', 0, 2.5, 'Dust', 'How thick all dust is.'],
  stepDust: [1, 'x', 0, 3, 'Dust', 'Dust from running feet.'],
  landDust: [1, 'x', 0, 3, 'Dust', 'Dust ring of a landing.'],
  bits: [1, 'x', 0, 2, 'Dust', 'Number of crumbs, leaves and splinters.'],
  marks: [1, 'x', 0, 2, 'Marks', 'Strength of shoe prints, scuffs and skids.'],
  markLife: [9, 's', 1, 40, 'Marks', 'How long they stay.'],
  flame: [1, 'x', 0, 2.5, 'Fire', 'Brightness of the flame dash and hop.'],
  flameSize: [1, 'x', 0.3, 2, 'Fire', 'Size of these flames.'],
  flameLight: [9, '', 0, 60, 'Fire', 'Light they throw on walls.'],
  embers: [1, 'x', 0, 2, 'Fire', 'Embers gathering while a leap is charged.'],
  sparks: [1, 'x', 0, 2, 'Fire', 'Number of sparks.'],
  shimmer: [1, 'x', 0, 3, 'Fire', 'Hot air bending the picture.'],
  lineFrom: [14, 'm/s', 5, 30, 'Speed', 'Air lines at the edge of the view start here.'],
  lineFull: [26, 'm/s', 10, 50, 'Speed', 'And are strongest here.'],
  lines: [0.16, '', 0, 0.6, 'Speed', 'Their strength.'],
  speedBlur: [0.35, '', 0, 1, 'Speed', 'Extra motion blur at top speed (only if motion blur is on).'],
  pollen: [1, 'x', 0, 1, 'Air', 'Floating pollen in the sun.'],
  hitStop: [0.045, 's', 0, 0.06, 'Speed', 'Tiny pause at the hardest landings. 0 = off.'],
} satisfies Record<string, Row>;
export const FXT = Object.fromEntries(Object.entries(SPEC).map(([k, r]) => [k, { v: r[0], unit: r[1], min: r[2], max: r[3], step: (r[3] - r[2]) / 200, group: r[4], what: r[5] }])) as Record<keyof typeof SPEC, { v: number; unit: string; min: number; max: number; step: number; group: string; what: string }>;
