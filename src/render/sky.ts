// Photographed sky, sun disc, and prefiltered reflections of it. Owner: render.
import * as THREE from 'three';
import { U, SKY } from './uniforms';
import { COMMON } from './glsl';
import { pass, draw } from './fsq';

export const ENV_SIZE = 512, ENV_MIPS = 6;

export const SKY_GLSL = /* glsl */`
uniform sampler2D skyTex; uniform float skyScale; uniform vec3 skyGround; uniform vec3 skyHorizon;
vec3 gxSkyTex(vec3 d, float lod) {
  float u = atan(d.x, -d.z) * .15915494 + .5, v = asin(clamp(d.y, 0., 1.)) * .63661977;
  vec3 t = textureLod(skyTex, vec2(u, max(v, .004)), lod).rgb; return t * t * skyScale;
}
`;
const u: Record<string, THREE.IUniform> = {
  skyTex: { value: null }, skyScale: { value: SKY.scale }, skyGround: { value: new THREE.Vector3(...(SKY.ground as [number, number, number])) },
  skyHorizon: { value: new THREE.Vector3(...(SKY.horizon as [number, number, number])) },
};

export class Sky {
  mesh: THREE.Mesh; ready: Promise<void>; env: THREE.WebGLArrayRenderTarget; uniforms = u;
  private filt: THREE.ShaderMaterial; private cubeFilt: THREE.ShaderMaterial;
  constructor(private r: THREE.WebGLRenderer, public layers: number) {
    // a flat placeholder in the sky's average blue until the picture arrives
    const c = SKY.R0sky.map((x) => Math.round(255 * Math.sqrt(Math.min(1, (x * 2) / SKY.scale))));
    const ph = new THREE.DataTexture(new Uint8Array([c[0], c[1], c[2], 255]), 1, 1); ph.needsUpdate = true; u.skyTex.value = ph;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, 3, -1, 1, -1, 3, 1]), 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...u, gxSunDir: U.gxSunDir, gxSunCol: U.gxSunCol, ip: { value: new THREE.Matrix4() }, cw: { value: new THREE.Matrix4() } },
      vertexShader: /* glsl */`uniform mat4 ip; uniform mat4 cw; varying vec3 vD; void main() { vec4 p = projectionMatrixInverse4(); vD = p.xyz; gl_Position = vec4(position.xy, 1., 1.); }`,
      fragmentShader: /* glsl */`${SKY_GLSL}
        uniform vec3 gxSunDir; uniform vec3 gxSunCol; varying vec3 vD;
        void main() {
          vec3 d = normalize(vD); vec3 c = gxSkyTex(d, 0.);
          float sl = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(sl), c, .88) * mix(1.55, 1.28, smoothstep(.10, .48, sl)); // deep blue parts paler and brighter, clouds nearly paper white, as in a phone picture
          float cs = dot(d, gxSunDir); c *= mix(vec3(1.), vec3(1.12, 1.25, 1.46), smoothstep(.92, .25, cs) * smoothstep(.10, .40, (c.b - c.r) / max(c.b, 1e-3)));   // the blue away from the sun is deeper and brighter in the reference; clouds and light stay
          float a = acos(clamp(cs, -1., 1.)) * 57.29578;
          vec3 s = gxSunCol / 5.;
          c += s * (22. * smoothstep(.42, .30, a) + 1.6 * exp(-a * 1.1) + .35 * exp(-a * .28));
          c = mix(c, skyHorizon * .82, smoothstep(.0, -.03, d.y));
          gl_FragColor = vec4(c, 1.);
        }`,
      depthTest: true, depthWrite: false, depthFunc: THREE.LessEqualDepth, toneMapped: false, fog: false,
    });
    mat.vertexShader = mat.vertexShader.replace('projectionMatrixInverse4()', 'cw * vec4((ip * vec4(position.xy, 1., 1.)).xyz, 0.)');
    this.mesh = new THREE.Mesh(geo, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 9000; this.mesh.name = 'sky';
    this.mesh.userData.gxOwn = true; this.mesh.matrixAutoUpdate = false; this.mesh.layers.enableAll();
    this.mesh.onBeforeRender = (_r, _s, cam: any) => { mat.uniforms.ip.value.copy(cam.projectionMatrixInverse); mat.uniforms.cw.value.copy(cam.matrixWorld); mat.uniformsNeedUpdate = true; };

    this.env = new THREE.WebGLArrayRenderTarget(ENV_SIZE, ENV_SIZE, layers, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
    (this.env.texture as any).mipmaps = Array.from({ length: ENV_MIPS }, () => ({}));
    this.env.texture.wrapS = this.env.texture.wrapT = THREE.ClampToEdgeWrapping;
    const filter = (source: string, extra: Record<string, THREE.IUniform>) => pass(/* glsl */`
      varying vec2 vUv; uniform float rough; uniform float res; ${source}
      vec2 oct(vec3 d) { return d.xz; }
      vec3 octInv(vec2 u) { u = u * 2. - 1.; vec3 d = vec3(u.x, 1. - abs(u.x) - abs(u.y), u.y); if (d.y < 0.) d.xz = (1. - abs(d.zx)) * vec2(d.x >= 0. ? 1. : -1., d.z >= 0. ? 1. : -1.); return normalize(d); }
      float rad(uint b) { b = (b << 16u) | (b >> 16u); b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u); b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u); b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u); b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u); return float(b) * 2.3283064365386963e-10; }
      void main() {
        // undo the half texel inset used when reading
        float pad = 1. / max(res * .5, 1.); vec2 uv = (vUv - pad * .5) / (1. - pad);
        vec3 N = octInv(clamp(uv, 0., 1.));
        if (rough < .01) { gl_FragColor = vec4(min(src(N, 0.), vec3(40.)), 1.); return; }
        vec3 T = normalize(cross(abs(N.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.), N)), B = cross(N, T);
        float a = rough * rough, w = 0.; vec3 sum = vec3(0.);
        const int S = 96;
        for (int i = 0; i < S; i++) {
          float x1 = (float(i) + .5) / float(S), x2 = rad(uint(i)) * 6.2831853;
          float ct = sqrt((1. - x1) / (1. + (a * a - 1.) * x1)), st = sqrt(1. - ct * ct);
          vec3 H = T * (st * cos(x2)) + B * (st * sin(x2)) + N * ct, L = reflect(-N, H); float nl = dot(N, L);
          if (nl > 0.) {
            float d = (ct * ct) * (a * a - 1.) + 1., pdf = a * a / (3.14159 * d * d) * .25;
            float lod = max(0., .5 * log2(1. / (float(S) * pdf) / (12.566 / SRCTEX)) + 1.);
            sum += min(src(L, lod), vec3(40.)) * nl; w += nl;
          }
        }
        gl_FragColor = vec4(sum / w, 1.);
      }`, { rough: { value: 0 }, res: { value: ENV_SIZE }, ...extra });
    this.filt = filter(`${SKY_GLSL}
      #define SRCTEX (6144. * 3072.)
      vec3 src(vec3 d, float lod) { vec3 s = gxSkyTex(d, max(lod, 2.)); return mix(skyGround, s, smoothstep(-.03, .015, d.y)); }`, u);
    this.cubeFilt = filter(`uniform samplerCube cube;
      #define SRCTEX (6. * 512. * 512.)
      vec3 src(vec3 d, float lod) { return textureLod(cube, d, lod).rgb; }`, { cube: { value: null } });
    this.filt.name = 'render sky for reflections'; this.cubeFilt.name = 'render street for reflections'; this.filterSky(); U.gxEnv.value = this.env.texture; U.gxEnvN.value = 1;
    void COMMON;
    this.ready = new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}render/sky.webp`).then((t) => {
      t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 1;
      r.initTexture(t); u.skyTex.value = t; this.filterSky();
    });
  }
  private run(m: THREE.ShaderMaterial, layer: number, only = -1) {
    const old = this.r.getRenderTarget();
    for (let i = 0; i < ENV_MIPS; i++) {
      if (only >= 0 && i !== only) continue;
      const s = ENV_SIZE >> i; m.uniforms.rough.value = i / (ENV_MIPS - 1); m.uniforms.res.value = s;
      this.env.viewport.set(0, 0, s, s); this.env.scissor.set(0, 0, s, s);
      draw(this.r, m, this.env, layer, i);
    }
    this.r.setRenderTarget(old);
  }
  /** Draw the street filter once on an empty cube into a layer nobody reads yet, so its program is ready. */
  warm(cube: THREE.Texture) { if (this.layers > 1) this.filterCube(cube, 1, ENV_MIPS - 1); }
  filterSky() { this.run(this.filt, 0); }
  /** cube: texture with mips, rendered by a CubeCamera */
  filterCube(cube: THREE.Texture, layer: number, mip = -1) { this.cubeFilt.uniforms.cube.value = cube; this.run(this.cubeFilt, layer, mip); }
}
