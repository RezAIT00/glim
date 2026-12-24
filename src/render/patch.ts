// Adds our lighting to three's lit materials. Owner: render.
import * as THREE from 'three';
import { COMMON, DIRECT, INDIRECT, FINISH } from './glsl';
import { bindUniforms } from './uniforms';

export interface GxOptions {
  /** COLOR_0 carries the CONTRACT masks, aTint the instance tint. */
  mask?: boolean; fade?: boolean; foliage?: boolean;
  /** extra defines, uniforms and code */
  defines?: Record<string, string | number>; uniforms?: Record<string, THREE.IUniform>;
  vertPars?: string; vertNormal?: string; vertPos?: string; fragPars?: string;
  /** after the base colour is known; may change diffuseColor */ colour?: string;
  /** after roughness and metalness factors */ surface?: string;
  /** instead of three's normal map */ normal?: string;
  /** before outgoing light is written */ final?: string; /** last lines, may write gl_FragColor */ finish?: string;
  key?: string;
}
/** userData entries that must not be copied by clone() (three copies userData as JSON) */
export const hide = (m: { userData: any }, k: string, value: unknown) => Object.defineProperty(m.userData, k, { value, enumerable: false, writable: true, configurable: true });
const rep = (s: string, a: string, b: string) => { if (!s.includes(a)) return s; return s.replace(a, () => b); };

export const MASK_VERT = /* glsl */`
#ifdef GX_MASK
  #ifndef GX_HAS_COLOR
    attribute vec4 color;
  #endif
  #ifdef USE_INSTANCING
    attribute vec4 aTint;
  #else
    const vec4 aTint = vec4(1.);
  #endif
  varying vec4 gxMask; varying vec4 gxTint;
#endif
`;
export const FADE_FRAG = /* glsl */`
#ifdef GX_FADE
  if (gxTint.w < 1.) { float gxf = gxIGN(gl_FragCoord.xy); if (gxTint.w >= 0. ? gxf >= gxTint.w : gxf < -gxTint.w) discard; }
#endif
`;

/** Rough stone, brick and asphalt are full of tiny holes that swallow light at flat angles; without this, sunlit streets look like wet concrete. */
const SOFT_SHINE = `#ifdef GX_CAVITY
{ float k = mix(1., .38, smoothstep(.45, .85, roughnessFactor)); material.specularColor *= k; material.specularF90 *= k; material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor); }
#endif`;

function inject(shader: any, o: GxOptions, vertexColors: boolean) {
  bindUniforms(shader.uniforms);
  if (o.uniforms) Object.assign(shader.uniforms, o.uniforms);
  let d = '';
  if (o.mask) d += '#define GX_MASK\n'; if (o.fade) d += '#define GX_FADE\n'; if (o.foliage) d += '#define GX_FOLIAGE\n';
  if (vertexColors) d += '#define GX_HAS_COLOR\n';
  for (const k in o.defines ?? {}) d += `#define ${k} ${o.defines![k]}\n`;
  let v: string = shader.vertexShader, f: string = shader.fragmentShader;
  v = rep(v, '#include <common>', '#include <common>\nuniform float gxTime;\n' + MASK_VERT + (o.vertPars ?? ''));
  if (o.mask) v = rep(v, '#include <color_vertex>', `
    #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )
      vColor = vec4(1.);
    #endif
    #ifdef USE_INSTANCING_COLOR
      vColor.rgb *= instanceColor.rgb;
    #endif
    #ifdef USE_COLOR_ALPHA
      gxMask = color;
    #elif defined( USE_COLOR )
      gxMask = vec4(color, 1.);
    #else
      gxMask = color;
    #endif
    if (gxMask.r + gxMask.g + gxMask.b < .001) gxMask = vec4(1., .25, .5, 1.);   // no masks in this mesh
    gxTint = aTint;`);
  if (o.vertNormal) v = rep(v, '#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + o.vertNormal);
  if (o.vertPos) v = rep(v, '#include <begin_vertex>', '#include <begin_vertex>\n' + o.vertPos);
  f = rep(f, '#include <common>', '#include <common>\n' + (o.mask ? 'varying vec4 gxMask; varying vec4 gxTint;\n' : '') + COMMON + (o.fragPars ?? ''));
  f = rep(f, '#include <map_fragment>', FADE_FRAG + '#include <map_fragment>');
  if (o.colour) f = rep(f, '#include <alphatest_fragment>', o.colour + '\n#include <alphatest_fragment>');
  if (o.normal !== undefined) f = rep(f, '#include <normal_fragment_maps>', o.normal);
  if (o.surface) f = rep(f, '#include <lights_physical_fragment>', o.surface + '\n#include <lights_physical_fragment>\n' + SOFT_SHINE);
  f = rep(f, '#include <lights_fragment_begin>', DIRECT);
  f = rep(f, '#include <lights_fragment_maps>', INDIRECT);
  if (o.final) f = rep(f, '#include <opaque_fragment>', o.final + '\n#include <opaque_fragment>');
  f = rep(f, '#include <fog_fragment>', '');
  f = rep(f, '#include <dithering_fragment>', '#include <dithering_fragment>\n' + FINISH + (o.finish ?? ''));
  shader.vertexShader = d + v; shader.fragmentShader = d + f;
}

/** Turn on lighting for one material with options. */
export function patch<T extends THREE.Material>(m: T, o: GxOptions = {}): T {
  const own = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') && !m.userData.gx ? m.onBeforeCompile : null;
  const ownKey = own ? String(own) : '';
  hide(m, 'gx', o);
  m.onBeforeCompile = function (shader: any, r: THREE.WebGLRenderer) { own?.call(m, shader, r); inject(shader, o, (m as any).vertexColors); };
  const key = `gx:${o.key ?? ''}:${+!!o.mask}${+!!o.fade}${+!!o.foliage}:${JSON.stringify(o.defines ?? {})}:${o.colour?.length ?? 0},${o.surface?.length ?? 0},${o.normal?.length ?? 0},${o.final?.length ?? 0},${o.vertPos?.length ?? 0}:${ownKey}`;
  m.customProgramCacheKey = () => key + (m as any).vertexColors;
  // plain geometry without masks counts as clean, open and average
  if (o.mask) (m as any).defaultAttributeValues = { color: [1, .25, .5, 1], aTint: [1, 1, 1, 1], uv: [0, 0] };
  (m as any).fog = false; m.needsUpdate = true;
  return m;
}

/** Every lit material in the game gets our light, also those made by code that never heard of us. */
export function patchDefaults() {
  for (const C of [THREE.MeshStandardMaterial, THREE.MeshLambertMaterial, THREE.MeshPhongMaterial, THREE.MeshToonMaterial]) {
    const p = C.prototype as any;
    p.onBeforeCompile = function (this: any, shader: any) { inject(shader, {}, this.vertexColors); };
    p.customProgramCacheKey = function (this: any) { return Object.prototype.hasOwnProperty.call(this, 'onBeforeCompile') ? String(this.onBeforeCompile) : 'gx:default' + this.vertexColors; };
  }
}

const depthCache = new WeakMap<THREE.Material, THREE.Material | null>();
/** Depth-only twin of a material: same cut-outs, same wind. null = casts nothing. */
/** A material that brings its own depth material (leaves) also looks after its picture; touching it here made solid cards throw the shadow. */
export function depthMaterialFor(m: any): THREE.Material | null {
  if (!m || m.visible === false) return null;
  let d = depthCache.get(m); if (d !== undefined) { if (d && !m.userData?.gxDepth && (d as any).map !== m.map && m.alphaTest > 0) { (d as any).map = m.map; d.needsUpdate = true; } return d; }
  if (m.userData?.gxNoShadow || (m.transparent && !(m.alphaTest > 0)) || m.isShaderMaterial && !m.userData?.gxDepth) d = null;
  else if (m.userData?.gxDepth) d = m.userData.gxDepth as THREE.Material;
  else {
    d = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, toneMapped: false, fog: false });
    if (m.alphaTest > 0) { (d as any).map = m.map; (d as any).alphaMap = m.alphaMap; d.alphaTest = m.alphaTest; }
  }
  depthCache.set(m, d!); return d!;
}
