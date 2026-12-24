// Roofs layer: turning fans near the camera, and stains that lie flat on the roofing. Owner: roofs.
import * as THREE from 'three';
import type { CreateLayerModule } from '../core/types';

/** Nodes this code draws itself. */
export const nodes = ['rotor', 'turbine_rotor'];
const GLOW = 1.1;                                              // light behind the wired glass of skylights
const MAX = 26, REACH = 48;                                   // copies per kind, metres
/** rotors.json: [kind (0 condenser fan, 1 wind turbine), x, y, z, scale]. */
type Spot = [number, number, number, number, number];

const create: CreateLayerModule = async (ctx, layer) => {
  ctx.scene.traverse((o) => {
    const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material | undefined; if (!m || Array.isArray(m)) return;
    if (/^X_roofs_wireglass/.test(m.name)) { const g = m as THREE.MeshStandardMaterial; if (g.emissive) { g.emissive.setRGB(1, .62, .27); g.emissiveMap = g.map; g.emissiveIntensity = GLOW; g.needsUpdate = true; } return; }   // lamps are on in the stairs below
    if (!/^X_roofs_decal/.test(m.name)) return;
    m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -10; m.depthWrite = false; mesh.renderOrder = -4; mesh.castShadow = false;
  });
  const spots: Spot[] = await fetch(layer.base + 'rotors.json').then((r) => (r.ok ? r.json() : [])).catch(() => []);
  const kinds = ['rotor', 'turbine_rotor'].map((n, k) => {
    const src = layer.node(n), list = spots.filter((s) => s[0] === k), parts: THREE.InstancedMesh[] = [];
    src?.updateMatrixWorld(true);
    src?.traverse((o) => {
      const s = o as THREE.Mesh; if (!s.isMesh || Array.isArray(s.material)) return;
      const m = new THREE.InstancedMesh(s.geometry, s.material, MAX); m.count = 0; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; m.userData.local = s.matrixWorld.clone(); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.matrixAutoUpdate = false;
      parts.push(m); layer.root.add(m);
    });
    return { list, parts, speed: k ? 1.7 : 5.2, near: [] as { s: Spot; i: number }[] };
  });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3();
  let t = 0, wait = 0;
  return {
    name: layer.name,
    update() {
      const dt = ctx.time.gameDt, c = ctx.camera.position; t += dt; wait -= Math.max(dt, 1 / 240);
      if (wait <= 0) {
        wait = .4;
        for (const k of kinds) {
          k.near = k.list.map((s, i) => ({ s, i, d: (s[1] - c.x) ** 2 + (s[2] - c.y) ** 2 + (s[3] - c.z) ** 2 })).filter((a) => a.d < REACH * REACH).sort((a, b) => a.d - b.d).slice(0, MAX);
        }
      }
      for (const k of kinds) for (const m of k.parts) {
        m.count = k.near.length; m.visible = m.count > 0; if (!m.visible) continue;
        k.near.forEach(({ s, i }, n) => {
          // Every third condenser is switched off, the others run at slightly different speeds.
          const run = k.speed > 3 && i % 3 === 0 ? 0 : 1 + ((i * 37) % 10) / 14;
          q.setFromAxisAngle(up, i * 1.3 + t * k.speed * run); m4.compose(p.set(s[1], s[2], s[3]), q, sc.setScalar(s[4])).multiply(m.userData.local); m.setMatrixAt(n, m4);
        });
        m.instanceMatrix.needsUpdate = true;
      }
    },
  };
};
export default create;
