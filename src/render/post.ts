// HDR picture to screen: contact occlusion, haze, bloom, motion blur, film curve, grade. Owner: render.
import * as THREE from 'three';
import { pass, draw, compilePasses } from './fsq';
import { LIGHT, SKY, U } from './uniforms';

const H = THREE.HalfFloatType;
const DEPTH = /* glsl */`
/** Glim himself: an upright shape that ends just above his soles, so that floor and walls next to him keep their own movement. */
bool isMe(vec3 p, vec4 me) { vec3 e = p - me.xyz; return dot(e.xz, e.xz) < me.w * me.w && e.y > -.80 && e.y < 1.15; }
uniform highp sampler2D tDepth; uniform vec4 cam; // near, far, tan half fov x, y
float linZ(float d) { return cam.x * cam.y / (cam.y - d * (cam.y - cam.x)); }
vec3 vpos(vec2 uv, float d) { float z = linZ(d); return vec3((uv * 2. - 1.) * cam.zw * z, -z); }
`;
export interface Preset { samples: number; ao: boolean; aoSteps: number; bloom: boolean; blurTaps: number; fxaa: boolean; shadowTaps: number; /** share of the full size the scene is drawn in */ scale: number }
export const PRESETS: Record<string, Preset> = {
  low: { samples: 2, ao: false, aoSteps: 0, bloom: true, blurTaps: 0, fxaa: true, shadowTaps: 4, scale: .7 },
  high: { samples: 4, ao: true, aoSteps: 5, bloom: true, blurTaps: 11, fxaa: true, shadowTaps: 8, scale: 1 },
  ultra: { samples: 4, ao: true, aoSteps: 8, bloom: true, blurTaps: 17, fxaa: true, shadowTaps: 20, scale: 1 },
};

export class Post {
  main!: THREE.WebGLRenderTarget; private a!: THREE.WebGLRenderTarget; private ao!: THREE.WebGLRenderTarget; private ao2!: THREE.WebGLRenderTarget; private ldr!: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[] = []; private up: THREE.WebGLRenderTarget[] = [];
  private mAO; private mBlur; private mRes; private mDown; private mUp; private mOut; private mFx; private mEye; private mAcc; private hist: THREE.WebGLRenderTarget[] = []; private histAt = 0; private frames = 0; private eye: THREE.WebGLRenderTarget[] = []; private eyeAt = 0; private eyeNew = true;
  w = 0; h = 0; p: Preset; private dyn = 1;
  /** Size of the scene picture against the full picture: what the engine asks for, times the preset. */
  get scale() { return this.dyn * this.p.scale; } set scale(s: number) { this.dyn = s; }
  /** Average the last frames (off only for comparisons, ?acc=0). */
  acc = true;
  /** Offsets in picture units (red, green), set by fx while something is hot. */
  distort: THREE.Texture | null = null;
  private uv = { value: new THREE.Vector2(1, 1) }; private cam = { value: new THREE.Vector4() }; private px = { value: new THREE.Vector2() };
  private prevVP = new THREE.Matrix4(); private vp = new THREE.Matrix4(); private hasPrev = false; private lastFocus = new THREE.Vector3(); private lastCam = new THREE.Vector3(1e6, 0, 0);
  grade = { exposure: LIGHT.exposure, contrast: 1.5, saturation: 0.98, bloom: 0.045, ao: 1, haze: 1, grain: 0.012, vignette: 0.16, /** the darkest a camera shows, 0..1 on the screen: the reference photo has its darkest thousandth at 13 of 255 */ lift: .047 };

  constructor(private r: THREE.WebGLRenderer, quality: string) {
    this.p = PRESETS[quality] ?? PRESETS.high;
    const t = () => ({ value: null as THREE.Texture | null });
    this.mAO = pass(/* glsl */`varying vec2 vUv; ${DEPTH} uniform sampler2D tBlue; uniform vec2 px; uniform vec2 uvs; uniform float radius; uniform vec2 tick;
      float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
      void main() {
        vec2 uv = vUv; float d = textureLod(tDepth, uv * uvs, 0.).r; if (d >= .99999) { gl_FragColor = vec4(1., 6e4, 0., 1.); return; }
        vec3 P = vpos(uv, d);
        vec3 r = vpos(uv + vec2(px.x, 0.), textureLod(tDepth, (uv + vec2(px.x, 0.)) * uvs, 0.).r) - P, l = P - vpos(uv - vec2(px.x, 0.), textureLod(tDepth, (uv - vec2(px.x, 0.)) * uvs, 0.).r);
        vec3 u = vpos(uv + vec2(0., px.y), textureLod(tDepth, (uv + vec2(0., px.y)) * uvs, 0.).r) - P, b = P - vpos(uv - vec2(0., px.y), textureLod(tDepth, (uv - vec2(0., px.y)) * uvs, 0.).r);
        vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(u.z) < abs(b.z) ? u : b, N = normalize(cross(dx, dy)), V = normalize(-P);
        float far = smoothstep(140., 60., -P.z); if (far <= 0.) { gl_FragColor = vec4(1., -P.z, 0., 1.); return; }
        float rad = radius * mix(1., 2.2, smoothstep(6., 40., -P.z)), rs = min(rad / (-P.z * cam.w * 2.), .16); // share of the screen height
        ivec2 bp = ivec2(gl_FragCoord.xy); float n = fract(texelFetch(tBlue, bp & 63, 0).r + tick.x), n2 = fract(texelFetch(tBlue, (bp + ivec2(29, 37)) & 63, 0).r + tick.y), vis = 0.;
        vec2 asp = vec2(cam.w / cam.z, 1.);
        const int D = 4;
        for (int i = 0; i < D; i++) {
          float a = (float(i) + n) * 3.14159265 / float(D); vec2 dir = vec2(cos(a), sin(a));
          vec3 dv = vec3(dir, 0.), ax = normalize(cross(dv, V)), od = normalize(dv - V * dot(dv, V)), pn = N - ax * dot(N, ax);
          float pl = length(pn), gam = sign(dot(od, pn)) * acos(clamp(dot(pn, V) / max(pl, 1e-4), -1., 1.));
          float h[2];
          for (int s = 0; s < 2; s++) {
            float sg = s == 0 ? -1. : 1., c = cos(gam + sg * 1.5707963);
            for (int k = 0; k < STEPS; k++) {
              float q = (float(k) + n2) / float(STEPS); q = q * q * .97 + .03;
              vec2 o = uv + sg * dir * asp * rs * q; vec3 S = vpos(o, textureLod(tDepth, o * uvs, 0.).r) - P;
              float len = length(S), sc = dot(S / max(len, 1e-4), V);
              float fall = clamp(1. - (len - rad * .35) / (rad * .65), 0., 1.);
              c = max(c, mix(cos(gam + sg * 1.5707963), sc, fall));
            }
            h[s] = sg * acos(clamp(c, -1., 1.));
          }
          h[0] = gam + max(h[0] - gam, -1.5707963); h[1] = gam + min(h[1] - gam, 1.5707963);
          vis += pl * .25 * ((-cos(2. * h[0] - gam) + cos(gam) + 2. * h[0] * sin(gam)) + (-cos(2. * h[1] - gam) + cos(gam) + 2. * h[1] * sin(gam)));
        }
        vis = clamp(vis / float(D), 0., 1.);
        gl_FragColor = vec4(mix(1., vis, far), -P.z, 0., 1.);
      }`, { tDepth: t(), tBlue: U.gxBlueT, tick: U.gxTick, cam: this.cam, px: { value: new THREE.Vector2() }, uvs: this.uv, radius: { value: 1.1 } }, { defines: { STEPS: Math.max(1, this.p.aoSteps) } });
    this.mBlur = pass(/* glsl */`varying vec2 vUv; uniform sampler2D t; uniform vec2 dir;
      void main() { vec2 c = textureLod(t, vUv, 0.).rg; float s = c.r, w = 1.;
        for (int i = -4; i <= 4; i++) { if (i == 0) continue; vec2 q = textureLod(t, vUv + dir * float(i), 0.).rg; float k = exp(-float(i * i) * .09) * max(0., 1. - abs(q.g - c.g) / (.04 * c.g + .05)); s += q.r * k; w += k; }
        gl_FragColor = vec4(s / w, c.g, 0., 1.); }`, { t: t(), dir: { value: new THREE.Vector2() } });
    this.mRes = pass(/* glsl */`varying vec2 vUv; ${DEPTH} uniform sampler2D tHdr; uniform sampler2D tAO; uniform sampler2D tDist; uniform float distOn; uniform vec2 uvs; uniform vec2 px; uniform float aoAmt; uniform float aoPow; uniform vec4 aoSun;
      uniform mat4 invVP; uniform vec3 camP; uniform vec4 haze; uniform vec3 hazeCol; uniform vec3 hazeSun; uniform vec3 sunDir;
      void main() {
        vec2 uv = vUv * uvs; if (distOn > .5) uv = clamp(vUv + textureLod(tDist, vUv, 0.).rg, vec2(.001), vec2(.999)) * uvs;   // hot air bends the picture
        vec4 c = textureLod(tHdr, uv, 0.); c.rgb = max(c.rgb, vec3(0.)); float d = textureLod(tDepth, uv, 0.).r, z = linZ(d);
        { // single bright or black dots (hairline gaps between meshes) take the level of their neighbours; thin lines always have a neighbour of their own kind and stay
          vec2 e = 1. / vec2(textureSize(tHdr, 0)); vec3 sum = vec3(0.); float lo = 1e9, hi = 0., l = dot(c.rgb, vec3(.2126, .7152, .0722));
          for (int i = 0; i < 9; i++) { if (i == 4) continue; vec3 q = textureLod(tHdr, uv + vec2(i % 3 - 1, i / 3 - 1) * e, 0.).rgb; float k = dot(q, vec3(.2126, .7152, .0722)); lo = min(lo, k); hi = max(hi, k); sum += q; }
          if (l > hi * 1.6 + .02 || l < lo * .5) c.rgb = min(sum * .125, vec3(hi));
        }
        #ifdef AO
          // nearest-depth upsample
          vec2 hp = vUv / px - .5, b = floor(hp), f = hp - b; float s = 0., w = 0.;
          for (int i = 0; i < 4; i++) { vec2 o = vec2(i & 1, i >> 1); vec2 q = textureLod(tAO, (b + o + .5) * px, 0.).rg; float k = abs(dot(1. - o - f, vec2(1.))); k = mix(1. - f.x, f.x, o.x) * mix(1. - f.y, f.y, o.y); k *= 1. / (.02 + abs(q.g - z) / z * 12.); s += q.r * k; w += k; }
          float v = mix(1., w > 0. ? s / w : 1., smoothstep(.0003, .004, dot(c.rgb, vec3(.2126, .7152, .0722)))), a0 = mix(1., pow(v, aoPow), aoAmt), ao = max(a0, aoSun.z);   // never black
          // (what is nearly black already gets no darker) it takes the sky's light away. Two exceptions: deep gaps finer than a dot of the sun map also lose sun (aoSun.x), and leaves, whose alpha is coverage, take a share of the shade as a whole (aoSun.y); .z and .w are the darkest it gets on solids and on leaves
          float leaf = smoothstep(.955, .985, c.a), sun = mix(1., smoothstep(0., .5, v), aoSun.x);
          c.rgb *= mix(mix(ao, 1., clamp(c.a, 0., 1.)) * mix(1., sun, clamp(c.a, 0., 1.)), mix(1., max(a0, aoSun.w), aoSun.y), leaf);
        #endif
        if (d < .999995) {
          vec4 wp = invVP * vec4(vUv * 2. - 1., d * 2. - 1., 1.); vec3 P = wp.xyz / wp.w, D = P - camP; float L = length(D); D /= max(L, 1e-3);
          // exponential fog that thins with height
          float hh = haze.y, k = D.y / hh, e = abs(k * L) < 1e-3 ? L : (1. - exp(-k * L)) / k; e *= exp(-max(camP.y, -17.) / hh); e *= smoothstep(-60., 260., L);   // between houses the air near by is in the shade too; from 260 m on exactly the shared formula (skyline uses it)
          float T = exp(-e / haze.x * haze.z), m = max(dot(D, sunDir), 0.);
          vec3 col = hazeCol * (.92 + .5 * pow(m, 3.)) + hazeSun * (.10 * pow(m, 6.) + .22 * pow(m, 40.));
          c.rgb = c.rgb * vec3(pow(T, .75), T, pow(T, 1.18)) + col * (1. - vec3(pow(T, .75), T, pow(T, 1.18)));
        }
        gl_FragColor = vec4(min(c.rgb, vec3(60.)), c.a);
      }`, { tDepth: t(), tHdr: t(), tAO: t(), tDist: t(), distOn: { value: 0 }, cam: this.cam, uvs: this.uv, px: { value: new THREE.Vector2() }, aoAmt: { value: 1 }, aoPow: { value: 1.5 }, aoSun: { value: new THREE.Vector4(.5, .65, .2, .35) }, invVP: { value: new THREE.Matrix4() }, camP: { value: new THREE.Vector3() },
      haze: { value: new THREE.Vector4(LIGHT.haze.distance, LIGHT.haze.height, 1, 0) }, hazeCol: { value: new THREE.Vector3(...(SKY.horizon as [number, number, number])) }, hazeSun: { value: new THREE.Vector3(...(LIGHT.haze.sunColor as [number, number, number])) }, sunDir: U.gxSunDir }, { defines: this.p.ao ? { AO: 1 } : {} });
    // several frames averaged into one: the noise of soft shadows, contact shade and see-through leaves becomes smooth without more samples
    this.mAcc = pass(/* glsl */`varying vec2 vUv; ${DEPTH} uniform sampler2D tHdr; uniform sampler2D tOld; uniform vec2 uvs; uniform vec2 full; uniform mat4 invVP; uniform mat4 reproj; uniform mat4 reprojMe; uniform vec4 me; uniform vec3 k; // k: has a past, share of the new frame, share on Glim
      float lum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
      vec3 enc(vec3 c) { c /= 1. + 6. * lum(c); return vec3(dot(c, vec3(.25, .5, .25)), .5 * (c.r - c.b), dot(c, vec3(-.25, .5, -.25))); }
      vec3 dec(vec3 y) { float t = y.x - y.z; vec3 c = max(vec3(t + y.y, y.x + y.z, t - y.y), vec3(0.)); return c / max(1. - 6. * lum(c), .002); }
      vec3 past(vec2 uv) { // Catmull-Rom in five reads: a picture that is moved many times stays sharp
        vec2 p = uv * full, c = floor(p - .5) + .5, f = p - c, f2 = f * f, f3 = f2 * f, w0 = -.5 * f3 + f2 - .5 * f, w1 = 1.5 * f3 - 2.5 * f2 + 1., w3 = .5 * f3 - .5 * f2, w2 = 1. - w0 - w1 - w3, w12 = w1 + w2;
        vec2 a = (c - 1.) / full, b = (c + w2 / w12) / full, d = (c + 2.) / full; float s0 = w12.x * w0.y, s1 = w0.x * w12.y, s2 = w12.x * w12.y, s3 = w3.x * w12.y, s4 = w12.x * w3.y;
        return max((textureLod(tOld, vec2(b.x, a.y), 0.).rgb * s0 + textureLod(tOld, vec2(a.x, b.y), 0.).rgb * s1 + textureLod(tOld, b, 0.).rgb * s2 + textureLod(tOld, vec2(d.x, b.y), 0.).rgb * s3 + textureLod(tOld, vec2(b.x, d.y), 0.).rgb * s4) / (s0 + s1 + s2 + s3 + s4), vec3(0.));
      }
      void main() {
        ivec2 ip = ivec2(gl_FragCoord.xy); vec3 now = texelFetch(tHdr, ip, 0).rgb; gl_FragColor = vec4(now, 1.); if (k.x < .5) return;
        // the nearest thing around this pixel decides where it came from, so edges move with what is in front
        vec2 e = 1. / full, at = vUv; float d = textureLod(tDepth, vUv * uvs, 0.).r;
        for (int i = 0; i < 4; i++) { vec2 o = vUv + (vec2(i & 1, i >> 1) * 2. - 1.) * e; float q = textureLod(tDepth, o * uvs, 0.).r; if (q < d) { d = q; at = o; } }
        vec4 ndc = vec4(at * 2. - 1., d * 2. - 1., 1.), wp = invVP * ndc; bool mine = isMe(wp.xyz / wp.w, me); vec4 q = (mine ? reprojMe : reproj) * ndc;
        vec2 v = at - (q.xy / q.w * .5 + .5), h = vUv - v; if (q.w <= 0. || any(lessThan(h, vec2(0.))) || any(greaterThan(h, vec2(1.)))) return;
        float leaf = 0.; vec3 c0 = enc(now), m = vec3(0.), s = vec3(0.); ivec2 hi = ivec2(full) - 1;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec4 t = texelFetch(tHdr, clamp(ip + ivec2(x, y), ivec2(0), hi), 0); vec3 c = enc(t.rgb); m += c; s += c * c; leaf = max(leaf, smoothstep(.955, .985, t.a)); }
        m /= 9.; s = sqrt(max(s / 9. - m * m, vec3(0.)));
        float px = length(v * full); vec3 old = enc(past(h)), g = (old - m) / (s * mix(1.6, 1., smoothstep(0., 8., px)) + 2e-4); if (!(old.x >= 0.)) return;
        float far = max(abs(g.x), max(abs(g.y), abs(g.z))); if (far > 1.) old = m + (old - m) / far;   // what does not fit in here any more is let go
        float a = mix(k.y, max(k.y, .17), smoothstep(1., 20., px)); if (mine) a = max(a, k.z);
        // near leaves sway in the wind and the past does not know it: there the new frame counts nearly half (alpha 1 = leaf)
        a = max(a, .45 * leaf * smoothstep(.04, .12, s.x / max(m.x, 1e-3)) * (1. - smoothstep(7., 13., linZ(d))));
        gl_FragColor = vec4(min(dec(mix(old, c0, a)), vec3(60.)), 1.);
      }`, { tDepth: t(), tHdr: t(), tOld: t(), cam: this.cam, uvs: this.uv, full: this.px, invVP: { value: new THREE.Matrix4() }, reproj: { value: new THREE.Matrix4() }, reprojMe: { value: new THREE.Matrix4() }, me: { value: new THREE.Vector4() }, k: { value: new THREE.Vector3(0, .1, .28) } });
    this.mDown = pass(/* glsl */`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first;
      vec3 s(vec2 o) { vec3 c = textureLod(t, vUv + o * px, 0.).rgb; return c; }
      float k(vec3 c) { return first > .5 ? 1. / (1. + max(c.r, max(c.g, c.b))) : 1.; }
      void main() { vec3 a = s(vec2(-2., -2.)), b = s(vec2(0., -2.)), c = s(vec2(2., -2.)), d = s(vec2(-2., 0.)), e = s(vec2(0.)), f = s(vec2(2., 0.)), g = s(vec2(-2., 2.)), h = s(vec2(0., 2.)), i = s(vec2(2., 2.)), j = s(vec2(-1., -1.)), l = s(vec2(1., -1.)), m = s(vec2(-1., 1.)), n = s(vec2(1., 1.));
        vec3 q0 = (j + l + m + n) * .25, q1 = (a + b + d + e) * .25, q2 = (b + c + e + f) * .25, q3 = (d + e + g + h) * .25, q4 = (e + f + h + i) * .25;
        float w0 = .5 * k(q0), w1 = .125 * k(q1), w2 = .125 * k(q2), w3 = .125 * k(q3), w4 = .125 * k(q4);
        gl_FragColor = vec4((q0 * w0 + q1 * w1 + q2 * w2 + q3 * w3 + q4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.); }`, { t: t(), px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.mUp = pass(/* glsl */`varying vec2 vUv; uniform sampler2D t; uniform sampler2D tb; uniform vec2 px; uniform float mixA;
      void main() { vec3 s = vec3(0.); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += textureLod(t, vUv + vec2(x, y) * px, 0.).rgb * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.) / 16.;
        gl_FragColor = vec4(mix(textureLod(tb, vUv, 0.).rgb, s, mixA), 1.); }`, { t: t(), tb: t(), px: { value: new THREE.Vector2() }, mixA: { value: 0.6 } });
    this.mOut = pass(/* glsl */`varying vec2 vUv; ${DEPTH} uniform sampler2D tHdr; uniform sampler2D tBloom; uniform sampler2D tEye; uniform sampler2D tWide; uniform vec3 eyeK; uniform vec3 locK; uniform vec2 uvs; uniform vec2 full; uniform float time;
      uniform vec4 g0; uniform vec4 g1; uniform vec4 fx; // g0 exposure contrast saturation bloom; g1 grain vignette blur flash; fx speed vig
      uniform mat4 reproj; uniform mat4 reprojMe; uniform vec4 me; uniform mat4 invVP; uniform sampler2D tBlue; uniform vec2 tick; uniform float lift;
      const mat3 IN = mat3(.856627153315983, .137318972929847, .11189821299995, .0951212405381588, .761241990602591, .0767994186031903, .0482516061458583, .101439036467562, .811302368396859);
      const mat3 OUT = mat3(1.1271005818144368, -.1413297634984383, -.14132976349843826, -.11060664309660323, 1.157823702216272, -.11060664309660294, -.016493938717834573, -.016493938717834257, 1.2519364065950405);
      const mat3 TO2020 = mat3(.6274, .0691, .0164, .3293, .9195, .0880, .0433, .0113, .8956), TO709 = mat3(1.6605, -.1246, -.0182, -.5876, 1.1329, -.1006, -.0728, -.0083, 1.1187);
      vec3 curve(vec3 x) { vec3 x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232; }
      const float WHITE = 1.0617; // a value of 4.5 (after exposure) is paper white, as in a phone picture; the plain curve stays milky
      vec3 film(vec3 c, float con) {
        c = IN * (TO2020 * max(c, vec3(0.))); c = clamp((log2(max(c, vec3(1e-10))) + 12.47393) / 16.5, 0., 1.); c = min(curve(c) * WHITE, vec3(1.));
        // look: contrast around middle grey, then colour strength
        c = pow(max(c, vec3(0.)), vec3(con)); float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, g0.z * mix(.74, 1., smoothstep(.05, .50, l)));   // darks carry less colour, as on film
        c = OUT * c; c = pow(max(c, vec3(0.)), vec3(2.2)); c = clamp(TO709 * c, 0., 1.); l = dot(c, vec3(.2126, .7152, .0722)); c *= (l + .020) / (l + .031);   // the foot of the curve: door openings and window slits go dark, middle tones stay
        c.g = mix(c.g, max(c.g, min(c.r, c.b)), .75); return c; // red brick light plus blue sky would tint white paint pink; a camera's white balance takes that out
      }
      void main() {
        vec2 uv = vUv; vec3 c = textureLod(tHdr, uv, 0.).rgb;
        #if TAPS > 0
        if (g1.z > .001) {
          float d = textureLod(tDepth, uv * uvs, 0.).r; vec4 ndc = vec4(uv * 2. - 1., d * 2. - 1., 1.);
          vec4 wp = invVP * ndc; vec3 P = wp.xyz / wp.w; bool mine = isMe(P, me);
          vec4 q = (mine ? reprojMe : reproj) * ndc; vec2 v = (uv - (q.xy / q.w * .5 + .5)) * g1.z; v.y *= .6;   // a super leap should show the climb
          float len = length(v * full); v *= min(1., full.y * .023 / max(len, 1e-3));   // at most 25 px at 1080p, a sample every 2 px
          if (len > .6) {
            float n = fract(texelFetch(tBlue, ivec2(gl_FragCoord.xy) & 63, 0).r + tick.x) * .4 - .2; vec3 s = vec3(0.); float w = 0.;   // little noise: the samples lie close enough, more would fray upright edges
            for (int i = 0; i < TAPS; i++) { vec2 o = uv + v * ((float(i) + .5 + n) / float(TAPS) - .5); if (o.x < 0. || o.y < 0. || o.x > 1. || o.y > 1.) continue;
              float ds = textureLod(tDepth, o * uvs, 0.).r; vec4 ws = invVP * vec4(o * 2. - 1., ds * 2. - 1., 1.); bool m2 = isMe(ws.xyz / ws.w, me); if (m2 != mine) continue;
              s += textureLod(tHdr, o, 0.).rgb; w += 1.; }
            if (w > 0.) c = s / w;
            // a picture that moves is read between its pixels again and again and gets soft: give fine detail back while the blur is short
            vec2 e = 1. / full; vec3 c0 = textureLod(tHdr, uv, 0.).rgb, n0 = textureLod(tHdr, uv + vec2(e.x, 0.), 0.).rgb, n1 = textureLod(tHdr, uv - vec2(e.x, 0.), 0.).rgb, n2 = textureLod(tHdr, uv + vec2(0., e.y), 0.).rgb, n3 = textureLod(tHdr, uv - vec2(0., e.y), 0.).rgb;
            vec3 hi = c0 - (n0 + n1 + n2 + n3) * .25; hi *= .45 * smoothstep(.05, .18, abs(dot(hi, vec3(.33))) / max(dot(c0, vec3(.33)), 1e-3)) * (1. - smoothstep(3., 12., len));   /* only real edges, not the last bit of noise */ c = max(c + clamp(hi, -.35 * c, .5 * c), vec3(0.));
          }
        }
        #endif
        c = mix(c, textureLod(tBloom, uv, 0.).rgb, g0.w);
        vec2 q = (uv - .5) * vec2(min(full.x / full.y, 1.9), 1.); float r2 = dot(q, q);
        c *= 1. - (g1.y + fx.y * .55) * smoothstep(.15, 1.15, r2);
        float el = texelFetch(tEye, ivec2(0), 0).r; c += exp2(el) * vec3(.010, .0105, .0115);   // a real lens spreads a little light over everything
        // like a phone camera: shaded parts are opened a little, sunny parts held back, small contrasts stay untouched
        float lw = log2(max(dot(textureLod(tWide, uv, 0.).rgb, vec3(.2126, .7152, .0722)), 1e-3)), lp = log2(max(dot(c, vec3(.2126, .7152, .0722)), 1e-3)); lw = clamp(lw, lp - 1.2, lp + 1.2);
        float sunny = smoothstep(-3.8, -2.3, el); c *= exp2(clamp((el - lw) * locK.x, -locK.y, locK.z) * (1. - .85 * sunny));   // in full sun shadows stay dark, or the picture turns milky
        c *= g0.x * clamp(exp2((eyeK.x - el) * .51), eyeK.y, eyeK.z); c *= 1. + g1.w * vec3(.85, .55, .20); c += g1.w * .12 * vec3(1.6, 1.25, .8);   // a lamp catches fire: the picture gets warmer and brighter, but no veil that eats its contrast
        c = film(c, g0.y + .25 * sunny);
        c = mix(12.92 * c, 1.055 * pow(max(c, vec3(1e-6)), vec3(1. / 2.4)) - .055, step(.0031308, c));
        { float l = dot(c, vec3(.2126, .7152, .0722)); c += (sqrt(l * l + lift * lift) - l) * vec3(1.25, .96, .68); }   // a photo has no black hole: a soft floor, gone above 60 of 255, warm like the reference (17 11 7)
        float n = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.7, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot(gl_FragCoord.yx + fract(time * 1.3) * 41.3, vec2(39.346, 11.135))) * 24634.6345) - 1.;
        c += n * g1.x * (.35 + .65 * (1. - abs(2. * dot(c, vec3(.33)) - 1.))) + n * .0018;
        gl_FragColor = vec4(c, dot(c, vec3(.299, .587, .114)));
      }`, { tDepth: t(), tHdr: t(), tBloom: t(), tEye: t(), tWide: t(), locK: { value: new THREE.Vector3(.28, .32, .60) }, eyeK: { value: new THREE.Vector3(-2.18, .60, 2.8) }, uvs: this.uv, cam: this.cam, full: this.px, tBlue: U.gxBlueT, tick: U.gxTick, lift: { value: 0 }, time: { value: 0 }, g0: { value: new THREE.Vector4(1, 1, 1, 0) }, g1: { value: new THREE.Vector4() }, fx: { value: new THREE.Vector4() }, reproj: { value: new THREE.Matrix4() }, reprojMe: { value: new THREE.Matrix4() }, me: { value: new THREE.Vector4() }, invVP: { value: new THREE.Matrix4() } }, { defines: { TAPS: this.p.blurTaps } });
    // the eye: average brightness of the picture (middle counts more), followed slowly like a phone camera
    this.mEye = pass(/* glsl */`uniform sampler2D t; uniform sampler2D old; uniform vec2 k; // k: how far to move towards the new value, 1 = at once
      void main() { float s = 0., w = 0.;
        for (int y = 0; y < 7; y++) for (int x = 0; x < 11; x++) { vec2 u = (vec2(x, y) + .5) / vec2(11., 7.), q = u - vec2(.5, .45); float g = exp(-dot(q, q) * 3.5); s += g * log2(clamp(dot(textureLod(t, u, 0.).rgb, vec3(.2126, .7152, .0722)), .004, 4.)); w += g; }
        float l = s / w, o = texelFetch(old, ivec2(0), 0).r; if (!(l > -12. && l < 6.)) l = -2.1; if (!(o > -12. && o < 6.)) o = l; gl_FragColor = vec4(mix(o, l, k.x), 0., 0., 1.); }`, { t: t(), old: t(), k: { value: new THREE.Vector2(1, 0) } });
    for (let i = 0; i < 2; i++) this.eye.push(new THREE.WebGLRenderTarget(1, 1, { type: H, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }));
    // light edge smoothing for what MSAA cannot catch (highlights, cut-outs)
    this.mFx = pass(/* glsl */`varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      void main() { vec4 m = textureLod(t, vUv, 0.); float a = textureLod(t, vUv + vec2(-.5, -.5) * px, 0.).a, b = textureLod(t, vUv + vec2(.5, -.5) * px, 0.).a, c = textureLod(t, vUv + vec2(-.5, .5) * px, 0.).a, d = textureLod(t, vUv + vec2(.5, .5) * px, 0.).a;
        float lo = min(m.a, min(min(a, b), min(c, d))), hi = max(m.a, max(max(a, b), max(c, d))); if (hi - lo < max(.045, hi * .11)) { gl_FragColor = vec4(m.rgb, 1.); return; }
        vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d)); float rm = 1. / (min(abs(dir.x), abs(dir.y)) + max((a + b + c + d) * .03125, .0078)); dir = clamp(dir * rm, -8., 8.) * px;
        vec3 A = .5 * (textureLod(t, vUv + dir * (1. / 3. - .5), 0.).rgb + textureLod(t, vUv + dir * (2. / 3. - .5), 0.).rgb); vec4 e = textureLod(t, vUv - dir * .5, 0.), f = textureLod(t, vUv + dir * .5, 0.); vec3 B = A * .5 + .25 * (e.rgb + f.rgb); float lb = dot(B, vec3(.299, .587, .114));
        gl_FragColor = vec4(lb < lo || lb > hi ? A : B, 1.); }`, { t: t(), px: { value: new THREE.Vector2() } });
  }

  resize(w: number, h: number) {
    w = Math.max(2, w | 0); h = Math.max(2, h | 0); if (w === this.w && h === this.h) return;
    for (const t of [this.main, this.a, this.ao, this.ao2, this.ldr, ...this.hist, ...this.down, ...this.up]) t?.dispose();
    this.w = w; this.h = h;
    const mk = (w: number, h: number, o: Partial<THREE.RenderTargetOptions> = {}) => new THREE.WebGLRenderTarget(w, h, { type: H, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...o });
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.main = mk(w, h, { samples: this.p.samples, depthBuffer: true, depthTexture: depth });
    this.a = mk(w, h); this.hist = [mk(w, h), mk(w, h)]; this.ldr = mk(w, h, { type: THREE.UnsignedByteType });
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    if (this.p.ao) { this.ao = mk(hw, hh, { format: THREE.RGFormat }); this.ao2 = mk(hw, hh, { format: THREE.RGFormat }); }
    this.down = []; this.up = [];
    let a = hw, b = hh; for (let i = 0; i < 6 && a > 8 && b > 8; i++) { this.down.push(mk(a, b)); this.up.push(mk(a, b)); a = Math.ceil(a / 2); b = Math.ceil(b / 2); }
    this.hasPrev = false;
  }

  /** While loading: build every program side by side, then draw each pass once, so that nothing is built while somebody plays. */
  async warm(camera: THREE.PerspectiveCamera) {
    const names: [string, THREE.Material][] = [['contact shade', this.mAO], ['contact shade blur', this.mBlur], ['haze', this.mRes], ['frame average', this.mAcc], ['glow down', this.mDown], ['glow up', this.mUp], ['film', this.mOut], ['edges', this.mFx], ['eye', this.mEye]];
    for (const [n, m] of names) m.name = 'render ' + n;
    await compilePasses(this.r); const r = this.r, old = r.getRenderTarget();
    this.begin(camera); r.setRenderTarget(this.main); r.clear(true, true, true); this.finish(camera, 0, 0, new THREE.Vector3(), { speed: 0, vignette: 0, flash: 0, blur: 0, exposure: 1 }, () => {}); this.cut(); r.setRenderTarget(old);
  }

  /** Switch quality while running. */
  setQuality(q: string) {
    const p = PRESETS[q] ?? PRESETS.high; if (p === this.p) return; this.p = p;
    this.mAO.defines!.STEPS = Math.max(1, p.aoSteps); this.mOut.defines!.TAPS = p.blurTaps; if (p.ao) this.mRes.defines!.AO = 1; else delete this.mRes.defines!.AO;
    for (const m of [this.mAO, this.mOut, this.mRes]) m.needsUpdate = true;
    const { w, h } = this; this.w = 0; this.resize(w, h);
  }

  /** Draw the lit scene into the HDR target with fn, at the current internal resolution. */
  begin(camera: THREE.PerspectiveCamera) {
    const n = this.acc ? ++this.frames % 4096 : 0; U.gxTick.value.set(n * .7548776662 % 1, n * .569840291 % 1);
    const sw = Math.max(2, Math.round(this.w * this.scale)), sh = Math.max(2, Math.round(this.h * this.scale));
    this.main.viewport.set(0, 0, sw, sh); this.main.scissor.set(0, 0, sw, sh); this.main.scissorTest = this.scale < 1;
    this.uv.value.set(sw / this.w, sh / this.h); this.px.value.set(this.w, this.h);
    const t = 1 / camera.projectionMatrix.elements[5], a = 1 / camera.projectionMatrix.elements[0]; this.cam.value.set(camera.near, camera.far, a, t);
  }

  finish(camera: THREE.PerspectiveCamera, dt: number, time: number, focus: THREE.Vector3, fx: { speed: number; vignette: number; flash: number; blur: number; exposure: number }, timer: (n: string) => void) {
    const r = this.r, g = this.grade, dtex = this.main.depthTexture!, ce = camera.matrixWorld.elements;
    if (this.lastCam.distanceToSquared(EYE.set(ce[12], ce[13], ce[14])) > 64) this.cut(); this.lastCam.copy(EYE);   // a cut or teleport: no smear, new exposure at once
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); const inv = new THREE.Matrix4().copy(this.vp).invert();
    if (this.p.ao && g.ao > 0) {
      timer('ao'); const o = this.mAO.uniforms; o.tDepth.value = dtex; o.px.value.set(1 / this.ao.width, 1 / this.ao.height); draw(r, this.mAO, this.ao);
      const b = this.mBlur.uniforms; b.t.value = this.ao.texture; b.dir.value.set(1 / this.ao.width, 0); draw(r, this.mBlur, this.ao2); b.t.value = this.ao2.texture; b.dir.value.set(0, 1 / this.ao.height); draw(r, this.mBlur, this.ao);
    }
    timer('post');
    { const o = this.mRes.uniforms; o.tDist.value = this.distort; o.distOn.value = this.distort ? 1 : 0; o.tDepth.value = dtex; o.tHdr.value = this.main.texture; if (this.p.ao) { o.tAO.value = this.ao.texture; o.px.value.set(1 / this.ao.width, 1 / this.ao.height); } o.aoAmt.value = g.ao; o.invVP.value.copy(inv); o.camP.value.setFromMatrixPosition(camera.matrixWorld); o.haze.value.z = g.haze;
      draw(r, this.mRes, this.a); }
    // from here on everything is full size again
    MOVE.makeTranslation(this.lastFocus.x - focus.x, this.lastFocus.y - focus.y, this.lastFocus.z - focus.z); const back = BACK.multiplyMatrices(this.prevVP, inv), backMe = BACKME.copy(this.prevVP).multiply(MOVE).multiply(inv);
    let pic = this.a;
    if (this.acc) {
      const o = this.mAcc.uniforms, to = this.hist[this.histAt ^ 1]; o.tDepth.value = dtex; o.tHdr.value = this.a.texture; o.tOld.value = this.hist[this.histAt].texture; o.invVP.value.copy(inv); o.reproj.value.copy(back); o.reprojMe.value.copy(backMe);
      o.me.value.set(focus.x, focus.y + .85, focus.z, .9); o.k.value.set(this.hasPrev ? 1 : 0, Math.min(.16, Math.max(.05, dt * 5.5)), this.ghost ? .75 : .28); draw(r, this.mAcc, to); this.histAt ^= 1; pic = to;
    }
    let src: THREE.WebGLRenderTarget = pic; const D = this.mDown.uniforms;
    this.down.forEach((t, i) => { D.t.value = src.texture; D.px.value.set(1 / src.width, 1 / src.height); D.first.value = i === 0 ? 1 : 0; draw(r, this.mDown, t); src = t; });
    let last = this.down[this.down.length - 1]; const Up = this.mUp.uniforms;
    for (let i = this.down.length - 2; i >= 0; i--) { Up.t.value = last.texture; Up.tb.value = this.down[i].texture; Up.px.value.set(1 / last.width, 1 / last.height); draw(r, this.mUp, this.up[i]); last = this.up[i]; }
    const E = this.mEye.uniforms, from = this.eye[this.eyeAt], to = this.eye[this.eyeAt ^= 1];
    E.t.value = this.down[Math.min(4, this.down.length - 1)].texture; E.old.value = from.texture; E.k.value.x = this.eyeNew ? 1 : 1 - Math.exp(-Math.max(dt, 0) * 1.6); this.eyeNew = false; draw(r, this.mEye, to);
    const o = this.mOut.uniforms; o.tEye.value = to.texture; o.tWide.value = this.up[Math.min(3, this.up.length - 2)].texture; o.tDepth.value = dtex; o.tHdr.value = pic.texture; o.tBloom.value = last.texture; o.time.value = time % 100;
    o.g0.value.set(g.exposure * fx.exposure, g.contrast, g.saturation, g.bloom); o.lift.value = g.lift * Math.min(1, fx.exposure);
    const blur = this.hasPrev && dt > 0 ? Math.min(1, fx.blur) * Math.min(1.2, (1 / 60) / Math.max(dt, 1 / 240)) * .55 : 0;
    o.g1.value.set(g.grain, g.vignette, blur, fx.flash); o.fx.value.set(fx.speed, fx.vignette, 0, 0);
    o.invVP.value.copy(inv); o.reproj.value.copy(back); o.reprojMe.value.copy(backMe);
    o.me.value.set(focus.x, focus.y + .85, focus.z, this.ghost ? 0 : .9);   // half see-through he is only dots: blurred with everything else
    if (this.p.fxaa) { draw(r, this.mOut, this.ldr); const f = this.mFx.uniforms; f.t.value = this.ldr.texture; f.px.value.set(1 / this.w, 1 / this.h); draw(r, this.mFx, null); } else draw(r, this.mOut, null);
    this.prevVP.copy(this.vp); this.lastFocus.copy(focus); this.hasPrev = true;
  }
  /** True while Glim is faded because the camera is too close: his past is dropped at once. */
  ghost = false;
  cut() { this.hasPrev = false; this.eyeNew = true; }
  /** log2 of the average brightness the exposure follows (slow, for tuning only). */
  get eyeLevel() { const b = new Uint16Array(4); this.r.readRenderTargetPixels(this.eye[this.eyeAt], 0, 0, 1, 1, b); return THREE.DataUtils.fromHalfFloat(b[0]); }
}
const MOVE = new THREE.Matrix4(), BACK = new THREE.Matrix4(), BACKME = new THREE.Matrix4(), EYE = new THREE.Vector3();
