// First versions: what a player downloads before the title appears. Owner: engine. Runs at the end of every build (vite.config.ts).
//   node D:/NYC-Parkour/pipeline/lib/lite.mjs <public folder> <out folder> [layer ...]      to try it without a build
// A layer's first version (models in <layer>~lite/, named by "lite" in its layer.json) leaves out the finest detail level of the
// heavy pieces and has small pictures. Nothing is made anew: the wanted parts of the GLB are copied as they are, so this takes a
// second and loses nothing. The full models take their place later (src/world/index.ts). materials/first.bin holds the small
// sizes of all loose KTX2 files; "?small" behind a picture's address asks for that one and no more.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (f) => { const b = readFileSync(f); return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b; }, json = (f) => JSON.parse(read(f).toString('utf8'));
const LOD = /_L[1-9]$/, pad = (n, a) => (n + a - 1) & -a;

/** A KTX2 file without its largest sizes: nothing above `max` pixels stays. */
export function smallKtx2(b, max) {
  const w = b.readUInt32LE(20), h = b.readUInt32LE(24), n = b.readUInt32LE(40), scheme = b.readUInt32LE(44); let drop = 0; while (drop < n - 1 && Math.max(w, h) >> drop > max) drop++;
  if (!drop || b.readUInt32LE(28) || b.readUInt32LE(32) || b.readUInt32LE(36) !== 1) return b; // volumes, arrays and cubes stay as they are
  const at = (o) => Number(b.readBigUInt64LE(o)), dfd = b.subarray(b.readUInt32LE(48), b.readUInt32LE(48) + b.readUInt32LE(52)), kvd = b.subarray(b.readUInt32LE(56), b.readUInt32LE(56) + b.readUInt32LE(60)); let sgd = b.subarray(at(64), at(64) + at(72));
  // BasisLZ keeps one description per size behind its 20 byte head, the largest first.
  if (scheme === 1) sgd = Buffer.concat([sgd.subarray(0, 20), sgd.subarray(20 + drop * 20)]);
  const m = n - drop, head = Buffer.from(b.subarray(0, 80)), index = Buffer.alloc(m * 24), parts = [head, index, dfd, kvd]; let pos = 80 + m * 24;
  head.writeUInt32LE(w >> drop, 20); head.writeUInt32LE(h >> drop, 24); head.writeUInt32LE(m, 40);
  head.writeUInt32LE(pos, 48); pos += dfd.length; head.writeUInt32LE(kvd.length ? pos : 0, 56); pos += kvd.length;
  const fill = (a) => { const p = pad(pos, a) - pos; if (p) parts.push(Buffer.alloc(p)); pos += p; };
  if (sgd.length) { fill(8); head.writeBigUInt64LE(BigInt(pos), 64); head.writeBigUInt64LE(BigInt(sgd.length), 72); parts.push(sgd); pos += sgd.length; }
  for (let l = m - 1; l >= 0; l--) { const o = 80 + (l + drop) * 24, from = at(o), len = at(o + 8); if (!scheme) fill(16); b.copy(index, l * 24, o, o + 24); index.writeBigUInt64LE(BigInt(pos), l * 24); parts.push(b.subarray(from, from + len)); pos += len; }
  return Buffer.concat(parts);
}

const parseGlb = (b) => { const n = b.readUInt32LE(12); return { j: JSON.parse(b.subarray(20, 20 + n).toString('utf8')), bin: b.length > 28 + n ? b.subarray(28 + n, 28 + n + b.readUInt32LE(20 + n)) : Buffer.alloc(0) }; };
const viewOf = (j, i) => { const v = j.bufferViews[i]; return v.extensions?.EXT_meshopt_compression ?? v; };
/** How large a picture may be at first: a tile's colour shows most, a leaf atlas holds many leaves. */
const firstSize = (file, width) => (/_(n|orm|x)\.ktx2$/.test(file) ? 256 : width >= 4096 ? 1024 : 512);
/** Meshes that belong to a node itself: its own and those of nameless children. */
function* carriers(j, i) { const n = j.nodes[i]; if (n.mesh !== undefined) yield i; for (const c of n.children ?? []) if (!j.nodes[c].name) yield* carriers(j, c); }
const bytesOf = (j, i) => { let n = 0; const seen = new Set(); for (const c of carriers(j, i)) for (const p of j.meshes[j.nodes[c].mesh].primitives) for (const a of [p.indices, ...Object.values(p.attributes)]) { const v = j.accessors[a]?.bufferView; if (v !== undefined && !seen.has(v)) { seen.add(v); n += viewOf(j, v).byteLength; } } return n; };

/** The GLB with only the nodes `keep(name)` wants (their parents stay as empty nodes); `hollow(name)` stay without a mesh. */
function sliceGlb({ j, bin }, keep, hollow, pictures) {
  const o = structuredClone(j), live = new Set(), N = o.nodes;
  const walk = (i, on) => { const n = N[i], empty = !!n.name && hollow(n.name), mine = n.name ? empty || keep(n.name) : on; if (empty) for (const c of [...carriers(j, i)]) delete N[c].mesh; else if (!mine && n.mesh !== undefined) delete n.mesh; n.children = (n.children ?? []).filter((c) => walk(c, mine && !empty)); if (!n.children.length) delete n.children; const stay = mine || n.mesh !== undefined || !!n.children; if (stay) live.add(i); return stay && (n.name || n.mesh !== undefined || !!n.children); };
  for (const s of o.scenes) s.nodes = (s.nodes ?? []).filter((i) => walk(i, false));
  const source = (t) => { const x = j.textures[t.index]; return x.extensions?.KHR_texture_basisu?.source ?? x.source; }, colour = new Set((j.materials ?? []).flatMap((m) => [m.pbrMetallicRoughness?.baseColorTexture, m.emissiveTexture]).filter(Boolean).map(source));
  // Number everything that is still in use anew.
  const table = () => { const map = new Map(), list = []; return { list, get: (i, make) => { if (i === undefined) return i; if (!map.has(i)) { map.set(i, list.length); list.push(null); list[map.get(i)] = make(i); } return map.get(i); } }; };
  const T = Object.fromEntries(['nodes', 'meshes', 'accessors', 'bufferViews', 'materials', 'textures', 'samplers', 'images'].map((k) => [k, table()])), out = []; let size = 0;
  const put = (data) => { const p = pad(size, 4) - size; if (p) out.push(Buffer.alloc(p)); size += p; const at = size; out.push(data); size += data.length; return at; };
  const view = (i, change) => T.bufferViews.get(i, () => { const v = structuredClone(j.bufferViews[i]), e = v.extensions?.EXT_meshopt_compression ?? v; let d = bin.subarray(e.byteOffset ?? 0, (e.byteOffset ?? 0) + e.byteLength); if (change) d = change(d); e.byteOffset = put(d); e.byteLength = d.length; return v; });
  const acc = (i) => T.accessors.get(i, () => { const a = structuredClone(j.accessors[i]); if (a.sparse) throw new Error('sparse accessor'); if (a.bufferView !== undefined) a.bufferView = view(a.bufferView); return a; });
  const tex = (t) => { if (t) t.index = T.textures.get(t.index, (i) => { const x = structuredClone(j.textures[i]); if (x.sampler !== undefined) x.sampler = T.samplers.get(x.sampler, (s) => j.samplers[s]); const im = (n) => T.images.get(n, () => { const y = structuredClone(j.images[n]); if (y.bufferView !== undefined) y.bufferView = view(y.bufferView, y.mimeType === 'image/ktx2' ? (b) => smallKtx2(b, colour.has(n) ? pictures.colour : pictures.rest) : null); else if (y.uri && /\.ktx2$/.test(y.uri)) y.uri += '?small'; return y; }); if (x.source !== undefined) x.source = im(x.source); for (const e of Object.values(x.extensions ?? {})) if (e.source !== undefined) e.source = im(e.source); return x; }); return t; };
  const deep = (m) => { for (const [k, v] of Object.entries(m ?? {})) if (v && typeof v === 'object') { if (/Texture$/.test(k) && v.index !== undefined) tex(v); else deep(v); } return m; };
  const node = (i) => T.nodes.get(i, () => { const n = N[i]; if (n.mesh !== undefined) n.mesh = T.meshes.get(n.mesh, (k) => { const m = structuredClone(j.meshes[k]); for (const p of m.primitives) { p.indices = acc(p.indices); for (const a in p.attributes) p.attributes[a] = acc(p.attributes[a]); if (p.material !== undefined) p.material = T.materials.get(p.material, (q) => deep(structuredClone(j.materials[q]))); } return m; }); if (n.children) n.children = n.children.map(node); return n; });
  for (const s of o.scenes) s.nodes = s.nodes.map(node);
  for (const [k, t] of Object.entries(T)) if (t.list.length) o[k] = t.list; else delete o[k];
  delete o.animations; delete o.skins; delete o.cameras; const data = Buffer.concat([...out, Buffer.alloc(pad(size, 4) - size)]); if (o.buffers?.[0]) o.buffers[0].byteLength = data.length;
  let text = Buffer.from(JSON.stringify(o), 'utf8'); text = Buffer.concat([text, Buffer.alloc(pad(text.length, 4) - text.length, 32)]); const head = Buffer.alloc(20), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + data.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16); bh.writeUInt32LE(data.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, bh, data]);
}

/** A whole GLB, bones and all, with only its pictures made smaller. */
function shrinkGlb({ j, bin }, { colour, rest }) {
  const o = structuredClone(j), out = [], source = (t) => { const x = j.textures[t.index]; return x.extensions?.KHR_texture_basisu?.source ?? x.source; }, size = new Map((j.images ?? []).map((m, i) => [m.bufferView, i]));
  const shown = new Set((j.materials ?? []).flatMap((m) => [m.pbrMetallicRoughness?.baseColorTexture, m.emissiveTexture]).filter(Boolean).map(source)); let at = 0;
  o.bufferViews.forEach((v, i) => {
    const e = v.extensions?.EXT_meshopt_compression ?? v, from = e.byteOffset ?? 0, im = size.get(i); let d = bin.subarray(from, from + e.byteLength); if (im !== undefined && j.images[im].mimeType === 'image/ktx2') d = smallKtx2(d, shown.has(im) ? colour : rest);
    const p = pad(at, 16) - at; if (p) out.push(Buffer.alloc(p)); at += p; e.byteOffset = at; e.byteLength = d.length; out.push(d); at += d.length;
  });
  const data = Buffer.concat([...out, Buffer.alloc(pad(at, 4) - at)]); o.buffers[0].byteLength = data.length; let text = Buffer.from(JSON.stringify(o), 'utf8'); text = Buffer.concat([text, Buffer.alloc(pad(text.length, 4) - text.length, 32)]);
  const head = Buffer.alloc(20), bh = Buffer.alloc(8); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + data.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16); bh.writeUInt32LE(data.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, bh, data]);
}

/** Size of a file as it is shipped: models are zipped at the end of the build. */
const sizeOf = (f) => { const b = readFileSync(f), z = b[0] === 0x1f ? b : gzipSync(b, { level: 7 }); return Math.min(z.length, b.length); };

/** Writes <out>/<layer>~lite and returns what belongs into layer.json as "lite" (null: this layer has nothing to leave out).
 *  `nodes`: what the layer's code takes for itself. `heavy`: a finest level smaller than this many bytes stays. */
export function firstVersion(world, out, layer, { nodes = [], heavy = 2500, pictures = { colour: 512, rest: 256 } } = {}) {
  const dir = join(world, layer), spec = json(join(dir, 'layer.json')), inst = spec.instances ? json(join(dir, spec.instances)) : {}, files = (spec.models ?? []).map((f) => ({ f, ...parseGlb(read(join(dir, f))) }));
  const home = new Map(); for (const x of files) x.j.nodes.forEach((n, i) => { if (n.name && !home.has(n.name)) home.set(n.name, [x, i]); });
  const places = (spec.place ?? (spec.instances ? [] : ['*'])).map((s) => new RegExp('^' + s.split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')), lods = new Set(Object.values(inst).flatMap((s) => s.lod ?? []));
  const wanted = new Set(nodes.filter((n) => home.has(n))), cut = {};
  const add = (name, chain) => { const levels = chain.filter((c) => home.has(c)), [x, i] = home.get(name) ?? []; if (!x) return; for (const c of levels) wanted.add(c); if (levels.length && !lods.has(name) && bytesOf(x.j, i) > heavy) cut[name] = levels; else wanted.add(name); };
  const usual = (n) => [1, 2, 3].map((i) => `${n}_L${i}`);
  for (const [n, s] of Object.entries(inst)) add(n, s.lod ?? usual(n));
  for (const n of home.keys()) if (!(LOD.test(n) && home.has(n.replace(LOD, ''))) && !lods.has(n) && !n.startsWith('COL_') && places.some((r) => r.test(n)) && (!inst[n] || spec.place?.includes(n))) add(n, home.has(`${n}_L1`) ? usual(n) : []);
  for (const n of wanted) delete cut[n];
  if (!Object.keys(cut).length && !files.some((x) => x.f.startsWith('../') || x.j.images?.length)) return null;
  const to = join(out, layer + '~lite'), models = [], mats = new Set(); let mb = 0; mkdirSync(to, { recursive: true });
  for (const x of files) {
    const own = (n) => home.get(n)?.[0] === x; if (![...wanted, ...Object.keys(cut)].some(own)) continue;
    const name = x.f.replace(/^\.\.\//, '').replaceAll('/', '-'); let b = sliceGlb(x, (n) => own(n) && wanted.has(n), (n) => own(n) && !!cut[n], pictures); { const { j } = parseGlb(b); for (const m of j.meshes ?? []) for (const p of m.primitives) { const n = (j.materials?.[p.material]?.name ?? '').replace(/\.\d{3}$/, ''); if (n.startsWith('M_')) mats.add(n.slice(2) + (p.attributes.TEXCOORD_1 !== undefined ? '|uv1' : '')); } }
    const z = gzipSync(b, { level: 7 }); if (z.length < b.length * 0.9) b = z;
    // Nearly as large as the full file: then the full one opens the game, instead of shipping the same bytes twice.
    if (!x.f.startsWith('../') && b.length > 0.75 * sizeOf(join(dir, x.f))) { for (const n of Object.keys(cut)) if (own(n)) delete cut[n]; mb += sizeOf(join(dir, x.f)) / 1e6; models.push(x.f); continue; }
    writeFileSync(join(to, name), b); mb += b.length / 1e6; models.push(`../${layer.split('/').at(-1)}~lite/${name}`);
  }
  if (spec.instances) mb += gzipSync(readFileSync(join(dir, spec.instances)), { level: 1 }).length / 1e6;
  return { models, cut, mb: +mb.toFixed(2), mats: [...mats].sort() };
}

/** The full picture without the bytes its small version already has: "GLFR", number of parts, the parts [offset in the small version or -1 = from this file,
 *  length], then the bytes only this file has. src/core/assets.ts (wholePicture) joins them. null: not worth it or not exact. */
export function restKtx2(b, s) {
  const at = (x, o) => Number(x.readBigUInt64LE(o)), n = b.readUInt32LE(40), m = s.readUInt32LE(40), drop = n - m, parts = [], rest = []; let done = 0; if (drop < 1) return null;
  const own = (to) => { if (to > done) { parts.push([-1, to - done]); rest.push(b.subarray(done, to)); done = to; } }, shared = (from, len, src) => { own(from); parts.push([src, len]); done += len; };
  if (b.readUInt32LE(44) === 1) shared(at(b, 64) + 20 + drop * 20, at(b, 72) - 20 - drop * 20, at(s, 64) + 20);
  const a = at(b, 80 + (n - 1) * 24), z = at(b, 80 + drop * 24) + at(b, 80 + drop * 24 + 8); if (a < done) return null; shared(a, z - a, at(s, 80 + (m - 1) * 24)); own(b.length);
  const h = Buffer.alloc(8 + parts.length * 8); h.write('GLFR', 0, 'latin1'); h.writeUInt32LE(parts.length, 4); parts.forEach(([from, len], i) => { h.writeInt32LE(from, 8 + i * 8); h.writeUInt32LE(len, 12 + i * 8); });
  let k = 0; const again = Buffer.concat(parts.map(([from, len]) => (from < 0 ? rest[k++] : s.subarray(from, from + len)))); if (!again.equals(b)) return null;
  const out = Buffer.concat([h, ...rest]); return out.length < b.length * 0.98 ? out : null;
}

/** The full model without what its small first version already has: "GLFP", length of the head, the head {from: the small one, sum: of its bytes,
 *  parts: [offset in the small one or -1 = from this file, length, ...]}, then the bytes only this file has. src/core/unzip.ts joins them. null: not worth it. */
export function restGlb(b, s, from) {
  const spans = (x) => { const n = x.readUInt32LE(12), at = 28 + n; return (JSON.parse(x.subarray(20, 20 + n).toString('utf8')).bufferViews ?? []).map((v) => v.extensions?.EXT_meshopt_compression ?? v).filter((e) => !e.buffer && e.byteLength > 64).map((e) => [at + (e.byteOffset ?? 0), e.byteLength]).sort((p, q) => p[0] - q[0]); };
  const have = new Map(spans(s).map(([o, n]) => [s.subarray(o, o + n).toString('latin1'), o])), parts = [], rest = []; let done = 0, saved = 0;
  const own = (to) => { if (to > done) { parts.push(-1, to - done); rest.push(b.subarray(done, to)); done = to; } };
  for (const [o, n] of spans(b)) { if (o < done) continue; const at = have.get(b.subarray(o, o + n).toString('latin1')); if (at === undefined) continue; own(o); parts.push(at, n); done = o + n; saved += n; } own(b.length); if (saved < b.length * 0.05) return null;
  let k = 0; const again = []; for (let i = 0; i < parts.length; i += 2) again.push(parts[i] < 0 ? rest[k++] : s.subarray(parts[i], parts[i] + parts[i + 1])); if (!Buffer.concat(again).equals(b)) return null;
  let sum = s.length; for (let i = 0; i < s.length; i++) sum = (Math.imul(sum, 31) + s[i]) | 0; const head = Buffer.from(JSON.stringify({ from, sum, parts })), h = Buffer.alloc(8); h.write('GLFP', 0, 'latin1'); h.writeUInt32LE(head.length, 4);
  return Buffer.concat([h, head, ...rest]);
}

/** `trim`: takes out of the full files what the small ones bring (only in a finished build).
 *  All loose KTX2 files in small sizes, in one file: "GLF1", length of the list, the list {path: [offset, bytes]}, the files. */
export function firstPictures(pub, out, folders, models = [], trim = false) {
  if (trim && resolve(pub) === resolve('public')) throw new Error('never trims the originals');
  const list = {}, parts = []; let at = 0, saved = 0;
  // Whole models with small pictures lie next to the full ones; the list only names them.
  for (const m of models) { const f = join(pub, m); if (!existsSync(f)) continue; const b = shrinkGlb(parseGlb(read(f)), { colour: 512, rest: 512 }); if (b.length > 0.8 * readFileSync(f).length) continue; writeFileSync(join(pub, m.replace(/\.glb$/, '~lite.glb')), b); list[m] = [0, 0]; }
  for (const d of folders) for (const f of existsSync(join(pub, d)) ? readdirSync(join(pub, d)) : []) if (f.endsWith('.ktx2')) { const b = readFileSync(join(pub, d, f)), s = smallKtx2(b, firstSize(f, b.readUInt32LE(20))); if (s.length > b.length * 0.6) continue; const o = trim ? restKtx2(b, s) : null; if (o) { writeFileSync(join(pub, d, f), o); saved += b.length - o.length; } list[`${d}/${f}`] = [at, s.length]; parts.push(s, Buffer.alloc(pad(s.length, 8) - s.length)); at += pad(s.length, 8); }
  let t = Buffer.from(JSON.stringify(list)); t = Buffer.concat([t, Buffer.alloc(pad(t.length, 8) - t.length, 32)]); const h = Buffer.alloc(8); h.write('GLF1', 0, 'latin1'); h.writeUInt32LE(t.length, 4); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, Buffer.concat([h, t, ...parts])); return { files: Object.keys(list).length, bytes: at, saved };
}

/** Baked light with every second sample in x and z, a quarter of the bytes. Same format, bake/first.*. */
export function firstLight(out) {
  const f = join(out, 'bake/irradiance.json'); if (!existsSync(f)) return; const j = json(f), [nx, ny, nz] = j.size, n = nx * ny * nz, b = read(join(out, 'bake', j.file)); if (j.version !== 1 || b.length !== n * 16) return;
  const mx = (nx + 1) >> 1, mz = (nz + 1) >> 1, m = mx * ny * mz, o = Buffer.alloc(m * 16), full = Buffer.alloc(n);
  for (let c = 0; c < 16; c++) { let v = 0; for (let i = 0; i < n; i++) full[i] = v = (v + b[c * n + i]) & 255; let k = c * m, last = 0; for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z += 2) for (let x = 0; x < nx; x += 2) { const w = full[x + nx * (z + nz * y)]; o[k++] = (w - last) & 255; last = w; } }
  writeFileSync(join(out, 'bake/first.bin.gz'), gzipSync(o, { level: 9 })); writeFileSync(join(out, 'bake/first.json'), JSON.stringify({ ...j, file: 'first.bin.gz', size: [mx, ny, mz], spacing: [j.spacing[0] * 2, j.spacing[1], j.spacing[2] * 2] }));
}

/** Takes out what nothing in the finished build asks for: library pictures no model and no code names, and the stand-in for the baked light. */
export function dropUnused(out) {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])), L = join(out, 'materials/library.json'); if (!existsSync(L)) return;
  const text = walk(out).filter((f) => /\.(glb|js)$/.test(f)).map((f) => { const b = read(f); return f.endsWith('.js') ? b.toString('utf8') : JSON.stringify(parseGlb(b).j.materials ?? []); }).join('\n'), lib = json(L), own = JSON.stringify({ ...lib, materials: 0 });
  const named = (id) => new RegExp(`(?<![A-Za-z0-9_])(M_)?${id}(?![A-Za-z0-9_])`).test(text), keep = new Set(), files = new Map();
  for (const [id, m] of Object.entries(lib.materials)) for (const f of Object.values(m.maps ?? {})) { files.set(f, id); if (named(id)) keep.add(f); }
  let mb = 0; const gone = new Set(); for (const [f, id] of files) { const p = join(out, 'materials', f); if (keep.has(f) || own.includes(f) || !existsSync(p)) continue; mb += readFileSync(p).length / 1e6; rmSync(p); gone.add(id); }
  if (existsSync(join(out, 'bake/irradiance.json')) && existsSync(join(out, 'render/bake'))) rmSync(join(out, 'render/bake'), { recursive: true });
  if (gone.size) console.log(`not shipped: pictures of ${[...gone].join(', ')} (${mb.toFixed(1)} MB), nothing uses them`);
}

/** The whole job on a finished build: small models for the layers that can wait for their full ones, small pictures, and the notes about it for the loader. */
export async function firstVersions(out, source) {
  const W = join(out, 'world'), list = json(join(W, 'layers.json')), done = [];
  for (const e of list.layers) if (e.soon && !e.required && existsSync(join(W, e.name, 'layer.json'))) try {
    const file = join(W, e.name, 'layer.json'), spec = json(file); if (!spec.models?.length || spec.lite) continue;
    let nodes = []; if (spec.code) { nodes = (await import(pathToFileURL(join(source, `${e.name}.ts`)).href)).nodes ?? []; if (!nodes) continue; }
    const lite = firstVersion(W, W, e.name, { nodes }); if (!lite) continue;
    writeFileSync(file, JSON.stringify({ ...spec, lite })); done.push(e.name);
  } catch (err) { console.warn(`first version of ${e.name}: ${err.message}. It loads in full at once.`); }
  const p = firstPictures(out, join(out, 'materials/first.bin'), ['materials', ...done.map((l) => 'world/' + l)], ['robot/glim.glb'], true); firstLight(out);
  // Every full model goes without what its small one has. Last, because layers borrow pieces from each other; models that physics opens by itself stay whole.
  if (resolve(out) === resolve('public')) throw new Error('never trims the originals');
  let less = 0; const pairs = [['robot/glim.glb', 'glim~lite.glb']]; for (const l of done) { const s = json(join(W, l, 'layer.json')), col = s.colliders && existsSync(join(W, l, s.colliders)) ? read(join(W, l, s.colliders)).toString('utf8') : ''; for (const m of s.lite.models) { const f = m.split('/').at(-1); if (m.includes('~lite/') && s.models.includes(f) && !col.includes(f)) pairs.push([`world/${l}/${f}`, `../${l.split('/').at(-1)}~lite/${f}`]); } }
  for (const [f, from] of pairs) { const full = join(out, f), small = join(dirname(full), from); if (!existsSync(full) || !existsSync(small)) continue; const b = read(full), r = restGlb(b, read(small), from); if (r) { less += b.length - r.length; writeFileSync(full, r); } }
  console.log(`full models go without ${(less / 1e6).toFixed(1)} MB (not zipped) that their small ones bring`); console.log(`first versions: ${done.join(', ')}; ${p.files} small pictures, ${(p.bytes / 1e6).toFixed(1)} MB, ${(p.saved / 1e6).toFixed(1)} MB of them taken out of the full ones`); return done;
}

if (process.argv.length > 3 && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pub, out, ...layers] = process.argv.slice(2), t0 = performance.now(), size = (f) => readFileSync(f).length / 1e6;
  for (const l of layers) { const m = firstVersion(join(pub, 'world'), join(out, 'world'), l); console.log(l, m ? `${Object.keys(m.cut).length} pieces without their finest level, ${m.mb} MB: ` + m.models.map((f) => `${f} ${size(join(out, 'world', l, f)).toFixed(2)} MB`).join(', ') : 'nothing to leave out'); }
  console.log('pictures', firstPictures(pub, join(out, 'materials/first.bin'), ['materials', ...layers.map((l) => 'world/' + l)]), `${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
