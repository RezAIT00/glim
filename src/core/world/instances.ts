// Reads instances.json. Runs in a worker (instances.worker.ts), because a dense layer holds tens of thousands of copies. Owner: engine.
import type { InstanceSpec } from '../types';
import { unzipText } from '../unzip';

export type Instances = Record<string, InstanceSpec>;

/** Turns [x,y,z, qx,qy,qz,qw, sx,sy,sz] per copy into column-major matrices and typed arrays. Returns every buffer made. */
export function prepareInstances(d: Instances): ArrayBufferLike[] {
  const buffers: ArrayBufferLike[] = [];
  for (const s of Object.values(d)) {
    if (!s || typeof s !== 'object' || !s.xf?.length || s.xf.length % 10) continue; // the builder reports this
    const n = s.xf.length / 10, x = Float32Array.from(s.xf), m = new Float32Array(n * 16);
    for (let i = 0; i < n; i++) {
      const o = i * 10, p = i * 16; let a = x[o + 3], b = x[o + 4], c = x[o + 5], w = x[o + 6];
      const l = Math.hypot(a, b, c, w); if (l > 0) { a /= l; b /= l; c /= l; w /= l; } else { a = b = c = 0; w = 1; }
      const sx = x[o + 7], sy = x[o + 8], sz = x[o + 9];
      m[p] = (1 - 2 * (b * b + c * c)) * sx; m[p + 1] = 2 * (a * b + c * w) * sx; m[p + 2] = 2 * (a * c - b * w) * sx;
      m[p + 4] = 2 * (a * b - c * w) * sy; m[p + 5] = (1 - 2 * (a * a + c * c)) * sy; m[p + 6] = 2 * (b * c + a * w) * sy;
      m[p + 8] = 2 * (a * c + b * w) * sz; m[p + 9] = 2 * (b * c - a * w) * sz; m[p + 10] = (1 - 2 * (a * a + b * b)) * sz;
      m[p + 12] = x[o]; m[p + 13] = x[o + 1]; m[p + 14] = x[o + 2]; m[p + 15] = 1;
    }
    s.xf = x; s.matrices = m; buffers.push(x.buffer, m.buffer);
    if (s.tint) { const t = Float32Array.from(s.tint); s.tint = t; buffers.push(t.buffer); }
  }
  return buffers;
}

/** Fetch and prepare away from the main thread. null = no such file. */
export async function loadInstances(url: string): Promise<Instances | null> {
  let w: Worker | null = null;
  try {
    w = new Worker(new URL('./instances.worker.ts', import.meta.url), { type: 'module' });
    const worker = w;
    const r = await new Promise<{ ok: Instances | null } | { error: string }>((done, fail) => { worker.onmessage = (e) => done(e.data); worker.onerror = (e) => fail(new Error(e.message || 'worker failed')); worker.postMessage(url); });
    if ('error' in r) throw new BadFile(r.error);
    return r.ok;
  } catch (e) {
    if (e instanceof BadFile) throw e;
    const d = await fetchInstances(url); if (d) prepareInstances(d); return d; // no workers here: slower, same result
  } finally { w?.terminate(); }
}
class BadFile extends Error {}

export async function fetchInstances(url: string): Promise<Instances | null> {
  const r = await fetch(url, { cache: 'no-cache' }), name = url.split('/').slice(-2).join('/');
  if (r.status === 404) return null; if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const t = await unzipText(await r.arrayBuffer()); if (/^\s*</.test(t)) return null; // the dev server answers missing files with a page
  try { return JSON.parse(t) as Instances; } catch (e) { throw new Error(`${name}: ${(e as Error).message}`); }
}
