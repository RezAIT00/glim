// The pigeon you see from near (up to 16 m): separate flight and tail feathers, beak, eye, plumage computed per pixel. Farther away birdmesh.ts takes over. Owner: fx.
import * as THREE from 'three';

type V3 = [number, number, number]; type V4 = [number, number, number, number];
const st = (a: number, b: number, x: number) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); }, lin = (a: number, b: number, t: number) => a + (b - a) * t;
// z along the body (-: head), y middle, half width, half height
const S: V4[] = [[0.150, 0.008, 0.007, 0.005], [0.118, 0.006, 0.024, 0.018], [0.075, -0.002, 0.042, 0.035], [0.022, -0.009, 0.0545, 0.050], [-0.030, -0.009, 0.0565, 0.056], [-0.068, 0.002, 0.048, 0.051], [-0.096, 0.021, 0.0335, 0.037], [-0.114, 0.041, 0.0245, 0.027], [-0.128, 0.056, 0.0205, 0.0215], [-0.144, 0.064, 0.0198, 0.0203], [-0.158, 0.0645, 0.0172, 0.0172], [-0.168, 0.0625, 0.0122, 0.0128], [-0.1735, 0.0605, 0.0066, 0.0074], [-0.1755, 0.0595, 0.0008, 0.0009]];
const cat = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
const sec = (u: number) => { const f = u * (S.length - 1), i = Math.min(S.length - 2, Math.floor(f)), t = f - i, p = (k: number) => S[Math.min(S.length - 1, Math.max(0, k))]; return [0, 1, 2, 3].map((k) => cat(p(i - 1)[k], p(i)[k], p(i + 1)[k], p(i + 2)[k], t)); };
const at = (z: number) => { let i = 0; while (i < S.length - 2 && S[i + 1][0] > z) i++; const t = Math.min(1, Math.max(0, (S[i][0] - z) / (S[i][0] - S[i + 1][0]))); return [1, 2, 3].map((k) => lin(S[i][k], S[i + 1][k], t)); };

/** position = wing wide open, aShut = hand folded back (on the way up), aFold = at rest on the flank. aPart: side, bend at the wrist (tail: which feather), head weight, 1 leg 2 tail. aTex: part of the bird and place on it, see PLUMAGE. */
export function pigeonGeometry(): THREE.BufferGeometry {
  const D: Record<string, number[]> = { position: [], normal: [], aFold: [], aFoldN: [], aShut: [], aPart: [], aTex: [] }, idx: number[] = []; let count = 0;
  const put = (p: V3, n: V3, part: V4, tex: V4, f: V3 = p, fn: V3 = n, h: V3 = p) => { D.position.push(...p); D.normal.push(...n); D.aFold.push(...f); D.aFoldN.push(...fn); D.aShut.push(...h); D.aPart.push(...part); D.aTex.push(...tex); return count++; };
  const grid = (nu: number, nv: number, f: (u: number, v: number) => number) => { const g: number[][] = []; for (let i = 0; i <= nu; i++) { g[i] = []; for (let j = 0; j <= nv; j++) g[i][j] = f(i / nu, j / nv); } for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) idx.push(g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j], g[i + 1][j + 1], g[i][j + 1]); };
  const blob = (c: V3, r: V3, nu: number, nv: number, tex: V4) => grid(nu, nv, (u, v) => { const a = u * Math.PI, b = v * Math.PI * 2, n: V3 = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]; return put([c[0] + n[0] * r[0], c[1] + n[1] * r[1], c[2] + n[2] * r[2]], n, [0, 0, 1, 0], tex); });
  // body, neck and head in one skin
  grid(44, 20, (u, v) => {
    const [z, y, w, h] = sec(u), a = v * Math.PI * 2, sx = Math.sin(a), cy = Math.cos(a), e = 0.004, [z2, y2, w2, h2] = sec(Math.min(1, u + e)), [z1, y1, w1, h1] = sec(Math.max(0, u - e)), P: V3 = [sx * w, y + cy * h, z], du: V3 = [sx * (w2 - w1), y2 - y1 + cy * (h2 - h1), z2 - z1], dv: V3 = [cy * w, -sx * h, 0];
    let n: V3 = [du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]]; let l = Math.hypot(...n) || 1; if (n[0] * sx + n[1] * cy < 0) l = -l; n = [n[0] / l, n[1] / l, n[2] / l]; return put(P, n, [0, 0, st(0.070, 0.128, -z), 0], [0, ...P]);
  });
  // beak with a small hook, the white swelling above it, eyes
  grid(7, 8, (u, v) => { const a = v * Math.PI * 2, r = Math.pow(1 - u, 0.55), n: V3 = [Math.sin(a), Math.cos(a), -0.35]; return put([Math.sin(a) * 0.0043 * r, 0.0580 - 0.0030 * u - 0.0045 * u * u * u + Math.cos(a) * 0.0040 * r, -0.1695 - 0.0215 * u], n, [0, 0, 1, 0], [2, u, 0, 0]); });
  for (const s of [-1, 1]) { blob([s * 0.0024, 0.0617, -0.1750], [0.0030, 0.0026, 0.0046], 5, 6, [2, 0, 1, 0]); grid(6, 12, (u, v) => { const a = v * Math.PI * 2, q = u * Math.PI * 0.5, r = 0.0058 * Math.sin(q), n: V3 = [s * Math.cos(q), Math.sin(a) * Math.sin(q), Math.cos(a) * Math.sin(q)]; return put([s * (0.0163 + 0.0036 * Math.cos(q)), 0.0672 + Math.sin(a) * r, -0.1500 + Math.cos(a) * r], n, [0, 0, 1, 0], [1, u, Math.cos(a) * u, Math.sin(a) * u]); }); }
  // tail: twelve feathers, each turns about its root when the fan opens
  for (let i = 0; i < 12; i++) { const j = i - 5.5; grid(8, 2, (v, q) => { const u = q * 2 - 1, L = 0.124 - 0.0009 * j * j, w = 0.0118 * Math.min(1, 0.5 + 2 * v) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (v - 0.86) / 0.14), 3))); return put([u * w, 0.013 - 0.012 * v - 0.0008 * Math.abs(j) - 0.0012 * u * u, 0.096 + L * v], [0.35 * u, 1, 0], [0, j, 0, 2], [4, u, v, j]); }); }
  for (const side of [-1, 1]) {
    // arm: shoulder to hand, all the covering feathers and the inner flight feathers. At rest it is the shield on the flank, its rear edge slants from the rump down and forward
    const lead = (s: number) => -0.050 - 0.036 * Math.sin(Math.min(1, s / 0.7) * 1.5708) + 0.020 * st(0.7, 1, s), chord = (s: number) => (s < 0.7 ? 0.118 + 0.008 * s : lin(0.1236, 0.046, st(0.7, 1, s)));
    grid(20, 12, (s, c) => {
      const saw = Math.abs(((s * 15) % 1) - 0.5) * 2, z = lead(s) + chord(s) * c - (c > 0.95 ? 0.006 * saw * saw : 0), y = 0.022 + 0.015 * Math.sin(Math.min(1, c * 1.1) * 2.7) * (1 - 0.5 * s) - 0.005 * c, n: V3 = [0, 1, (c - 0.3) * 0.55];
      const sa = Math.min(1, s / 0.7), t = lin(0.02 * (1 - sa) + lin(1, 0.55, sa) * c, 0, 0) || 0.02 * (1 - sa) + lin(1, 0.55, sa) * c, ang = lin(1.28, 0.12, Math.pow(sa, 0.8)) - 0.24 * c - 0.14 * Math.max(0, (s - 0.7) / 0.3), fz = -0.076 + 0.190 * t, [by, bw, bh] = at(fz), o = 0.0045 + 0.0045 * Math.sin(Math.PI * Math.min(1, t * 1.05)) - 0.002 * Math.max(0, s - 0.7), F: V3 = [side * (bw + o) * Math.cos(ang), by + (bh + o) * Math.sin(ang), fz];
      return put([side * (0.034 + 0.166 * s), y, z], n, [side, st(0.38, 0.92, s), 0, 0], [5, s, c, side], F, [side * Math.cos(ang), Math.sin(ang), 0.10], [side * (0.034 + 0.120 * s), y, z + 0.008 - 0.020 * st(0.3, 0.7, s)]);
    });
    // hand: ten long feathers, 0 = next to the arm, 9 = front edge of the wing
    for (let i = 0; i < 10; i++) {
      const f = i / 9, L = lin(0.080, 0.142, Math.pow(f, 0.6)) - (i === 9 ? 0.007 : 0), th = lin(1.42, 0.13, Math.pow(f, 0.88)), ts = lin(1.72, 1.02, f), bx = 0.146 + 0.046 * f, bz = lin(-0.034, -0.066, f);
      grid(9, 2, (v, q) => {
        const u = q * 2 - 1, w = 0.0122 * Math.min(1, 0.42 + 2.6 * v) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (v - 0.70) / 0.30), 2.1))), lay = 0.0245 + 0.0008 * i - 0.0016 * u, along = (a: number, x0: number, z0: number): V3 => { const c = Math.cos(a), s = Math.sin(a), k = u * w + 0.012 * v * v; return [side * (x0 + c * L * v - s * k), lay, z0 + s * L * v + c * k]; };
        const zt = 0.104 + 0.0072 * i, fz = lin(-0.005, zt, v), fy = lin(-0.004, 0.024, st(0, 1, v)) - 0.0010 * i + u * w * 0.85, [by, bw, bh] = at(Math.min(0.149, fz)), r = Math.min(1, Math.abs(fy - by) / bh), fx = Math.max(0.0075, bw * Math.sqrt(Math.max(0, 1 - r * r))) + 0.0036 - 0.0002 * i, n: V3 = [-side * Math.sin(th) * 0.4 * u, 1, Math.cos(th) * 0.4 * u];
        return put(along(th, bx, bz), n, [side, 1, 0, 0], [6, u, v, i], [side * fx, fy, fz], [side, 0.25 + 0.3 * u, 0.1], along(ts, 0.034 + 0.120 * (0.68 + 0.30 * f), bz - 0.004));
      });
    }
    // feathered thigh, leg, three toes forward and one back
    const bar = (a: V3, b: V3, r0: number, r1: number, tex: (u: number) => V4) => { const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d), t: V3 = Math.abs(d[1]) > 0.7 * l ? [1, 0, 0] : [0, 1, 0]; let e: V3 = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]]; const m = Math.hypot(...e); e = [e[0] / m, e[1] / m, e[2] / m]; const g: V3 = [(d[1] * e[2] - d[2] * e[1]) / l, (d[2] * e[0] - d[0] * e[2]) / l, (d[0] * e[1] - d[1] * e[0]) / l]; grid(3, 6, (u, v) => { const q = v * 6.2832, n: V3 = [e[0] * Math.cos(q) + g[0] * Math.sin(q), e[1] * Math.cos(q) + g[1] * Math.sin(q), e[2] * Math.cos(q) + g[2] * Math.sin(q)], r = lin(r0, r1, u); return put([a[0] + d[0] * u + n[0] * r, a[1] + d[1] * u + n[1] * r, a[2] + d[2] * u + n[2] * r], n, [side, 0, 0, 1], tex(u)); }); }, x = side * 0.023;
    bar([side * 0.021, -0.030, 0.006], [x, -0.072, 0.000], 0.0165, 0.0052, () => [0, 0, -0.045, 0.02]); bar([x, -0.066, 0.001], [x, -0.105, -0.004], 0.0034, 0.0030, (u) => [3, u, 0, 0]);
    for (const a of [-0.55, 0, 0.55]) bar([x, -0.104, -0.003], [x + Math.sin(a) * 0.032, -0.1075, -0.003 - Math.cos(a) * 0.036], 0.0029, 0.0012, (u) => [3, u, 1, 0]); bar([x, -0.104, -0.003], [x - side * 0.004, -0.1075, 0.016], 0.0026, 0.0012, (u) => [3, u, 1, 0]);
  }
  const g = new THREE.BufferGeometry(), size: Record<string, number> = { aPart: 4, aTex: 4 }; for (const k in D) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(D[k]), size[k] ?? 3)); g.setIndex(idx); return g;
}

/** Position and normal. b0 feet, size; b1 yaw, pitch, roll, legs out; b2 beat phase (or steps), strength (or stride), open, tail fan; b3 head forward, down, turn, plumage. */
export const PIGEON_MOVE = /* glsl */`
attribute vec3 aFold; attribute vec3 aFoldN; attribute vec3 aShut; attribute vec4 aPart; attribute vec4 aTex; attribute vec4 b0; attribute vec4 b1; attribute vec4 b2; attribute vec4 b3;
mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); } mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); } mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
void bird(out vec3 P, out vec3 N) {
  vec3 p = position, n = normal; float open = b2.z, side = aPart.x, A = b2.y, kind = aPart.w;
  if (kind < .5 && side != 0.) {
    float go = cos(b2.x), up = sin(b2.x), shut = smoothstep(-.15, .85, cos(b2.x - .30)) * min(1., A * 1.15); vec3 q = mix(p, aShut, shut), m = n, wr = vec3(side * .146, .024, -.075), sh = vec3(side * .036, .018, -.035);
    mat3 H = rz(-side * A * .42 * go); float o = max(0., abs(q.x) - .15); q = mix(q, wr + H * (q - wr), aPart.y); m = mix(m, H * m, aPart.y); q.y -= A * go * o * o * 2.6; q.y -= A * .42 * go * (q.z + .03) * (.35 + .65 * aPart.y);
    mat3 R = rz(side * (.06 + A * (.16 + 1.02 * up))); q = sh + R * (q - sh); m = R * m; p = mix(aFold, q, open); n = normalize(mix(aFoldN, m, open)); if (open > .01 && open < .99) p.x += side * .05 * sin(open * 3.1416);
  } else if (kind > 1.5) { float j = aPart.y, w = b2.w; mat3 T = ry(j * (.036 + .150 * w)); vec3 q = p - vec3(0., 0., .096); q.y -= .0022 * w * j * j * q.z / .12; p = T * q + vec3(0., 0., .096); n = T * n; }
  else if (kind > .5) { float w = A * (1. - open), a = side * .55 * w * sin(b2.x * .5); mat3 L = rx(a); vec3 hip = vec3(0., -.035, .004); p = hip + L * (p - hip); n = L * n; p.y += .016 * w * max(0., -side * cos(b2.x * .5)) * step(p.y, -.05); p.y = mix(-.03, p.y, b1.w); p.z += (1. - b1.w) * .06 * step(-.09, -p.y); }
  float h = aPart.z; if (h > 0.) { vec3 nk = vec3(0., .01, -.075); mat3 H = rx(-b3.y * h) * ry(b3.z * h * h); p = nk + H * (p - nk); n = H * n; p.z -= b3.x * h; }
  mat3 B = kind > .5 && kind < 1.5 ? ry(b1.x) * rx(b1.y * (1. - b1.w)) : ry(b1.x) * rx(b1.y) * rz(b1.z);
  P = b0.xyz + B * p * b0.w; N = B * n;
}`;

// Written so that src/fx/dev/bird.mjs can run the very same text on the processor: no operators between vectors, no swizzles.
/** Colour of the bird. id 0 body (a b c = place on it), 1 eye, 2 beak, 3 leg, 4 tail (across, along, feather), 5 arm (outwards, back, side), 6 hand (across, along, feather); k plumage; top = seen from above; nv = how much it faces us. */
export const PLUMAGE = /* glsl */`
vec3 dim(vec3 c, float s) { return c * s; }
float r_lum(vec3 c) { return dot(c, vec3(.30, .55, .15)); }
vec3 plumage(float id, float a, float b, float c, float k, float top, float nv) {
  vec3 r = vec3(.150, .174, .220); float shade = 1.; float paint = 1.;
  if (id < .5) {
    float an = atan(a, b + .012); float row = c * 88.; float cell = abs(fract(an * 3.3 + .5 * mod(floor(row), 2.)) - .5) * 2.; float edge = smoothstep(.55, 1., fract(row) + .4 * cell * cell);
    r = mix(r, vec3(.225, .250, .295), 1. - smoothstep(-.055, -.015, b)); r = mix(r, vec3(.37, .40, .44), smoothstep(.060, .078, c) * (1. - smoothstep(.108, .122, c)) * smoothstep(.002, .018, b));
    float neck = smoothstep(-.134, -.120, c) * (1. - smoothstep(-.066, -.042, c)); float speck = fract(sin(floor(an * 9. + .5 * mod(floor(c * 260.), 2.)) * 12.99 + floor(c * 260.) * 78.2) * 437.5); float turn = clamp((-.092 - c) * 24. + (nv - .55) * 1.5 + .7 * (speck - .5), -1., 1.);
    r = mix(r, dim(mix(vec3(.160, .075, .165), vec3(.040, .122, .078), smoothstep(-.40, .40, turn)), .55 + .75 * speck), neck * .92); r = mix(r, vec3(.070, .088, .122), 1. - smoothstep(-.134, -.122, c)); shade = 1. - mix(.09, .24, smoothstep(-.01, .03, b)) * edge * smoothstep(-.135, -.10, c);
  } else if (id < 1.5) {
    paint = 0.; r = mix(vec3(.62, .10, .012), vec3(.80, .24, .03), smoothstep(.45, .80, a)); r = mix(vec3(.004, .004, .005), r, smoothstep(.40, .47, a)); r = mix(r, vec3(.24, .235, .25), smoothstep(.84, .92, a)); r = mix(vec3(2.2, 2.3, 2.5), r, smoothstep(.10, .17, sqrt((b + .20) * (b + .20) + (c - .34) * (c - .34))));
  } else if (id < 2.5) { paint = 0.; r = mix(vec3(.050, .047, .052), vec3(.13, .115, .11), smoothstep(.55, 1., a)); r = mix(r, vec3(.66, .64, .62), smoothstep(.4, .6, b));
  } else if (id < 3.5) { paint = 0.; r = mix(vec3(.37, .115, .110), vec3(.05, .04, .04), smoothstep(.80, .90, a) * b); shade = 1. - .22 * smoothstep(.55, .75, fract(a * 8.));
  } else if (id < 4.5) {
    float band = smoothstep(.66, .70, b) * (1. - smoothstep(.91, .95, b)); r = mix(vec3(.150, .172, .214), vec3(.40, .42, .46), step(5., abs(c)) * smoothstep(.25, .45, a * sign(c))); r = mix(r, vec3(.026, .028, .036), band);
    shade = (1. - .36 * smoothstep(.50, 1., abs(a))) * (1. - .22 * (1. - smoothstep(.03, .09, abs(a)))) * mix(.78, 1., top);
  } else if (id < 5.5) {
    float f = abs(fract(a * 15.) - .5) * 2.; float row = b * 12.; float cell = abs(fract(a * 17. + .5 * mod(floor(row), 2.)) - .5) * 2.; float scale = smoothstep(.58, 1., fract(row) + .35 * cell * cell); float rear = smoothstep(.56, .58, b); shade = 1. - mix(.24 * scale, .34 * smoothstep(.70, 1., f), rear);
    r = mix(vec3(.275, .305, .362), vec3(.150, .166, .202), smoothstep(.68, .84, a) * smoothstep(.15, .45, b)); float w = b + .020 * f * f;
    if (k > .5 && k < 1.5) r = mix(r, vec3(.050, .055, .068), (1. - rear) * step(.42, fract(sin(floor(a * 17. + .5 * mod(floor(row), 2.)) * 12.99 + floor(row) * 78.2) * 437.5)) * (1. - .8 * cell));
    float bar = smoothstep(.590, .605, w) * (1. - smoothstep(.690, .705, w)) * (1. - smoothstep(.62, .66, a)) + smoothstep(.825, .84, w) * (1. - smoothstep(.945, .96, w)) * (1. - smoothstep(.74, .78, a)); r = mix(r, vec3(.022, .023, .030), clamp(bar, 0., 1.));
    if (top < .5) { r = mix(vec3(.47, .505, .565), vec3(.30, .325, .37), smoothstep(.62, .95, b)); shade = 1. - .22 * smoothstep(.70, 1., f) * rear; }
  } else {
    r = mix(vec3(.170, .188, .225), vec3(.034, .036, .044), smoothstep(.06, .52, b + .022 * c - .10 * a)); if (top < .5) r = mix(vec3(.43, .46, .515), vec3(.115, .122, .142), smoothstep(.48, .92, b));
    shade = (1. - .42 * smoothstep(.45, 1., a)) * (1. + .55 * (1. - smoothstep(.03, .08, abs(a)))) * (1. - .25 * smoothstep(.75, 1., -a));
  }
  if (paint > .5 && k > 1.5) {
    float g = r_lum(r); if (k < 2.5) r = mix(r, dim(vec3(.250, .165, .125), .35 + g * 3.2), .78); else if (k < 3.5) r = mix(r, vec3(.56, .56, .56), .82 * step(.42, .5 + .5 * sin(a * 31. + b * 23. + c * 17.) * step(id, 5.5)));
    else if (k < 4.5) r = id > 5.5 ? mix(vec3(.36, .38, .40), vec3(.04, .04, .045), smoothstep(.45, .7, b)) : id > 4.5 && top > .5 ? vec3(.34, .36, .39) : vec3(.72, .72, .71);
    else r = id < .5 ? mix(vec3(.38, .33, .27), vec3(.22, .135, .075), smoothstep(-.02, .02, b)) : dim(vec3(.24, .145, .080), .55 + g * 2.4);
  }
  return dim(r, shade);
}`;
