// Soft lights drawn as camera-facing quads: halos, light columns, the flying flame, fireflies, bridge lights. One draw call per set. Owner: game.
import * as THREE from 'three';

const VERT = /* glsl */`
attribute vec4 aPos; attribute vec4 aDim; attribute vec4 aCol;
uniform float uTime; varying vec2 vQ; varying vec4 vC; varying vec3 vK;
void main() {
  vec3 p = aPos.xyz; float column = aPos.w, d = distance(p, cameraPosition); vQ = position.xy; vC = aCol; vec4 mv;
  if (column > .5) {
    // stands upright and turns to the camera; never thinner than a hair at any distance
    vec3 to = cameraPosition - p; vec3 r = normalize(vec3(to.z, 0., -to.x) + vec3(1e-5, 0., 0.)); float h = position.y * .5 + .5, w = max(aDim.x, d * aDim.w) * (1. + h * .9);
    mv = viewMatrix * vec4(p + r * position.x * w + vec3(0., h * aDim.y, 0.), 1.);
    float flat_ = length(to.xz); vK = vec3(1., aDim.z, h * aDim.y); vC.a *= smoothstep(2., 16., flat_) * .82 + .18;
  } else {
    float s = max(aDim.x, d * aDim.w); mv = viewMatrix * vec4(p, 1.); mv.xyz *= 1. - min(aDim.y / d, .5); mv.xy += position.xy * s; vK = vec3(0., aDim.z, 0.);  // y = how much it covers what is behind it
  }
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
uniform float uTime; varying vec2 vQ; varying vec4 vC; varying vec3 vK;
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n1(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h1(i), h1(i + vec2(1., 0.)), f.x), mix(h1(i + vec2(0., 1.)), h1(i + vec2(1., 1.)), f.x), f.y); }
void main() {
  float a, cover = 0.; vec3 c = vC.rgb;
  if (vK.x > .5) {
    float y = vQ.y * .5 + .5, x = vQ.x, m = vK.z;
    float drift = (n1(vec2(m * .22 - uTime * .9 + vK.y, vK.y)) - .5) * .35 * y; x += drift;
    float body = exp(-x * x * 5.5), core = exp(-x * x * 42.);
    float warm = .55 + .75 * n1(vec2(x * 2.4 + vK.y * 7., m * .16 - uTime * 1.1)) * n1(vec2(x * 5. - vK.y, m * .5 - uTime * 2.3)) * 1.6;
    a = (body * .5 + core * .75) * warm * pow(1. - y, 1.6) * smoothstep(0., .03, y) * smoothstep(1., .72, abs(vQ.x));
    c *= mix(vec3(1.), vec3(1., .72, .5), y);
  } else {
    float r = length(vQ); if (r > 1.) discard; float e = 1. - r;
    a = pow(e, 3.) * .55 + exp(-r * r * 60.) * 1.6; a *= smoothstep(0., .25, e); cover = vK.y * smoothstep(1., .3, r);
  }
  gl_FragColor = vec4(c * a * vC.a, cover);
}`;

/** A set of up to `max` lights. Fill it anew each frame: begin(), halo() / column() ..., end(). No garbage. */
export class LightSet {
  readonly mesh: THREE.Mesh; private pos: Float32Array; private dim: Float32Array; private col: Float32Array; private n = 0; private geo: THREE.InstancedBufferGeometry; private mat: THREE.ShaderMaterial; private attrs: THREE.InstancedBufferAttribute[]; private max: number;
  constructor(max: number, o: { through?: boolean; order?: number } = {}) {
    this.max = max; const g = (this.geo = new THREE.InstancedBufferGeometry()); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new Float32Array(max * 4); this.dim = new Float32Array(max * 4); this.col = new Float32Array(max * 4);
    this.attrs = [this.pos, this.dim, this.col].map((a) => new THREE.InstancedBufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage)); ['aPos', 'aDim', 'aCol'].forEach((k, i) => g.setAttribute(k, this.attrs[i])); g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({ name: 'game_lights', vertexShader: VERT, fragmentShader: FRAG, uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, depthTest: !o.through, side: THREE.DoubleSide, toneMapped: false, fog: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = o.order ?? 8; this.mesh.name = 'game_lights'; this.mesh.matrixAutoUpdate = false;
  }
  begin(time: number) { this.n = 0; this.mat.uniforms.uTime.value = time % 1000; }
  private put(x: number, y: number, z: number, kind: number, a: number, b: number, c: number, d: number, col: THREE.Color, k: number) {
    if (this.n >= this.max || k <= 0.001) return; const i = this.n++ * 4; this.pos[i] = x; this.pos[i + 1] = y; this.pos[i + 2] = z; this.pos[i + 3] = kind; this.dim[i] = a; this.dim[i + 1] = b; this.dim[i + 2] = c; this.dim[i + 3] = d;
    this.col[i] = col.r; this.col[i + 1] = col.g; this.col[i + 2] = col.b; this.col[i + 3] = k;
  }
  /** Round soft light. size in metres (radius), minAngle keeps it visible far away, pull moves it towards the camera so it is not cut by its own lamp.
   *  cover (0 to 1) hides what is behind it, so a colour stays a colour in front of a bright sky, where light alone only turns white. */
  halo(x: number, y: number, z: number, size: number, col: THREE.Color, k: number, minAngle = 0, pull = 0.25, cover = 0) { this.put(x, y, z, 0, size, pull, cover, minAngle, col, k); }
  column(x: number, y: number, z: number, width: number, height: number, col: THREE.Color, k: number, seed = 0, minAngle = 0.004) { this.put(x, y, z, 1, width, height, seed, minAngle, col, k); }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true; } }
}
