// Splits a GLB: the geometry stays in the worker, a layer's own materials with their pictures go to the main thread as
// one small GLB, so the normal loader makes them there. The same picture or material in two files is sent once. Owner: engine.
type J = Record<string, any>;
const pad = (n: number) => (n + 3) & ~3;

function pack(json: J, bin: Uint8Array[], size: number): ArrayBuffer {
  const text = new TextEncoder().encode(JSON.stringify(json)), n = pad(text.length), out = new Uint8Array(12 + 8 + n + (size ? 8 + size : 0)), v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true); v.setUint32(12, n, true); v.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + n); out.set(text, 20);
  if (size) { let o = 28 + n; v.setUint32(20 + n, size, true); v.setUint32(24 + n, 0x004e4942, true); for (const b of bin) { out.set(b, o); o += pad(b.length); } }
  return out.buffer;
}
/** Calls f for every reference to a texture inside a material; f returns the new one, or null to drop it. */
function textures(o: J, f: (ref: J) => J | null) {
  for (const k in o) { const x = o[k]; if (!x || typeof x !== 'object') continue; if (/Texture$/.test(k) && typeof x.index === 'number') { const r = f(x); if (r) o[k] = r; else delete o[k]; } else textures(x, f); }
}

export class MaterialBox {
  private out: J = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }], materials: [], textures: [], samplers: [], images: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  private bin: Uint8Array[] = []; private size = 0; private ext = new Set<string>(); private known = new Map<string, number>();
  private put(list: string, def: J, key = JSON.stringify(def)): number {
    const k = `${list}|${key}`; let i = this.known.get(k); if (i === undefined) { i = this.out[list].push(def) - 1; this.known.set(k, i!); } return i!;
  }
  /** Returns the same GLB without pictures. Its own materials carry their number in extras.gx. */
  take(buf: ArrayBuffer, url: string): ArrayBuffer {
    const v = new DataView(buf), n = v.getUint32(12, true), j: J = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))), at = 20 + n;
    const bin = at + 8 <= buf.byteLength ? new Uint8Array(buf, at + 8, v.getUint32(at, true)) : new Uint8Array(0);
    const image = (i: number) => {
      const { bufferView, uri, ...rest } = j.images[i]; if (uri) return this.put('images', { ...rest, uri: /^data:/.test(uri) ? uri : new URL(uri, url).href });
      const bv = j.bufferViews[bufferView], b = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength); let h = 2166136261; for (let k = 0; k < b.length; k++) h = Math.imul(h ^ b[k], 16777619);
      const key = `${b.length}:${h >>> 0}`, old = this.known.get(`images|${key}`); if (old !== undefined) return old;
      const view = this.out.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: b.length }) - 1; this.bin.push(b.slice()); this.size += pad(b.length);
      return this.put('images', { ...rest, bufferView: view }, key);
    };
    const texture = (i: number) => {
      const d = structuredClone(j.textures[i]); if (d.source !== undefined) d.source = image(d.source); if (d.sampler !== undefined) d.sampler = this.put('samplers', j.samplers[d.sampler]);
      for (const k in d.extensions ?? {}) if (typeof d.extensions[k].source === 'number') { d.extensions[k].source = image(d.extensions[k].source); this.ext.add(k); } return this.put('textures', d);
    };
    j.materials ??= []; let none = -1;
    for (const m of j.meshes ?? []) for (const p of m.primitives) if (p.material === undefined) { if (none < 0) none = j.materials.push({ name: '' }) - 1; p.material = none; }
    for (const m of j.materials) {
      if (!/^M_/.test(m.name ?? '')) {
        const d = structuredClone(m); textures(d, (r) => { for (const k in r.extensions ?? {}) this.ext.add(k); return { ...r, index: texture(r.index) }; }); for (const k in d.extensions ?? {}) this.ext.add(k);
        m.extras = { ...m.extras, gx: this.put('materials', d) };
      }
      textures(m, () => null);
    }
    delete j.textures; delete j.images; delete j.samplers;
    for (const k of ['extensionsUsed', 'extensionsRequired']) if (j[k]) { j[k] = j[k].filter((x: string) => !/texture/i.test(x)); if (!j[k].length) delete j[k]; }
    return pack(j, [bin], pad(bin.length));
  }
  /** The materials for the main thread, null when the layer has none of its own. */
  get glb(): ArrayBuffer | null {
    if (!this.out.materials.length) return null; const j: J = structuredClone(this.out); j.buffers[0].byteLength = this.size; if (this.ext.size) j.extensionsUsed = [...this.ext];
    for (const k of ['textures', 'samplers', 'images', 'bufferViews']) if (!j[k].length) delete j[k]; if (!this.size) delete j.buffers;
    return pack(j, this.bin, this.size);
  }
}
