// Reads the baked light: public/bake/irradiance.* and ground.* (docs/formats/irradiance.md). Owner: render.
import * as THREE from 'three';
import { U } from './uniforms';

/** Runs in a worker: gunzip, undo the delta coding, interleave to RGBA. */
const WORK = /* js */`onmessage = async (e) => {
  try {
    const n = e.data.n; let b = new Uint8Array(e.data.b);
    if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    if (b.length !== n * 16) throw new Error('expected ' + n * 16 + ' bytes, got ' + b.length);
    const out = new Uint8Array(n * 16);
    for (let k = 0; k < 4; k++) for (let c = 0; c < 4; c++) { let v = 0, s = (k * 4 + c) * n, d = k * 4 * n + c; for (let i = 0; i < n; i++, d += 4) { v = (v + b[s + i]) & 255; out[d] = v; } }
    postMessage({ out }, [out.buffer]);
  } catch (x) { postMessage({ error: String(x && x.message || x) }); }
}`;
async function json(url: string) {
  const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) return null; const t = await r.text(); return /^\s*</.test(t) ? null : JSON.parse(t);
}
/** `name`: irradiance = the real one, first = every second sample, a quarter of the bytes, made by the build for the first seconds (pipeline/lib/lite.mjs). */
export async function loadVolume(renderer: THREE.WebGLRenderer, base: string, name = 'irradiance'): Promise<boolean> {
  const j = await json(base + name + '.json'); if (!j) return false;
  if (j.version !== 1) throw new Error('irradiance.json version ' + j.version);
  const [nx, ny, nz] = j.size as number[], n = nx * ny * nz;
  const r = await fetch(base + j.file, { cache: 'no-cache' }); if (!r.ok) throw new Error('irradiance HTTP ' + r.status); const b = await r.arrayBuffer();   // here and not in the worker: this `fetch` asks again when a file is lost (src/core/fetchagain.ts)
  const w = new Worker(URL.createObjectURL(new Blob([WORK], { type: 'text/javascript' })));
  const data = await new Promise<Uint8Array>((ok, bad) => { w.onmessage = (e) => (e.data.error ? bad(new Error('irradiance: ' + e.data.error)) : ok(e.data.out)); w.onerror = (e) => bad(new Error(e.message)); w.postMessage({ b, n }, [b]); }).finally(() => w.terminate());
  const t = new THREE.Data3DTexture(data as Uint8Array<ArrayBuffer>, nx, nz, ny * 4); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  renderer.initTexture(t); (t as any).source.data.data = null;      // the graphics card has it now
  U.gxVolO.value.set(j.origin[0], j.origin[1], j.origin[2], 1); U.gxVolS.value.set(1 / j.spacing[0], 1 / j.spacing[1], 1 / j.spacing[2], j.scale); U.gxVolN.value.set(nx, ny, nz, 0);
  const old = U.gxVol.value; U.gxVol.value = t; old.dispose();
  return true;
}
export async function loadGround(renderer: THREE.WebGLRenderer, base: string): Promise<boolean> {
  const j = await json(base + 'ground.json'); if (!j) return false;
  const r = await fetch(base + j.file, { cache: 'no-cache' }); if (!r.ok) throw new Error('ground map HTTP ' + r.status);
  const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bmp); t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true;
  renderer.initTexture(t);
  U.gxGnd.value = t; U.gxGndR.value.set(j.min[0], j.min[1], 1 / (j.max[0] - j.min[0]), 1 / (j.max[1] - j.min[1])); U.gxGndP.value.set(1, j.scale, 0, 0);
  return true;
}
