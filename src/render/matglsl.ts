// GLSL of the shared materials. Owner: render.
export const LIB_VERT_PARS = /* glsl */`varying vec2 gxUv; varying vec3 gxObj;
#ifdef GX_WIND
uniform vec4 gxWind;
vec3 gxSway(vec3 p, vec3 trunk, float leaf, float rnd) {   // p = world position; the same slow gust for wood and leaves, quick flutter for leaves only
  float t = gxTime * gxWind.w, g = sin(dot(p.xz, vec2(.09, .07)) - t * .9) * .5 + sin(dot(p.xz, vec2(.23, -.17)) - t * 1.7) * .3 + .45;
  float bend = clamp((p.y - trunk.y - 2.) / 10., 0., 1.) * (.2 + .8 * clamp(length(p.xz - trunk.xz) / 4., 0., 1.)); vec3 d = vec3(gxWind.x, 0., gxWind.y) * g * bend * .20;
  float ph = rnd * 6.28 + dot(p, vec3(2.1, 1.3, 1.9));
  return (d + leaf * (.35 + .65 * abs(g)) * vec3(sin(t * 5.1 + ph), sin(t * 6.3 + ph * 1.7) * .8, cos(t * 4.4 + ph * 1.3)) * .022) * gxWind.z;
}
#endif
`;
export const LIB_VERT = /* glsl */`
gxUv = vec2(uv.x, 1. - uv.y);   // glTF counts V downwards, we want metres up
#ifdef USE_INSTANCING
  gxObj = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
#else
  gxObj = (modelMatrix * vec4(0., 0., 0., 1.)).xyz;
#endif
#ifdef GX_WIND
{
  #ifdef USE_INSTANCING
    mat4 gxm = modelMatrix * instanceMatrix;
  #else
    mat4 gxm = modelMatrix;
  #endif
  vec3 gxw = (gxm * vec4(transformed, 1.)).xyz, gxs = gxSway(gxw, gxObj, float(GX_WIND), fract(gxObj.x * .37 + gxObj.z * .73 + uv.x * 3.1));
  transformed += (gxs * mat3(gxm)) / max(dot(gxm[0].xyz, gxm[0].xyz), 1e-6);
}
#endif
`;

export const LIB_FRAG_PARS = /* glsl */`
varying vec2 gxUv; varying vec3 gxObj;
uniform sampler2D mMap; uniform sampler2D mNrm; uniform sampler2D mOrm; uniform sampler2D gxDetail; uniform float gxDetailS;
uniform vec4 mS;    // 1 / size x, y; normal strength; has colour map
uniform vec4 mV;    // macro, piece, dirt, streak
uniform vec3 mCol; uniform vec4 mPaint; // paint / reference tint, w = paint mode
uniform vec4 mR;    // roughness, metalness, meaning of orm.b (0 height, 1 metal, 2 paint), has orm
uniform float mFar;  // how much of its own pattern a material loses far away
uniform vec4 mRep;  // second copy: 0 none, 1 turned, 2 only moved by y, z; w = never smoother than this
vec2 gxTwin(vec2 u) { return mRep.x > 1.5 ? u + mRep.yz : mat2(.7986, .6018, -.6018, .7986) * u * .91 + vec2(.37, .71); }
float gxCavity = 1., gxDirt = 0., gxMacro = .5; vec3 gxTrans = vec3(0.); vec3 gxWP, gxWN; vec2 gxU; vec4 gxO;
mat3 gxFrame(vec3 eye, vec3 N, vec2 uv) {
  vec3 p = dFdx(eye), q = dFdy(eye); vec2 a = dFdx(uv), b = dFdy(uv);
  vec3 q1 = cross(q, N), p1 = cross(N, p), T = q1 * a.x + p1 * b.x, B = q1 * a.y + p1 * b.y; float d = max(dot(T, T), dot(B, B)), s = d == 0. ? 0. : inversesqrt(d);
  return mat3(T * s, B * s, N);
}
`;

/** Base colour, dirt, streaks. Runs before the alpha test. */
export const LIB_COLOUR = /* glsl */`
{
  gxWP = ((vec4(-vViewPosition, 1.) - viewMatrix[3]) * viewMatrix).xyz;
  gxWN = normalize((vec4(normalize(vNormal) * (gl_FrontFacing ? 1. : -1.), 0.) * viewMatrix).xyz);
  gxU = vec2(gxUv.x, -gxUv.y) * mS.xy;
  vec2 w = abs(gxWN.y) > .6 ? gxWP.xz : (abs(gxWN.x) > abs(gxWN.z) ? vec2(gxWP.z, gxWP.y) : gxWP.xy);
  vec4 d0 = texture(gxDetail, w * gxDetailS * .27), d1 = texture(gxDetail, w.yx * gxDetailS * .81 + .37);
  gxMacro = clamp(.5 + ((d0.g - .5) * .65 + (d1.g - .5) * .45) * 1.6, 0., 1.);
  vec3 alb = texture(mMap, gxU).rgb; gxO = texture(mOrm, gxU);
  #ifdef GX_BOMB
  { // loose surfaces: a second, turned copy takes over in soft patches, so no repeat is visible
    vec2 u2 = gxTwin(gxU); float k = smoothstep(.40, .60, d0.g + (gxO.r - .5) * .15) * step(.5, mRep.x);
    alb = mix(alb, texture(mMap, u2).rgb, k); gxO = mix(gxO, texture(mOrm, u2), k);
  }
  #endif
  if (mFar > 0.) { vec2 ts = vec2(textureSize(mMap, 0)), dx = dFdx(gxU) * ts, dy = dFdy(gxU) * ts; alb = mix(alb, textureLod(mMap, gxU, 12.).rgb, mFar * smoothstep(2.5, 5., .5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1.)))); }
  vec3 paint = alb * mPaint.rgb; float pm = mR.z > 1.5 && mR.z < 2.5 ? mix(1., gxO.b, mR.w) : 1.;
  alb = mPaint.w > .5 ? mix(alb, paint, pm) : alb;
  alb *= mCol;
  float up = smoothstep(.55, .9, gxWN.y), wall = 1. - smoothstep(.25, .6, abs(gxWN.y));
  // tone: slow drift across the wall, difference from piece to piece, both also lean warm or cool
  float m = (gxMacro - .5) * 2.;
  float pc = 0.; vec3 tint = vec3(1.); float g = .25, cav = 1.;
  #ifdef GX_MASK
    pc = (gxMask.b - .5) * 2.; g = gxMask.g; cav = mix(1., gxMask.r, gxOcc.y); tint = gxTint.rgb;
  #endif
  alb *= (1. + mV.x * m) * (1. + mV.y * pc) * mix(vec3(1.), vec3(1. + .22 * mV.x * (d1.g - .5) * 2., 1., 1. - .28 * mV.x * (d1.g - .5) * 2.), .8) * tint;
  // dirt: in corners, near the ground, and where the artist asked for it
  float low = wall * smoothstep(1.3, .0, gxWP.y - .1 + (d0.g - .5) * .9) * .55;
  float want = g * .75 + low + (1. - smoothstep(.25, .85, cav)) * .55 + (1. - gxO.r) * .35;
  float grit = d1.a * .55 + (1. - gxO.b * step(mR.z, .5) * mR.w) * .2 + d0.g * .45;
  gxDirt = clamp(smoothstep(.35, 1.15, want + (grit - .5) * .9) * mV.z, 0., 1.);
  // rain: thin dark runs on walls, strongest below ledges
  float run = 0.; if (mV.w > .001) run = texture(gxDetail, vec2(w.x * gxDetailS * .9, w.y * gxDetailS * .13 + .2)).b * .65 + texture(gxDetail, vec2(w.x * gxDetailS * 2.3 + .4, w.y * gxDetailS * .21)).b * .35;
  float rain = wall * mV.w * smoothstep(.46, .8, run) * clamp(.35 + g * 1.1 + (1. - cav) * .8, 0., 1.);
  vec3 grime = min(mix(vec3(.060, .053, .045), alb, .30), alb * .48);
  alb = mix(alb, grime, gxDirt * .80); alb *= 1. - rain * .42;
  #ifdef GX_DUST
    alb = mix(alb, vec3(.22, .20, .17), GX_DUST * (up * .5 + smoothstep(.9, .15, gxWP.y) * .6) * (.4 + .6 * d1.g));
  #endif
  diffuseColor.rgb = clamp(alb, vec3(.012), vec3(.86));
  gxCavity = mix(1., gxO.r, .85 * mR.w);
}
`;
/** Leaves: the holes leave first, and what is left needs no dirt, rain or dust. */
export const LEAF_COLOUR = /* glsl */`
{
  gxU = vec2(gxUv.x, -gxUv.y) * mS.xy; vec4 leaf = texture(mMap, gxU);
  if (mS.w < .5 || leaf.a < .04) discard;   // no atlas yet: nothing, never a solid card
  gxWP = ((vec4(-vViewPosition, 1.) - viewMatrix[3]) * viewMatrix).xyz; gxO = texture(mOrm, gxU);
  gxMacro = clamp(.5 + (texture(gxDetail, gxWP.xz * gxDetailS * .27).g - .5) * 1.4, 0., 1.);
  vec3 alb = leaf.rgb * mCol * (1. + mV.x * (gxMacro - .5) * 2.);
  #ifdef GX_MASK
    alb *= (1. + mV.y * (gxMask.b - .5) * 2.) * gxTint.rgb;
  #endif
  diffuseColor = vec4(clamp(alb, vec3(.012), vec3(.86)), leaf.a); gxCavity = mix(1., gxO.r, .85 * mR.w);
}
`;
export const LIB_NORMAL = /* glsl */`
{
  vec2 t = texture(mNrm, gxU).rg * 2. - 1.; mat3 fr = gxFrame(-vViewPosition, normal, gxUv);
  #ifdef GX_BOMB
  { vec2 u2 = gxTwin(gxU); vec2 t2 = texture(mNrm, u2).rg * 2. - 1.; float k = smoothstep(.40, .60, texture(gxDetail, (abs(gxWN.y) > .6 ? gxWP.xz : (abs(gxWN.x) > abs(gxWN.z) ? vec2(gxWP.z, gxWP.y) : gxWP.xy)) * gxDetailS * .27).g + (gxO.r - .5) * .15);
    k *= step(.5, mRep.x); if (mRep.x < 1.5) { t2.y = -t2.y; t2 = t2 * mat2(.7986, .6018, -.6018, .7986); t2.y = -t2.y; } t = mix(t, t2, k); }
  #endif
  t *= mS.z; float fd = gl_FrontFacing ? 1. : -1.;
  normal = normalize(fr * vec3(t * vec2(fd), sqrt(max(1. - dot(t, t), .05))));
}
`;
export const LIB_SURFACE = /* glsl */`
{
  float r = max(mix(mR.x, gxO.g, mR.w), mRep.w); r += (gxMacro - .5) * .14 * step(.3, mR.x);
  roughnessFactor = clamp(mix(r, max(r, .88), gxDirt * .75), .04, 1.);
  metalnessFactor = mR.z > .5 && mR.z < 1.5 ? mix(mR.y, gxO.b, mR.w) : mR.y; metalnessFactor *= 1. - gxDirt * .6;
}
`;
export const TRANS = /* glsl */`gxTrans = diffuseColor.rgb * GX_TRANS * GX_THIN;`;

/** Leaves: keep the crown full far away and the edges clean. */
export const LEAF_ALPHA = /* glsl */`
{
  vec2 ts = vec2(textureSize(GX_ALPHAMAP, 0)), dx = dFdx(GX_AUV * ts), dy = dFdy(GX_AUV * ts);
  float lod = max(0., .5 * log2(max(dot(dx, dx), dot(dy, dy)))); diffuseColor.a = clamp(diffuseColor.a * (1. + lod * .22), 0., 1.);
}
`;

/** Grass blades: as dark as the lawn under them, and thinner with distance (small mip levels would melt them into solid patches). */
export const GRASS_FAR = /* glsl */`
{
  vec2 ts = vec2(textureSize(GX_ALPHAMAP, 0)), dx = dFdx(GX_AUV * ts), dy = dFdy(GX_AUV * ts);
  float lod = max(0., .5 * log2(max(dot(dx, dx), dot(dy, dy)))); diffuseColor.a *= clamp(1.3 - lod * .26, 0., 1.); diffuseColor.rgb *= vec3(.46, .50, .52);
}
`;

export const GLASS_NORMAL = /* glsl */`
{
  // old float glass: a slow wave, and every pane hangs a little differently
  vec3 id = floor(gxObj * 4. + .5) * .25;   // rounded: the place arrives a hair different in every pixel, and a random number from it would tear the reflection into speckles
  vec2 h = vec2(gxHash(id + 3.1), gxHash(id.zxy + 7.7)) - .5; vec2 cell = floor(gxUv * vec2(1.15, .62) + h * 3.); h += (vec2(gxHash(vec3(cell, id.x)), gxHash(vec3(cell.yx, id.z))) - .5) * .7;
  vec2 t = (texture(mNrm, gxUv * mS.xy + h * 5.).rg * 2. - 1.) * .008 + (texture(mNrm, gxUv * mS.xy * .23 + h).rg * 2. - 1.) * .012 + h * .022;
  normal = normalize(gxFrame(-vViewPosition, normal, gxUv) * vec3(t, 1.));
}
`;
export const GLASS_FINAL = /* glsl */`
float gxF = .13 + .87 * pow(1. - saturate(dot(geometryNormal, geometryViewDir)), 5.);
vec3 gxGl;
{
  vec3 V = normalize((vec4(geometryViewDir, 0.) * viewMatrix).xyz), R = reflect(-V, gxN);
  GxProbe pr = gxProbe(gxP + gxNg * .5); float loc = gxLum(gxProbeEval(pr, R));
  gxGl = gxReflect(gxP, R, .03, loc) * gxF;
  // sun flash on the pane
  gxGl += gxSunCol * gxSh * pow(saturate(dot(R, gxSunDir)), 1800.) * 26. * gxF;
  // dust film catches the light a little
  float film = (.010 + .05 * gxDirt) * (.6 + .8 * gxMacro); gxGl += film * (gxProbeEval(pr, gxNg) + gxSunCol * gxSh * max(dot(gxNg, gxSunDir), 0.) / PI);
}
outgoingLight = gxGl; diffuseColor.a = 1.;
`;
export const GLASS_FINISH = /* glsl */`gl_FragColor = vec4(gxGl, clamp(gxF + GX_GLASS, 0., 1.));`;

/** A room behind the window without any geometry: the view ray is followed into a box. */
export const ROOM_FINAL = /* glsl */`
{
  vec3 V = -normalize((vec4(geometryViewDir, 0.) * viewMatrix).xyz);
  mat3 fr = gxFrame(-vViewPosition, normalize(vNormal) * (gl_FrontFacing ? 1. : -1.), gxUv);
  vec3 vd = -geometryViewDir, r = vec3(dot(vd, normalize(fr[0])), dot(vd, normalize(fr[1])), -dot(vd, fr[2])); r.z = max(r.z, .02);   // x right, y up, z into the room
  vec3 id = floor(gxObj * 4. + .5); float h1 = gxHash(id * .137 + 1.3), h2 = gxHash(id.zxy * .211 + 4.1), h3 = gxHash(id.yzx * .173 + 8.6), pc = .5;
  #ifdef GX_MASK
    pc = gxMask.b; h1 = fract(h1 + pc * 3.7); h3 = fract(h3 + pc * 5.1);
  #endif
  vec3 lo = vec3(-.5 - h1 * 1.6, -.75, 0.), hi = vec3(1.7 + h2 * 1.8, 2.35, 3.2 + h3 * 1.8), o = vec3(gxUv, 0.);
  vec3 t3 = (mix(lo, hi, step(vec3(0.), r)) - o) / (r + vec3(equal(r, vec3(0.))) * 1e-4); float t = min(min(t3.x, t3.y), t3.z); vec3 p = o + r * t;
  // lamp light in about one room in twenty, daylight fading with depth in all of them
  bool lit = fract(h2 * 7.3 + h1) < .055; vec3 lamp = vec3(mix(lo.x, hi.x, .25 + .5 * h3), 1.15, hi.z * .72);
  vec3 wallC = mix(vec3(.55, .50, .42), h1 < .33 ? vec3(.36, .42, .40) : (h1 < .66 ? vec3(.62, .57, .48) : vec3(.46, .33, .27)), .8), c = wallC; float ao = 1.;
  if (t == t3.y) { c = r.y > 0. ? vec3(.68, .66, .62) : mix(vec3(.17, .10, .055), vec3(.24, .15, .085), step(.5, fract(p.x * 4.)));
    if (r.y < 0.) { vec2 rug = abs(p.xz - vec2((lo.x + hi.x) * .5, hi.z * .5)) - vec2(1., .9); if (max(rug.x, rug.y) < 0.) c = mix(vec3(.30, .10, .08), vec3(.12, .15, .22), step(.5, h3)) * (.75 + .5 * step(-.12, max(rug.x, rug.y))); } }
  else if (t == t3.z) { // back wall: door or pictures, a dark piece of furniture
    if (!lit) c *= .6;
    vec2 q = p.xy - vec2(mix(lo.x, hi.x, .3 + .4 * h2), 0.); vec2 dr = abs(q - vec2(0., .3)) - vec2(.42, 1.05);
    if (h3 < .5) { if (max(dr.x, dr.y) < 0.) c = vec3(.035, .03, .026); else if (max(dr.x, dr.y) < .09) c = vec3(.66, .63, .57); }
    else { vec2 pf = abs(q - vec2(0., .95)) - vec2(.36, .27); if (max(pf.x, pf.y) < 0.) c = max(pf.x, pf.y) > -.045 ? vec3(.07, .045, .03) : mix(vec3(.30, .33, .30), vec3(.45, .30, .18), fract(q.y * 1.7 + h1)); }
    float so = max(abs(p.x - mix(lo.x, hi.x, .72)) - .8, p.y - (.05 + .12 * step(.55, abs(p.x - mix(lo.x, hi.x, .72))))); if (so < 0.) c = mix(vec3(.10, .08, .06), vec3(.06, .07, .085), h2);
    float cx = mix(lo.x, hi.x, .14), cb = max(abs(p.x - cx) - .42, p.y - (.55 + .7 * h1)); if (cb < 0.) c = vec3(.055, .038, .026) * (.8 + .5 * step(.04, abs(p.x - cx))); }
  else if (abs(p.z - hi.z * .55) < .5 && p.y < 1.25 && h2 > .4) { c = vec3(.10, .065, .04); if (fract(p.y * 3.1) > .12) c = mix(c, vec3(.35, .22, .16) * (.4 + gxHash(vec3(floor(p.z * 22.), floor(p.y * 3.1), h1))), .8); } // book shelf
  vec3 e = min(p - lo, hi - p); e.z = hi.z - p.z; float cr = (t == t3.x ? min(e.y, e.z) : (t == t3.y ? min(e.x, e.z) : min(e.x, e.y))); ao = .55 + .45 * smoothstep(0., .5, cr);
  GxProbe pr = gxProbe(gxP + gxNg * .6); vec3 day = gxProbeEval(pr, gxNg) * 1.2 + gxSunCol * gxSh * max(dot(gxNg, gxSunDir), 0.) * .05;
  float fall = 1. / (1. + p.z * p.z * .90); vec3 L = day * (.022 + .30 * fall) * ao; if (!lit) L *= mix(.45, 1., smoothstep(lo.y, 1.5, p.y));   // daylight falls in from above, the floor is dark
  if (lit) { vec3 dl = p - lamp; float d2 = dot(dl, dl); L += vec3(1., .60, .30) * (.25 / (d2 * 1.5 + .28)) * ao; }
  vec3 col = c * L;
  if (lit) { // the lamp shade itself
    vec3 oc = o - lamp; float b = dot(oc, normalize(r)), k = dot(oc, oc) - .032; float ds = b * b - k, sh = clamp(ds / .032, 0., 1.);
    if (ds > 0. && -b < t * length(r)) col = mix(col, mix(vec3(.36, .18, .07), vec3(.56, .39, .23), sh), smoothstep(0., .35, sh));
    if (-b < t * length(r)) col += vec3(1., .58, .27) * .04 * exp(-max(-ds, 0.) * 7.); }
  // sun that falls in through the glass
  outgoingLight = col; reflectedLight.indirectDiffuse = vec3(0.); reflectedLight.indirectSpecular = vec3(0.);
}
`;

export const WATER_NORMAL = /* glsl */`
{
  float dist = length(vViewPosition); vec2 a = gxWP.xz; float t = gxTime;
  vec2 n = (texture(mNrm, a / 11. + vec2(.018, .011) * t).rg + texture(mNrm, a.yx / 17. - vec2(.009, .015) * t).rg - 1.) * .9 + (texture(mNrm, a / 53. + vec2(-.004, .006) * t).rg * 2. - 1.) * .8 + (texture(mNrm, a / 3.1 + vec2(.05, -.03) * t).rg * 2. - 1.) * .35 * smoothstep(60., 10., dist);
  n *= .30 * mix(1., .22, smoothstep(60., 900., dist));
  vec3 wn = normalize(vec3(n.x, 1., n.y)); normal = normalize((viewMatrix * vec4(wn, 0.)).xyz);
}
`;
export const WATER_SURFACE = /* glsl */`roughnessFactor = mix(.07, .26, smoothstep(40., 1200., length(vViewPosition))); metalnessFactor = 0.;`;

/** Living flame: unlit, bright, for beacons, lamps and the robot's chest. UV v = 0 at the wick, 1 at the tip. */
export const FLAME_FINAL = /* glsl */`
{
  vec2 q = gxUv; float t = gxTime, id = gxHash(floor(gxObj * 3.)) * 40.;
  float n = texture(gxDetail, vec2(q.x * .35 + id, q.y * .3 - t * .55 + id)).g + texture(gxDetail, vec2(q.x * .8 - id, q.y * .55 - t * .9)).g - 1.;
  float hot = clamp(1.15 - q.y * .9 + n * .7, 0., 1.4), fl = .92 + .08 * sin(t * 11. + id) * sin(t * 7.3);
  float rim = pow(saturate(dot(geometryNormal, geometryViewDir)), 1.4);
  outgoingLight = mix(vec3(1., .22, .03), mix(vec3(1., .55, .16), vec3(1., .86, .58), smoothstep(.55, 1.2, hot * rim)), smoothstep(.1, .6, hot * rim)) * diffuse * (1.5 + 7. * hot * rim) * fl;
  reflectedLight.indirectDiffuse = vec3(0.); reflectedLight.indirectSpecular = vec3(0.);
}
`;
