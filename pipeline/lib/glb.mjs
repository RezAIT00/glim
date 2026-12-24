// Shared by pack.mjs and validate.mjs: read a GLB, describe it, find what breaks the contract. Owner: engine.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export async function makeIO() {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
}
/** { id: Set(presets) } or null when there is no library yet. */
export function library() {
  const f = join(ROOT, 'public/materials/library.json'); if (!existsSync(f)) return null;
  const j = JSON.parse(readFileSync(f, 'utf8')), out = new Map();
  for (const [id, m] of Object.entries(j.materials ?? {})) out.set(id, new Set(Object.keys(m.presets ?? m.tint?.presets ?? {})));
  return out;
}
export const cleanMat = (n) => (n || '').replace(/\.\d{3}$/, '');
export const kb = (n) => (n > 1e6 ? (n / 1e6).toFixed(2) + ' MB' : (n / 1e3).toFixed(0) + ' kB');
export const fileSize = (f) => statSync(f).size;
const mag = (v) => Math.hypot(...v);

const primTris = (p) => (p.getMode() === 4 ? (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3 : 0);
export const meshTris = (m) => m.listPrimitives().reduce((a, p) => a + primTris(p), 0);

/** All mesh nodes under a node, itself included. */
export function meshesUnder(node) { const out = []; node.traverse((n) => { if (n.getMesh()) out.push(n); }); return out; }

/** Nodes a layer can name: every named node that is not just a part of a packed one. */
export function namedNodes(doc) { return doc.getRoot().listNodes().filter((n) => n.getName()); }

export function describe(doc, lib = library()) {
  const root = doc.getRoot(), errors = [], warnings = [], materials = new Map(), nodes = [];
  const add = (l, s) => { if (!l.includes(s)) l.push(s); };
  const seen = new Set();
  for (const n of namedNodes(doc)) {
    const ms = meshesUnder(n); let tris = 0, verts = 0;
    if (seen.has(n.getName())) add(errors, `two nodes are called "${n.getName()}"`); seen.add(n.getName());
    if (/\.\d{3}$/.test(n.getName())) add(warnings, `node "${n.getName()}" has a Blender copy number, is that wanted?`);
    for (const m of ms) for (const p of m.getMesh().listPrimitives()) { tris += primTris(p); verts += p.getAttribute('POSITION')?.getCount() ?? 0; }
    const r = n.getRotation(), s = n.getScale(), t = n.getTranslation();
    const direct = n.getMesh(), quant = direct && direct.listPrimitives().some((p) => !(p.getAttribute('POSITION')?.getArray() instanceof Float32Array));
    const loose = !quant && (mag([r[0], r[1], r[2]]) > 1e-4 || s.some((x) => Math.abs(x - 1) > 1e-4));
    nodes.push({ name: n.getName(), tris, verts, pos: t, loose, meshes: ms.length });
  }
  for (const mesh of root.listMeshes()) {
    const at = mesh.listParents().find((p) => p.propertyType === 'Node'), label = at?.getName() || at?.listParents().find((p) => p.propertyType === 'Node')?.getName() || mesh.getName();
    for (const p of mesh.listPrimitives()) {
      const mat = p.getMaterial(), name = cleanMat(mat?.getName()), tris = primTris(p);
      if (p.getMode() !== 4) add(warnings, `"${label}" contains lines or points, they are not drawn`);
      const e = materials.get(name) ?? { tris: 0, prims: 0 }; e.tris += tris; e.prims++; materials.set(name, e);
      if (!name) add(errors, `"${label}" has faces without a material`);
      else if (name.startsWith('M_')) {
        const [id, preset] = name.slice(2).split('@');
        if (lib && !lib.has(id) && id !== 'flame') add(errors, `material M_${id} is not in public/materials/library.json ("${label}")`);
        else if (lib && preset && lib.get(id).size && !lib.get(id).has(preset)) add(errors, `material M_${id} has no preset "${preset}" ("${label}")`);
      } else if (!/^X_[a-z0-9]+_/i.test(name)) add(errors, `material "${name}" must be called M_<id> or X_<layer>_<name> ("${label}")`);
      if (!p.getAttribute('TEXCOORD_0')) add(name.startsWith('X_') ? errors : warnings, `"${label}" (${name}) has no UVs` + (name.startsWith('X_') ? '' : '; the game will box-project them in metres'));
      else if (name.startsWith('M_')) {
        const uv = density(p); if (uv && (uv < 0.4 || uv > 2.5)) add(warnings, `"${label}" (${name}): UVs are ${uv.toFixed(2)} units per metre, the contract wants 1`);
      }
      if (!p.getAttribute('COLOR_0')) add(warnings, `"${label}" has no vertex colours (COLOR_0 masks), it will look clean and flat`);
      else { const c = p.getAttribute('COLOR_0'), e = [], a = Math.min(c.getCount(), 4000); let hi = 0; for (let i = 0; i < a; i++) { c.getElement(i, e); hi = Math.max(hi, e[0]); } if (hi < 0.35) add(warnings, `"${label}": the cavity mask (red) is dark everywhere, highest value ${hi.toFixed(2)}`); }
      if (!p.getAttribute('NORMAL')) add(warnings, `"${label}" has no normals`);
    }
  }
  return { nodes, materials, errors, warnings, tris: root.listMeshes().reduce((a, m) => a + meshTris(m), 0) };
}

/** Median UV units per metre of a primitive, from a sample of its triangles. */
export function density(p) {
  const pos = p.getAttribute('POSITION'), uv = p.getAttribute('TEXCOORD_0'), idx = p.getIndices(), n = primTris(p); if (!n) return 0;
  if (p.getExtras().glimUv || !(pos.getArray() instanceof Float32Array)) return 0;
  const out = [], step = Math.max(1, Math.floor(n / 300)), P = [[], [], []], U = [[], [], []];
  for (let t = 0; t < n; t += step) {
    for (let k = 0; k < 3; k++) { const i = idx ? idx.getScalar(t * 3 + k) : t * 3 + k; pos.getElement(i, P[k]); uv.getElement(i, U[k]); }
    const a = [0, 1, 2].map((i) => P[1][i] - P[0][i]), b = [0, 1, 2].map((i) => P[2][i] - P[0][i]);
    const area = mag([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]) / 2;
    const ua = Math.abs((U[1][0] - U[0][0]) * (U[2][1] - U[0][1]) - (U[2][0] - U[0][0]) * (U[1][1] - U[0][1])) / 2;
    if (area > 1e-7) out.push(Math.sqrt(ua / area));
  }
  out.sort((a, b) => a - b); return out.length ? out[out.length >> 1] : 0;
}
export function table(d, max = 40) {
  const l = [...d.nodes].sort((a, b) => b.tris - a.tris);
  for (const n of l.slice(0, max)) console.log(`  ${n.name.padEnd(34)} ${String(Math.round(n.tris)).padStart(8)} tris`);
  if (l.length > max) console.log(`  ... and ${l.length - max} more nodes`);
  console.log('materials: ' + [...d.materials].map(([n, m]) => `${n || '(none)'} ${Math.round(m.tris)}`).join(', '));
}
