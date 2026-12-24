// The shared material library: public/materials/library.json -> lit materials. One program for nearly all of them. Owner: render.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { patch, hide, type GxOptions } from './patch';
import { U, WHITE, FLAT_N } from './uniforms';
import * as G from './matglsl';

const ORM0 = new THREE.DataTexture(new Uint8Array([255, 200, 128, 255]), 1, 1); ORM0.needsUpdate = true;
/** Surfaces that may hide their repeat with a second copy; the library says how (`repeat`: turn or shift). */
const LOOSE = /^(asphalt|concrete_wall|stucco|roof_|grass|soil|ivy|metal_rust|copper|brownstone_carved|granite|bark)/;
export const FOLIAGE_NAME = /leaf|leaves|foliage|ivy|hedge|bush|shrub|flower|grass_?card|plant/i;

interface Uni { [k: string]: THREE.IUniform }
export class Materials {
  private cache = new Map<string, THREE.Material>(); private unis = new Map<string, Uni>(); private tex = new Map<string, Promise<THREE.Texture | null>>();
  lib: any = null; ready: Promise<void>; private aniso: number; pending = 0;

  constructor(private ctx: GameContext, quality: string) {
    this.aniso = Math.min(ctx.renderer.capabilities.getMaxAnisotropy(), quality === 'low' ? 2 : quality === 'ultra' ? 16 : 8);
    this.ready = fetch(`${import.meta.env.BASE_URL}materials/library.json`, { cache: 'no-cache' }).then((r) => r.json()).then((j) => {
      this.lib = j; for (const [id, u] of this.unis) this.fill(id, u);
      if (j.shared?.detail) void this.load(j.shared.detail, false).then((t) => { if (t) { U.gxDetail.value = t; U.gxDetailS.value = 1 / (j.shared.detailSize?.[0] ?? 3); } });
    }).catch((e) => ctx.warn('render.library', e));
  }

  private load(file: string, srgb: boolean): Promise<THREE.Texture | null> {
    let p = this.tex.get(file); if (p) return p;
    this.pending++;
    p = (async () => {
      try {
        const A = this.ctx.services.assets, url = `${import.meta.env.BASE_URL}materials/${file}`;
        const t: THREE.Texture = /\.ktx2$/.test(file) ? await A.ktx2.loadAsync(url) : await new THREE.TextureLoader().loadAsync(url);
        t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = this.aniso; t.needsUpdate = true;
        await this.ctx.services.slicer?.tick?.(); this.ctx.renderer.initTexture(t); return t;
      } catch (e) { this.ctx.warn('render.texture', `${file}: ${(e as Error)?.message ?? e}`); return null; } finally { this.pending--; }
    })();
    this.tex.set(file, p); return p;
  }

  private uniforms(id: string): Uni {
    let u = this.unis.get(id); if (u) return u;
    u = { mMap: { value: WHITE }, mNrm: { value: FLAT_N }, mOrm: { value: ORM0 }, mS: { value: new THREE.Vector4(1, 1, 1, 0) }, mV: { value: new THREE.Vector4(.1, .06, .8, .5) },
      mCol: { value: new THREE.Vector3(.25, .22, .2) }, mPaint: { value: new THREE.Vector4(1, 1, 1, 0) }, mR: { value: new THREE.Vector4(.85, 0, 0, 0) }, mRep: { value: new THREE.Vector4(0, 0, 0, 0) }, mFar: { value: 0 } };
    this.unis.set(id, u); if (this.lib) this.fill(id, u); return u;
  }
  private fill(id: string, u: Uni) {
    const [base, preset] = id.split('@'), d = this.lib.materials[base];
    if (!d) { if (base !== 'flame') this.ctx.warn('render.material', `unknown material "${id}"`); return; }
    const paint = d.tint?.mode === 'paint', c = paint ? d.tint.presets?.[preset ?? ''] ?? d.tint.default ?? d.color : d.color, atlas = d.uv === 'atlas', v = d.vary ?? {};
    if (preset && paint && !d.tint.presets?.[preset]) this.ctx.warn('render.material', `unknown paint "${id}"`);
    u.mS.value.set(atlas ? 1 : 1 / d.size[0], atlas ? 1 : 1 / d.size[1], d.normalStrength ?? 1, 0); u.mV.value.set(v.macro ?? .1, v.piece ?? .06, v.dirt ?? .8, v.streak ?? .5);
    u.mCol.value.set(c[0], c[1], c[2]); u.mR.value.set(d.roughness, d.metalness, d.b === 'metal' ? 1 : d.b === 'paint' ? 2 : d.b === 'light' ? 3 : 0, 0);
    const rp = d.repeat?.mode; if (rp === 'turn') u.mRep.value.set(1, 0, 0, 0); else if (rp === 'shift') u.mRep.value.set(2, (d.repeat.metres?.[0] ?? 1) / d.size[0], (d.repeat.metres?.[1] ?? 1) / d.size[1], 0);
    if (base === 'roof_tar') u.mRep.value.w = .84;   // old bitumen is dusty: its seams must not shine like painted lines against the sun
    if (/^brick/.test(base)) u.mFar.value = .6;
    const behind = base === 'fabric_curtain' ? .3 : 1;   // stands behind glass and frame: a third of the daylight, so a window is darker than its wall
    u.mCol.value.multiplyScalar(behind);
    if (!d.ready) return;
    const m = d.maps ?? {};
    if (m.color) void this.load(m.color, true).then((t) => { if (!t) return; u.mMap.value = t; u.mS.value.w = 1; const gn = typeof d.gain === 'number' ? [d.gain, d.gain, d.gain] : d.gain ?? [1, 1, 1]; if (paint) u.mCol.value.setScalar(behind); else u.mCol.value.set(gn[0], gn[1], gn[2]); if (paint) { const r = d.tint.ref ?? d.color; u.mPaint.value.set(c[0] / r[0], c[1] / r[1], c[2] / r[2], 1); } });
    if (m.normal) void this.load(m.normal, false).then((t) => { if (t) u.mNrm.value = t; });
    if (m.orm) void this.load(m.orm, false).then((t) => { if (t) { u.mOrm.value = t; u.mR.value.w = 1; } });
  }

  get(id: string, opts: Record<string, unknown> = {}): THREE.Material {
    id = id.replace(/^M_/, '').replace(/\.\d{3}$/, '');
    const key = id + (opts.fade ? '|fade' : ''); let m = this.cache.get(key); if (m) return m;
    m = this.make(id, !!opts.fade); m.name = 'M_' + id; this.cache.set(key, m); return m;
  }

  private make(id: string, fade: boolean): THREE.Material {
    const base = id.split('@')[0], u: Uni = { ...this.uniforms(id), gxDetail: U.gxDetail, gxDetailS: U.gxDetailS };
    const o: GxOptions = { mask: true, fade, uniforms: u, vertPars: G.LIB_VERT_PARS, vertPos: G.LIB_VERT, fragPars: G.LIB_FRAG_PARS, colour: G.LIB_COLOUR, normal: G.LIB_NORMAL, surface: G.LIB_SURFACE, defines: { GX_CAVITY: 1 }, key: 'lib' };
    const D = o.defines!;
    if (/^(leaves|bark|fabric|ivy)/.test(base)) o.colour += '{ float gxk = gxOpen(gxWP); if (gxk > .002 && gxk > gxBlue(ivec2(5, 23)).y) discard; }';   // the crown between camera and Glim opens
    if (base === 'leaves') o.colour += 'if (gxThin(gxWP)) discard;';
    if (LOOSE.test(base)) D.GX_BOMB = 1;
    if (base.startsWith('bark')) { D.GX_WIND = '0.'; o.key = 'bark'; }   // wood sways with its leaves, without flutter
    if (base === 'glass_window' || base === 'glass_clear') {
      const m = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, premultipliedAlpha: true, side: base === 'glass_clear' ? THREE.DoubleSide : THREE.FrontSide, roughness: .05 });
      D.GX_GLASS = base === 'glass_clear' ? '.06' : '.10'; o.normal = G.GLASS_NORMAL; o.surface = 'roughnessFactor = .05; metalnessFactor = 0.; diffuseColor.rgb = vec3(.01);'; o.final = G.GLASS_FINAL; o.finish = G.GLASS_FINISH; o.key = 'glass';
      m.userData.gxNoShadow = true; return patch(m, o);
    }
    if (base === 'window_room') { o.final = G.ROOM_FINAL; o.normal = ''; o.key = 'room'; return patch(new THREE.MeshStandardMaterial(), o); }   // casts: houses are hollow, the sun must not shine through them
    if (base === 'water') { o.normal = G.WATER_NORMAL; o.surface = G.WATER_SURFACE; o.colour = G.LIB_COLOUR + 'diffuseColor.rgb = vec3(.016, .030, .032); gxCavity = 1.;'; o.key = 'water'; const m = patch(new THREE.MeshStandardMaterial(), o); m.userData.gxNoShadow = true; return m; }
    if (base === 'flame') { u.gxDetail = U.gxDetail; o.final = G.FLAME_FINAL; o.normal = ''; o.key = 'flame'; const m = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), o); m.userData.gxNoShadow = true; return m; }
    if (base === 'car_paint') {
      D.GX_DUST = '.35'; o.key = 'car'; const m = new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: .06, roughness: .5 });
      o.surface = G.LIB_SURFACE + 'roughnessFactor = max(roughnessFactor, .42);'; return patch(m, o);
    }
    if (base === 'leaves') {
      const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: .5, alphaToCoverage: true });
      Object.assign(o, { foliage: true, key: 'leaves' }); D.GX_TRANS = 'vec3(1.45, 1.55, .85)'; D.GX_THIN = 'mix(1., gxO.b, mR.w)'; D.GX_WIND = '1.'; D.GX_ALPHAMAP = 'mMap'; D.GX_AUV = 'gxU';
      o.colour = o.colour!.replace(G.LIB_COLOUR, G.LEAF_COLOUR) + G.TRANS;   // the atlas brings mip levels that keep the crown full
      const dm = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, alphaTest: .5, visible: false }); hide(m, 'gxDepth', dm);
      const wait = () => { if (u.mMap.value !== WHITE) { dm.map = u.mMap.value; dm.visible = true; dm.needsUpdate = true; this.ctx.render.refreshStaticShadow(); } else if (this.pending || !this.lib) setTimeout(wait, 200); }; wait();
      return patch(m, o);
    }
    if (base === 'paint_line') { // worn paint lying on the road: the colour map's alpha is what is left of it
      const m = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
      o.colour = G.LIB_COLOUR + 'diffuseColor.a = texture(mMap, gxU).a;'; o.key = 'decal'; m.userData.gxNoShadow = true; return patch(this.flat(m), o);
    }
    const cloth = base === 'fabric_curtain' || base === 'fabric_awning';
    if (cloth) { o.foliage = true; D.GX_TRANS = 'vec3(.55)'; D.GX_THIN = '1.'; o.colour += G.TRANS; o.key = 'cloth'; }
    return patch(new THREE.MeshStandardMaterial({ side: cloth ? THREE.DoubleSide : THREE.FrontSide }), o);
  }

  /** Flat pictures on a floor or wall. The picture's alpha says how much of a pixel is sky light, which is what the contact shade takes away; a decal must leave
   *  the value of the floor under it alone. Before, it wrote its own opacity there: no contact shade where a soft shadow lay, so a pale rim round every small thing. */
  private flat<T extends THREE.Material>(m: T): T { return Object.assign(m, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }); }

  /** A material that keeps its own textures (X_ names from a GLB): our light, masks, a little tone drift, and leaves if it is a plant. */
  own(m: THREE.MeshStandardMaterial, fade: boolean) {
    const o: GxOptions = { mask: true, fade, key: 'own', colour: 'diffuseColor.rgb *= gxTint.rgb;', uniforms: {} };
    if ((m.transparent || m.alphaTest > 0) && !/decal|litter/.test(m.name)) {   // nets, thin sheets and plants between camera and Glim open like the leaves
      const cut = m.alphaTest > 0 ? 'if (gxk > .002 && gxk > gxBlue(ivec2(5, 23)).y) discard;' : 'diffuseColor.a *= 1. - gxk;';
      o.colour += `{ float gxk = gxOpen(((vec4(-vViewPosition, 1.) - viewMatrix[3]) * viewMatrix).xyz); ${cut} }`; o.key = 'ownopen';
    }
    if (m.alphaTest > 0 && m.map && FOLIAGE_NAME.test(m.name)) {
      m.side = THREE.DoubleSide; m.alphaToCoverage = true; m.transparent = false;
      const grass = /grass/i.test(m.name);   // blades take the light of the lawn they stand on
      Object.assign(o, { foliage: true, key: grass ? 'owngrass' : 'ownleaf', ...(grass ? { normal: 'normal = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);' } : {}), vertPars: G.LIB_VERT_PARS, vertPos: G.LIB_VERT, fragPars: 'varying vec2 gxUv; varying vec3 gxObj; vec3 gxTrans = vec3(0.);' });
      o.uniforms = { gxWind: U.gxWind }; o.defines = { GX_TRANS: grass ? 'vec3(1.15, 1.25, .7)' : 'vec3(1.45, 1.55, .85)', GX_THIN: grass ? '.2' : '1.', GX_WIND: '1.', GX_ALPHAMAP: 'map', GX_AUV: 'vMapUv' };
      o.colour += 'diffuseColor.rgb *= 1. + (gxMask.b - .5) * .35;' + (grass ? G.GRASS_FAR : G.LEAF_ALPHA) + G.TRANS;
    }
    if (/^X_robot/.test(m.name)) { // Glim melts into a fine screen-door pattern when the camera is squeezed against him
      Object.assign(o.uniforms!, { gxMe: U.gxMe }); o.fragPars = (o.fragPars ?? '') + 'uniform float gxMe;'; o.key = 'robot'; o.colour = 'if (gxMe < 1. && gxIGN(gl_FragCoord.xy) >= gxMe) discard;' + o.colour;
    }
    if (m.transparent && /decal/.test(m.name)) this.flat(m);
    hide(m, 'gxOwnTex', true); return patch(m, o);
  }
}
