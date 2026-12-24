// Route layer: strings of warm bulbs over the dark places of the way (the lane, the gardens). No colliders. Owner: level.
import * as THREE from 'three';
import type { CreateLayerModule } from '../core/types';

/** Nodes this code draws itself: none. */
export const nodes: string[] = [];
/** lights.json, written by pipeline/level/build.mjs from level.mjs. strings: hooks [x, y, z] of each cable. glows: [x, y, z, strength, reach]. */
interface Lights { strings: [number, number, number][][]; glows: [number, number, number, number, number][] }
const WARM = new THREE.Color(1, 0.5, 0.15), STEP = 0.72, SAG = 0.075;   // metres between bulbs, slack as a share of the span
const NEAR = 17, MAX = 64;   // bulbs closer than this (metres) get the round model, at most so many at once

const create: CreateLayerModule = async (ctx, layer) => {
  const data: Lights | null = await fetch(layer.base + 'lights.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!data) return { name: layer.name };
  const bulbs: THREE.Vector3[] = [], tubes: number[] = [], index: number[] = [], a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), side = new THREE.Vector3();
  const at = (t: number, sag: number) => p.lerpVectors(a, b, t).setY(a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t));
  for (const hooks of data.strings) for (let k = 1; k < hooks.length; k++) {
    a.fromArray(hooks[k - 1]); b.fromArray(hooks[k]); const l = a.distanceTo(b), sag = l * SAG, n = Math.max(2, Math.round(l / STEP)), R = 0.0055;
    side.set(-(b.z - a.z), 0, b.x - a.x).normalize().multiplyScalar(R);
    for (let i = 0; i <= n; i++) {        // the cable: a thin three-sided tube
      at(i / n, sag); const o = tubes.length / 3; tubes.push(p.x + side.x, p.y - R * 0.6, p.z + side.z, p.x - side.x, p.y - R * 0.6, p.z - side.z, p.x, p.y + R, p.z);
      if (i) for (let e = 0; e < 3; e++) { const f = (e + 1) % 3; index.push(o - 3 + e, o + e, o - 3 + f, o - 3 + f, o + e, o + f); }
    }
    for (let i = 0; i < n; i++) bulbs.push(at((i + 0.5) / n, sag).clone());
  }
  const dark = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.012, 0.012, 0.012), side: THREE.DoubleSide, name: 'route_cable' }), hot = new THREE.MeshBasicMaterial({ color: WARM.clone().multiplyScalar(10), name: 'route_bulb' });
  const cable = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tubes, 3)).setIndex(index), dark);
  // Near bulbs: a round glass ball, amber at its edge and white-hot in the middle, with a turned socket. Far ones: a few triangles.
  const ball = new THREE.MeshBasicMaterial({ color: WARM.clone().multiplyScalar(10), name: 'route_bulb_near' });
  ball.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBulbN, vBulbV;').replace('#include <project_vertex>', '#include <project_vertex>\nvBulbN = normalMatrix * normal; vBulbV = -mvPosition.xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBulbN, vBulbV;').replace('#include <color_fragment>', '#include <color_fragment>\nfloat bulbF = clamp(dot(normalize(vBulbN), normalize(vBulbV)), 0.0, 1.0); diffuseColor.rgb *= mix(vec3(0.11, 0.085, 0.05), vec3(1.0), smoothstep(0.25, 0.95, bulbF));');
  };
  const socket = new THREE.LatheGeometry([[0, 0.034], [0.008, 0.034], [0.012, 0.028], [0.0165, 0.024], [0.0165, 0.004], [0.0195, 0], [0.0195, -0.022], [0.0165, -0.028], [0, -0.028]].map(([x, y]) => new THREE.Vector2(x, y)), 14);
  const drop = new THREE.SphereGeometry(0.036, 24, 18), dp = drop.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < dp.count; i++) if (dp.getY(i) > 0) { const y = dp.getY(i) / 0.036, w = 1 - 0.28 * y * y; dp.setXYZ(i, dp.getX(i) * w, dp.getY(i) * 1.45, dp.getZ(i) * w); }   // pear shape towards the socket
  drop.computeVertexNormals();
  const n = bulbs.length, m = new THREE.Matrix4(), none = new THREE.Matrix4().makeScale(0, 0, 0);
  const caps = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.017, 0.02, 0.06, 6), dark, n), glass = new THREE.InstancedMesh(new THREE.SphereGeometry(0.036, 10, 7).scale(1, 1.15, 1), hot, n);
  const nearCaps = new THREE.InstancedMesh(socket, dark, MAX), nearGlass = new THREE.InstancedMesh(drop, ball, MAX);
  const far = (i: number) => { const v = bulbs[i]; caps.setMatrixAt(i, m.makeTranslation(v.x, v.y - 0.035, v.z)); glass.setMatrixAt(i, m.makeTranslation(v.x, v.y - 0.1, v.z)); };
  for (let i = 0; i < n; i++) far(i);
  for (const o of [cable, caps, glass, nearCaps, nearGlass]) { o.castShadow = o.receiveShadow = false; o.name = 'route_lights'; if (o instanceof THREE.InstancedMesh) o.computeBoundingSphere(); layer.root.add(o); }
  nearCaps.count = nearGlass.count = 0; nearCaps.frustumCulled = nearGlass.frustumCulled = false;
  const last = new THREE.Vector3(1e9, 0, 0), cam = new THREE.Vector3(); let shown: number[] = [];
  /** Swap models when the camera has moved a metre. */
  const swap = () => {
    ctx.camera.getWorldPosition(cam); if (cam.distanceToSquared(last) < 1) return; last.copy(cam);
    const now: number[] = []; for (let i = 0; i < n && now.length < MAX; i++) if (bulbs[i].distanceToSquared(cam) < NEAR * NEAR) now.push(i);
    if (now.length === shown.length && now.every((q, k) => q === shown[k])) return;
    for (const i of shown) far(i);
    now.forEach((i, k) => { const v = bulbs[i]; caps.setMatrixAt(i, none); glass.setMatrixAt(i, none); nearCaps.setMatrixAt(k, m.makeTranslation(v.x, v.y - 0.03, v.z)); nearGlass.setMatrixAt(k, m.makeTranslation(v.x, v.y - 0.1, v.z)); });
    shown = now; nearCaps.count = nearGlass.count = now.length; for (const o of [caps, glass, nearCaps, nearGlass]) o.instanceMatrix.needsUpdate = true;
  };
  const glows = data.glows.map((g) => ctx.render.addGlow(new THREE.Vector3(g[0], g[1], g[2]), WARM, g[3], g[4]));
  return { name: layer.name, update: swap, dispose() { for (const g of glows) g.remove(); } };
};
export default create;
