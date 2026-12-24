// Sun shadows: one large map of the whole district drawn once, one small sharp map that follows the robot. Owner: render.
import * as THREE from 'three';
import { U } from './uniforms';
import { pass, draw } from './fsq';
import { depthMaterialFor } from './patch';

/** Layer with every static caster (filled by the world loader). */
export const STATIC_LAYER = 1;
const AREA = { x: [-150, 150], z: [-20, 235], y: [-1, 34] };   // casters around the playable bounds matter too
/** Near map: this many metres around a point ahead of the camera, redrawn when that point has moved NEAR_STEP. */
const SLICES = 4, NEAR = 46, NEAR_STEP = 5.5, NEAR_RANGE = 150, CELL = 40;
const DYN_SIZE = 9, DYN_RANGE = 160;

export class SunShadows {
  private cam = new THREE.OrthographicCamera(); private dcam = new THREE.OrthographicCamera();
  private rt: THREE.WebGLRenderTarget | null = null; private brt!: THREE.WebGLRenderTarget; private drt: THREE.WebGLRenderTarget;
  private copy: THREE.ShaderMaterial; private dscene = new THREE.Scene();
  private dyn = new Map<THREE.Object3D, THREE.Object3D[]>();
  private bias = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
  private X = new THREE.Vector3(); private Y = new THREE.Vector3(); private L = new THREE.Vector3();
  dirty = true; size: number; lastMs = 0; casters = 0; dynCasters = 0; nearDraws = 0;
  private parts: THREE.Scene[] = []; private weight: number[] = []; private fresh: THREE.Object3D[] = []; private far: { ex: number; ey: number; range: number } | null = null;
  private nrt: THREE.WebGLRenderTarget[]; private nback = 0; private nstep = -1; private ncam = new THREE.OrthographicCamera(); private nearAt = new THREE.Vector2(1e9, 1e9); private nearDirty = true; private nearLive = false;
  area = AREA;
  /** The city hands over its casters ready to draw, one draw per material (engine, core/world/instancer.ts): for this camera, one layer or all (null), one quarter of the picture or all (-1). */
  city: ((cam: THREE.Camera, depthFor: typeof depthMaterialFor, layer: string | null, quarter: number) => THREE.Scene | null) | null = null;
  readonly depthFor = depthMaterialFor;
  private arrived: { layer: string; quarter: number }[] = [];
  /** A layer of the city has arrived: put it on the big map, a quarter per frame. */
  addCity(layer: string) { for (let quarter = 0; quarter < 4; quarter++) this.arrived.push({ layer, quarter }); }

  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, quality: string) {
    this.size = quality === 'low' ? 4096 : 8192;
    this.size = Math.min(this.size, r.capabilities.maxTextureSize);
    const n = quality === 'low' ? 512 : 1024;
    this.drt = this.target(n, n); const nn = quality === 'low' ? 2048 : 4096; this.nrt = [this.target(nn, nn, true), this.target(nn, nn, true)];
    for (let i = 0; i < SLICES; i++) { const s = new THREE.Scene(); s.matrixWorldAutoUpdate = false; this.parts.push(s); this.weight.push(0); }
    this.copy = pass(/* glsl */`uniform highp sampler2D t; uniform int k; void main() { ivec2 p = ivec2(gl_FragCoord.xy) * k; float a = texelFetch(t, p, 0).r, b = texelFetch(t, p + ivec2(k / 2), 0).r; gl_FragColor = vec4(min(a, b), 0., 0., 1.); }`,
      { t: { value: null }, k: { value: 2 } }); this.copy.name = 'render shadow outline';
    for (const s of [this.dscene]) s.matrixWorldAutoUpdate = false;
    // light space basis
    this.L.copy(U.gxSunDir.value);
    this.X.crossVectors(new THREE.Vector3(0, 1, 0), this.L).normalize(); this.Y.crossVectors(this.L, this.X).normalize();
    U.gxShX.value.copy(this.X); U.gxShY.value.copy(this.Y);
    U.gxShDP.value.set(1 / DYN_SIZE, 1 / DYN_SIZE, DYN_RANGE, 0);
  }
  private target(w: number, h: number, small = false) {
    const d = new THREE.DepthTexture(w, h, small ? THREE.UnsignedShortType : THREE.UnsignedIntType); d.format = THREE.DepthFormat; d.compareFunction = THREE.LessEqualCompare;
    d.minFilter = d.magFilter = THREE.LinearFilter;
    return new THREE.WebGLRenderTarget(w, h, { depthTexture: d, format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  }
  private orient(cam: THREE.OrthographicCamera, centre: THREE.Vector3, back: number) {
    cam.position.copy(centre).addScaledVector(this.L, back);
    const m = new THREE.Matrix4().makeBasis(this.X, this.Y, this.L); cam.quaternion.setFromRotationMatrix(m); cam.updateMatrixWorld(true);
  }
  /** A light-weight copy of a caster with a depth-only material. Shares buffers and matrices. */
  private proxy(o: any, forDyn: boolean): THREE.Object3D | null {
    if (!o.isMesh || o.userData.noShadow) return null;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const dm = mats.map((m: THREE.Material) => depthMaterialFor(m)); if (dm.every((m: any) => !m)) return null;
    const mat = Array.isArray(o.material) ? dm.map((m: any) => m ?? HIDDEN) : dm[0];
    let p: any;
    if (o.isInstancedMesh) { p = new THREE.InstancedMesh(o.geometry, mat, 0); p.instanceMatrix.array = o.instanceMatrix.array; p.instanceMatrix = o.instanceMatrix; p.count = o.count; }
    else if (o.isSkinnedMesh) { p = new THREE.SkinnedMesh(o.geometry, mat); p.skeleton = o.skeleton; p.bindMatrix = o.bindMatrix; p.bindMatrixInverse = o.bindMatrixInverse; p.bindMode = o.bindMode; p.frustumCulled = false; }
    else if (o.isBatchedMesh) return null;
    else { p = new THREE.Mesh(o.geometry, mat); if (o.morphTargetInfluences) { p.morphTargetInfluences = o.morphTargetInfluences; p.morphTargetDictionary = o.morphTargetDictionary; } }
    p.matrixAutoUpdate = false; p.matrixWorldAutoUpdate = false; p.matrixWorld = o.matrixWorld;
    if (forDyn) { p.frustumCulled = false; p.userData.src = o; }
    return p;
  }
  addDynamic(root: THREE.Object3D) { this.dyn.set(root, []); this.rescan(root); }
  removeDynamic(root: THREE.Object3D) { for (const p of this.dyn.get(root) ?? []) this.dscene.remove(p); this.dyn.delete(root); }
  private rescan(root: THREE.Object3D) {
    for (const p of this.dyn.get(root) ?? []) this.dscene.remove(p);
    const list: THREE.Object3D[] = [];
    root.traverse((o) => { const p = this.proxy(o, true); if (p) { list.push(p); this.dscene.add(p); } });
    this.dyn.set(root, list); root.userData.gxCount = this.count(root);
  }
  private count(root: THREE.Object3D) { let n = 0; root.traverse(() => { n++; }); return n; }
  dynamicRoots() { return [...this.dyn.keys()]; }
  isDynamic(o: THREE.Object3D | null) { for (; o; o = o.parent) if (this.dyn.has(o)) return true; return false; }

  /** Big instanced casters are cut into ground cells, so the near map only draws what stands near. */
  private kept = new WeakMap<object, { n: number; v: number; mat: unknown; list: THREE.Object3D[] }>();
  private split(o: any): THREE.Object3D[] {
    const k = this.kept.get(o), n = o.count ?? 1, v = o.instanceMatrix?.version ?? 0;
    if (k && k.n === n && k.v === v && k.mat === o.material) return k.list;
    if (k) for (const p of k.list) if ((p as any).isInstancedMesh && (p as any).instanceMatrix !== o.instanceMatrix) (p as any).dispose();
    const list = this.cut(o); this.kept.set(o, { n, v, mat: o.material, list }); return list;
  }
  private cut(o: any): THREE.Object3D[] {
    const p: any = this.proxy(o, false); if (!p) return [];
    if (!p.isInstancedMesh || o.count < 24) return [p];
    const A = o.instanceMatrix.array as Float32Array, w = o.matrixWorld.elements, cells = new Map<string, number[]>();
    for (let i = 0; i < o.count; i++) { const x = A[i * 16 + 12], y = A[i * 16 + 13], z = A[i * 16 + 14], X = w[0] * x + w[4] * y + w[8] * z + w[12], Z = w[2] * x + w[6] * y + w[10] * z + w[14], k = `${Math.floor(X / CELL)},${Math.floor(Z / CELL)}`; let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(i); }
    const out: THREE.Object3D[] = [];
    for (const l of cells.values()) {
      const m: any = new THREE.InstancedMesh(o.geometry, p.material, l.length), B = m.instanceMatrix.array as Float32Array;
      l.forEach((i, k) => { for (let j = 0; j < 16; j++) B[k * 16 + j] = A[i * 16 + j]; });
      m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.matrixWorld = o.matrixWorld; m.computeBoundingSphere(); out.push(m);
    }
    return out;
  }
  private wants(o: any) { return o.isMesh && !o.userData.gxOwn && (o.layers.mask & (1 << STATIC_LAYER) || (o.castShadow && o.visible && !o.isInstancedMesh && !this.isDynamic(o))); }

  /** Draw only these new casters on top of the map we have. */
  add(objs: THREE.Object3D | THREE.Object3D[]) { this.fresh.push(...(Array.isArray(objs) ? objs : [objs])); }

  private drawFar(what: THREE.Scene[], clear: boolean, layer?: string | null, quarter = -1) {
    const r = this.r, A = this.area, cam = this.cam;
    if (!this.far) { // fit the light rectangle to the district
      const c = new THREE.Vector3((A.x[0] + A.x[1]) / 2, (A.y[0] + A.y[1]) / 2, (A.z[0] + A.z[1]) / 2), q = new THREE.Vector3(); let ex = 0, ey = 0, ez = 0;
      for (const x of A.x) for (const y of A.y) for (const z of A.z) { q.set(x, y, z).sub(c); ex = Math.max(ex, Math.abs(q.dot(this.X))); ey = Math.max(ey, Math.abs(q.dot(this.Y))); ez = Math.max(ez, Math.abs(q.dot(this.L))); }
      const range = ez * 2 + 60; cam.left = -ex; cam.right = ex; cam.top = ey; cam.bottom = -ey; cam.near = 0; cam.far = range; this.orient(cam, c, ez + 50); cam.updateProjectionMatrix(); this.far = { ex, ey, range };
    }
    this.rt ??= this.target(this.size, this.size, true);
    what.forEach((s, i) => this.shoot(s, cam, this.rt!, clear && i === 0));
    if (layer !== undefined) { const c = this.city?.(cam, depthMaterialFor, layer, quarter); if (c) this.shoot(c, cam, this.rt, clear && !what.length); }
    // coarser copy that can be read as plain numbers, for the blocker search
    const h = this.size / 2, old = r.getRenderTarget();
    this.brt ??= new THREE.WebGLRenderTarget(h, h, { format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const gl = r.getContext() as WebGL2RenderingContext, dt = this.rt.depthTexture!, tex = (r.properties.get(dt) as any).__webglTexture;
    const par = (cmp: boolean) => { r.state.bindTexture(gl.TEXTURE_2D, tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, cmp ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE); const f = cmp ? gl.LINEAR : gl.NEAREST; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f); };
    par(false); this.copy.uniforms.t.value = dt; draw(r, this.copy, this.brt); par(true); r.setRenderTarget(old);
    U.gxShS.value = dt; U.gxShB.value = this.brt.texture;
    U.gxShSM.value.copy(this.bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const f = this.far!; U.gxShSP.value.set(1 / (2 * f.ex), 1 / (2 * f.ey), f.range, Math.max(2 * f.ex, 2 * f.ey) / this.size);
  }
  private shoot(what: THREE.Scene, cam: THREE.Camera, rt: THREE.WebGLRenderTarget, clear = true) {
    const r = this.r, old = r.getRenderTarget(), ac = r.autoClear; r.autoClear = false;
    r.setRenderTarget(rt); if (clear) r.clear(true, true, false); r.render(what, cam); r.setRenderTarget(old); r.autoClear = ac;
  }
  /** Casters are dealt out evenly over a few scenes, so a redraw of the near map can be spread over as many frames. */
  private keep(p: THREE.Object3D) {
    const g = (p as THREE.Mesh).geometry, n = ((g.index?.count ?? g.attributes.position?.count ?? 0) * ((p as THREE.InstancedMesh).count ?? 1)) + 3000; let k = 0;
    for (let i = 1; i < SLICES; i++) if (this.weight[i] < this.weight[k]) k = i;
    this.weight[k] += n; this.parts[k].add(p); this.casters++;
  }
  private rebuild() {
    for (const s of this.parts) s.clear(); this.weight.fill(0); this.casters = 0; this.fresh = []; this.scene.updateMatrixWorld();
    this.scene.traverse((o: any) => { if (this.wants(o)) for (const p of this.split(o)) this.keep(p); });
    this.arrived.length = 0; if (this.casters || this.city) this.drawFar(this.parts, true, null); this.nearDirty = true;
  }
  private addFresh() {
    const list = this.fresh; this.fresh = []; const extra = new THREE.Scene(); extra.matrixWorldAutoUpdate = false;
    for (const root of list) { root.updateWorldMatrix(true, true); root.traverse((o: any) => { if (this.wants(o)) for (const p of this.split(o)) extra.add(p); }); }
    if (!extra.children.length) return;
    this.drawFar([extra], !this.far); for (const p of [...extra.children]) this.keep(p); this.nearDirty = true;
  }
  /** One frame's share of the near map: a quarter of the loose casters, and the city in one quarter of the picture. */
  private nearSlice(d: THREE.Camera, at: THREE.WebGLRenderTarget) {
    const k = this.nstep++; this.shoot(this.parts[k], d, at, k === 0); const c = this.city?.(d, depthMaterialFor, null, k); if (c) this.shoot(c, d, at, false);
  }
  /** The sharp map around the view. Cheap: only cells that touch it are drawn, and only every few metres. */
  private near(camera: THREE.Camera) {
    if (!this.casters && !this.city) return;
    const e = camera.matrixWorld.elements, c = FOCUS.set(e[12] - e[8] * 15, 0, e[14] - e[10] * 15); c.y = Math.max(0, e[13] - e[9] * 15);
    const u = c.dot(this.X), v = c.dot(this.Y), d = this.ncam, off = Math.hypot(u - this.nearAt.x, v - this.nearAt.y), at = this.nrt[this.nback], texel = NEAR / at.width;
    const now = off > NEAR * .4 || !this.nearLive;   // a jump: all of it in this frame
    if (now || this.nstep < 0) {   // start a new one
      if (!now && !this.nearDirty && off < NEAR_STEP) return;
      const h = NEAR / 2, x = Math.round(u / texel) * texel, y = Math.round(v / texel) * texel; this.nearAt.set(x, y); this.nearDraws++;
      d.left = d.bottom = -h; d.right = d.top = h; d.near = 0; d.far = NEAR_RANGE; d.updateProjectionMatrix();
      const z = c.dot(this.L); c.copy(this.X).multiplyScalar(x).addScaledVector(this.Y, y).addScaledVector(this.L, z); this.orient(d, c, NEAR_RANGE * .55);
      this.nearDirty = false; this.nstep = 0;
      if (now) { while (this.nstep < SLICES) this.nearSlice(d, at); }
    }
    if (this.nstep < SLICES) { this.nearSlice(d, at); if (this.nstep < SLICES) return; }
    this.nstep = -1; this.nback ^= 1; this.nearLive = true;
    U.gxShN.value = at.depthTexture; U.gxShNM.value.copy(this.bias).multiply(d.projectionMatrix).multiply(d.matrixWorldInverse); U.gxShNP.value.set(1 / NEAR, 1 / NEAR, NEAR_RANGE, texel);
  }

  update(focus: THREE.Vector3, camera: THREE.Camera) {
    if (this.dirty) { const t0 = performance.now(); this.dirty = false; this.rebuild(); this.lastMs = performance.now() - t0; }
    else if (this.fresh.length) this.addFresh();
    else if (this.arrived.length) { const a = this.arrived.shift()!; this.drawFar([], !this.far, a.layer, a.quarter); if (!this.arrived.length) this.nearDirty = true; }
    this.near(camera);
    // moving casters
    let n = 0;
    for (const root of this.dyn.keys()) { const c = this.count(root); if (c !== root.userData.gxCount) this.rescan(root); }
    for (const [root, list] of this.dyn) {
      let vis = true; for (let o: THREE.Object3D | null = root; o; o = o.parent) if (!o.visible) vis = false;
      for (const p of list) { const s = p.userData.src as THREE.Object3D; let v = vis && !!root.parent; for (let o: THREE.Object3D | null = s; v && o && o !== root; o = o.parent) if (!o.visible) v = false; p.visible = v; if (v) n++; if ((s as any).isInstancedMesh) (p as any).count = (s as any).count; }
    }
    this.dynCasters = n;
    if (!n) { U.gxShDP.value.w = 0; return; }
    const d = this.dcam, half = DYN_SIZE / 2, texel = DYN_SIZE / this.drt.width;
    d.left = d.bottom = -half; d.right = d.top = half; d.near = 0; d.far = DYN_RANGE; d.updateProjectionMatrix();
    // move in whole texels so the edge never shimmers
    const c = FOCUS.copy(focus); c.y += .85;
    const fx = Math.round(c.dot(this.X) / texel) * texel, fy = Math.round(c.dot(this.Y) / texel) * texel, fz = c.dot(this.L);
    c.copy(this.X).multiplyScalar(fx).addScaledVector(this.Y, fy).addScaledVector(this.L, fz);
    this.orient(d, c, 20);
    this.shoot(this.dscene, d, this.drt);
    U.gxShD.value = this.drt.depthTexture;
    U.gxShDM.value.copy(this.bias).multiply(d.projectionMatrix).multiply(d.matrixWorldInverse);
    U.gxShDP.value.w = texel; U.gxShDQ.value.x = 20 / DYN_RANGE;
  }
}
const FOCUS = new THREE.Vector3();
const HIDDEN = new THREE.MeshBasicMaterial({ visible: false });
