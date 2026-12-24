// Makes a GLB small and ready for the game, and says what is wrong with it. Owner: engine.
//   node D:/NYC-Parkour/pipeline/lib/pack.mjs in.glb out.glb [--lods 2] [--keep-textures] [--strict]
// --lods N   also makes N coarser versions of every node (<node>_L1, <node>_L2) that has none yet
// --strict   exit code 1 when there are errors (the file is still written)
import { Node, PropertyType } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, prune, quantize, reorder, weld, transformPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { cleanMat, describe, fileSize, kb, makeIO, meshTris, table } from './glb.mjs';

const args = process.argv.slice(2), files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--lods');
if (files.length < 2) { console.error('usage: node pack.mjs in.glb out.glb [--lods 2] [--keep-textures] [--strict]'); process.exit(2); }
const [input, output] = files.map((f) => resolve(f)), nLods = Number(args[args.indexOf('--lods') + 1] * (args.includes('--lods') ? 1 : 0)) || 0;
const io = await makeIO(), doc = await io.read(input), root = doc.getRoot(), notes = [];
doc.setLogger({ debug() {}, info() {}, warn() {}, error: console.error });
const before = describe(doc);

for (const m of root.listMaterials()) {
  m.setName(cleanMat(m.getName()));
  if (m.getName().startsWith('M_') && !args.includes('--keep-textures')) { // the game uses the shared library instead
    m.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null);
    for (const e of m.listExtensions()) m.setExtension(e.extensionName, null);
  }
}
// Forgotten rotation or scale: bake it into the mesh when only this node uses it.
for (const n of root.listNodes()) {
  const mesh = n.getMesh(); if (!mesh || n.listChildren().length || mesh.listParents().filter((p) => p instanceof Node).length > 1) continue;
  const r = n.getRotation(), s = n.getScale(); if (Math.hypot(r[0], r[1], r[2]) < 1e-4 && s.every((x) => Math.abs(x - 1) < 1e-4)) continue;
  if (mesh.listPrimitives().some((p) => !(p.getAttribute('POSITION').getArray() instanceof Float32Array))) continue;
  const t = n.getTranslation(); n.setTranslation([0, 0, 0]); const mat = n.getMatrix();
  for (const p of mesh.listPrimitives()) transformPrimitive(p, mat);
  n.setRotation([0, 0, 0, 1]).setScale([1, 1, 1]).setTranslation(t); notes.push(`applied the rotation/scale of "${n.getName()}"`);
}
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
  for (const k of p.listSemantics()) if (k === 'TANGENT' || /^(TEXCOORD|COLOR)_[2-9]/.test(k) || k === 'COLOR_1' || (k === 'TEXCOORD_1' && cleanMat(p.getMaterial()?.getName()).startsWith('M_'))) p.setAttribute(k, null);
}
for (const n of root.listNodes()) { n.setCamera(null); n.setExtension('KHR_lights_punctual', null); }
// Materials are matched by name, so two that look the same must stay two.
const share = () => dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] });
await doc.transform(weld(), share());

if (nLods) {
  const names = new Set(root.listNodes().map((n) => n.getName())); let made = 0;
  for (const n of root.listNodes()) {
    const name = n.getName(), mesh = n.getMesh(); if (!name || !mesh || /_L\d$/.test(name) || name.startsWith('COL_') || names.has(name + '_L1')) continue;
    const full = meshTris(mesh), size = extent(mesh); if (full < 60) continue;
    let last = full;
    for (let l = 1; l <= nLods; l++) {
      const copy = doc.createMesh(`${name}_L${l}`);
      for (const p of mesh.listPrimitives()) {
        const thin = cards(p, l); if (thin) { copy.addPrimitive(thin); continue; }
        const idx = simplify(p, 0.36 ** l, 0.004 * 3 ** (l - 1) * size); if (!idx.length) continue;
        const q = p.clone(); q.setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(p.getIndices().getBuffer())); copy.addPrimitive(q);
      }
      const t = meshTris(copy);
      if (!t || t > last * 0.8) { copy.listPrimitives().forEach((p) => p.dispose()); copy.dispose(); break; } // no gain
      const node = doc.createNode(`${name}_L${l}`).setMesh(copy).setTranslation(n.getTranslation());
      const parent = n.listParents().find((p) => p instanceof Node); if (parent) parent.addChild(node); else (root.getDefaultScene() ?? root.listScenes()[0]).addChild(node);
      last = t; made++;
    }
  }
  notes.push(`made ${made} LOD nodes`);
}

/** Vertices a coarser version no longer uses go away. */
function compactAll(d) { for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) compactPrimitive(p); }
function extent(mesh) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION').getMin([]), b = p.getAttribute('POSITION').getMax([]); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], a[i]); hi[i] = Math.max(hi[i], b[i]); } }
  return Math.max(0.05, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
}
/** Foliage made of many loose cards: keep some of them and make those bigger, so the crown stays as full. null if it is not that. */
function cards(p, l) {
  const idx = p.getIndices().getArray(), pos = p.getAttribute('POSITION').getArray(), n = pos.length / 3, up = Uint32Array.from({ length: n }, (_, i) => i);
  const find = (a) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  // Welded by position, so cards with split corners count as one.
  const at = new Map(); for (let i = 0; i < n; i++) { const k = `${pos[i * 3].toFixed(5)},${pos[i * 3 + 1].toFixed(5)},${pos[i * 3 + 2].toFixed(5)}`; if (at.has(k)) up[find(i)] = find(at.get(k)); else at.set(k, i); }
  for (let i = 0; i < idx.length; i += 3) { up[find(idx[i])] = find(idx[i + 1]); up[find(idx[i + 1])] = find(idx[i + 2]); }
  const parts = new Map(); for (let i = 0; i < idx.length; i += 3) { const r = find(idx[i]); let e = parts.get(r); if (!e) parts.set(r, (e = [])); e.push(idx[i], idx[i + 1], idx[i + 2]); }
  if (parts.size < 40 || idx.length / 3 / parts.size > 12) return null;
  const keep = [0, 0.45, 0.18, 0.08][l] ?? 0.05, grow = Math.sqrt(1 / keep) * 0.94, out = [], moved = new Float32Array(pos); let acc = 0;
  for (const tri of parts.values()) {
    acc += keep; if (acc < 1) continue; acc -= 1; const v = new Set(tri), c = [0, 0, 0]; for (const i of v) for (let k = 0; k < 3; k++) c[k] += pos[i * 3 + k] / v.size;
    for (const i of v) for (let k = 0; k < 3; k++) moved[i * 3 + k] = c[k] + (pos[i * 3 + k] - c[k]) * grow; for (const t of tri) out.push(t);
  }
  const q = p.clone(), a = p.getAttribute('POSITION').clone().setArray(moved), I = n > 65535 ? Uint32Array : Uint16Array;
  return q.setAttribute('POSITION', a).setIndices(doc.createAccessor().setType('SCALAR').setArray(new I(out)).setBuffer(p.getIndices().getBuffer()));
}
/** Fewer triangles, allowed to be `error` metres off. Seams and small loose parts may go; normals and masks still count. */
function simplify(p, ratio, error) {
  const pos = new Float32Array(p.getAttribute('POSITION').getArray()), n = pos.length / 3, idx = new Uint32Array(p.getIndices().getArray());
  const nor = p.getAttribute('NORMAL'), uv = p.getAttribute('TEXCOORD_0'), at = new Float32Array(n * 5), e = [];
  for (let i = 0; i < n; i++) { if (nor) { nor.getElement(i, e); at.set(e.slice(0, 3), i * 5); } if (uv) { uv.getElement(i, e); at[i * 5 + 3] = e[0]; at[i * 5 + 4] = e[1]; } }
  const target = Math.max(6, Math.floor((idx.length * ratio) / 3) * 3);
  const [out] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, at, 5, [0.15, 0.15, 0.15, 0.02, 0.02], null, target, error, ['Permissive', 'Prune', 'ErrorAbsolute']);
  return n > 65535 ? out : new Uint16Array(out);
}

// The unpacking transform of a compressed mesh goes on a nameless child, so the named node keeps its own place.
for (const n of root.listNodes()) { const m = n.getMesh(); if (m && n.getName()) { n.setMesh(null); n.addChild(doc.createNode('').setMesh(m)); } }
// UVs in metres as 16-bit numbers; the loader undoes it (extras.glimUv).
const done = new Map();
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
  const uv = p.getAttribute('TEXCOORD_0'); if (!uv || !(uv.getArray() instanceof Float32Array)) continue;
  let q = done.get(uv);
  if (!q) {
    const lo = uv.getMinNormalized([]), hi = uv.getMaxNormalized([]), size = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-3), s = size / 65534, a = uv.getArray(), out = new Int16Array(a.length);
    if (!Number.isFinite(size)) { notes.push(`broken UVs in "${mesh.getName()}"`); continue; }
    const c = [lo[0] + size / 2, lo[1] + size / 2];
    for (let i = 0; i < a.length; i++) out[i] = Math.round((a[i] - c[i & 1]) / s);
    q = { acc: doc.createAccessor().setType('VEC2').setArray(out).setBuffer(uv.getBuffer()), s, c }; done.set(uv, q);
  }
  p.setAttribute('TEXCOORD_0', q.acc); p.setExtras({ ...p.getExtras(), glimUv: [q.s, q.c[0], q.c[1]] });
}
let big = 0; for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION'), lo = a.getMin([]), hi = a.getMax([]); big = Math.max(big, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]); }
doc.createExtension(KHRMeshQuantization).setRequired(true);
await doc.transform(
  prune({ keepLeaves: true, keepAttributes: true, keepExtras: true }),
  // No merging of meshes here: two whose 16-bit UVs look the same may differ in glimUv, and one picture would win.
  compactAll, dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
  reorder({ encoder: MeshoptEncoder, target: 'size' }),
  quantize({ pattern: /^(POSITION|NORMAL|COLOR)(_\d)?$/, quantizePosition: big > 8 ? 16 : 14, quantizeNormal: 8, quantizeColor: 8, quantizationVolume: 'mesh' }),
);
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
mkdirSync(dirname(output), { recursive: true });
await io.write(output, doc);

const check = describe(await io.read(output));
console.log(`${output}\n  ${kb(fileSize(input))} -> ${kb(fileSize(output))}, ${Math.round(check.tris)} triangles, ${check.nodes.length} nodes`);
table(check);
for (const n of notes) console.log('  note: ' + n);
for (const w of before.warnings) console.log('  warning: ' + w);
for (const e of before.errors) console.log('  ERROR: ' + e);
if (!before.errors.length) console.log('  no errors');
process.exit(args.includes('--strict') && before.errors.length ? 1 : 0);
