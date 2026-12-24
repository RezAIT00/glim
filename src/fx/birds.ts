// Pigeons on roof edges and pavements, a flock turning over the roofs, gulls at the river. They notice Glim, burst up, look for a new place and land there. Owner: fx.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { BIRD_ATTR, birdGeometry } from './birdmesh';
import { PIGEON_MOVE, PLUMAGE, pigeonGeometry } from './pigeon';
import { FX, HASH, LIGHT_V, clamp, lightUniforms, rnd, rr, ss } from './lib';

const MOVE = /* glsl */`
${BIRD_ATTR} attribute vec4 b0; attribute vec4 b1; attribute vec4 b2; attribute vec4 b3;
// b0 feet (or middle in the air), size; b1 yaw, pitch, roll, legs out 0..1; b2 wing beat phase, strength, open 0..1, tail spread; b3 head forward, head down, head turn, plumage
mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); } mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); } mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
void bird(out vec3 P, out vec3 N) {
  vec3 p = position, n = normal; float open = b2.z, side = aPart.x;
  if (side != 0. && aPart.w < .5) { // wing: shoulder and wrist
    float s = aPart.y, ph = b2.x, A = b2.y, up = cos(ph), a1 = .10 + A * sin(ph), lag = A * .75 * sin(ph - 1.05), fl = max(0., up) * A * .55; vec3 sh = vec3(side * .040, .020, -.04), wr = vec3(side * .162, .024, -.07); mat3 R1 = rz(side * a1), R2 = rz(side * (lag * .9)) * ry(-side * fl);
    float w = smoothstep(.34, .52, s); vec3 q = mix(p, wr + R2 * (p - wr), w), m = mix(n, R2 * n, w); q = sh + R1 * (q - sh); m = R1 * m; float tw = A * .30 * up * s; q.y -= tw * (q.z + .03);
    p = mix(aFold, q, open); n = normalize(mix(aFoldN, m, open)); if (open > .01 && open < .99) p.x += side * .05 * sin(open * 3.1416);
  }
  if (aPart.w > 1.5) { float v = (aPart.w - 2.) / .9; p.x *= 1. + b2.w * 2.6 * v; p.y -= b2.w * .02 * v; }
  if (aPart.w > .5 && aPart.w < 1.5) { p.y = mix(-.03, p.y, b1.w); p.z += (1. - b1.w) * .06 * step(-.09, -p.y); }
  float h = aPart.z; if (h > 0.) { vec3 nk = vec3(0., .01, -.075); mat3 H = rx(-b3.y * h) * ry(b3.z * h * h); p = nk + H * (p - nk); n = H * n; p.z -= b3.x * h; }
  mat3 B = ry(b1.x) * rx(b1.y) * rz(b1.z); 
  if (aPart.w > .5 && aPart.w < 1.5) { B = ry(b1.x) * rx(b1.y * (1. - b1.w)); }   // legs stay upright
  P = b0.xyz + B * p * b0.w; N = B * n;
}`;
const VERT = /* glsl */`uniform float uNow; ${LIGHT_V}${HASH}${MOVE}
varying vec3 vC; varying float vF;
void main() {
  vF = 1.; if (b0.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; } vec3 P, N; bird(P, N); vF = smoothstep(.9, 2.6, distance(b0.xyz, cameraPosition)); vec3 V = normalize(cameraPosition - P); float k = b3.w; vec3 c = aCol; float g = dot(c, vec3(.33));
  if (k > .5 && k < 1.5) c = mix(c, vec3(.075, .078, .085), .72 * step(.12, g)); else if (k > 1.5 && k < 2.5) c = mix(c, vec3(.185, .150, .128) * (.55 + g * 1.5), .70); else if (k > 2.5 && k < 3.5) { c = mix(c, vec3(.50, .49, .47), .78 * smoothstep(-.05, .1, sin(position.z * 60. + position.x * 45.) + .5)); if (aPart.x != 0. && aPart.w < .5) c *= 1. - .62 * smoothstep(.62, .95, aPart.y); } else if (k > 4.5) c = g < .06 ? c : mix(vec3(.20, .125, .072), vec3(.36, .31, .25), smoothstep(.01, -.02, position.y) * step(abs(aPart.x), .5)) * (.72 + .5 * step(.2, sin(position.z * 230. + position.x * 120.))); // sparrow
  else if (k > 3.5) c = aPart.z > .3 || aPart.x == 0. ? vec3(.70, .70, .68) : mix(vec3(.34, .36, .38), vec3(.05), smoothstep(.80, .95, aPart.y)); // gull
  if (k < 2.5 && aPart.z > .02 && aPart.z < .75) { float f = pow(1. - abs(dot(N, V)), 1.5); c += mix(vec3(.02, .10, .05), vec3(.12, .03, .11), f) * .5; }   // the shine on the neck
  float bk = aPart.x != 0. && aPart.w < .5 ? step(dot(N, V), 0.) : 0.; if (bk > .5) N = -N; vec3 D0, Dr, Dg, Db; fxSky(P + N * .1, D0, Dr, Dg, Db); float l = dot(N, gxSunDir), s = fxSun(P + N * .03), wing = aPart.x != 0. && aPart.w < .5 ? b2.z : 0.;
  vC = c * (gxSunCol * .3183 * s * (max(0., l * .9 + .1) + wing * .32 * max(0., -l)) + fxAmb(D0, Dr, Dg, Db, N) * (.72 + .28 * N.y) + fxGlows(P) * .16); gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
}`;
const NEAR_V = /* glsl */`uniform float uNow; ${LIGHT_V}${PIGEON_MOVE}
varying vec4 vT; varying vec3 vL; varying vec3 vB; varying vec3 vN; varying vec3 vP; varying vec2 vK;
void main() {
  vT = aTex; vL = vB = vN = vP = vec3(0.); vK = vec2(0.); if (b0.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; } vec3 P, N; bird(P, N); vP = P; vN = N; vK = vec2(b3.w, smoothstep(.45, .9, distance(b0.xyz, cameraPosition)));
  vec3 D0, Dr, Dg, Db; fxSky(P + N * .05, D0, Dr, Dg, Db); float l = dot(N, gxSunDir), wing = aPart.w < .5 && aPart.x != 0. ? b2.z : 0.; vec3 sun = gxSunCol * .3183 * fxSun(P + N * .03), g = fxGlows(P) * .16;
  vL = sun * (max(0., l * .9 + .1) + wing * .24 * max(0., -l)) + fxAmb(D0, Dr, Dg, Db, N) * (.72 + .28 * N.y) + g; vB = sun * (max(0., .1 - l * .9) + wing * .24 * max(0., l)) + fxAmb(D0, Dr, Dg, Db, -N) * (.72 - .28 * N.y) + g; gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
}`;
// alpha 1: RENDER's frame average then trusts the new frame more, a wing that beats is not smeared to glass
const NEAR_F = /* glsl */`varying vec4 vT; varying vec3 vL; varying vec3 vB; varying vec3 vN; varying vec3 vP; varying vec2 vK; ${PLUMAGE}
void main() {
  if (vK.y < .99 && fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584)))) >= vK.y) discard;
  float id = floor(vT.x + .5), nv = dot(normalize(vN), normalize(cameraPosition - vP)), top = id < 3.5 || nv >= 0. ? 1. : 0.; vec3 L = top > .5 ? vL : vB; nv = min(1., abs(nv));
  gl_FragColor = vec4(plumage(id, vT.y, vT.z, vT.w, floor(vK.x + .5), top, nv) * L + L * .030 * pow(1. - nv, 3.), 1.);
}`;
const NEAR_S = /* glsl */`${PIGEON_MOVE} void main() { if (b0.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; } vec3 P, N; bird(P, N); gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.); }`;
const STAND = 0.50;   // how upright they stand

const SIT = 0, WALK = 1, ALERT = 2, FLY = 3, LAND = 4, WHEEL = 5;
interface Spot { x: number; y: number; z: number; dx: number; dz: number; /** birds sit in a row along dx,dz (an edge) or anywhere around */ row: boolean; used: number; r: number; /** exact places to sit: x, y, z, one after the other */ seats?: number[]; /** for sparrows */ small?: boolean; /** at home here and used to people: they wait until somebody really comes; the number: how many metres ahead of a runner they start */ tame?: number }
interface Bird { st: number; t: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; pitch: number; roll: number; ph: number; amp: number; open: number; leg: number; tail: number; hx: number; hy: number; hz: number; spot: number; tx: number; ty: number; tz: number; tyaw: number; size: number; kind: number; wait: number; seed: number; act: number; climb: number; flock: number; /** place it belongs to, -1 = anywhere */ home: number; /** 1 = still on the way from the lamp to the circle */ rise: number; rx: number; ry: number; rz: number }
const DOWN = new THREE.Vector3(0, -1, 0);

export class Birds {
  mesh: THREE.Mesh | null = null; far: THREE.Mesh | null = null; private list: Bird[] = []; private spots: Spot[] = []; private A!: Float32Array; private buf!: THREE.InstancedInterleavedBuffer; private bufL!: THREE.InstancedInterleavedBuffer; private AL!: Float32Array; private asks = 0; private busy = false; private o = new THREE.Vector3(); private d = new THREE.Vector3(); private fear = 0; private fearAt = new THREE.Vector3(); onBurst: ((x: number, y: number, z: number) => void) | null = null; /** A flock takes off: middle, number of birds. For sound. */ onFlock: ((x: number, y: number, z: number, n: number) => void) | null = null; private up = [0, 0, 0, 0]; private upT = 0; count = 0;
  constructor(private ctx: GameContext) {}
  private down(x: number, y: number, z: number, l = 60) { return this.ctx.world.raycast(this.o.set(x, y, z), DOWN, l, 8 | 64); }
  private runs(x: number, top: number, z: number, ex: number, ez: number) { // which way does the edge run?
    let best = -9, bx = 1, bz = 0; for (let k = 0; k < 24; k++) { const q = (k / 24) * 3.1416, cx = Math.cos(q), cz = Math.sin(q); let ok = 0; for (const s of [-1.4, -0.7, 0.7, 1.4]) { const g = this.down(x + cx * s, top + 0.5, z + cz * s, 1); if (g && Math.abs(g.point.y - top) < 0.03) ok++; } const v = ok - Math.abs(cx * ex + cz * ez) * 0.5; if (v > best) { best = v; bx = cx; bz = cz; } } return { best, bx, bz };
  }
  /** Places: the seats the roof makers chose (x, y, z per bird), then roof edges, open roofs and pavements near a line of points. */
  async build(root: THREE.Object3D, path: number[][], low: boolean, seats: number[][] = [], pits: number[][] = []) {
    const w = this.ctx.world, rest = () => this.ctx.services.slicer?.tick?.() as Promise<void> | undefined; if (!w.ready || this.busy) return; this.busy = true;
    const far = (x: number, z: number) => { let d = 1e9; for (const q of path) d = Math.min(d, Math.hypot(q[0] - x, q[2] - z)); return d; }, groups: number[][] = [];
    for (const q of seats) { const g = groups[groups.length - 1]; if (g && Math.hypot(g[g.length - 3] - q[0], g[g.length - 2] - q[1], g[g.length - 1] - q[2]) < 3) g.push(...q); else groups.push([...q]); }
    groups.sort((a, b) => far(a[0], a[2]) - far(b[0], b[2])); if (low) groups.length = Math.min(groups.length, 18);
    for (const g of groups) { const n = g.length / 3, m = n > 1 ? { best: 9, bx: g[(n - 1) * 3] - g[0], bz: g[(n - 1) * 3 + 2] - g[2] } : this.runs(g[0], g[1], g[2], 0, 0), l = Math.hypot(m.bx, m.bz) || 1; this.spots.push({ x: g[0], y: g[1], z: g[2], dx: m.bx / l, dz: m.bz / l, row: true, used: 0, r: 1.5, seats: g }); await rest(); }
    const given = this.spots.length;
    let tries = 0; const want = given + (given > 12 ? (low ? 4 : 10) : low ? 14 : 34); while (this.spots.length < want && tries++ < 900) {
      await rest();
      const i = (rnd() * (path.length - 1)) | 0, a = path[i], b = path[i + 1], u = rnd(), x = a[0] + (b[0] - a[0]) * u + rr(-22, 22), z = a[2] + (b[2] - a[2]) * u + rr(-22, 22); let close = false; for (const s of this.spots) if ((s.x - x) ** 2 + (s.z - z) ** 2 < 170) { close = true; break; } if (close) continue;
      const h = this.down(x, 70, z, 90); if (!h || h.normal.y < 0.95 || h.flags & 32 || h.point.y < 0.1 || h.surface === 'water' || h.surface === 'foliage') continue; const y = h.point.y; if (given > 12 ? y > 3 : y < 3 && this.spots.filter((s) => s.y < 3).length > want * 0.2) continue;   // the roofs have theirs already
      // walk outwards to an edge: birds like to sit there
      let best = 9, ex = 0, ez = 0; for (let k = 0; k < 8 && y > 5; k++) { const q = (k / 8) * 6.283, cx = Math.cos(q), cz = Math.sin(q); for (let r = 0.6; r < 7; r += 0.55) { const g = this.down(x + cx * r, y + 2.4, z + cz * r, 6); if (!g || g.point.y < y - 2) { if (r < best) { best = r; ex = cx; ez = cz; } break; } if (g.point.y > y + 1.6) break; } }
      if (best < 7) { // step back until the coping, then find how the edge runs
        let r = best, top = null as null | number; for (let q = best - 0.05; q > best - 0.9; q -= 0.08) { const g = this.down(x + ex * q, y + 2.4, z + ez * q, 4); if (g && g.normal.y > 0.95 && (top === null || g.point.y > top + 0.02)) { top = g.point.y; r = q - 0.06; } } if (top === null) continue;
        const nx = x + ex * r, nz = z + ez * r, m = this.runs(nx, top, nz, ex, ez); if (m.best < 3) continue; this.spots.push({ x: nx, y: top, z: nz, dx: m.bx, dz: m.bz, row: true, used: 0, r: 1.5 });
      } else this.spots.push({ x, y, z, dx: 1, dz: 0, row: false, used: 0, r: 1.6 });
    }
    const max = low ? 60 : 270; for (let s = 0, f = 0; s < this.spots.length; s += this.spots[s].seats || s >= given && given > 12 ? 1 : 2, f++) { const n = this.spots[s].seats ? this.spots[s].seats!.length / 3 : this.spots[s].row ? 3 + ((rnd() * 5) | 0) : 5 + ((rnd() * 6) | 0); for (let i = 0; i < n && this.list.length < max - 34; i++) { const b = this.make(f, s); this.seat(b, this.spots[s]); b.x = b.tx; b.y = b.ty; b.z = b.tz; b.yaw = b.tyaw; this.list.push(b); } }
    // sparrows: small busy parties around tree pits and bird baths
    const P = pits.map((q) => ({ q, d: far(q[0], q[2]) })).filter((q) => q.d < 45).sort(() => rnd() - 0.5).slice(0, low ? 6 : 18); for (const { q } of P) { const s = this.spots.length; this.spots.push({ x: q[0], y: q[1], z: q[2], dx: 1, dz: 0, row: false, used: 0, r: 1.1, small: true }); const n = 3 + ((rnd() * 5) | 0); for (let i = 0; i < n; i++) { const b = this.make(300 + s, s); b.kind = 5; b.size = rr(0.47, 0.53); this.seat(b, this.spots[s]); b.x = b.tx; b.y = b.ty; b.z = b.tz; b.yaw = b.tyaw; this.list.push(b); } await rest(); }
    // at home in Love Lane, where the game starts, and at the great lamp, where it ends
    if (Math.hypot(path[0][0] + 63, path[0][2] - 213) < 60) { this.party(-63.3, 234.5, 1.4, 3, 0.55, 0, 6.5); this.party(-61.3, 233, 3, 2, 0.4, 0, 6.5); this.party(-62.6, 227.6, 1.4, 3, 0.8, 0, 4.5); this.party(-59.7, 226.6, 1.4, low ? 0 : 2, 0.6, 0, 4.5); this.party(2.6, 1.1, 3, 6, 1.5, 1, 1.3); this.party(-2.4, 2.6, 3, low ? 0 : 4, 1.1, 1, 1.3); }
    const mid = path[(path.length / 2) | 0]; for (let i = 0; i < (low ? 9 : 24); i++) { const b = this.make(100, -1); b.st = WHEEL; b.tx = mid[0]; b.ty = 34; b.tz = mid[2] - 20; b.open = 1; b.leg = 0; this.list.push(b); }
    const end = path[path.length - 1]; for (let i = 0; i < (low ? 2 : 6); i++) { const b = this.make(200 + i, -1); b.st = WHEEL; b.kind = 4; b.size = 1.75; b.tx = end[0] + rr(-60, 60); b.ty = rr(4, 16); b.tz = end[2] - rr(35, 90); b.open = 1; b.leg = 0; this.list.push(b); }
    const n = this.list.length; this.count = n; const mk = (fine: boolean) => { const src = fine ? pigeonGeometry() : birdGeometry(false), g = new THREE.InstancedBufferGeometry(); g.index = src.index; for (const k in src.attributes) g.setAttribute(k, src.attributes[k]); const A = new Float32Array(n * 16), buf = new THREE.InstancedInterleavedBuffer(A, 16, 1); buf.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < 4; i++) g.setAttribute('b' + i, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)); const m = new THREE.ShaderMaterial({ name: 'fx_birds', vertexShader: fine ? NEAR_V : VERT, fragmentShader: fine ? NEAR_F : 'varying vec3 vC; varying float vF; void main() { if (vF < .99 && fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584)))) >= vF) discard; gl_FragColor = vec4(vC, .5); }', uniforms: { ...lightUniforms(), uNow: FX.uNow }, side: THREE.DoubleSide, toneMapped: false, fog: false }); if (fine) m.userData.gxDepth = new THREE.ShaderMaterial({ vertexShader: NEAR_S, fragmentShader: 'void main() { gl_FragColor = vec4(1.); }', side: THREE.DoubleSide, colorWrite: false }); const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.name = fine ? 'fx_birds' : 'fx_birds_far'; root.add(mesh); return { mesh, A, buf, g }; };
    const a = mk(true), b = mk(false); this.mesh = a.mesh; this.far = b.mesh; this.A = a.A; this.buf = a.buf; this.AL = b.A; this.bufL = b.buf; this.mesh.castShadow = true; this.ctx.render.addDynamicCaster(this.mesh);
  }
  private make(flock: number, spot: number): Bird { const k = rnd(); return { st: SIT, t: rnd() * 9, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0.5, roll: 0, ph: rnd() * 6.28, amp: 0, open: 0, leg: 1, tail: 0, hx: 0, hy: 0, hz: 0, spot, tx: 0, ty: 0, tz: 0, tyaw: 0, size: rr(0.94, 1.08), kind: k < 0.52 ? 0 : k < 0.80 ? 1 : k < 0.91 ? 2 : 3, wait: 0, seed: rnd() * 100, act: 0, climb: 0, flock, home: -1, rise: 0, rx: 0, ry: 0, rz: 0 }; }
  private seat(b: Bird, s: Spot) { const i = s.used++; if (s.seats && i * 3 < s.seats.length) { b.tx = s.seats[i * 3]; b.ty = s.seats[i * 3 + 1]; b.tz = s.seats[i * 3 + 2]; b.tyaw = Math.atan2(-s.dz, s.dx) + (rnd() < 0.5 ? 0 : Math.PI) + rr(-0.7, 0.7); return; } if (s.row) { const q = ((i % 2 ? 1 : -1) * Math.ceil(i / 2)) * rr(0.17, 0.26) + rr(-0.03, 0.03); b.tx = s.x + s.dx * q; b.tz = s.z + s.dz * q; b.tyaw = Math.atan2(-s.dz, s.dx) + (rnd() < 0.7 ? 0 : Math.PI) + rr(-0.5, 0.5); } else { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * s.r; b.tx = s.x + Math.cos(a) * r; b.tz = s.z + Math.sin(a) * r; b.tyaw = rnd() * 6.28; } b.ty = s.y; }
  /** Birds that belong to a place: x, z and how high above it to look for the floor; n birds anywhere within r. */
  private party(x: number, z: number, top: number, n: number, r: number, id: number, tame: number) { const h = this.down(x, top, z, top + 1); if (!h) return; const s = this.spots.length; this.spots.push({ x, y: h.point.y, z, dx: 1, dz: 0, row: r < 0.5, used: 0, r, tame }); for (let i = 0; i < n; i++) { const b = this.make(400 + id, s); b.home = s; b.kind = (i + s) % 3 === 1 ? 1 : 0; this.seat(b, this.spots[s]); b.x = b.tx; b.y = b.ty; b.z = b.tz; b.yaw = b.tyaw; this.list.push(b); } }
  /** Glim was put somewhere: the birds that belong there sit there again. */
  back(p: THREE.Vector3) { for (const b of this.list) { if (b.home < 0 || (b.spot === b.home && b.st <= ALERT)) continue; const s = this.spots[b.home]; if ((s.x - p.x) ** 2 + (s.z - p.z) ** 2 > 400) continue; const o = this.spots[b.spot]; if (o) o.used = Math.max(0, o.used - 1); s.used = Math.min(s.used, 12); b.spot = b.home; this.seat(b, s); b.x = b.tx; b.y = b.ty; b.z = b.tz; b.yaw = b.tyaw; b.vx = b.vy = b.vz = b.roll = b.amp = b.open = b.tail = 0; b.pitch = STAND; b.leg = 1; b.st = SIT; b.t = 0; b.act = rr(0.2, 2.5); } }
  /** The flock goes up from P and turns round the point x, y, z from now on. */
  lift(P: THREE.Vector3, x: number, y: number, z: number) { for (const b of this.list) if (b.flock === 100) { b.tx = x; b.ty = y; b.tz = z; b.rise = 1; b.rx = P.x + rr(-5, 5); b.ry = P.y + rr(-3, 1.5); b.rz = P.z - rr(3, 9); b.x = b.rx; b.y = b.ry; b.z = b.rz; } }
  /** Something loud happened here. */
  scare(p: THREE.Vector3, how: number) { this.fear = Math.max(this.fear, how); this.fearAt.copy(p); }
  private leave(b: Bird) {
    const p = this.ctx.player, S = this.spots, away = (S[b.spot]?.tame ?? 0) > 2; let best = -1, score = -1e9; for (let k = 0; k < (b.kind === 5 ? 40 : 8); k++) { const i = (rnd() * S.length) | 0, s = S[i], d = Math.hypot(s.x - p.pos.x, s.z - p.pos.z), l = Math.hypot(s.x - b.x, s.z - b.z); if (i === b.spot || d < (s.small ? 12 : 24) || !s.small !== (b.kind !== 5)) continue; const v = -Math.abs(l - (b.kind === 5 ? 18 : 45)) - s.used * 5 + ((s.x - p.pos.x) * p.vel.x + (s.z - p.pos.z) * p.vel.z < 0 !== away ? 12 : 0); if (v > score) { score = v; best = i; } }
    if (best < 0) best = b.spot; if (b.spot >= 0) S[b.spot].used = Math.max(0, S[b.spot].used - 1); b.spot = best; this.seat(b, S[best]);
    // up and out of the way: sideways to where Glim is going
    let ax = b.x - p.pos.x, az = b.z - p.pos.z; const l = Math.hypot(ax, az) || 1; ax /= l; az /= l; const v = p.speed; if (v > 2) { const ux = p.vel.x / v, uz = p.vel.z / v, side = ax * -uz + az * ux >= 0 ? 1 : -1; ax = ax * 0.5 - uz * side * 0.9 + ux * 0.25; az = az * 0.5 + ux * side * 0.9 + uz * 0.25; } const m = Math.hypot(ax, az) || 1; b.vx = (ax / m) * rr(2.4, 4.2) + rr(-0.7, 0.7); b.vz = (az / m) * rr(2.4, 4.2) + rr(-0.7, 0.7); b.vy = rr(2.6, 4); b.ry = 0; if (away) this.ahead(b); b.st = FLY; b.t = 0; const u = this.up; if (!u[3]) this.upT = 0.12; u[0] += b.x; u[1] += b.y; u[2] += b.z; u[3]++; b.climb = Math.max(b.y, b.ty) + (b.kind === 5 ? rr(1.5, 4) : rr(5, 10)); b.y += 0.1; if (rnd() < 0.28) this.onBurst?.(b.x, b.y + 0.05, b.z);
  }
  /** Away from the camera, to its own side and up: nobody flies through the picture. */
  private ahead(b: Bird) {
    const c = this.ctx.camera, d = c.getWorldDirection(this.d), l = Math.hypot(d.x, d.z) || 1, ux = d.x / l, uz = d.z / l, side = (b.x - c.position.x) * -uz + (b.z - c.position.z) * ux >= 0 ? 1 : -1, q = side * rr(0.12, 0.42), x = ux - uz * q, z = uz + ux * q, m = Math.hypot(x, z); b.rx = x / m; b.rz = z / m; b.ry = rr(7.5, 9.5); b.vx = b.rx * rr(3, 4); b.vz = b.rz * rr(3, 4); b.vy = rr(3.4, 4.6);
  }
  update(dt: number, now: number) {
    if (!this.mesh || dt <= 0) return; const p = this.ctx.player, px = p.pos.x, py = p.pos.y + 0.8, pz = p.pos.z, cam = this.ctx.camera.position, sp = p.vel.length(), reach = 4.2 + sp * 0.44, A = this.A, AL = this.AL; let hi = 0, lo = 0; this.asks = 3;
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i], cd2 = (b.x - cam.x) ** 2 + (b.y - cam.y) ** 2 + (b.z - cam.z) ** 2, near = cd2 < 90 * 90; b.t += dt; if (b.kind === 5 ? cd2 > 55 * 55 && b.st <= WALK : !near && b.st <= WALK && cd2 > 150 * 150) continue;
      if (!near && b.st <= WALK) { /* asleep: drawn, not moved */ } else if (b.st <= ALERT) {
        const dx = b.x - px, dy = b.y - py, dz = b.z - pz, d = Math.sqrt(dx * dx + dy * dy * 1.6 + dz * dz), come = -(dx * p.vel.x + dz * p.vel.z) / Math.max(d, 0.1), f = this.fear > 0 ? this.fear * 10 - Math.hypot(b.x - this.fearAt.x, b.y - this.fearAt.y, b.z - this.fearAt.z) : -1;
        const tame = b.spot >= 0 ? this.spots[b.spot].tame ?? 0 : 0; if (b.st !== ALERT && (d < (tame ? (sp > 1.5 ? tame : 1.3) + sp * 0.36 : reach + Math.max(0, -come) * 0.05) || f > 0)) { b.st = ALERT; b.t = 0; b.wait = rr(0.02, 0.26) + clamp((d - 3) * 0.02, 0, 0.12); }
        if (b.st === ALERT) { b.hy += (-0.35 - b.hy) * Math.min(1, dt * 20); b.hx *= 1 - Math.min(1, dt * 12); b.open += (0.25 - b.open) * Math.min(1, dt * 12); if (b.t > b.wait) { this.leave(b); } }
        else this.idle(b, dt, tame ? d + 7 : d);
        b.pitch += ((b.st === SIT && b.hy > 0.5 ? -0.12 : STAND) - b.pitch) * Math.min(1, dt * 8); b.roll *= 1 - Math.min(1, dt * 8); b.leg = 1; b.tail *= 1 - Math.min(1, dt * 6); b.amp *= 1 - Math.min(1, dt * 14);
      } else if (b.st === WHEEL) this.wheel(b, dt, now, i); else this.fly(b, dt);
      const fine = cd2 < (b.kind === 5 ? 64 : 256), T = fine ? A : AL, o = (fine ? hi++ : lo++) * 16, sit = b.st <= ALERT || (b.st === LAND && b.leg > 0.5) ? 0.1075 * b.size * b.leg : 0; T[o] = b.x; T[o + 1] = b.y + sit + (b.kind === 5 && b.st === WALK ? 0.035 * Math.abs(Math.sin(b.ph * 0.5)) : 0); T[o + 2] = b.z; T[o + 3] = b.size; T[o + 4] = b.yaw; T[o + 5] = b.pitch; T[o + 6] = b.roll; T[o + 7] = b.leg; T[o + 8] = b.ph; T[o + 9] = b.st === WALK ? 1 : b.amp; T[o + 10] = b.open; T[o + 11] = b.tail; T[o + 12] = b.hx; T[o + 13] = b.hy + b.pitch * 0.85; T[o + 14] = b.hz; T[o + 15] = b.kind;
    }
    this.fear = 0; const u = this.up; if (u[3] && (this.upT -= dt) <= 0) { this.onFlock?.(u[0] / u[3], u[1] / u[3], u[2] / u[3], u[3]); u[0] = u[1] = u[2] = u[3] = 0; } const put = (m: THREE.Mesh, q: THREE.InstancedInterleavedBuffer, n: number) => { const g = m.geometry as THREE.InstancedBufferGeometry; g.instanceCount = n; m.visible = n > 0; if (n) { q.clearUpdateRanges(); q.addUpdateRange(0, n * 16); q.needsUpdate = true; } }; put(this.mesh, this.buf, hi); put(this.far!, this.bufL, lo);
  }
  /** Standing, looking about, a few steps with a nodding head, pecking. */
  private idle(b: Bird, dt: number, d: number) {
    b.act -= dt; b.open *= 1 - Math.min(1, dt * 9); if (b.act <= 0) { const r = rnd(), row = this.spots[b.spot]?.row; b.st = !row && r < 0.45 ? WALK : SIT; b.act = rr(0.5, 2.6); b.wait = r; b.climb = rr(-1, 1); if (b.st === WALK) b.tyaw = b.yaw + rr(-1.4, 1.4); }
    if (b.st === WALK) { const s = this.spots[b.spot]; let e = b.tyaw - b.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); b.yaw += e * Math.min(1, dt * 6); const v = b.kind === 5 ? 0.6 : 0.34; b.x -= Math.sin(b.yaw) * v * dt; b.z -= Math.cos(b.yaw) * v * dt; b.ph += dt * 13; const q = (b.ph / 6.283) % 1; b.hx = 0.026 * (q < 0.35 ? q / 0.35 : 1 - (q - 0.35) / 0.65) - 0.006; b.hy *= 1 - Math.min(1, dt * 8); if (s && (b.x - s.x) ** 2 + (b.z - s.z) ** 2 > s.r * s.r) b.tyaw = Math.atan2(b.x - s.x, b.z - s.z); }
    else if (b.wait > 0.72 && !(d < 9)) { const q = Math.sin(b.t * 9); b.hy += ((q > 0 ? 1.42 : 0.75) - b.hy) * Math.min(1, dt * 22); b.hx += (0.02 - b.hx) * Math.min(1, dt * 10); }   // pecks
    else { b.hy += (0.02 * Math.sin(b.t * 1.7) - b.hy) * Math.min(1, dt * 10); b.hx *= 1 - Math.min(1, dt * 10); b.hz += (b.climb * 1.1 - b.hz) * Math.min(1, dt * 16); }
  }
  private fly(b: Bird, dt: number) {
    const dx = b.tx - b.x, dz = b.tz - b.z, D = Math.hypot(dx, dz), dy = b.ty - b.y; b.open += (1 - b.open) * Math.min(1, dt * 22); b.leg *= 1 - Math.min(1, dt * 7);
    let wx: number, wy: number, wz: number, acc = 9; const far = D > 14 || b.t < 1.1;
    if (b.st === FLY) {
      const V = lerpV(4.5, 11.5, clamp((b.t - 0.2) / 1.8)), l = D || 1, turn = Math.sin(b.seed + b.flock) * clamp(D / 40) * 0.8, c = Math.cos(turn), s = Math.sin(turn), ux = (dx * c - dz * s) / l, uz = (dx * s + dz * c) / l, hold = clamp(b.t / 1.3); // keeps its first direction for a moment
      if (b.ry > 0) { const g = ss(1, 2.4, b.t); wx = ux * V * g + b.rx * b.ry * (1 - g); wz = uz * V * g + b.rz * b.ry * (1 - g); } else { wx = ux * V * hold + b.vx * (1 - hold); wz = uz * V * hold + b.vz * (1 - hold); } wy = far && D > 22 ? clamp((b.climb - b.y) * 0.9, -2, b.t < 1.4 ? 4.2 : 2.6) : clamp((dy + 0.9 + D * 0.10) * 0.9, -4, 3);
      if (this.asks > 0 && ((b.t * 7) | 0) !== (((b.t - dt) * 7) | 0)) { this.asks--; const v = Math.hypot(b.vx, b.vy, b.vz) || 1, h = this.ctx.world.raycast(this.o.set(b.x, b.y, b.z), this.d.set(b.vx / v, b.vy / v, b.vz / v), 7, 8 | 64); if (h && D > 4) { b.climb = Math.max(b.climb, b.y + 5); b.vy += 3.2; b.vx += h.normal.x * 2.4; b.vz += h.normal.z * 2.4; } }
      if (D < 5 && dy < 1 && dy > -6 && b.t > 1) { b.st = LAND; b.t = 0; }
    } else { // coming in: wings high, tail spread, feet forward
      const q = clamp(D / 5), V = 0.8 + 5 * q; wx = (dx / (D || 1)) * V; wz = (dz / (D || 1)) * V; wy = clamp((dy + 0.35 * q) * 3.2, -3.4, 2.4); acc = 16; b.leg += (1 - b.leg) * Math.min(1, dt * 9); if (D < 0.35 || b.t > 4) { const k = Math.min(1, dt * 9); b.x += dx * k; b.z += dz * k; b.y += dy * k; b.vx *= 1 - k; b.vz *= 1 - k; b.vy *= 1 - k; if ((Math.abs(dx) + Math.abs(dz) < 0.05 && Math.abs(dy) < 0.03) || b.t > 5) { b.x = b.tx; b.y = b.ty; b.z = b.tz; b.vx = b.vy = b.vz = 0; b.st = SIT; b.t = 0; b.act = rr(1, 3); b.wait = 0; b.climb = 0; return; } }
    }
    const k = Math.min(1, (acc * dt) / Math.max(1, Math.hypot(wx - b.vx, wy - b.vy, wz - b.vz))); b.vx += (wx - b.vx) * k; b.vy += (wy - b.vy) * k; b.vz += (wz - b.vz) * k;
    { const c = this.ctx.camera.position, ex = b.x - c.x, ey = b.y - c.y, ez = b.z - c.z, l = Math.hypot(ex, ey, ez); if (l < 6.5 && b.st === FLY) { const q = (1 - l / 6.5) * 46 * dt / Math.max(l, 0.3); b.vx += ex * q; b.vy += (ey + 0.4) * q; b.vz += ez * q; } }   // never into the lens
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; this.pose(b, dt, b.st === LAND ? 1 : clamp(1.3 - b.t * 0.55) + clamp(b.vy * 0.16), b.st === LAND);
  }
  private pose(b: Bird, dt: number, effort: number, landing: boolean) {
    const h = Math.hypot(b.vx, b.vz); let e = Math.atan2(-b.vx, -b.vz) - b.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); const t = h > 0.6 ? clamp(e * Math.min(1, dt * 7), -9 * dt, 9 * dt) : 0; b.yaw += t; b.roll += (clamp((t / dt) * 0.34, -1, 1) - b.roll) * Math.min(1, dt * 7); const want = landing ? 0.75 : clamp(b.vy * 0.10, -0.3, 0.7) + 0.55 * effort * clamp(1 - h / 7); b.pitch += (want - b.pitch) * Math.min(1, dt * 8);
    const glide = !landing && effort < 0.12 && b.vy < 0.5 && Math.sin(b.seed * 7 + b.t * 1.3) > 0.45; b.amp += ((glide ? 0.02 : 0.62 + 0.62 * clamp(effort)) - b.amp) * Math.min(1, dt * 9); b.ph += dt * 6.283 * (glide ? 2 : (b.kind === 5 ? 12 : 5.8) + 2.6 * clamp(effort)); if (b.ph > 6283) b.ph -= 6283; b.tail += ((landing ? 1 : 0.55 * clamp(effort) + 0.08) - b.tail) * Math.min(1, dt * 8); b.hx *= 1 - Math.min(1, dt * 9); b.hz *= 1 - Math.min(1, dt * 9); b.hy += (0 - b.hy) * Math.min(1, dt * 9);
  }
  /** The flock that turns over the roofs all afternoon, and gulls that hang in the wind. */
  private wheel(b: Bird, dt: number, now: number, i: number) {
    const gull = b.kind === 4, s = b.seed, lag = gull ? s * 3 : (i % 24) * 0.055 + 0.25 * Math.sin(s), t = now * (gull ? 0.11 : 0.23) + (gull ? s : 0) - lag * 0.23, R = gull ? 16 + (s % 14) : 27 + 9 * Math.sin(t * 0.37); let x = b.tx + Math.cos(t) * R + (gull ? 9 * Math.sin(now * 0.05 + s) : 14 * Math.sin(t * 0.31)) + 1.7 * Math.sin(s * 3 + now * 0.8), z = b.tz + Math.sin(t) * R * 0.8 + 1.7 * Math.cos(s * 5 + now * 0.7), y = b.ty + (gull ? 2.5 * Math.sin(now * 0.21 + s) : 5 * Math.sin(t * 0.83)) + 1.2 * Math.sin(s * 7 + now * 0.6);
    if (b.rise > 0) { b.rise = Math.max(0, b.rise - dt / (4.2 + 1.2 * Math.sin(s * 9))); const u = ss(0, 1, 1 - b.rise), v = 1 - (1 - u) * (1 - u); x = b.rx + (x - b.rx) * u; z = b.rz + (z - b.rz) * u; y = b.ry + (y - b.ry) * v; }
    if (b.x === 0 && b.z === 0) { b.x = x; b.y = y; b.z = z; } b.vx = (x - b.x) / dt; b.vy = (y - b.y) / dt; b.vz = (z - b.z) / dt; const v = Math.hypot(b.vx, b.vz); if (v > 30) b.vx = b.vz = 0; b.x = x; b.y = y; b.z = z; let e = Math.atan2(-b.vx, -b.vz) - b.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); const q = e * Math.min(1, dt * 5); b.yaw += q; b.roll += (clamp((q / dt) * (gull ? 0.7 : 0.9), -0.9, 0.9) - b.roll) * Math.min(1, dt * 4); b.pitch += (clamp(b.vy * 0.05, -0.2, 0.3) - b.pitch) * Math.min(1, dt * 4);
    const rest = ss(0.1, 0.6, Math.sin(now * (gull ? 0.35 : 0.5) + (gull ? s * 2 : lag * 0.4))); b.amp += ((gull ? 0.04 + 0.42 * (1 - ss(-0.95, -0.6, Math.sin(now * 0.35 + s * 2))) : b.rise > 0.15 ? 0.95 : 0.55 * (1 - rest) + 0.03) - b.amp) * Math.min(1, dt * 5); b.ph += dt * 6.283 * (gull ? 2.6 : 5.6); if (b.ph > 6283) b.ph -= 6283; b.tail = gull ? 0.12 : 0.1; b.open = 1; b.leg = 0; b.hx = b.hy = b.hz = 0;
  }
}
const lerpV = (a: number, b: number, t: number) => a + (b - a) * t;
void FX;
