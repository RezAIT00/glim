// The first closing picture: where the camera stands so that the whole burning lamp, Manhattan and the whole cheering Glim are in it, wherever he came down. Pure numbers, tested in tests/closing.mjs. Owner: game.
// Everything is seen from the foot of the great lamp: x along the Promenade (north), z towards the houses, the river at -z.
export interface View { x: number; y: number; z: number; /** Where it looks: angle from +x towards the river, and up. */ yaw: number; pitch: number; fov: number }
export interface Place { x: number; y: number; z: number }
/** The towers of Manhattan stand between 46 and 66 degrees, the bridge at 15. SKY = the highest one. */
const RAD = Math.PI / 180, SKY = 57 * RAD, SOME = 50 * RAD, TOP = 6.55, clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
/** Glim ends on the paving, at most this far from the lamp towards the houses; behind it are the flower beds. */
export const DECK = 4;
/** Room Glim needs: arms up and out. */
export const TALL = 2.3, WIDE = 0.75;
/** After the last lamp his speed dies away (rules.ts, e^-2.6t): where he will stand at the end. air = seconds until he lands. */
export function rest(p: Place, vx: number, vz: number, air: number, floor: number): Place {
  const k = air > 0.02 ? (1 - Math.exp(-2.6 * Math.min(1.7, air))) / 2.6 + 0.09 * Math.exp(-2.6 * air) : 0.09;
  const z = p.z + vz * k; return { x: p.x + vx * k, y: z > DECK ? 0 : floor, z: clamp(z, -1.3, DECK + 0.1) };
}
/** Turns and tilts so that the picture holds all three; how well that works is `score` (higher is better, below 0 something is cut off). */
export function aim(cx: number, cy: number, cz: number, g: Place, aspect: number, fov: number): View & { score: number } {
  const th = Math.tan((fov / 2) * RAD), tw = th * aspect, half = Math.atan(tw), gx = g.x - cx, gz = g.z - cz, gd = Math.hypot(gx, gz), ga = Math.atan2(-gz, gx), ld = Math.hypot(cx, cz), la = Math.atan2(cz, -cx), gw = Math.atan(WIDE / gd), lw = Math.atan(1 / ld);
  // sideways: Glim and lamp whole, with air; then as much of Manhattan as fits, the lamp left of the middle or in it
  const air = 0.1 * half, right = Math.min(ga - gw, la - lw), left = Math.max(ga + gw, la + lw), lo = left + air - half, hi = right - air + half, sky = SKY + 3 * RAD - half, yaw = lo > hi ? (lo + hi) / 2 : clamp(Math.max(sky, 0.3 * la + 0.7 * ((right + left) / 2)), lo, hi);
  let score = 0; if (lo > hi) score -= 40 * (lo - hi); score -= 16 * Math.max(0, SOME + 1.5 * RAD - (yaw + half)) + 5 * Math.max(0, SKY + 3 * RAD - (yaw + half));
  // upwards: the flame and his feet
  const dep = (x: number, z: number) => Math.max(0.3, x * Math.cos(yaw) - z * Math.sin(yaw)), dg = dep(gx, gz), dl = dep(-cx, -cz), up = Math.max((TOP - cy) / dl, (g.y + TALL - cy) / dg), down = Math.min(-cy / dl, (g.y - cy) / dg), a = Math.atan(up), b = Math.atan(down), v = fov * RAD * 0.5, pad = 0.09 * v; const pitch = (a + b) / 2; score -= 40 * Math.max(0, (a - b) / 2 - (v - pad));
  // big enough, and lamp and Glim beside each other
  const size = TALL / (2 * dg * th), gap = Math.abs(ga - la) - gw - Math.atan(0.85 / ld); score += 3 * Math.min(size, 0.3) - 4 * Math.max(0, size - 0.42) + 5 * Math.min(0, gap - 0.02) + 0.6 * Math.min(0.12, Math.max(0, gap)) + 1.2 * Math.min(0.75, (TOP / (2 * dl * th)));
  return { x: cx, y: cy, z: cz, yaw, pitch, fov, score };
}
/** Where to feel for posts and bins close to the lens, in half widths of the picture. */
export const FAN = [-1, -0.9, -0.8, -0.7, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.7, 0.8, 0.9, 1];
/** The shot goes slowly back and up. */
export const drift = (v: View, t: number): View => ({ ...v, x: v.x - 0.35 * t, y: v.y + 0.12 * t });
/** Narrow windows (4:3) need a wider lens. */
export const angle = (aspect: number) => clamp(56 + (16 / 9 - aspect) * 16, 56, 66);
/** The best place on the paving south of both. `free` says whether a camera can stand there and sees both. */
export function choose(g: Place, aspect: number, free: (v: View) => boolean, fov = angle(aspect)): View {
  const list: (View & { score: number })[] = [];
  for (let back = 3.6; back <= 12; back += 0.7) for (const z of [-0.6, 0.6, 1.8, 2.8, 3.6, 4.3]) for (const y of [1.2, 1.7]) list.push(aim(Math.min(0, g.x) - back, y, z, g, aspect, fov));
  list.sort((a, b) => b.score - a.score); for (let i = 0; i < Math.min(60, list.length); i++) if (free(list[i]) && free(drift(list[i], 1.7))) return list[i]; return list[0];
}
