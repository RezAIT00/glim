// The build zips the big world files (vite.config.ts), because many hosts do not zip models. Recognised by the first bytes, so plain files work too. Owner: engine.
export async function unzip(b: ArrayBuffer, url = ''): Promise<ArrayBuffer> {
  const u = new Uint8Array(b, 0, Math.min(2, b.byteLength)); if (u[0] === 0x1f && u[1] === 0x8b) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return b.byteLength > 8 && new DataView(b).getUint32(0, true) === 0x50464c47 ? join(b, url) : b; // "GLFP"
}
/** A full model of a finished build comes without what its small first version has already brought (pipeline/lib/lite.mjs, restGlb). This takes it from there. */
async function join(b: ArrayBuffer, url: string): Promise<ArrayBuffer> {
  const n = new DataView(b).getUint32(4, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 8, n))) as { from: string; sum: number; parts: number[] };
  for (const cache of ['force-cache', 'reload'] as const) { // it was loaded a moment ago; an older one in the browser's store has another sum
    const r = await fetch(new URL(h.from, url || self.location.href), { cache, priority: 'low' }); if (!r.ok) throw new Error(`${h.from}: HTTP ${r.status}`);
    const s = new Uint8Array(await unzip(await r.arrayBuffer())); let sum = s.length; for (let i = 0; i < s.length; i++) sum = (Math.imul(sum, 31) + s[i]) | 0; if (sum !== h.sum) continue;
    let size = 0, at = 8 + n, to = 0; for (let i = 1; i < h.parts.length; i += 2) size += h.parts[i]; const out = new Uint8Array(size);
    for (let i = 0; i < h.parts.length; i += 2) { const from = h.parts[i], len = h.parts[i + 1]; out.set(from < 0 ? new Uint8Array(b, at, len) : s.subarray(from, from + len), to); if (from < 0) at += len; to += len; }
    return out.buffer;
  }
  throw new Error(`${h.from} belongs to another build`);
}
export const unzipText = async (b: ArrayBuffer) => new TextDecoder().decode(await unzip(b));
