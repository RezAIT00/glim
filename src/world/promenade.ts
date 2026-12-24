// Promenade layer: the stream of cars on the two highway decks and Furman Street below the railing. Owner: streets.
import * as THREE from 'three';
import type { CreateLayerModule } from '../core/types';

// z of the lane middle, height, direction, speed (m/s), mean gap (m)
const LANES: [number, number, number, number, number][] = [
  [-3.05, -4.48, 1, 17.5, 30], [-0.35, -4.48, 1, 20, 38],
  [-8.3, -9.71, -1, 16, 27], [-5.45, -9.71, -1, 19, 31], [-2.65, -9.71, -1, 22, 44],
  [-11.4, -14.08, 1, 9, 95], [-13.5, -14.08, -1, 10, 110],
];
const KINDS = ['sedan_a', 'sedan_b', 'suv', 'compact', 'oldwagon', 'pickup', 'w151_van', 'willow_truck'];   // cars of the PROPS kit
const MIX = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 4, 5, 5, 6, 7];      // how often each kind comes by
const CAR_LOD = '_L2';                    // the coarsest version every car of the PROPS kit has; only names that exist may be asked for, a missing one is an error in the console
/** Nodes this code draws itself. */
export const nodes = ['flag', ...KINDS.flatMap((k) => [k + CAR_LOD, `${k}_paint${CAR_LOD}`])];
const HALF = 330, SEEN = 46;             // half length of the stream; from further inland than SEEN metres the deck hides it
const BOX = [0xc9bfa6, 0x6f8577, 0x8c4f3c, 0x8297a5, 0xc6a455, 0xb7b6ae], BAND = [0x23364a, 0x5a1f1b, 0x26392c, 0x2b2b2d];   // boxes of the lorries: colour and stripe
const VAN = [0xd6d4cc, 0xb9bcbe, 0xc9c3b4, 0x93a0a8, 0xdedcd4];   // delivery vans are light
const PAINT = [0x8f949a, 0xd9dad8, 0x1c1e21, 0x33373d, 0xb9bcbe, 0x5b1d1c, 0x24364f, 0x6d6f70, 0xc9c3b4, 0x3a4a3f, 0xe0a21a];

/** The box of a lorry: its front wall moves back, so that a gap opens behind the cab; road dirt from below and at the back, rain dirt on the roof. */
function boxDirt(m: THREE.Mesh, g: THREE.BufferGeometry) {
  const P = m.geometry.attributes.position, N = m.geometry.attributes.normal, C = m.geometry.attributes.color, pos = new Float32Array(P.count * 3), col = new Float32Array(P.count * C.itemSize), v = new THREE.Vector3(), inv = m.matrixWorld.clone().invert();
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); const low = Math.max(0, 1 - (v.y - 0.8) / 1.5), back = Math.max(0, (v.z - 2.4) / 1.3), roof = N.getY(i) > 0.7 ? 1 : 0, r = 0.5 + 0.5 * Math.sin(v.z * 7.3 + v.x * 11.1);
    if (v.z < -1.45) v.z = Math.max(v.z, -1.46);
    v.applyMatrix4(inv).toArray(pos, i * 3); for (let k = 0; k < C.itemSize; k++) col[i * C.itemSize + k] = C.getComponent(i, k);
    col[i * C.itemSize] = Math.min(col[i * C.itemSize], 1 - 0.35 * low); col[i * C.itemSize + 1] = Math.min(1, 0.28 + 0.5 * low + 0.25 * back + roof * (0.25 + 0.25 * r));
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, C.itemSize));
}
/** Dark frame in the gap behind the cab and a stripe along both sides, in metres of the lorry. */
function boxTrim(size: number) {
  const gap = new THREE.BoxGeometry(1.75, 1.5, 0.16).translate(0, 1.42, -1.6), parts = [gap, ...[-1, 1].map((s) => new THREE.PlaneGeometry(4.9, 0.34).rotateY((s * Math.PI) / 2).translate(s * 1.156, 1.62, 1.12))];
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  parts.forEach((p, q) => { const o = pos.length / 3; pos.push(...p.attributes.position.array); nor.push(...p.attributes.normal.array); uv.push(...p.attributes.uv.array); idx.push(...[...p.index!.array].map((i) => i + o)); for (let i = 0; i < p.attributes.position.count; i++) col.push(...[q ? 1 : 0.05, q ? 0.45 : 0.8, 0.5, 1].slice(0, size)); p.dispose(); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, size)); g.setIndex(idx); return g;
}

/** Roof of a van or a lorry box, seen from right above at the railing: dirty white sheet with thin ribs across, rain dirt between them, rust at the ribs and edges. */
function roofSheet(half: number, z0: number, z1: number, y: number, rib: number, step: number, size: number) {
  const X = [-half - 0.02], Z = [z0 - 0.02], nx = Math.round(half / 0.045); for (let i = 0; i <= nx; i++) X.push(-half + (2 * half * i) / nx); X.push(half + 0.02);
  const ribs: number[] = []; for (let z = rib; z < z1 - 0.05; z += step) ribs.push(z);
  for (let z = z0; z < z1 - 0.02; z += 0.09) if (!ribs.some((q) => Math.abs(q - z) < 0.06)) Z.push(z); for (const q of ribs) Z.push(q - 0.026, q - 0.011, q + 0.011, q + 0.026); Z.push(z1, z1 + 0.02); Z.sort((a, b) => a - b);
  const wave = (x: number, z: number, k: number) => 0.5 + 0.25 * (Math.sin(x * 2.3 * k + 1.7 * Math.sin(z * 1.9 * k)) + Math.sin(z * 3.1 * k + 1.3 * Math.sin(x * 3.7 * k + 2))), white = new THREE.Color(0xb9b7ae), rust = new THREE.Color(0x7d5a40), c = new THREE.Color();
  const pos: number[] = [], uv: number[] = [], col: number[] = [], tint: number[] = [], idx: number[] = [];
  Z.forEach((z, j) => X.forEach((x, i) => {
    const skirt = i === 0 || j === 0 || i === X.length - 1 || j === Z.length - 1, near = Math.min(...ribs.map((q) => Math.abs(q - z))), edge = Math.min(half - Math.abs(x), z - z0, z1 - z), top = near < 0.02;
    const old = Math.max(0, wave(x, z, 2.1) * wave(x + 4, z, 5.3) - 0.42) * 3 * (near < 0.1 || edge < 0.12 ? 1 : 0.25), dirt = 0.25 + 0.45 * wave(x, z, 1.1) * wave(x, z, 3.7) + (near < 0.05 && !top ? 0.25 : 0) + (edge < 0.1 ? 0.15 : 0);
    pos.push(x, y + (skirt ? -0.05 : top ? 0.012 : 0), z); uv.push(x, z); col.push(...[near < 0.05 && !top ? 0.8 : 1, Math.min(1, dirt), 0.5, 1].slice(0, size)); c.copy(white).multiplyScalar(0.86 + 0.24 * wave(x, z, 0.9)).lerp(rust, Math.min(0.85, old)); tint.push(c.r, c.g, c.b, 1);
    if (i && j) { const n = X.length, a = j * n + i; idx.push(a - n - 1, a - 1, a, a - n - 1, a, a - n); }
  }));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, size)); g.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 4)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/** The flag on the pole in the beds: a sheet of 25 x 9 points in a light wind from the river. */
function flag(layer: Parameters<CreateLayerModule>[1]) {
  const node = layer.node('flag'); let mesh: THREE.Mesh | null = null; node?.traverse((o) => { if ((o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; }); if (!node || !mesh) return null;
  const m = mesh as THREE.Mesh, g = (m.geometry = m.geometry.clone()), P = g.attributes.position, N = g.attributes.normal, base = Float32Array.from({ length: P.count * 3 }, (_, i) => (i % 3 === 0 ? P.getX(i / 3) : i % 3 === 1 ? P.getY((i - 1) / 3) : 0));
  const pos = new Float32Array(P.count * 3), nor = new Float32Array(P.count * 3); g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.1, -0.8, 0), 2); void N; node.position.set(63.04, 11.3, 9); node.rotation.set(0, -0.62, 0); m.castShadow = false; layer.root.add(node);
  return (t: number) => {
    for (let i = 0; i < P.count; i++) {
      const x = base[i * 3], y = base[i * 3 + 1], u = x / 2.3, a = 0.17 * u, p = x * 3.1 - t * 4.2 + y * 0.8, q = x * 6.3 - t * 6.9 - y * 1.7, z = a * Math.sin(p) + 0.05 * u * Math.sin(q), dz = a * 3.1 * Math.cos(p) + 0.05 * u * 6.3 * Math.cos(q) + 0.074 * Math.sin(p), l = Math.hypot(dz, 1);
      pos[i * 3] = x * 0.95; pos[i * 3 + 1] = y - 0.34 * u * u + 0.03 * Math.sin(t * 1.3) * u; pos[i * 3 + 2] = z; nor[i * 3] = -dz / l; nor[i * 3 + 1] = 0; nor[i * 3 + 2] = 1 / l;
    }
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
  };
}

const create: CreateLayerModule = (ctx, layer) => {
  const wave = flag(layer); wave?.(0);
  const kinds = KINDS;
  const low = ctx.store.settings.quality === 'low', cars: { x: number; z: number; y: number; d: number; v: number; kind: number; slot: number }[] = [];
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const count = kinds.map(() => 0), tints: THREE.Color[][] = kinds.map(() => []);
  for (const [z, y, d, v, gap] of LANES) {
    const n = Math.max(1, Math.floor((2 * HALF) / (gap * (low ? 2 : 1)))), step = (2 * HALF) / n;
    for (let i = 0; i < n; i++) {        // one speed per lane, so nobody ever touches
      const k = MIX[Math.floor(rnd() * MIX.length)]; cars.push({ x: -HALF + (i + 0.5 + (rnd() - 0.5) * 0.62) * step, z: z + (rnd() - 0.5) * 0.3, y, d, v, kind: k, slot: count[k]++ });
      const list = KINDS[k] === 'w151_van' ? VAN : PAINT; tints[k].push(new THREE.Color(list[Math.floor(rnd() * list.length)]));
    }
  }
  const group = new THREE.Group(); group.name = 'traffic'; layer.root.add(group);
  const sets: { mesh: THREE.InstancedMesh; kind: number; local: THREE.Matrix4 }[] = [];
  let sheet: THREE.Material | null = null; layer.node('willow_truck' + CAR_LOD)?.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).name.startsWith('M_metal_painted')) sheet = m.material as THREE.Material; });
  kinds.forEach((name, k) => {
    if (!count[k]) return;
    for (const part of [name, `${name}_paint`]) {
      const node = layer.node(part + CAR_LOD); if (!node) continue;
      node.position.set(0, 0, 0); node.rotation.set(0, 0, 0); node.scale.set(1, 1, 1); node.updateMatrixWorld(true);
      node.traverse((o) => {
        const m = o as THREE.Mesh; if (!m.isMesh) return;
        const g = new THREE.BufferGeometry(); g.setIndex(m.geometry.index); for (const [n, a] of Object.entries(m.geometry.attributes)) g.setAttribute(n, a);   // same buffers, own paint colours
        g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(tints[k].flatMap((c) => (part.endsWith('_paint') ? [c.r, c.g, c.b, 1] : [1, 1, 1, 1]))), 4));
        const add = (geo: THREE.BufferGeometry, local: THREE.Matrix4, mat: THREE.Material | THREE.Material[] = m.material) => {
          const im = new THREE.InstancedMesh(geo, mat, count[k]); im.name = part; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          group.add(im); sets.push({ mesh: im, kind: k, local });
        };
        if (part === 'willow_truck' && (m.material as THREE.Material).name.startsWith('M_metal_painted') && m.geometry.attributes.color) {
          const paint = (list: number[], step: number) => new THREE.InstancedBufferAttribute(new Float32Array(tints[k].flatMap((_, i) => { const c = new THREE.Color(list[(i * step) % list.length]); return [c.r, c.g, c.b, 1]; })), 4);
          boxDirt(m, g); g.setAttribute('aTint', paint(BOX, 1)); const trim = boxTrim(m.geometry.attributes.color.itemSize); trim.setAttribute('aTint', paint(BAND, 3)); add(trim, new THREE.Matrix4());
          add(roofSheet(1.12, -1.44, 3.68, 3.392, -1.2, 0.6, m.geometry.attributes.color.itemSize), new THREE.Matrix4());
        }
        if (part === 'w151_van_paint' && sheet) add(roofSheet(0.93, -1.66, 2.6, 2.612, -1.55, 0.5, 4), new THREE.Matrix4(), sheet);
        add(g, m.matrixWorld.clone());
      });
    }
  });
  // Where the last picture was taken from. ctx.camera in update() is still the player's camera, also when a test view or a cutscene shows another place.
  const eye = new THREE.Vector3(0, 1e6, 0), mark = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  mark.name = 'traffic eye'; mark.frustumCulled = false; mark.geometry.setDrawRange(0, 0); mark.onBeforeRender = (_r, _s, cam) => { if (cam === ctx.camera) eye.setFromMatrixPosition(cam.matrixWorld); }; layer.root.add(mark);
  const M = new THREE.Matrix4(), T = new THREE.Matrix4(); let t = 0;
  return {
    name: layer.name,
    update() {
      t += ctx.time.gameDt; const c = ctx.camera.position;
      if (wave && Math.min(Math.hypot(c.x - 63, c.z - 9), Math.hypot(eye.x - 63, eye.z - 9)) < 140) wave(t);
      const on = (c.z < SEEN && c.y < 60) || (eye.z < SEEN && eye.y < 60); group.visible = on; if (!on) return;
      for (let s = 0; s < sets.length; s++) {
        const S = sets[s], out = S.mesh.instanceMatrix.array as Float32Array;
        for (let i = 0; i < cars.length; i++) {
          const q = cars[i]; if (q.kind !== S.kind) continue;
          let x = (q.x + q.d * q.v * t + HALF) % (2 * HALF); if (x < 0) x += 2 * HALF; x -= HALF;
          // the cars of the kit look along -z or +z; a quarter turn puts them into the lane
          M.set(0, 0, -q.d, x, 0, 1, 0, q.y, q.d, 0, 0, q.z, 0, 0, 0, 1); T.multiplyMatrices(M, S.local); T.toArray(out, q.slot * 16);
        }
        S.mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
};
export default create;
