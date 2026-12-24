// The view across the river: Lower Manhattan, the bridges, the water, the ring of Brooklyn, small far life. Owner: skyline.
// Data: pipeline/skyline (see docs/decisions/skyline.md). Everything here is drawn by a handful of own shaders that share RENDER's light.
import * as THREE from 'three';
import type { CreateLayerModule } from '../core/types';
import type { Assets } from '../core/assets';
import type { Slicer } from '../core/slicer';
import light from '../render/light.json';
import skyInfo from '../render/sky.json';
import { loadCity, image } from './skyline/data';
import { NOISE, FAR, FAR_VERT, FAR_FRAG, LINE_VERT, LINE_FRAG, HAZE, PLANT_VERT, PLANT_FRAG, WATER_VERT, WATER_FRAG } from './skyline/glsl';
import { Life } from './skyline/life';
import { Grove, type Slots } from './skyline/trees';

/** no GLB nodes are taken from this layer */
export const nodes: string[] = [];
type U = Record<string, THREE.IUniform>;
const PANO = { eye: new THREE.Vector3(0, -17, -60), rect: new THREE.Vector4(-1.42, 3.35, 0, .42), w: 2048, h: 256 };
/** which of the two shadow maps a chunk reads: m = Manhattan and the bridges, b = Brooklyn */
const SHADE: Record<string, 'm' | 'b' | ''> = { city_river: 'm', land_shore: 'm', city_ring_w: 'b', city_ring_e: 'b', land_park: 'b' };
const BRIDGE = { a: [773.5, -12.1], b: [988.9, -447.8], ym: 24.5, yt: 19.5 }; // data/skyline.json: tower feet, roadway height in the middle and at the towers

const create: CreateLayerModule = async (ctx, layer) => {
  if (import.meta.env.DEV && ctx.params.has('snext')) { const next = '/work/skyline/snext/skyline.ts'; return (await import(/* @vite-ignore */ next)).default(ctx, layer); }   // ?snext=1: the waiting version, see pipeline/skyline/snext.sh
  const r = ctx.renderer, assets = ctx.services.assets as Assets, slicer = ctx.services.slicer as Slicer, L = ctx.services.light as { uniforms: U; glsl: string }, low = ctx.store.settings.quality === 'low';
  const an = Math.min(r.capabilities.getMaxAnisotropy(), low ? 4 : 16);
  const [D, noise, park, water, wa, wb, ground] = await Promise.all([loadCity(assets, slicer), image(assets, r, 'noise.png', true, 4), image(assets, r, 'park.png', false, Math.min(an, 8)), image(assets, r, 'water.png', false, 2), image(assets, r, 'waves_a.png', true, Math.min(an, 8)), image(assets, r, 'waves_b.png', true, 4), image(assets, r, 'ground.png', false, 4)]);
  const { idx, geo } = D, root = layer.root;

  // --- numbers the shaders read
  const par = new THREE.DataTexture(D.params, idx.params.texels, idx.params.rows, THREE.RGBAFormat, THREE.FloatType); par.minFilter = par.magFilter = THREE.NearestFilter; par.needsUpdate = true;
  const [nx, ny, nz] = idx.open.size, open = new THREE.Data3DTexture(D.open, nx, nz, ny); open.format = THREE.RGBAFormat; open.minFilter = open.magFilter = THREE.LinearFilter; open.unpackAlignment = 1; open.needsUpdate = true;
  const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]), v2 = (a: { min: number[]; size: number[] }) => new THREE.Vector4(a.min[0], a.min[1], a.size[0], a.size[1]);
  const T = { value: 0 }, haze = light.haze, hz: U = { hz: { value: new THREE.Vector4(haze.distance, haze.height, 0, 0) }, hzCol: { value: v3(skyInfo.horizon) }, hzSun: { value: v3(haze.sunColor) } };
  const mk = (vs: string, fs: string, u: U = {}, o: THREE.ShaderMaterialParameters = {}) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: `${L.glsl}\n${NOISE}\n${HAZE}\n${fs}`, uniforms: { ...L.uniforms, tNoise: { value: noise }, uT: T, ...hz, ...u }, ...o });

  // --- city, land, bridges: one program, one material per chunk
  const maps: Record<string, { t: THREE.IUniform; m: THREE.IUniform; p: THREE.IUniform }> = {}; for (const k of ['m', 'b', '']) maps[k] = { t: { value: null }, m: { value: new THREE.Matrix4() }, p: { value: new THREE.Vector4() } };
  const shared: U = { tOpen: { value: open }, oMin: { value: v3(idx.open.min) }, oInv: { value: new THREE.Vector3(1 / (nx * idx.open.cell[0]), 1 / (ny * idx.open.cell[1]), 1 / (nz * idx.open.cell[2])) }, tPar: { value: par }, tPark: { value: park }, tGround: { value: ground }, uPark: { value: v2(idx.park) }, uK: { value: new THREE.Vector3(1, 1, 0) } };
  const farMat = (name: string, pano = false) => { const c = idx.chunks[name], s = maps[SHADE[name] ?? '']; return new THREE.ShaderMaterial({ name: 'skyline ' + name + (pano ? ' mirror' : ''), vertexShader: FAR_VERT, fragmentShader: `${L.glsl}\n${NOISE}\n${HAZE}\n${FAR}\n${FAR_FRAG}`, defines: pano ? { PANO: 1 } : name === 'land_park' ? { PARK: 1 } : {}, uniforms: { ...L.uniforms, ...shared, ...hz, tNoise: { value: noise }, uMin: { value: v3(c.min) }, uScale: { value: v3(c.scale) }, tSh: s.t, uShM: s.m, uShP: s.p, ...(pano ? { pEye: { value: PANO.eye }, pRect: { value: PANO.rect } } : {}) }, side: pano ? THREE.DoubleSide : THREE.FrontSide }); };
  const mesh = (name: string) => { const m = new THREE.Mesh(geo[name], farMat(name)); m.name = name; m.userData.noShadow = m.userData.gxOwn = true; return m; };
  const names = Object.keys(geo), city = names.filter((n) => !n.startsWith('obj_'));
  const world = new THREE.Group(); world.name = 'far world'; root.add(world);
  for (const n of city) { const m = mesh(n); m.matrixAutoUpdate = false; m.renderOrder = n === 'land_park' || n.includes('ring') ? 40 : 50; world.add(m); }

  // --- cables, stays, railings
  const cg = new THREE.InstancedBufferGeometry(); cg.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2)); cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3)); cg.setIndex([0, 1, 2, 0, 2, 3]);
  const lb = new THREE.InstancedInterleavedBuffer(D.lines, 8); cg.setAttribute('lA', new THREE.InterleavedBufferAttribute(lb, 3, 0)); cg.setAttribute('lB', new THREE.InterleavedBufferAttribute(lb, 3, 3)); cg.setAttribute('lW', new THREE.InterleavedBufferAttribute(lb, 2, 6)); cg.instanceCount = D.lines.length / 8;
  const uPx = { value: new THREE.Vector2(2 / 1920, 2 / 1080) }, uBoost = { value: 1.25 };
  const cables = new THREE.Mesh(cg, mk(LINE_VERT, LINE_FRAG, { uPx, uBoost }, { transparent: true, depthWrite: false, side: THREE.DoubleSide })); cables.name = 'cables'; cables.frustumCulled = false; cables.renderOrder = 40; world.add(cables);

  // --- river
  const boat = Array.from({ length: 8 }, () => new THREE.Vector4()), boat2 = Array.from({ length: 8 }, () => new THREE.Vector4()), tPano: THREE.IUniform = { value: noise }, uW = { value: new THREE.Vector4(1, 1, 1, 1) };
  const wm = mk(WATER_VERT, WATER_FRAG, { tWA: { value: wa }, tWB: { value: wb }, tMap: { value: water }, uMap: { value: v2(idx.water) }, tPano, pEye: { value: PANO.eye }, pRect: { value: PANO.rect }, uW, uBoat: { value: boat }, uBoat2: { value: boat2 }, hzD: { value: haze.distance } });
  const river = new THREE.Mesh(new THREE.PlaneGeometry(11000, 9000, 8, 8).rotateX(-Math.PI / 2).translate(0, -17, -3000), wm); river.name = 'river'; river.matrixAutoUpdate = false; river.renderOrder = 60; river.frustumCulled = false; river.userData.gxOwn = true; world.add(river);

  // --- boats and the helicopter: one mesh, a matrix for each of them
  const fleet: { o: THREE.Object3D; g: THREE.BufferGeometry; c: (typeof idx.chunks)[string] }[] = [];
  const life = new Life((n) => { const o = new THREE.Object3D(); o.name = n; fleet.push({ o, g: geo[n], c: idx.chunks[n] }); return o; }, mk, boat, boat2, BRIDGE, idx.walks ?? [], idx.sits ?? [], { tSh: maps.b.t, uShM: maps.b.m }); root.add(life.root);
  const uBoats = { value: fleet.map((f) => f.o.matrixWorld) }; {
    const nv = fleet.reduce((a, f) => a + f.c.verts, 0), pos = new Float32Array(nv * 4), nrm = new Int8Array(nv * 4), uv = new Int16Array(nv * 4), id = new Float32Array(nv), ix: number[] = []; let v = 0;
    fleet.forEach(({ g, c }, i) => { const P = g.attributes.aPos.array; for (let k = 0; k < c.verts; k++) { for (let j = 0; j < 3; j++) pos[(v + k) * 4 + j] = c.min[j] + P[k * 4 + j] * c.scale[j]; pos[(v + k) * 4 + 3] = P[k * 4 + 3]; id[v + k] = i; } nrm.set(g.attributes.aNrm.array, v * 4); uv.set(g.attributes.aUv.array, v * 4); for (const k of g.index!.array) ix.push(k + v); v += c.verts; });
    const g = new THREE.BufferGeometry(), p = new THREE.BufferAttribute(pos, 4); g.setAttribute('position', p); g.setAttribute('aPos', p); g.setAttribute('aNrm', new THREE.BufferAttribute(nrm, 4, true)); g.setAttribute('aUv', new THREE.BufferAttribute(uv, 4)); g.setAttribute('aBoat', new THREE.BufferAttribute(id, 1)); g.setIndex(ix);
    const mat = farMat('obj_tug'); mat.name = 'skyline boats'; mat.defines.FLEET = fleet.length; Object.assign(mat.uniforms, { uMin: { value: new THREE.Vector3() }, uScale: { value: new THREE.Vector3(1, 1, 1) }, uBoats });
    const m = new THREE.Mesh(g, mat); m.name = 'boats'; m.frustumCulled = false; m.userData.noShadow = m.userData.gxOwn = true; life.root.add(m);
  }
  (ctx.services.noReflect ??= []).push(life.root, cables);

  const tLeaf: THREE.IUniform = { value: noise }, tLeafN: THREE.IUniform = { value: noise }, tLeafO: THREE.IUniform = { value: noise }, plant = (s: Slots) => mk(PLANT_VERT, PLANT_FRAG, { tLeaf, tLeafN, tLeafO, uCrown: { value: s.crown }, uSort: { value: s.sort }, uBark: { value: s.bark }, tSh: maps.b.t, uShM: maps.b.m }, { side: THREE.DoubleSide, alphaToCoverage: !low, defines: low ? { HARD: 1 } : {} });
  const grove = new Grove(); world.add(grove.root); await grove.load(ctx, idx.trees, plant, { mMap: tLeaf, mNrm: tLeafN, mOrm: tLeafO }).catch((e) => ctx.warn('skyline trees', e));

  // --- shadows of the far city: drawn once
  const sunX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), L.uniforms.gxSunDir.value).normalize(), sunY = new THREE.Vector3().crossVectors(L.uniforms.gxSunDir.value, sunX).normalize();
  const old = r.getRenderTarget(), oldAuto = r.autoClear;
  const shade = async (key: string, x: number[], y: number[], z: number[], size: number) => {
    const S = L.uniforms.gxSunDir.value as THREE.Vector3, c = new THREE.Vector3((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2), q = new THREE.Vector3(); let ex = 0, ey = 0, ez = 0;
    for (const a of x) for (const b of y) for (const d of z) { q.set(a, b, d).sub(c); ex = Math.max(ex, Math.abs(q.dot(sunX))); ey = Math.max(ey, Math.abs(q.dot(sunY))); ez = Math.max(ez, Math.abs(q.dot(S))); }
    const cam = new THREE.OrthographicCamera(-ex, ex, ey, -ey, 0, ez * 2 + 20); cam.position.copy(c).addScaledVector(S, ez + 10); cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(sunX, sunY, S)); cam.updateMatrixWorld(true);
    const d = new THREE.DepthTexture(size, size, THREE.UnsignedIntType); d.format = THREE.DepthFormat; d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter;
    const rt = new THREE.WebGLRenderTarget(size, size, { depthTexture: d, format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }), sc = new THREE.Scene();
    for (const n of city) if (SHADE[n] === key || (key === 'b' && n === 'city_river')) { const k = idx.chunks[n], m = new THREE.Mesh(geo[n], new THREE.ShaderMaterial({ name: 'skyline shadow', vertexShader: 'attribute vec4 aPos; uniform vec3 uMin; uniform vec3 uScale; void main() { gl_Position = projectionMatrix * viewMatrix * vec4(uMin + aPos.xyz * uScale, 1.); }', fragmentShader: 'void main() { gl_FragColor = vec4(1.); }', uniforms: { uMin: { value: v3(k.min) }, uScale: { value: v3(k.scale) } }, side: THREE.DoubleSide })); m.frustumCulled = false; sc.add(m); }
    if (key === 'b') { // tree crowns: lumps with holes, so that the lawns get dappled shade
      const ball = new THREE.IcosahedronGeometry(1, 2), im = new THREE.InstancedMesh(ball, new THREE.ShaderMaterial({ name: 'skyline crown shadow', side: THREE.DoubleSide, vertexShader: 'varying vec3 p; void main() { vec3 o = instanceMatrix[3].xyz, q = position; float a = sin(dot(q, vec3(4.7, 3.1, 5.3)) + o.x), b = sin(dot(q, vec3(-6.9, 7.7, 5.9)) + o.z * 1.7); vec4 w = instanceMatrix * vec4(q * (.86 + .15 * a + .09 * b), 1.); p = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: `varying vec3 p; ${NOISE} void main() { if (texture2D(tNoise, p.xz / 7.).g * .6 + texture2D(tNoise, vec2(p.x + p.z, p.y) / 3.1).g * .4 > .60) discard; gl_FragColor = vec4(1.); }`, uniforms: { tNoise: { value: noise } } }), idx.trees.length), M = new THREE.Matrix4();
      const half = [.33, .33, .55, .47, .01, .54, .60, .58, .01, .34, .01]; idx.trees.forEach((t, i) => { const b = (t[5] ?? 0) > 1, w = t[3] * half[t[5] ?? 0] * (t[7] ?? 1); im.setMatrixAt(i, M.makeScale(w, t[3] * (b ? .6 : .34), w).setPosition(t[0], t[1] + t[3] * (b ? .4 : .64), t[2])); }); im.frustumCulled = false; sc.add(im);
      const tall = idx.trees.filter((t) => (t[5] ?? 0) < 2), st = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), new THREE.ShaderMaterial({ name: 'skyline trunk shadow', side: THREE.DoubleSide, vertexShader: 'void main() { gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.); }', fragmentShader: 'void main() { gl_FragColor = vec4(1.); }' }), tall.length); tall.forEach((t, i) => st.setMatrixAt(i, M.makeScale(.3, t[3] * .6, .3).setPosition(t[0], t[1] + t[3] * .3, t[2]))); st.frustumCulled = false; sc.add(st);
    }
    r.setRenderTarget(rt); r.autoClear = false; r.clear(true, true, false); r.render(sc, cam); r.setRenderTarget(old); r.autoClear = oldAuto; sc.traverse((o: any) => o.material?.dispose());
    const m = maps[key]; m.t.value = d; m.m.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse); m.p.value.set(1, 1 / size, 2 * Math.max(ex, ey) / size, 0); await slicer.next();
  };
  const size = low ? 2048 : 4096; await shade('m', [-150, 2000], [-17, 540], [-2050, -200], size); await shade('b', [-900, 1300], [-17, 110], [-420, 900], size); maps[''].t.value = maps.m.t.value; // never read (p.x = 0), but the sampler needs a real depth texture

  // --- the city photographed once from the water, blurred the way ripples blur a mirror image
  const strip = async () => {
    const o: THREE.RenderTargetOptions = { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, depthBuffer: true, generateMipmaps: true };
    const raw = new THREE.WebGLRenderTarget(PANO.w * 2, PANO.h * 2, o), out = new THREE.WebGLRenderTarget(1024, 512, { ...o, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter }), sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(); cam.position.copy(PANO.eye); cam.updateMatrixWorld(true);
    for (const n of ['city_river', 'land_shore']) { const m = new THREE.Mesh(geo[n], farMat(n, true)); m.frustumCulled = false; sc.add(m); }
    const blur = new THREE.ShaderMaterial({ name: 'skyline mirror blur', uniforms: { t: { value: raw.texture } }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u; void main() { u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: /* glsl */`varying vec2 u; uniform sampler2D t; void main() {
      float row = floor(u.y * 4.), y = (fract(u.y * 4.) - .01) / .98; vec2 s = row < .5 ? vec2(.0008, .05) : row < 1.5 ? vec2(.0026, .125) : row < 2.5 ? vec2(.0063, .25) : vec2(.0158, .46); vec4 a = vec4(0.); float w = 0.;
      for (int j = -20; j <= 20; j++) for (int i = -4; i <= 4; i++) { vec2 k = vec2(float(i) / 4., float(j) / 20.) * 2.2, q = vec2(u.x, y) + k * s; float g = exp(-.5 * dot(k, k)); w += g; q.y = abs(q.y); if (q.y > 1. || q.x < 0. || q.x > 1.) continue; a += textureLod(t, q, row < .5 ? 1. : 1.6 + row * .6) * g; }
      gl_FragColor = a / w; }` }), qs = new THREE.Scene(), tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), blur); tri.frustumCulled = false; qs.add(tri);
    const wait = (s: THREE.Scene, rt: THREE.WebGLRenderTarget) => { const was = r.getRenderTarget(); r.setRenderTarget(rt); const p = r.compileAsync(s, cam); r.setRenderTarget(was); return p; }; await Promise.all([wait(sc, raw), wait(qs, out)]); await slicer.next();
    const was = r.getRenderTarget(), auto = r.autoClear, cc = new THREE.Color(), ca = r.getClearAlpha(); r.getClearColor(cc); r.autoClear = false; r.setClearColor(0, 0); r.setRenderTarget(raw); r.clear(true, true, false); r.render(sc, cam); r.setRenderTarget(out); r.clear(true, false, false); r.render(qs, cam); r.setRenderTarget(was); r.autoClear = auto; r.setClearColor(cc, ca);
    tPano.value = out.texture; raw.dispose(); blur.dispose(); sc.traverse((m: any) => m.material?.dispose());
  };
  // names for error messages
  root.traverse((o: any) => { if (o.material && !o.material.name) o.material.name = 'skyline ' + (o.name || 'part of ' + (o.parent?.name || 'life')); });
  await strip(); await (ctx.services.precompile?.(root) ?? r.compileAsync(root, ctx.camera, ctx.scene));

  // --- what the houses around the camera hide is not drawn: ENGINE's test ("is this box below the roof line?"), asked for squares of 150 m
  const strip8 = (y: number, z0: number, z1: number, x0: number, x1: number, step: number) => { const a: number[] = []; for (let x = x0; x < x1; x += step) a.push(x, z0, x + step, z1, y); return a; };
  const world3 = Object.fromEntries(world.children.map((o) => [o.name, o])), ask = (cells: number[]) => ({ cells, last: 0, on: true });
  const seen: Record<string, { cells: number[]; last: number; on: boolean }> = { ...Object.fromEntries(city.map((n) => [n, ask(idx.chunks[n].cells ?? [])])), river: ask([...strip8(-17, -5500, -16, -2800, 2800, 350), -5500, -5500, -2800, -16, -17, 2800, -5500, 5500, -16, -17]), park: ask(strip8(1.5, -310, -15.3, -700, 700, 100)) };
  const look = () => {
    const oc = ctx.services.worldView?.instancer?.occlusion as { hidden(x0: number, y1: number, z0: number, x1: number, z1: number): boolean } | undefined; if (!oc) { grove.update(ctx.camera); return; }
    for (const k in seen) {
      const s = seen[k], c = s.cells, n = c.length / 5; if (!n) continue; const open = (i: number) => !oc.hidden(c[i * 5], c[i * 5 + 4], c[i * 5 + 1], c[i * 5 + 2], c[i * 5 + 3]);
      s.on = open(s.last); for (let i = 0; !s.on && i < n; i++) if (open(i)) { s.on = true; s.last = i; }
    }
    for (const n of city) world3[n].visible = seen[n].on; world3.land_park.visible = seen.park.on || seen.land_park.on; river.visible = seen.river.on; cables.visible = seen.city_river.on || seen.park.on || seen.land_shore.on;
    life.root.visible = seen.river.on || seen.city_river.on; grove.ring.visible = seen.city_ring_w.on || seen.city_ring_e.on; grove.update(ctx.camera); grove.park.visible = grove.seen && seen.park.on;
  };
  // the renderer calls this for every picture just before it collects what to draw, after ENGINE has worked out the roof line for that camera
  const move = root.updateMatrixWorld.bind(root); root.updateMatrixWorld = (f) => { look(); move(f); };

  const px = new THREE.Vector2(); let redo = 0;
  const api = { uniforms: { ...shared, uW, uBoost, tPano }, life, world, grove, seen, redraw: strip }; (ctx.services as any).skyline = api;
  return {
    name: layer.name,
    update() {
      const dt = ctx.time.gameDt; T.value += dt; life.update(dt); for (const f of fleet) f.o.updateWorldMatrix(true, false);
      const s = ctx.services.renderScale ?? 1; r.getDrawingBufferSize(px); uPx.value.set(2 / (px.x * s), 2 / (px.y * s));
      // the sky picture may arrive after this layer: photograph the city again once it is there
      if (!redo && L.uniforms.gxEnvN.value > 0 && T.value > .5) { redo = 1; void strip(); }
    },
  };
};
export default create;
