// Sends vertex buffers to the graphics card before they are needed, a few megabytes per frame. Owner: engine.
// Browsers on Windows copy a buffer to the card when it is first drawn with, so each one is really drawn with
// once: one triangle that lands outside the picture.
import * as THREE from 'three';
import type { Slicer } from '../slicer';

const mat = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  vertexShader: 'in vec3 position; in vec3 normal; in vec2 uv; in vec4 color; void main() { gl_Position = vec4(3. + abs(position.x) + abs(normal.x), 3. + abs(uv.x) + color.r, 0., 1.); }',
  fragmentShader: 'precision mediump float; out vec4 c; void main() { c = vec4(0.); }',
  depthTest: false, depthWrite: false,
});
const bytes = (g: THREE.BufferGeometry) => { let n = g.index?.array.byteLength ?? 0; for (const k in g.attributes) n += g.attributes[k].array.byteLength; return n; };

export async function warmGeometry(renderer: THREE.WebGLRenderer, slicer: Slicer, list: Iterable<THREE.BufferGeometry>, perFrame: () => number) {
  const target = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }), scene = new THREE.Scene(), cam = new THREE.OrthographicCamera();
  scene.matrixWorldAutoUpdate = false;
  let n = 0, saved: { g: THREE.BufferGeometry; s: number; c: number }[] = [];
  const flush = () => {
    if (!scene.children.length) return;
    const old = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target); renderer.render(scene, cam); renderer.setRenderTarget(old); renderer.shadowMap.autoUpdate = auto;
    scene.clear(); for (const s of saved) s.g.setDrawRange(s.s, s.c); saved = []; n = 0;
  };
  for (const g of new Set(list)) {
    const m = new THREE.Mesh(g, mat); m.frustumCulled = false; scene.add(m);
    saved.push({ g, s: g.drawRange.start, c: g.drawRange.count }); g.setDrawRange(0, 3); n += bytes(g);
    if (n >= perFrame()) { flush(); await slicer.next(); }
  }
  flush(); target.dispose();
}
