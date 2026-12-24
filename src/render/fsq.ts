// Full screen passes. Owner: render.
import * as THREE from 'three';
const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mesh = new THREE.Mesh(geo), scene = new THREE.Scene();
mesh.frustumCulled = false; scene.add(mesh); scene.matrixWorldAutoUpdate = false; cam.matrixWorldAutoUpdate = false;
export const VERT = /* glsl */`varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;
/** Every full screen pass there is, so that all of them can be compiled while the game loads. */
export const PASSES: THREE.ShaderMaterial[] = [];
export function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
  const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...extra }); PASSES.push(m); return m;
}
/** Build the programs of all passes side by side, without a frozen frame. */
export async function compilePasses(r: THREE.WebGLRenderer) { const all: Promise<unknown>[] = []; for (const m of PASSES) { mesh.material = m; all.push(r.compileAsync(scene, cam)); } await Promise.all(all); }
export function draw(r: THREE.WebGLRenderer, m: THREE.Material, target: THREE.WebGLRenderTarget | null, layer = 0, mip = 0) {
  const ac = r.autoClear; r.autoClear = false; mesh.material = m;
  r.setRenderTarget(target, layer, mip); r.render(scene, cam); r.autoClear = ac;
}
