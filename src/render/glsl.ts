// Lighting code shared by all lit materials. Owner: render.
export const COMMON = /* glsl */`
#ifndef GX_COMMON
#define GX_COMMON
uniform float gxTime;
uniform vec3 gxSunDir; uniform vec3 gxSunCol;
uniform highp sampler2DShadow gxShS; uniform highp sampler2D gxShB; uniform highp sampler2DShadow gxShD;
uniform mat4 gxShSM; uniform vec4 gxShSP; uniform vec3 gxShX; uniform vec3 gxShY;
uniform highp sampler2DShadow gxShN; uniform mat4 gxShNM; uniform vec4 gxShNP;
uniform mat4 gxShDM; uniform vec4 gxShDP; uniform vec4 gxShDQ;
uniform highp sampler2D gxData; uniform highp sampler2D gxBlueT; uniform vec2 gxTick;
#define GXD(i) texelFetch(gxData, ivec2(i, 0), 0)
uniform highp sampler3D gxVol; uniform vec4 gxVolO; uniform vec4 gxVolS; uniform vec4 gxVolN;
uniform sampler2D gxGnd; uniform vec4 gxGndR; uniform vec4 gxGndP;
uniform highp sampler2DArray gxEnv; uniform int gxEnvN;
uniform int gxGlowN;
uniform vec4 gxDbg; uniform vec4 gxFill; uniform vec4 gxOcc; uniform vec4 gxSee; uniform float gxStill;

float gxIGN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))) + gxTick.x); }
float gxHash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float gxLum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
/** Blue noise per pixel: x turns the sample disk, y moves the samples outward. Reads as fine grain, never as a grid. */
vec2 gxBlue(ivec2 o) { ivec2 p = ivec2(gl_FragCoord.xy) + o; return vec2(fract(texelFetch(gxBlueT, p & 63, 0).r + gxTick.x) * 6.2831853, fract(texelFetch(gxBlueT, (p + ivec2(29, 37)) & 63, 0).r + gxTick.y)); }
vec2 gxVogel(int i, float n, vec2 a) { float r = sqrt((float(i) + a.y) / n), t = float(i) * 2.3999632 + a.x; return r * vec2(cos(t), sin(t)); }

// Penumbra: metres of blur radius per metre between caster and surface. The real sun has .0047; a little haze on top, but leaves must still draw crisp dapples.
#define GX_PEN .0062

float gxShadowStatic(vec3 P, vec3 N, float ndl, vec2 rnd) {
  if (gxShSP.w <= 0.) return 1.;
  float slope = sqrt(max(0., 1. - ndl * ndl)), sharp = 0.; vec3 cn = vec3(0.);
  if (gxShNP.w > 0.) {
    cn = (gxShNM * vec4(P + N * gxShNP.w * (.6 + 1.6 * slope) + gxSunDir * gxShNP.w * .6, 1.)).xyz;
    vec2 e = abs(cn.xy - .5); sharp = (cn.z > 0. && cn.z < 1.) ? smoothstep(.492, .455, max(e.x, e.y)) : 0.;
  }
  float texel = gxShSP.w;
  vec3 c = (gxShSM * vec4(P + N * texel * (.35 + 1.1 * slope) + gxSunDir * texel * .35, 1.)).xyz;
  if (any(lessThan(c.xy, vec2(.0005))) || any(greaterThan(c.xy, vec2(.9995))) || c.z > 1.) return 1.;
  vec2 grad = clamp(vec2(dot(N, gxShX), dot(N, gxShY)) / max(ndl, .12), -6., 6.);  // the surface's own depth slope, so wide blur never shadows itself
  float inv = 1. / gxShSP.z, sum = 0., n = 0.;
  const float SR = .26;
  if (gxDbg.w < .5) for (int i = 0; i < 6; i++) {   // preset low: no search, one fixed soft width
    vec2 o = gxVogel(i, 6., rnd) * SR;
    float z = textureLod(gxShB, c.xy + o * gxShSP.xy, 0.).r, zr = c.z + dot(grad, o) * inv;
    float w = step(z, zr - (.05 + texel + length(o) * .25 * slope) * inv);
    sum += w * z; n += w;
  }
  float dist = n > 0. ? max(0., (c.z - sum / n) * gxShSP.z) : 0., wide = gxDbg.w > .5 ? .035 : min(dist * GX_PEN, SR);
  int taps = gxDbg.w > .5 ? int(gxDbg.z) : (n < .5 ? 3 : (n > 5.5 ? 4 : int(gxDbg.z))); float a = 0., b = 0.;
  if (sharp > 0.) {
    float rad = max(wide, gxShNP.w * 1.1), iv = 1. / gxShNP.z;
    for (int i = 0; i < taps; i++) { vec2 o = gxVogel(i, float(taps), rnd) * rad; a += textureLod(gxShN, vec3(cn.xy + o * gxShNP.xy, cn.z + dot(grad, o) * iv - rad * .10 * iv), 0.); }
  }
  if (sharp < 1.) {
    float rad = max(wide, texel * .9);
    for (int i = 0; i < taps; i++) { vec2 o = gxVogel(i, float(taps), rnd) * rad; b += textureLod(gxShS, vec3(c.xy + o * gxShSP.xy, c.z + dot(grad, o) * inv - rad * .12 * inv), 0.); }
  }
  return mix(b, a, sharp) / float(taps);
}
/** Leaves and cloth: nobody sees a soft edge on something this small, so a handful of taps with a fixed small radius. */
float gxShadowLeaf(vec3 P, vec3 N, float ndl, vec2 rnd) {
  if (gxShSP.w <= 0.) return 1.;
  vec3 cn = gxShNP.w > 0. ? (gxShNM * vec4(P + N * gxShNP.w + gxSunDir * (gxShNP.w + .01), 1.)).xyz : vec3(-1.); vec2 e = abs(cn.xy - .5); float s = 0.;
  if (max(e.x, e.y) < .49 && cn.z > 0. && cn.z < 1.) { for (int i = 0; i < 5; i++) s += textureLod(gxShN, vec3(cn.xy + gxVogel(i, 5., rnd) * .026 * gxShNP.xy, cn.z), 0.); return s * .2; }
  vec3 c = (gxShSM * vec4(P + N * gxShSP.w * .5 + gxSunDir * (gxShSP.w + .02), 1.)).xyz; if (any(lessThan(c.xy, vec2(.0005))) || any(greaterThan(c.xy, vec2(.9995))) || c.z > 1.) return 1.;
  for (int i = 0; i < 4; i++) s += textureLod(gxShS, vec3(c.xy + gxVogel(i, 4., rnd) * .045 * gxShSP.xy, c.z), 0.);
  return s * .25;
}
float gxShadowDyn(vec3 P, vec3 N, float ndl, vec2 rnd) {
  float texel = gxShDP.w; if (texel <= 0.) return 1.;
  float slope = sqrt(max(0., 1. - ndl * ndl));
  vec3 c = (gxShDM * vec4(P + N * texel * (.7 + 1.6 * slope) + gxSunDir * texel, 1.)).xyz;
  if (any(lessThan(c, vec3(.002))) || any(greaterThan(c, vec3(.998)))) return 1.;
  vec2 grad = clamp(vec2(dot(N, gxShX), dot(N, gxShY)) / max(ndl, .12), -6., 6.);
  float inv = 1. / gxShDP.z, dist = max(0., (c.z - gxShDQ.x) * gxShDP.z);
  float rad = clamp(dist * GX_PEN, texel * 1.2, .5), lit = 0.;
  #ifdef GX_FOLIAGE
    const int taps = 4;
  #else
    const int taps = 6;
  #endif
  for (int i = 0; i < taps; i++) {
    vec2 o = gxVogel(i, float(taps), rnd) * rad;
    lit += textureLod(gxShD, vec3(c.xy + o * gxShDP.xy, c.z + dot(grad, o) * inv - (rad * .12 + .004) * inv), 0.);
  }
  return lit / float(taps);
}
/** 0 = in shadow, 1 = in the sun. N = geometric normal, world space. */
float gxSunShadow(vec3 P, vec3 N) {
  float ndl = dot(N, gxSunDir);
  if (ndl < 0.) { N = -N; ndl = -ndl; }
  #ifdef GX_FOLIAGE
    float s = gxShadowLeaf(P, N, ndl, gxBlue(ivec2(0)));
  #else
    float s = gxShadowStatic(P, N, ndl, gxBlue(ivec2(0)));
  #endif
  if (s > .002) s *= gxShadowDyn(P, N, ndl, gxBlue(ivec2(11, 47)));
  return s;
}

/** Directional reconstruction from mean radiance and its direction (Geomerics). */
float gxGeo(float R0, vec3 D, vec3 n) {
  float r = min(length(D), .98); if (r < .001) return R0;
  float q = .5 + .5 * dot(D / max(length(D), 1e-4), n), p = 1. + 2. * r, a = (1. - r) / (1. + r);
  return R0 * (a + (1. - a) * (p + 1.) * pow(max(q, 0.), p));
}
struct GxProbe { vec3 R0; vec3 Dr; vec3 Dg; vec3 Db; float sky; float gain; };
GxProbe gxProbeSky() {
  GxProbe g; vec3 a = GXD(0).rgb, x = GXD(1).rgb, y = GXD(2).rgb, z = GXD(3).rgb, i = 1. / max(a, vec3(1e-4)); g.R0 = a;
  g.Dr = vec3(x.r, y.r, z.r) * i.r; g.Dg = vec3(x.g, y.g, z.g) * i.g; g.Db = vec3(x.b, y.b, z.b) * i.b;
  g.sky = 1.; g.gain = 1.; return g;
}
GxProbe gxProbe(vec3 P) {
  GxProbe s = gxProbeSky();
  if (gxVolO.w < .5) return s;
  vec3 g = (P - gxVolO.xyz) * gxVolS.xyz;                 // probe index, float
  vec3 e = max(-g, g - (gxVolN.xyz - 1.));                // metres outside, in probes
  float outside = clamp(max(max(e.x, e.z) * .12, e.y * .2), 0., 1.);
  if (outside >= 1.) return s;
  g = clamp(g, vec3(0.), gxVolN.xyz - 1.);
  vec3 uv = vec3((g.x + .5) / gxVolN.x, (g.z + .5) / gxVolN.z, 0.);
  float d = 1. / (gxVolN.y * 4.);
  vec4 a = textureLod(gxVol, vec3(uv.xy, (g.y + .5) * d), 0.);
  vec3 r = textureLod(gxVol, vec3(uv.xy, (g.y + .5 + gxVolN.y) * d), 0.).xyz * 2. - 1.;
  vec3 gg = textureLod(gxVol, vec3(uv.xy, (g.y + .5 + gxVolN.y * 2.) * d), 0.).xyz * 2. - 1.;
  vec3 b = textureLod(gxVol, vec3(uv.xy, (g.y + .5 + gxVolN.y * 3.) * d), 0.).xyz * 2. - 1.;
  GxProbe o; o.R0 = mix(a.rgb * a.rgb * gxVolS.w, s.R0, outside);
  o.Dr = mix(r, s.Dr, outside); o.Dg = mix(gg, s.Dg, outside); o.Db = mix(b, s.Db, outside); o.sky = mix(a.a, 1., outside);
  // shade as a camera shows it: dark places are opened more than open ones, by place, so the shape of things in the shade stays; colour casts are half balanced out
  float l = gxLum(o.R0); o.gain = mix(clamp(gxFill.x * pow(gxFill.y / max(l, .002), gxFill.z), 1., 5.), 1., outside);
  o.R0 = mix(o.R0, vec3(l), gxFill.w * (1. - outside)) * o.gain;
  return o;
}
vec3 gxProbeEval(GxProbe g, vec3 n) { return vec3(gxGeo(g.R0.r, g.Dr, n), gxGeo(g.R0.g, g.Dg, n), gxGeo(g.R0.b, g.Db, n)); }
/** Fine ground light from above: rgb = light, a = weight. */
vec4 gxGround(vec3 P, vec3 N) {
  if (gxGndP.x < .5 || N.y < .6) return vec4(0.);
  vec2 uv = (P.xz - gxGndR.xy) * gxGndR.zw;
  if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) return vec4(0.);
  vec4 t = texture(gxGnd, uv); float h = (1. - t.a) * 31.875;
  return vec4(t.rgb * t.rgb * gxGndP.y, smoothstep(.75, .35, abs(P.y - h)) * smoothstep(.6, .85, N.y));
}

/** How far something opens up at p so Glim stays visible: a soft tunnel from the lens to him, and everything close to the lens. */
float gxOpen(vec3 p) {
  if (gxSee.w < .01) return 0.;
  vec3 d = gxSee.xyz - cameraPosition, q = p - cameraPosition; float l = max(length(d), .01); d /= l; float s = dot(q, d), r = length(q - d * s);
  float k = (1. - smoothstep(.55, 1., r / mix(.5, 1.15, clamp(s / l, 0., 1.)))) * (1. - smoothstep(l - 1.4, l - .6, s));
  return max(k, 1. - smoothstep(.5, 1.6, length(q))) * gxSee.w;
}
/** The last metre and a half before him, for leaves only and only while he is slow: gxOpen ends there, so somebody who stops in or behind a bush was gone.
 *  Round his whole body little clumps of leaves (8 cm, fixed in the world, so nothing flickers) give way, all in the middle, fewer towards the rim: the bush gets thin there. */
bool gxThin(vec3 p) {
  float w = gxStill * gxSee.w; if (w < .01) return false;
  vec3 d = gxSee.xyz - cameraPosition, q = p - cameraPosition; float l = max(length(d), .01); d /= l; float s = dot(q, d); if (s < .05 || s > l - .1) return false;
  vec3 r = vec3(-d.z, 0., d.x) / max(length(d.xz), .01), e = q * (l / s);   // where the line of sight passes him
  float k = (1. - smoothstep(.4, 1., length(vec2(dot(e, r) / .95, (dot(e, cross(r, d)) + .12) / 1.45)))) * (1. - smoothstep(l - .5, l - .1, s)) * w; if (k < .01) return false;
  p *= 12.; vec3 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); vec2 o = vec2(0., 1.);
  float n = mix(mix(mix(gxHash(i), gxHash(i + o.yxx), f.x), mix(gxHash(i + o.xyx), gxHash(i + o.yyx), f.x), f.y), mix(mix(gxHash(i + o.xxy), gxHash(i + o.yxy), f.x), mix(gxHash(i + o.xyy), gxHash(i + o.yyy), f.x), f.y), f.z);
  return k > smoothstep(.12, .88, n) * .97;
}
vec2 gxOct(vec3 d) { d /= abs(d.x) + abs(d.y) + abs(d.z); vec2 p = d.xz; if (d.y < 0.) p = (1. - abs(p.yx)) * vec2(p.x >= 0. ? 1. : -1., p.y >= 0. ? 1. : -1.); return p * .5 + .5; }
vec3 gxOctInv(vec2 u) { u = u * 2. - 1.; vec3 d = vec3(u.x, 1. - abs(u.x) - abs(u.y), u.y); if (d.y < 0.) d.xz = (1. - abs(d.zx)) * vec2(d.x >= 0. ? 1. : -1., d.z >= 0. ? 1. : -1.); return normalize(d); }
#define GX_ENV_MIPS 6.
vec3 gxEnvLayer(vec3 d, float layer, float lod) {
  float s = 512. / exp2(floor(lod)), s2 = max(s * .5, 1.); // half a texel inside the edge on both levels, no seams
  vec2 u = gxOct(d); float pad = 1. / s2; u = mix(vec2(pad * .5), vec2(1. - pad * .5), u);
  return textureLod(gxEnv, vec3(u, layer), lod).rgb;
}
/** Reflected light. P = surface, R = reflected ray, both world space. local = baked light arriving from around R: keeps
    blurry reflections from glowing in dark places the pictures were not taken in. */
vec3 gxReflect(vec3 P, vec3 R, float rough, float local) {
  float lod = clamp(rough, 0., 1.) * (GX_ENV_MIPS - 1.);
  float fix = smoothstep(.08, .55, rough); vec3 c = vec3(0.);
  if (gxEnvN <= 1) {
    c = gxEnvLayer(R, 0., lod);
    if (fix > 0.) c *= mix(1., clamp(local / max(gxLum(gxEnvLayer(R, 0., GX_ENV_MIPS - 1.)), .01), .06, 1.6), fix);
    return c;
  }
  // the two nearest places, blended where they meet
  int i0 = 0, i1 = 0; float d0 = 1e9, d1 = 1e9;
  for (int i = 1; i < gxEnvN; i++) {
    vec3 o = max(max(GXD(5 + i * 3).xyz - P, P - GXD(6 + i * 3).xyz), vec3(0.)), q = P - GXD(4 + i * 3).xyz; float d = dot(o, o) * 4. + dot(q, q) * .05;
    if (d < d0) { d1 = d0; i1 = i0; d0 = d; i0 = i; } else if (d < d1) { d1 = d; i1 = i; }
  }
  float w = clamp(.5 + .5 * (sqrt(d1) - sqrt(d0)) / 2.5, .5, 1.);
  if (gxDbg.w > .5) w = 1.;   // preset low: the nearest place only
  for (int k = 0; k < 2; k++) {
    int i = k == 0 ? i0 : i1; float wk = k == 0 ? w : 1. - w; if (wk < .02) continue;
    vec3 sr = vec3(abs(R.x) < 1e-4 ? 1e-4 : R.x, abs(R.y) < 1e-4 ? 1e-4 : R.y, abs(R.z) < 1e-4 ? 1e-4 : R.z);
    vec3 a = (GXD(5 + i * 3).xyz - P) / sr, b = (GXD(6 + i * 3).xyz - P) / sr, m = max(a, b); float t = min(min(m.x, m.y), m.z);
    vec3 dir = t > 0. ? normalize(P + R * t - GXD(4 + i * 3).xyz) : R; dir = normalize(mix(dir, R, clamp(rough * 1.5 - .4, 0., 1.)));
    vec3 e = gxEnvLayer(dir, float(i), lod);
    if (fix > 0.) e *= mix(1., clamp(local / max(gxLum(gxEnvLayer(R, float(i), GX_ENV_MIPS - 1.)), .01), .06, 2.), fix);
    c += wk * e;
  }
  return c;
}
#endif
`;

/** Replaces lights_fragment_begin: three's own loop first (for any stray lamp), then our sun and glows. */
export const DIRECT = /* glsl */`
#include <lights_fragment_begin>
vec3 gxP = ((vec4(geometryPosition, 1.) - viewMatrix[3]) * viewMatrix).xyz;
vec3 gxN = normalize((vec4(geometryNormal, 0.) * viewMatrix).xyz);
vec3 gxNg = normalize((vec4(nonPerturbedNormal, 0.) * viewMatrix).xyz);
float gxCav = 1., gxOccl = 1., gxSh = 0.;
#ifdef GX_MASK
  // the mask is painted per corner and on large walls it spreads far from the window it belongs to, so it only counts in part; contact shade does the rest
  gxCav = mix(1., gxMask.r, gxOcc.x);
#endif
float gxJoint = 1.;
#ifdef GX_CAVITY
  gxJoint = gxCavity; gxCav *= mix(1., gxCavity, gxOcc.z);
#endif
#if defined( RE_Direct )
{
  #ifdef STANDARD
    material.multiScatteringCompensation = 1. + material.specularColorBlended * (1. / max(material.dfg.x + material.dfg.y, .05) - 1.);
  #endif
  float ndlG = dot(gxNg, gxSunDir);
  #ifdef GX_FOLIAGE
    gxSh = gxSunShadow(gxP, gxNg);
    #ifdef GX_WIND
    { // outside the shadow map a crown shades itself: the side away from the sun and the inside go dark
      vec3 c = (gxShSM * vec4(gxP, 1.)).xyz; vec2 e = abs(c.xy - .5); float far = max(smoothstep(.48, .4995, max(e.x, e.y)), step(gxShSP.w, 0.));
      if (far > 0.) { vec3 o = gxP - gxObj; float s = dot(o.xz, normalize(gxSunDir.xz)) + clamp((o.y - 6.) * .32, -.3, 1.8); gxSh *= mix(1., .08 + .92 * smoothstep(-2.4, 2.6, s), far); }
    }
    #endif
    #ifdef GX_MASK
      gxSh *= mix(1., smoothstep(.0, .55, gxMask.r), .6);
    #endif
    if (gxOcc.w > 0.) { vec3 fx = cross(dFdx(gxP), dFdy(gxP)); float fl = dot(fx, fx); if (fl > 1e-14) gxSh *= mix(1., clamp(pow(abs(dot(fx * inversesqrt(fl), gxSunDir)), 1.5) * 1.7, .12, 1.15), gxOcc.w); }
  #else
    if (ndlG > -.02 && dot(gxN, gxSunDir) > 0.) gxSh = gxSunShadow(gxP, gxNg) * smoothstep(-.02, .06, ndlG);
  #endif
  #ifndef GX_FOLIAGE
    gxSh *= mix(1., smoothstep(.0, .55, gxJoint), .6);   // deep joints are also narrow for the sun
  #endif
  directLight.direction = normalize((viewMatrix * vec4(gxSunDir, 0.)).xyz);
  directLight.color = gxSunCol * gxSh; directLight.visible = true;
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  #ifdef GX_FOLIAGE
  {
    // light through the leaf: yellow-green, strongest when looking towards the sun
    float thr = saturate(-dot(gxN, gxSunDir) * .75 + .25), fwd = pow(saturate(dot(-geometryViewDir, directLight.direction)), 4.);
    reflectedLight.directDiffuse += gxSunCol * gxSh * gxTrans * RECIPROCAL_PI * (thr * .9 + fwd * .55);
  }
  #endif
  for (int i = 0; i < gxGlowN; i++) {
    vec4 gp = GXD(52 + i * 2); vec3 d = gp.xyz - gxP; float r = gp.w, l2 = dot(d, d);
    if (l2 < r * r) {
      float f = l2 / (r * r); f = saturate(1. - f * f);
      // written out without three's lookup texture: a texture read in this loop makes the D3D compiler unroll it (seconds per program)
      vec3 gl = normalize((viewMatrix * vec4(d, 0.)).xyz), gc = GXD(53 + i * 2).rgb * (f * f / (l2 + .16)) * saturate(dot(geometryNormal, gl));
      #ifdef STANDARD
        reflectedLight.directDiffuse += gc * material.diffuseContribution * RECIPROCAL_PI;
        vec3 gh = normalize(gl + geometryViewDir); float ga = pow2(max(material.roughness, .12)), gnh = saturate(dot(geometryNormal, gh)), gd = gnh * gnh * (ga * ga - 1.) + 1.;
        reflectedLight.directSpecular += gc * material.specularColorBlended * (ga * ga / (PI * gd * gd)) * .25 / max(pow2(saturate(dot(gl, gh))) * (material.roughness + .5), .05);
      #else
        reflectedLight.directDiffuse += gc * material.diffuseColor * RECIPROCAL_PI;
      #endif
    }
  }
}
#endif
`;

/** Replaces lights_fragment_maps: baked light and reflections. */
export const INDIRECT = /* glsl */`
#include <lights_fragment_maps>
{
  GxProbe gxPr = gxProbe(gxP + gxNg * .35);
  vec3 gxI = gxProbeEval(gxPr, gxN);
  vec4 gxG = gxGround(gxP, gxNg); gxI = mix(gxI, mix(gxG.rgb, vec3(gxLum(gxG.rgb)), gxFill.w) * gxPr.gain, gxG.a);
  gxOccl = gxCav;
  #ifdef GX_FOLIAGE
    gxOccl *= 1. - .35 * gxOcc.w;   // leaves stand close, each takes sky from the next
  #endif
  #if defined( RE_IndirectDiffuse )
    #ifdef GX_FOLIAGE
      reflectedLight.indirectDiffuse += gxDbg.y * gxProbeEval(gxPr, -gxN) * gxTrans * gxOccl;   // sky light that comes through the leaf from its other side
    #endif
    #ifdef STANDARD
      irradiance += PI * gxDbg.y * gxI * computeMultiBounceOcclusion(gxOccl, material.diffuseContribution);
    #else
      irradiance += PI * gxDbg.y * gxI * gxOccl;
    #endif
  #endif
  #if defined( RE_IndirectSpecular )
    vec3 gxV = normalize((vec4(geometryViewDir, 0.) * viewMatrix).xyz);
    vec3 gxR = reflect(-gxV, gxN); gxR = normalize(mix(gxR, gxN, material.roughness * material.roughness * .6));
    float gxLoc = gxLum(gxProbeEval(gxPr, gxR));
    float gxHor = saturate(1. + dot(gxR, gxNg) * 1.6); gxHor *= gxHor;
    float gxSO = computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), gxOccl, material.roughness) * gxHor;
    #ifdef GX_FOLIAGE
      radiance += gxProbeEval(gxPr, gxR) * gxSO * gxDbg.y;
    #else
      // on rough brick, stone and asphalt a reflection is only a blur: the baked light has that already, without the search for the nearest picture
      float gxRk = gxDbg.w > .5 ? smoothstep(.34, .44, material.roughness) : smoothstep(.55, .72, material.roughness); vec3 gxRf = vec3(0.);
      if (gxRk < 1.) gxRf = gxReflect(gxP, gxR, material.roughness, gxLoc);
      if (gxRk > 0.) gxRf = mix(gxRf, gxProbeEval(gxPr, gxR), gxRk);
      radiance += gxRf * gxSO * gxDbg.y;
    #endif
    #ifdef USE_CLEARCOAT
      vec3 gxNc = normalize((vec4(geometryClearcoatNormal, 0.) * viewMatrix).xyz);
      clearcoatRadiance += gxReflect(gxP, reflect(-gxV, gxNc), material.clearcoatRoughness, gxLoc) * gxSO;
    #endif
  #endif
}
`;

/** After everything: alpha of solid pixels = share of light that contact shadows must not darken. */
export const FINISH = /* glsl */`
#ifdef OPAQUE
{
  float gxA = gxLum(reflectedLight.indirectDiffuse) + .7 * gxLum(reflectedLight.indirectSpecular), gxT = gxLum(max(outgoingLight, vec3(0.)));
  gl_FragColor.a = clamp(1. - gxA / max(gxT, 1e-4), 0., .94);   // 1 is only for leaves, the averaging knows them by it
  #ifdef GX_FOLIAGE
    gl_FragColor.a = mix(gl_FragColor.a, 1., .65);   // loose leaves are not a solid corner
  #endif
}
#endif
if (gxDbg.x > .5) {
  if (gxDbg.x < 1.5) gl_FragColor.rgb = irradiance * RECIPROCAL_PI;
  else if (gxDbg.x < 2.5) gl_FragColor.rgb = vec3(gxSh * .8);
  else if (gxDbg.x < 3.5) gl_FragColor.rgb = reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular;
  else if (gxDbg.x < 4.5) gl_FragColor.rgb = diffuseColor.rgb;
  #ifdef GX_MASK
  else if (gxDbg.x > 5.5) gl_FragColor.rgb = vec3(gxMask.rg, 0.) * .5;
  #endif
  else gl_FragColor.rgb = gxN * .5 + .5;
}
gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(24.));
`;
