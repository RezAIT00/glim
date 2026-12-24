// Collision module: puts the World into ctx.world. Owner: movement.
import * as THREE from 'three';
import type { CreateModule } from '../core/types';
import { World } from './world';

const create: CreateModule = (ctx) => {
  const world = new World();
  world.warn = ctx.warn;
  const files = new Map<string, Promise<THREE.Object3D>>();
  world.loadMesh = async (url, node) => {
    let f = files.get(url);
    if (!f) {
      f = (async () => {
        const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
        const g = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url); g.scene.updateMatrixWorld(true); return g.scene as THREE.Object3D;
      })();
      files.set(url, f);
    }
    const root = await f, start = node ? root.getObjectByName(node) : root;
    if (!start) throw new Error(`no node ${node}`);
    const out: number[] = [], v = new THREE.Vector3();
    start.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position'), idx = m.geometry.index, n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld); out.push(v.x, v.y, v.z); }
    });
    return new Float32Array(out);
  };
  ctx.world = world;
  return { name: 'physics' };
};
export default create;
