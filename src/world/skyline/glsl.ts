// Shaders of the far city, the river and the cables. Light, sky and haze numbers come from src/render. Owner: skyline.
export const NOISE = /* glsl */`uniform sampler2D tNoise;
float h11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;
export const FAR = /* glsl */`
uniform highp sampler3D tOpen; uniform vec3 oMin; uniform vec3 oInv;
uniform highp sampler2DShadow tSh; uniform mat4 uShM; uniform vec4 uShP; // on, texel uv, metres a texel
float I1(float t, float w) { float f = floor(t); return f * w + clamp(t - f - (1. - w) * .5, 0., w); }
/** share of the pixel (fw wide, in cells) that lies on a bar of width w in the middle of each cell: exact, so it never shimmers */
float pulse(float x, float w, float fw) { fw = max(fw, 2e-3); return clamp((I1(x + fw * .5, w) - I1(x - fw * .5, w)) / fw, 0., 1.); }
float band(float x, float a, float b, float fw) { fw = max(fw, 2e-3); return clamp((min(x + fw * .5, b) - max(x - fw * .5, a)) / fw, 0., 1.); }
/** how much sky a surface at P with normal n sees, 0..1 */
float openTo(vec3 P, vec3 n) {
  vec3 u = (P + n * vec3(13., 6., 13.) - oMin) * oInv; vec4 a = textureLod(tOpen, u.xzy, 0.); a *= a;
  vec4 w = vec4(max(n.x, 0.), max(-n.x, 0.), max(n.z, 0.), max(-n.z, 0.)); w = w * w + .25 * n.y * n.y;
  float e = max(max(-u.x, u.x - 1.), max(-u.z, u.z - 1.)); return mix(dot(a, w) / max(dot(w, vec4(1.)), 1e-3), .85, clamp(e * 12., 0., 1.));
}
float dist = 0.;   // metres from the eye, set first thing in main()
vec3 fray = vec3(0.);   // shifts the shadow lookup: the edge of a crown's shade is leaves, not a line
float farSun(vec3 P, vec3 N) {
  if (uShP.x < .5) return 1.;
  vec3 c = (uShM * vec4(P + fray + N * uShP.z * 1.6 + gxSunDir * uShP.z, 1.)).xyz; if (any(lessThan(c, vec3(.001))) || any(greaterThan(c, vec3(.999)))) return 1.;
  if (dist > 600.) return textureLod(tSh, c, 0.);   // a pixel is wider than a texel here: one filtered sample says the same
  int n = dist < 110. ? 5 : 3; vec2 r = gxBlue(ivec2(3, 19)); float s = 0.; for (int i = 0; i < n; i++) { vec2 o = gxVogel(i, float(n), r) * 1.7 * uShP.y; s += textureLod(tSh, vec3(c.xy + o, c.z), 0.); } return s / float(n);
}
/** light arriving on a matt surface */
vec3 farLight(vec3 P, vec3 N, float sun, out float vis) {
  vis = openTo(P, N); float ndl = max(dot(N, gxSunDir), 0.); vec3 sky = 3.14159 * gxProbeEval(gxProbeSky(), N);
  if (ndl * sun > 0.) sun *= farSun(P, N);
  return gxSunCol * ndl * sun + sky * mix(.10, 1., vis) + (1. - vis) * vec3(.34, .31, .27);
}
`;

export const FAR_VERT = /* glsl */`
attribute vec4 aPos; attribute vec4 aNrm; attribute vec4 aUv;
uniform vec3 uMin; uniform vec3 uScale; flat varying float vR;
varying vec3 vP; varying vec3 vN; varying vec4 vC;
#ifdef FLEET
attribute float aBoat; uniform mat4 uBoats[FLEET];
#endif
#ifdef PANO
uniform vec3 pEye; uniform vec4 pRect;
#endif
void main() {
  vR = aPos.w;
  #ifdef FLEET
    mat4 M = uBoats[int(aBoat + .5)];
  #else
    mat4 M = modelMatrix;
  #endif
  vec3 L = uMin + aPos.xyz * uScale; vec4 W = M * vec4(L, 1.); vP = W.xyz; vN = mat3(M) * aNrm.xyz; vC = vec4(aUv.xy / 200., aUv.z / 50., aUv.w / 100.);
  #ifdef PANO
    vec3 D = vP - pEye; float d = length(D.xz); gl_Position = vec4((atan(D.x, -D.z) - pRect.x) / pRect.y * 2. - 1., (D.y / d - pRect.z) / pRect.w * 2. - 1., d / 7000. * 2. - 1., 1.);
  #else
    gl_Position = projectionMatrix * viewMatrix * W;
  #endif
}`;

export const FAR_FRAG = /* glsl */`
flat varying float vR; uniform highp sampler2D tPar; vec4 q0, q1, q2, q3, q4, q5, q6; float q7; // the row of numbers of this building, see geo.py
#define QQ(i) texelFetch(tPar, ivec2(i, int(vR + .5)), 0)
varying vec3 vP; varying vec3 vN; varying vec4 vC;
uniform sampler2D tPark; uniform vec4 uPark; uniform sampler2D tGround; uniform vec3 uK; // uK: glass brightness, window contrast, spare
vec3 N; vec3 V;
/** six-sided paving stones, one unit across: x = way to the joint, yz = which stone */
vec3 hexes(vec2 p) { const vec2 r = vec2(1., 1.7320508); vec2 a = mod(p, r) - r * .5, b = mod(p - r * .5, r) - r * .5, g = dot(a, a) < dot(b, b) ? a : b, q = abs(g); return vec3(.5 - max(q.x, dot(q, vec2(.5, .8660254))), p - g); }
vec3 nz(vec2 p) { return texture2D(tNoise, p).rgb; }
/** noise with a tile of s metres. The park fills half the picture: one plain sample each, blurred by hand between the pixel's short and long side, instead of up to four along the view */
float lod0 = 0.;
#if defined(PARK) && !defined(SLOW)
vec3 nk(vec2 p, float s) { return textureLod(tNoise, p / s, lod0 - log2(s)).rgb; }
#else
vec3 nk(vec2 p, float s) { return nz(p / s); }
#endif
/** wall coordinate for noise: metres along the wall and up */
vec2 wallUv() { vec2 t = normalize(vec2(N.z, -N.x) + 1e-5); return vec2(dot(vP.xz, t), vP.y); }

vec3 wall() {
  q1 = QQ(1); q3 = QQ(3); q5 = QQ(5); q6 = QQ(6); q7 = QQ(7).x;
  vec2 c = vC.xy; vec2 fw = vec2(length(vec2(dFdx(c.x), dFdy(c.x))), length(vec2(dFdx(c.y), dFdy(c.y))));
  float cells = vC.w, top = vC.z, seed = q2.w, far1 = smoothstep(1.5, .45, max(fw.x, fw.y));
  vec2 m = wallUv(); vec3 n1 = nz(m / 46. + seed), n2 = nz(vec2(m.x / 9., m.y / 60.) + seed * .37);
  float ww = q2.x, wh = q2.y, sp = q1.w, storey = q3.x, total = c.y + top / storey;
  vec3 wc = q0.rgb * (1. + (n1.r - .5) * .34 + (n1.g - .5) * .16) * (1. - q4.w * .30 * smoothstep(.45, .95, n2.b)); // tone of large areas, rain streaks
  // floors that differ: the base, belt courses, plant floors, the parapet
  float hb = band(c.y, 0., q5.x, fw.y), belt = 0.;
  if (q7 > 0.) belt = pulse((c.y + .5 - q5.x) / q7 - .5, .55 / q7, fw.y / q7) * step(q5.x + 1., c.y);
  belt = max(belt, band(c.y, q5.x - .35, q5.x + .12, fw.y) * step(.5, q5.x));
  float par = band(top, -1., mix(1.1, 2.4, step(60., total * storey)), fw.y * storey), cor = band(top, .0, .8, fw.y * storey);
  float mech = q5.w > 0. ? band(c.y, q5.w, q5.w + 2., fw.y) : 0.; mech = max(mech, q5.y > 1.5 && q1.w > .5 ? band(top / storey, .8, q5.y + .4, fw.y) * .85 : 0.);
  wc = mix(wc, wc * 1.10 + .012, max(belt, cor * .8)); wc = mix(wc, wc * .93, hb);
  // the bays
  float wx = cells > .5 ? pulse(c.x, mix(ww, min(ww * 1.25, .86), hb * (1. - step(.9, ww))), fw.x) : 0.;
  if (q5.z > 0.) wx *= pulse(c.x / q5.z, 1. - .32 / q5.z, fw.x / q5.z);
  float wy = pulse(c.y - .04, wh, fw.y), zone = (1. - par) * (1. - belt) * step(0., c.y + .02);
  float strip = wx * zone, win = strip * wy, span = strip * (1. - wy) * sp;
  // each window has its own blind, its own dirt and its own slight tilt
  vec2 id = floor(c); float r1 = h21(id + seed * 13.), r2 = h21(id.yx + seed * 7.3 + 31.), r3 = h21(vec2(floor(id.x / 3.), id.y) + seed * 3.1);
  float curtain = step(.9, ww), tilt = mix(.022, .005, curtain); vec3 T = normalize(vec3(N.z, 0., -N.x) + 1e-5);
  vec3 Ng = normalize(N + far1 * (T * (r1 - .5) + vec3(0., r2 - .5, 0.)) * tilt * 2. + T * (n1.b - .5) * .02 * curtain);
  float ripple = 0.; vec3 Nw = N;
  if (abs(q0.w - 5.) < .5) { // folded steel skin: the folds wander from floor to floor
    float x = m.x, y = m.y; ripple = .55 * cos(x * .62 + 1.9 * sin(y * .045 + x * .05) + 1.1 * sin(y * .021 + 2.)) + .3 * cos(x * .31 - y * .028 + 2.2 * sin(y * .017)); Nw = normalize(N + T * ripple * .85); wc *= 1. + ripple * .10; }
  float vis; vec3 E = farLight(vP, Nw, 1., vis); float E0 = E.g;
  float ndv = max(dot(Ng, V), .03), F = q3.z + (1. - q3.z) * pow(1. - ndv, 5.); vec3 R = reflect(-V, Ng); R.y = abs(R.y) + .02;
  // what the glass mirrors: open sky, or the dark mass of the houses opposite
  float opp = openTo(vP + vec3(R.x, 0., R.z) * 34., normalize(vec3(R.x, 0., R.z))); vec3 sky = gxEnvLayer(R, 0., 1.4), town = vec3(.105, .098, .092) * (.5 + E0 * .28);
  vec3 mir = mix(town, sky, smoothstep(.12, .62, opp * .75 + R.y * 1.4)) * q6.rgb;
  float far2 = smoothstep(.55, .12, max(fw.x, fw.y)); // single windows only speak up close: from the railing a tower is one calm surface
  float blind = step(.60, r1) * band(fract(c.y), 1. - .22 - .75 * r2 * r2, 1., .12) * (1. - curtain) + curtain * step(.72, r3) * .55 * r2; blind = mix(.17, blind, far2);
  float lit = (step(.975, r2) * far2 + .025 * (1. - far2)) * step(.35, h21(vec2(floor(id.y / 5.), seed)));
  vec3 inside = (vec3(.040, .038, .035) + blind * vec3(.30, .28, .24)) * E * .3183 * mix(.8, 1., vis) + lit * vec3(.085, .058, .032) * (1. - .5 * curtain);
  vec3 glass = mix(inside, mir, F) * uK.x;
  // spandrels: painted, stone or glass
  vec3 spc = q1.rgb * (1. + (n1.r - .5) * .2) * E * .3183; float Fs = q3.w * F; spc = mix(spc, mir, Fs);
  vec3 col = wc * E * .3183;
  if (abs(q0.w - 5.) < .5) { vec3 Rw = reflect(-V, Nw); Rw.y = abs(Rw.y); col = mix(col, gxEnvLayer(Rw, 0., 3.) * vec3(.78, .80, .82) * mix(.45, 1., vis), .55); vec3 H = normalize(V + gxSunDir); }
  // sills and heads catch or lose a little light, only where they are big enough to see
  float near = smoothstep(.34, .10, fw.y) * (1. - sp) * (1. - curtain) * step(.5, cells);
  if (near > 0.) {
    float wx2 = pulse(c.x, min(ww + .12, .98), fw.x) * zone, ed = (1. - wh) * .5; float y = fract(c.y - .04);
    float sill = band(y, ed - .055, ed, fw.y), head = band(y, 1. - ed, 1. - ed + .085, fw.y); vec3 tr = q1.rgb * E * .3183;
    col = mix(col, tr * 1.06, wx2 * sill * near); col = mix(col, tr * .92, wx2 * head * near); col *= 1. - .30 * near * wx2 * band(y, ed - .11, ed - .055, fw.y);
    // frame, meeting rail, and the shade under the head of the opening
    float fx = fract(c.x), rail = max(band(y, .5 - .02, .5 + .02, fw.y), max(band(fx, .5 - ww * .5, .5 - ww * .5 + .035, fw.x), band(fx, .5 + ww * .5 - .035, .5 + ww * .5, fw.x)));
    glass = mix(glass, mix(vec3(.42, .41, .38), vec3(.05), step(.5, h11(seed))) * E * .3183 * .8, rail * near * .8); glass *= 1. - .5 * near * band(y, 1. - ed - .10, 1. - ed, fw.y);
  }
  if (curtain > .5 && sp > .5) { float mu = 1. - pulse(c.x, .95, fw.x), fl = band(fract(c.y), .0, .05, fw.y); glass *= 1. - .22 * mu * far1; }
  col = mix(col, spc, span); col = mix(col, glass, win * uK.y);
  vec3 louv = q1.rgb * .55 * E * .3183; col = mix(col, louv, mech * strip * .9 * (1. - par));
  col *= 1. - .30 * band(top, mix(1.1, 2.4, step(60., total * storey)), mix(1.8, 3.4, step(60., total * storey)), fw.y * storey) * (1. - curtain);
  // ground floor: dark openings, awnings of shade
  col *= 1. - .25 * band(c.y, 0., .8, fw.y);
  return col;
}
vec3 matt(vec3 a, float sun) { float v; return a * farLight(vP, N, sun, v) * .3183; }
/** stone courses: x along, y up, size in metres */
vec3 blocks(vec3 a, vec2 m, vec2 s) {
  float row = floor(m.y / s.y); vec2 c = vec2(m.x / s.x + .5 * mod(row, 2.) + h11(row) * .3, m.y / s.y), fw = fwidth(vec2(m.x / s.x, m.y / s.y)); float k = smoothstep(1.2, .4, max(fw.x, fw.y));
  a *= 1. + (h21(floor(c) + 7.) - .5) * .30 * k; return a * mix(.94, 1. - .42 * (1. - pulse(c.x, .955, fw.x) * pulse(c.y, .93, fw.y)), k); }
void main() {
  #ifdef PANO
    if (vP.z > -62. && vP.x < 400.) discard;
  #endif
  V = cameraPosition - vP; dist = length(V); V /= dist; N = normalize(vN); q0 = QQ(0); q2 = QQ(2); q4 = QQ(4); float st = q0.w; vec3 col;
  #if defined(PARK) && !defined(SLOW)
  vec2 gx = dFdx(vP.xz), gy = dFdy(vP.xz); lod0 = 8. + .25 * log2(max(dot(gx, gx) * dot(gy, gy), 1e-16)) + .25;
  if (st < 10.5) col = vec3(0.);   // only styles 11, 12, 16, 17 and 18 stand in the park: the rest is not even compiled
  #else
  if (st < 9.) {
    if (abs(N.y) < .35) col = wall();
    else {
      vec3 n = nz(vP.xz / 31. + q2.w), n2 = nz(vP.xz / 7. + q2.w * .3); vec3 a = q4.rgb * (1. + (n.r - .5) * .7 + (n2.g - .5) * .4); a = mix(a, a * .55, smoothstep(.62, .8, n.b) * .6);
      if (N.y < .93) { float ribs = pulse((vP.x + vP.z) / 1.6, .8, fwidth((vP.x + vP.z) / 1.6)); a = q4.rgb * (1. + (n.r - .5) * .4) * mix(.8, 1.05, ribs); }
      col = matt(a, 1.);
    }
  } else if (st < 10.5) { // granite and limestone of the bridge
    vec2 m = abs(N.y) > .7 ? vP.xz : wallUv(); vec3 n = nz(m / 23.), n2 = nz(vec2(m.x / 5., m.y / 41.)), n3 = nz(m / 3.1); vec3 a = q0.rgb * (1. + (n.r - .5) * .44 + (n3.g - .5) * .26);
    a = mix(a, a * vec3(.60, .57, .54), smoothstep(.45, .95, n2.b * .6 + n.r * .4) * q4.w * .6); a = mix(a, a * vec3(1.12, 1.02, .86), smoothstep(.5, .8, n.b) * .5);
    a = blocks(a, m, vec2(1.7, .78)); a *= mix(.45, 1., smoothstep(-17.2, -12.5, vP.y)); a = mix(a, vec3(.045, .055, .035), smoothstep(-15.2, -16.4, vP.y) * .8); col = matt(a, 1.);
  }
  #endif
  else if (st < 11.5) { vec3 n = nz(vP.xz / 9. + vP.y / 7.); col = matt(q0.rgb * (1. + (n.r - .5) * .4) * (1. - .3 * smoothstep(.6, .9, n.b)), 1.);
  } else if (st < 12.5) { vec2 m = abs(N.y) > .7 ? vP.xz : wallUv(); vec3 n = nz(m / 19.), n2 = nz(vec2(m.x / 3., m.y / 17.)); col = matt(q0.rgb * (1. + (n.r - .5) * .5) * (1. - q4.w * .45 * smoothstep(.45, .9, n2.b) * (1. - abs(N.y))), 1.);
  }
  #if !defined(PARK) || defined(SLOW)
  else if (st < 13.5) { // tree crowns, seen from far away
    vec3 n = nz(vP.xz / 5.3 + vP.y * .13), n2 = nz(vP.zy / 1.9 + vP.x * .21); float ndv = dot(N, V);
    #if !defined(PANO)
      if (ndv < (n2.r * .55 + n.g * .35 - .18) * smoothstep(900., 200., dist)) discard;
    #endif
    vec3 M = normalize(N + (vec3(n.r, n.g, n.b) - .5) * 1.3); float vis = openTo(vP, N), sh = farSun(vP, N), ndl = dot(M, gxSunDir); vec3 a = q0.rgb * (.62 + .95 * n2.r * (.5 + n.r)) * (1. + (h11(q2.w + floor(vP.x / 11.) + floor(vP.z / 11.) * 7.) - .5) * .5);
    float thru = max(dot(-V, gxSunDir), 0.); col = a * (gxSunCol * sh * (max(ndl * .8 + .2, 0.) + .45 * thru * thru) + 3.14159 * gxProbeEval(gxProbeSky(), normalize(M + vec3(0., .4, 0.))) * mix(.3, .95, vis) * (.55 + .45 * smoothstep(-.8, .7, N.y))) * .3183 * 1.25; col *= mix(.55, 1., smoothstep(-.6, .5, N.y));
  } else if (st < 14.5) { // ground between houses: streets, yards, parked cars, all far below
    vec3 n = nz(vP.xz / 64.), n2 = nz(vP.xz / 17.), n3 = nz(vP.xz / 4.7); vec3 a = mix(vec3(.105, .098, .086), vec3(.150, .140, .120), n2.r); vec3 gr = vec3(.055, .075, .025) * (.7 + .6 * n3.g); vec2 gu = (vP.xz - vec2(-1000., -250.)) / vec2(2048., 1248.);
    if (all(greaterThan(gu, vec2(.002))) && all(lessThan(gu, vec2(.998)))) { // Brooklyn: the city's own outlines of roads, sidewalks and parks, see ground.py
      vec3 k = texture2D(tGround, gu).rgb; a = mix(mix(a, vec3(.13, .105, .08), .4), gr * 1.3, .52 + .34 * smoothstep(.25, .75, n2.b * .45 + n3.r * .35 + n.g * .2)); a = mix(a, gr * vec3(1.35, 1.3, 1.1), k.b);
      a = mix(a, vec3(.225, .215, .195) * (.86 + .28 * n3.b), smoothstep(.3, .7, k.g)); a = mix(a, vec3(.082, .080, .078) * (.8 + .5 * n2.g), smoothstep(.3, .7, k.r)); a *= .9 + .2 * n3.r;
    } else { a = mix(a, gr, smoothstep(.40, .75, n.g * .6 + n2.b * .4)); a *= .8 + .4 * n3.r; }
    float ft = smoothstep(1950., 2350., length(vP.xz - vec2(0., 100.)) + (n.r - .5) * 500.);   // real houses stand up to 2,450 m, see fill.py; beyond them roofs are painted
    if (ft > 0.) { vec2 q = mat2(.94, .34, -.34, .94) * vP.xz / vec2(15., 24.), qi = floor(q), fw = fwidth(q); float h = h21(qi), kk = smoothstep(1.1, .3, max(fw.x, fw.y)), gd = smoothstep(.45, .7, n.g * .5 + n2.b * .5); vec3 rf = h < .4 ? vec3(.085, .080, .076) : h < .62 ? vec3(.17, .165, .155) : h < .85 ? vec3(.135, .075, .055) : vec3(.26, .25, .235); vec3 wide = nz(vP.xz / vec2(410., 620.)), fine = nz(vP.xz / vec2(97., 143.)); rf = mix(mix(vec3(.100, .096, .092), vec3(.150, .142, .132), smoothstep(.35, .65, fine.r)), rf, kk); gd = mix(smoothstep(.40, .62, wide.g * .45 + fine.b * .55), gd, kk); rf *= mix(.93, .55 + .45 * step(4., mod(qi.x, 6.) + 3.) * step(1., mod(qi.y, 9.)), kk); a = mix(a, mix(rf, vec3(.050, .068, .026) * (.7 + .6 * n2.r), gd * .8), ft); }
    col = matt(a, 1.);
  } else if (st < 15.5) { vec3 n = nz(vP.xz / 90.), n2 = nz(vP.xz / 13.); col = matt(q0.rgb * (.7 + .6 * n.r) * (.8 + .4 * n2.g), 1.);
  }
  #endif
  else if (st < 16.5) { // sea walls: wet and dark at the foot, weed, stains
    vec2 m = abs(N.y) > .7 ? vP.xz : wallUv(); vec3 n = nz(m / 13.), n2 = nz(vec2(m.x / 2.6, m.y / 19.)); vec3 a = q0.rgb * (1. + (n.r - .5) * .6) * (1. - .5 * smoothstep(.4, .9, n2.b)); float wet = smoothstep(-15.3 + n.g * .6, -16.1, vP.y); a = mix(a, vec3(.035, .042, .022) * (.7 + n2.r), wet * .85 * (1. - step(.7, N.y))); col = matt(a, 1.);
  } else if (st < 17.5) { // the park: paths, lawns and planting from the painted map
    vec2 u = (vP.xz - uPark.xy) / uPark.zw; vec4 k = texture2D(tPark, u); float wr = clamp((1. - k.a) * 1.545, 0., 1.); vec3 n = nk(vP.xz, 37.), n2 = nk(vP.xz, 8.3), n3 = mix(nk(mat2(.8, .6, -.6, .8) * vP.xz, 2.3), nk(mat2(.39, -.92, .92, .39) * vP.xz, 3.7).gbr, .5), n4 = nk(mat2(.54, .84, -.84, .54) * vP.xz, .61); n3 = clamp((n3 - .5) * 1.4 + .5, 0., 1.); float near = smoothstep(120., 30., dist);
    // the lawn: deep and tired grass, clover, dry patches; wr = how worn it is there (trails, tree feet), painted by land.py. Colours against the reference, see ART-DIRECTION
    float lawn = 1. - smoothstep(.25, .62, k.g); vec3 g = mix(vec3(.036, .052, .0085), vec3(.056, .071, .0125), smoothstep(.28, .70, n.r * .42 + n2.g * .33 + n3.r * .25)); g = mix(g, vec3(.086, .081, .028), smoothstep(.54, .80, n.b * .42 + n2.b * .36 + n3.g * .22) * .48); g = mix(g, vec3(.029, .053, .013), smoothstep(.60, .68, n2.r * .55 + n3.b * .45) * .50);
    g *= .70 + .30 * n3.r + .40 * mix(.5, n4.g, near); g *= 1. + .022 * clamp(sin(vP.x * .62 + vP.z * .21) * 9., -1., 1.) * smoothstep(420., 90., dist); g = mix(g, g * vec3(1.45, 1.18, 1.05), smoothstep(.06, .35, wr)); g = mix(g, vec3(.112, .088, .057) * (.8 + .4 * n3.g), smoothstep(.36, .70, wr + (n3.b - .5) * .5));
    N = normalize(N + lawn * step(.9, N.y) * smoothstep(320., 70., dist) * vec3((n2.r - .5) * .26 + (n3.r - .5) * .30, 0., (n2.b - .5) * .26 + (n3.g - .5) * .30));
    vec3 pl = mix(vec3(.036, .043, .015), vec3(.052, .074, .020), n3.r * .6 + n4.b * .4) * (.7 + .6 * n2.r); pl = mix(pl, vec3(.048, .038, .025) * (.7 + .6 * n4.r), smoothstep(.50, .64, n3.g * .6 + n2.b * .4) * .65) * mix(1., .48, wr); vec3 pa = vec3(.150, .139, .122) * (.80 + .24 * n2.g + .14 * n3.g + .10 * mix(.5, n4.g, near)); vec3 ct = mix(vec3(.186, .184, .176), vec3(.222, .206, .180), smoothstep(.30, .70, n.g * .5 + n3.b * .5)) * (.85 + .3 * n2.r);
    vec3 a = mix(g, pl, smoothstep(.25, .62, k.g + (n3.g - .5) * .3)); a = mix(a, ct, smoothstep(.4, .6, k.b)); float pe = k.r + (n3.b - .5) * .05; a = mix(a, a * vec3(.80, .66, .55), smoothstep(.05, .40, pe));
    if (pe > .3) { vec2 hp = mat2(.966, .259, -.259, .966) * vP.xz / .42; vec3 hx = hexes(hp); float fw = length(fwidth(hp)), hk = smoothstep(.55, .16, fw); pa *= mix(1., (1. + (h21(floor(hx.yz * 2.1 + .5)) - .5) * .26) * mix(.62, 1.03, smoothstep(.02, .02 + max(fw, .03), hx.x)), hk); }
    a = mix(a, mix(vec3(.176, .166, .148) * (.84 + .32 * n3.g), pa, smoothstep(.66, .72, pe)), smoothstep(.46, .54, pe)); if (abs(N.y) < .4) a = vec3(.13, .12, .105) * (.7 + .6 * n2.r); fray = vec3(n4.r - .5, 0., n4.b - .5) * 2.4 * near + vec3(n3.r - .5, 0., n3.b - .5) * 2.6; col = matt(a, 1.);
  } else if (st < 18.5) { vec3 n = nz(vP.xz / 6. + vP.y / 5.), n2 = nz(vP.xz / 1.7 + vP.y / 9.); col = matt(q0.rgb * (1. + (n.r - .5) * .4 + (n2.g - .5) * .24), 1.);
  } else { vec3 n = nz(vec2(atan(vP.x, vP.z) * 26., vP.y / 160.)); col = q0.rgb * (.6 + .8 * n.r) * (gxSunCol * .32 + vec3(.9, 1., 1.25)) * .3183 * 1.2; }
  #ifdef PANO
    gl_FragColor = vec4(min(col, vec3(12.)), 1.);
  #else
    col = mix(col, ownHaze(col, vP), .55 * smoothstep(2900., 3700., dist));   // the far shore sinks a little deeper into the haze
    if (gl_FragCoord.z >= .999995) col = ownHaze(col, vP);   // post.ts takes such depths (beyond 4.6 km) for sky and adds no haze
    gl_FragColor = vec4(min(col, vec3(20.)), 1.);
  #endif
}`;

/** cables, stays, railings, trusses: ribbons that face the eye, never thinner than a pixel, fading instead */
export const LINE_VERT = /* glsl */`
attribute vec2 corner; attribute vec3 lA; attribute vec3 lB; attribute vec2 lW; uniform vec2 uPx;
varying vec3 vL; flat varying float vK; varying vec3 vP; varying vec3 vT; // vL: across in pixels, half width in pixels, coverage
void main() {
  vec4 c0 = projectionMatrix * viewMatrix * vec4(lA, 1.), c1 = projectionMatrix * viewMatrix * vec4(lB, 1.), c = corner.x < .5 ? c0 : c1; vK = lW.y; vP = mix(lA, lB, corner.x); vT = normalize(lB - lA); vL = vec3(0.);
  if (min(c0.w, c1.w) < .3) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 d = (c1.xy / c1.w - c0.xy / c0.w) / uPx; float l = length(d); d = l > 1e-5 ? d / l : vec2(1., 0.);
  float w = lW.x * projectionMatrix[1][1] / c.w / uPx.y, s = max(w, 1.15), h = s * .5 + .5;   // true width in pixels, drawn width, half with a soft edge
  vL = vec3(corner.y * h, h, clamp(w / s, 0., 1.)); c.xy += vec2(-d.y, d.x) * corner.y * h * uPx * c.w;
  vec4 b = projectionMatrix * vec4(0., 0., -(c.w - 2.2), 1.); c.z = b.z / b.w * c.w;          // two metres nearer: wins against the deck behind it
  gl_Position = c;
}`;
export const HAZE = /* glsl */`
uniform vec4 hz; uniform vec3 hzCol; uniform vec3 hzSun;
/** same formula as src/render/post.ts, for see-through things that have no depth of their own */
vec3 ownHaze(vec3 c, vec3 P) {
  vec3 D = P - cameraPosition; float L = length(D); D /= L; float hh = hz.y, k = D.y / hh, e = abs(k * L) < 1e-3 ? L : (1. - exp(-k * L)) / k; e *= exp(-max(cameraPosition.y, -17.) / hh);
  float T = exp(-e / hz.x), m = max(dot(D, gxSunDir), 0.); vec3 hc = hzCol * (.92 + .5 * pow(m, 3.)) + hzSun * (.10 * pow(m, 6.) + .22 * pow(m, 40.)), TT = vec3(pow(T, .75), T, pow(T, 1.18)); return c * TT + hc * (1. - TT);
}`;
export const LINE_FRAG = /* glsl */`
varying vec3 vL; flat varying float vK; varying vec3 vP; varying vec3 vT; uniform float uBoost;
void main() {
  vec3 a = vK < .5 ? vec3(.30, .265, .215) : vK < 1.5 ? vec3(.27, .225, .17) : vK < 2.5 ? vec3(.26, .24, .21) : vK < 3.5 ? vec3(.13, .19, .25) : vK < 4.5 ? vec3(.15, .20, .25) : vec3(.07, .07, .068);
  float ndl = length(gxSunDir - vT * dot(gxSunDir, vT)) * .5; vec3 E = gxSunCol * ndl + 3.14159 * gxProbeEval(gxProbeSky(), vec3(0., 1., 0.)) * .55;
  float al = clamp(vL.y - abs(vL.x), 0., 1.) * min(1., vL.z * uBoost); if (al < .004) discard;
  gl_FragColor = vec4(ownHaze(a * E * .3183, vP), al);
}`;

export const WATER_VERT = /* glsl */`varying vec3 vP; void main() { vec4 W = modelMatrix * vec4(position, 1.); vP = W.xyz; gl_Position = projectionMatrix * viewMatrix * W; }`;
export const WATER_FRAG = /* glsl */`
varying vec3 vP; uniform sampler2D tWA; uniform sampler2D tWB; uniform sampler2D tMap; uniform vec4 uMap; uniform sampler2D tPano; uniform vec3 pEye; uniform vec4 pRect; uniform float uT; uniform vec4 uW; // uW: wave strength, gloss, glitter, body
uniform vec4 uBoat[8]; uniform vec4 uBoat2[8]; uniform float hzD;
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
/** adds one layer of waves: xy = slope, z = slope variance hidden inside the pixel */
void layer(sampler2D t, vec2 p, float size, float a, vec2 vel, float amp, inout vec3 s) { vec4 c = texture2D(t, rot(p, a) / size + vel * uT); vec2 d = (c.rg - .5) * 7.; s.xy += rot(d, -a) * amp; s.z += max(c.b * 12. - dot(d, d), 0.) * amp * amp; }
/** the city mirrored: strip photographed once from the water, blurred the way ripples blur it. rgb is premultiplied */
vec4 city(vec3 P, vec3 R, float blur) {
  vec2 r = normalize(R.xz), A = vec2(60., -1190.), B = vec2(1450., 10.), e = B - A, q = A - P.xz; float den = r.x * e.y - r.y * e.x, t = (q.x * e.y - q.y * e.x) / den, k = (q.x * r.y - q.y * r.x) / den;
  t = (t > 0. && k > -.12 && k < 1.1) ? t + 60. : 2500.; vec3 H = P + vec3(r.x, R.y / max(length(R.xz), 1e-3), r.y) * t, D = H - pEye; float d = length(D.xz);
  vec2 u = vec2((atan(D.x, -D.z) - pRect.x) / pRect.y, clamp((D.y / d - pRect.z) / pRect.w, .004, .996)); if (u.x < .001 || u.x > .999) return vec4(0.);
  float f = clamp(blur, 0., 2.999), i = floor(f); vec4 c = mix(textureLod(tPano, vec2(u.x, (u.y * .98 + .01 + i) * .25), 0.), textureLod(tPano, vec2(u.x, (u.y * .98 + .01 + i + 1.) * .25), 0.), f - i);
  float T = exp(-t / hzD); c.rgb = c.rgb * T + hzCol * c.a * (1. - T); return c;
}
void main() {
  vec3 V = cameraPosition - vP; float L = length(V); V /= L; vec2 p = vP.xz; vec2 mu = (p - uMap.xy) / uMap.zw; vec4 m = texture2D(tMap, mu); float in1 = step(0., min(min(mu.x, mu.y), min(1. - mu.x, 1. - mu.y))); float shore = m.r * in1, flow = mix(.5, m.g, in1);
  vec3 big = texture2D(tNoise, p / 760. + uT * vec2(.0011, .0006)).rgb, mid = texture2D(tNoise, p / vec2(210., 330.) - uT * .0021).rgb;
  float gust = clamp(.62 + (flow - .5) * 1.15 + (big.r - .5) * .8 + (mid.g - .5) * .5, .22, 1.35) * (1. - .42 * shore) * uW.x;   // cat's paws and slicks: what the eye reads as river from far away
  vec3 s = vec3(0.); layer(tWA, p, 34., .35, vec2(.030, .021), .066 * gust, s); layer(tWA, p, 21.7, 2.1, vec2(-.034, .026), .058 * gust, s); layer(tWB, p, 190., .1, vec2(.0085, .0062), .050 * mix(.7, 1., gust), s); layer(tWB, p, 121., 1.4, vec2(-.0072, .0095), .036 * mix(.7, 1., gust), s);
  if (L < 260.) { vec3 q = vec3(0.); layer(tWA, p, 8.3, 1.1, vec2(.07, .05), .05 * gust, q); s += q * smoothstep(260., 120., L); }
  float foam = 0., calm = 0., nn = texture2D(tNoise, p / 9. + uT * .02).g; vec2 vh = V.xz / max(length(V.xz), 1e-3);
  for (int i = 0; i < 8; i++) { vec4 b = uBoat[i], g = uBoat2[i]; if (g.x < .5) continue; vec2 d = p - b.xy; float back = -dot(d, b.zw), side = dot(d, vec2(-b.w, b.z)); if (back < -g.x || back > g.y || abs(side) > g.z * 1.4 + back * .36) continue;
    float a = abs(side), arm = g.z + back * .20, age = 1. - back / g.y, w0 = 1.1 + back * .022, w1 = max(w0, L * .0010 * mix(1., 1. / max(V.y, .012), abs(dot(vec2(-b.w, b.z), vh)))), f = exp(-pow((a - arm) / w1, 2.)) * w0 / w1 * age * age * g.w * step(0., back + g.x); foam += f * smoothstep(.35, .7, nn + f * .35) * .9; float core = smoothstep(g.z * 1.5 + back * .045, g.z * .3, a) * age * step(0., back); foam += core * g.w * smoothstep(.45, .8, nn + age * .25 - back / g.y * .3) * .75; calm = max(calm, core * .75); s.xy += vec2(-b.w, b.z) * sign(side) * f * .10; }
  s.xy *= 1. - calm; float sig2 = max(s.z * (1. - calm) + .0016 * uW.y + .0011 * gust, .0009), sig = sqrt(sig2 * .5);   // per axis
  float th = max(V.y / max(length(V.xz), 1e-3), 0.);
  // seen flat, a wave hides its own back: what is left to see leans towards the eye
  float lean = sig * sig / (th + .8 * sig); vec3 N = normalize(vec3(-s.x + vh.x * lean, 1., -s.y + vh.y * lean)); float nv = dot(N, V); if (nv < .03) { N = normalize(N + V * (.03 - nv)); nv = .03; }
  vec3 R = reflect(-V, N); R.y = abs(R.y) + .004; R = normalize(R); float F = .02 + .98 * pow(1. - clamp(nv, 0., 1.), 5.); F *= mix(1., .82, smoothstep(.02, .14, sig));
  float rough = clamp(sqrt(sig * 1.42) * .95, .05, .7); vec3 sky = gxEnvLayer(normalize(R + vec3(0., sig * .6, 0.)), 0., rough * 5.); vec4 c = city(vP, R, clamp(log2(1. + sig * 48.) * .92 - .1, 0., 3.));
  vec3 ref = sky * (1. - c.a) + c.rgb; vec3 Ed = gxSunCol * gxSunDir.y + 3.14159 * gxProbeEval(gxProbeSky(), vec3(0., 1., 0.));
  vec3 body = mix(vec3(.021, .034, .031), vec3(.034, .042, .028), clamp(shore * .8 + (mid.b - .5) * .6, 0., 1.)) * Ed * .3183 * uW.w; ref *= 1. - .30 * smoothstep(.55, 1., shore);
  // the sun: every small facet that happens to lean the right way
  vec3 H = normalize(V + gxSunDir); vec2 hs = -H.xz / H.y - s.xy; float h2 = dot(hs, hs) / sig2, pd = (.84 * exp(-h2) + .05 * exp(-h2 / 3.2)) / (3.14159 * sig2), Fh = .02 + .98 * pow(1. - max(dot(H, V), 0.), 5.);
  float gl = Fh * pd / (4. * pow(H.y, 4.) * (max(V.y, 0.) + 1.1 * sig)) * smoothstep(0., .3, dot(N, gxSunDir) + .2);
  float spw = smoothstep(600., 200., L) * smoothstep(.05, .16, V.y), spk = 0.;
  if (spw * gl > .01) { float cell = exp2(floor(log2(max(L * .0042, .10)))); vec2 gc = p / cell, gi = floor(gc); float tw = h21(gi + 3.), at = tw * 7. + uT * (.8 + tw * 1.3), h = h21(gi + floor(at) * 13.7), P = min(gl * .10, .30); vec2 gf = fract(gc) - .5 - (vec2(h21(gi + 11.), h21(gi + 29.)) - .5) * .6; spk = smoothstep(1. - P, 1. - P * .4, h) * sin(3.14159 * fract(at)) * smoothstep(.20, .06, length(gf)) * 7.; }
  vec3 sun = gxSunCol * uW.z * (gl * mix(1., .62, spw) + spk * spw);
  vec3 col = mix(body, ref, F) + min(sun, vec3(9.)); foam = min(foam, 1.); col = mix(col, vec3(.52, .54, .54) * Ed * .3183, foam * .8);
  if (gl_FragCoord.z >= .999995) col = ownHaze(col, vP);
  gl_FragColor = vec4(col, 1.);
}`;

/** plants of the park and the ring. A slot is one sort of plant. The crown is an ellipsoid (uCrown: middle height, radius, half height, in the plant's own metres): how much of it lies between a leaf and the sun makes the shade.
 *  aKind: x = 1 leaf 0 wood, y = model in this pool; aTint: colour of the plant and its slot. Models of other sorts fold up to nothing. */
export const PLANT_VERT = /* glsl */`
// no shadow lookup in here: Direct3D cannot read a comparing sampler in a vertex shader (X4532) and the whole page loses the graphics card
attribute vec4 aTint; attribute vec4 aKind; uniform vec4 uCrown[8]; uniform float uSort[8]; uniform vec3 uBark[8]; uniform mat4 uShM; uniform float uT; uniform vec3 gxSunDir;
varying vec2 vU; varying vec3 vN; varying vec3 vP; varying vec4 vK; varying vec3 vTint; varying vec3 vB;
void main() {
  int k = int(aTint.w + .001); float o = max(aTint.w - float(k), 0.); vU = uv; vN = normal; vP = vec3(0.); vK = vec4(0.); vTint = vec3(0.); vB = vec3(0.);   // o: how closed in a bush stands between its neighbours, 0 to .9
  if (abs(uSort[k] - aKind.y) > .5) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec4 C = uCrown[k]; C.w *= aKind.x;
  mat3 R = mat3(instanceMatrix); vec3 w = R * position; float hs = length(R[1]), hw = .5 * (length(R[0]) + length(R[2])); vec3 rad = max(C.yzy * vec3(hw, hs, hw), vec3(.05)), q = (w - vec3(0., C.x * hs, 0.)) / rad, s = gxSunDir / rad;
  float a = dot(s, s), b = dot(q, s), d = b * b - a * (dot(q, q) - 1.), e = sqrt(max(d, 0.)), t2 = max((-b + e) / a, 0.), t = d > 0. ? t2 - max((-b - e) / a, 0.) : 0.;
  vP = (modelMatrix * vec4(w + instanceMatrix[3].xyz, 1.)).xyz; vB = (uShM * vec4(vP + gxSunDir * (t2 + .8), 1.)).xyz;
  vK = vec4(exp(-(1.35 + 1.5 * o) * t / rad.x) * mix(1., .20 + .80 * smoothstep(-.95, .40, q.y), o), mix(.44, 1., smoothstep(.15, 1., length(q))) * (.72 + .28 * clamp(q.y, -1., 1.)), fract(instanceMatrix[3].x * 3.17 + floor(position.x * 1.7) * .37 + floor(position.y * 1.9) * .61 + floor(position.z * 1.7) * .23), aKind.x);
  vN = normalize(mix(normalize(R * normal), normalize(q / rad), C.w > 0. ? .62 : 0.) + vec3(0., max(C.w - 1., 0.), 0.));
  float h = clamp(w.y / 9., 0., 1.), g = sin(uT * .9 + instanceMatrix[3].x * .05 + instanceMatrix[3].z * .03) * .6 + .4; vP += vec3(.13, 0., .06) * h * h * g + vec3(.018, .012, .018) * sin(uT * vec3(5.1, 6.3, 4.4) + position * 5.) * step(.5, C.w) * h;
  vTint = aKind.x > .5 ? aTint.rgb : uBark[k]; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`;
export const PLANT_FRAG = /* glsl */`
varying vec2 vU; varying vec3 vN; varying vec3 vP; varying vec4 vK; varying vec3 vTint; varying vec3 vB; uniform highp sampler2DShadow tSh; uniform sampler2D tLeaf; uniform sampler2D tLeafN; uniform sampler2D tLeafO;
void main() {
  vec4 c = texture2D(tLeaf, vU, -.5); vec3 p1 = dFdx(vP), p2 = dFdy(vP); vec2 u1 = dFdx(vU), u2 = dFdy(vU); float al = clamp((c.a - .5) / max(fwidth(c.a), .02) + .5, 0., 1.); bool wood = vK.w < .5;
  #ifdef HARD
    if (!wood && c.a < .5) discard; al = 1.;
  #else
    if (!wood && al < .06) discard;
  #endif
  vec3 N = normalize(vN), V = normalize(cameraPosition - vP); float ndl = dot(N, gxSunDir); vec3 sky = 3.14159 * gxProbeEval(gxProbeSky(), N) * vK.y;
  float sunK = vK.x * (all(greaterThan(vB, vec3(.001))) && all(lessThan(vB, vec3(.999))) ? mix(.12, 1., textureLod(tSh, vB, 0.)) : 1.);   // own crown, then the neighbours
  if (wood) { vec3 a = vTint * (.7 + .6 * textureLod(tNoise, vec2(vP.x + vP.z, vP.y * .35) / 1.7, 1.).r); gl_FragColor = vec4(a * (gxSunCol * max(ndl, 0.) * sunK + sky) * .3183, 1.); return; }
  #ifndef HARD
    // every leaf of a card leans its own way and shades the next one (maps and recipe: TREES)
    vec3 nt = textureGrad(tLeafN, vU, u1 * .7, u2 * .7).xyz * 2. - 1.; float oc = textureGrad(tLeafO, vU, u1 * .7, u2 * .7).r, sg = sign(u1.x * u2.y - u2.x * u1.y); vec3 T = (p1 * u2.y - p2 * u1.y) * sg, B = (p2 * u1.x - p1 * u2.x) * sg;
    N = normalize(N + (T / max(length(T), 1e-9) * nt.x + B / max(length(B), 1e-9) * nt.y) * 1.2); ndl = dot(N, gxSunDir); sky *= mix(.45, 1., oc); c.rgb *= mix(.6, 1.1, oc);
  #endif
  vec3 a = c.rgb * vTint * (.80 + .40 * vK.z); float th = max(-dot(V, gxSunDir), 0.);
  // light on the leaf, and the yellow green that comes through it
  vec3 col = a * (gxSunCol * sunK * max(ndl * .85 + .15, 0.) + sky) + a * vec3(1.30, 1.42, .62) * gxSunCol * sunK * (.10 + .42 * max(-ndl, 0.) + .55 * th * th);
  gl_FragColor = vec4(col * .3183, al);
}`;
