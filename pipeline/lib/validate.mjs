// Checks one layer folder against the contract, without opening the game. Owner: engine.
//   node D:/NYC-Parkour/pipeline/lib/validate.mjs <layer> [<layer> ...]     exit code 1 when something is wrong
import { getBounds } from '@gltf-transform/core';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, describe, fileSize, kb, library, makeIO, meshTris, meshesUnder } from './glb.mjs';

const SURF = new Set('brick brownstone stone concrete asphalt tar gravel metal wood glass foliage grass water fabric'.split(' '));
const FLAGS = new Set('nowall noledge bounce soft oneway kill nocam'.split(' '));
// Whole world with some room, from data/frame.json if it says so. The skyline and river reach further.
const BOX = { x: 420, y: [-25, 140], z: [-90, 420] };
const names = process.argv.slice(2); if (!names.length) { console.error('usage: node validate.mjs <layer> ...'); process.exit(2); }
const io = await makeIO(), lib = library(); let bad = 0;

/** Triangles of the level the sun map uses: the same rule as src/core/world/builder.ts. */
function sunTris(name, n, s, nodes) {
  const levels = [n, ...(s.lod ?? [1, 2, 3].map((i) => `${name}_L${i}`)).map((l) => nodes.get(l)).filter(Boolean)], b = getBounds(n.node), radius = Math.hypot(...b.max.map((v, i) => v - b.min[i])) / 2;
  return levels[Math.min(levels.length - 1, s.shadowLod ?? (levels.length > 1 && radius < 4 && n.tris > 600 ? 1 : 0))].tris;
}
for (const layer of names) {
  const dir = join(ROOT, 'public/world', layer), err = [], warn = [], info = [];
  const E = (s) => { if (!err.includes(s)) err.push(s); }, W = (s) => { if (!warn.includes(s)) warn.push(s); };
  const json = (f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch (e) { E(`${f}: ${e.code === 'ENOENT' ? 'missing' : e.message}`); return null; } };
  console.log(`\n${layer}`);
  if (!existsSync(dir)) { console.log('  ERROR: folder public/world/' + layer + ' does not exist'); bad++; continue; }
  const bare = !existsSync(join(dir, 'layer.json')) && existsSync(join(dir, 'colliders.json'));
  const spec = bare ? { name: layer, colliders: 'colliders.json' } : json('layer.json');
  if (spec) {
    const known = ['name', 'models', 'instances', 'colliders', 'place', 'code', 'shadow', 'hides', 'bake'];
    if (!bare && spec.name !== layer) E(`layer.json: name is "${spec.name}", the folder is "${layer}"`);
    for (const k of Object.keys(spec)) if (!known.includes(k)) W(`layer.json: "${k}" means nothing to the loader`);
    if (spec.code && !existsSync(join(ROOT, 'src/world', layer + '.ts'))) E(`layer.json says code, but src/world/${layer}.ts does not exist`);
    for (const h of spec.hides ?? []) if (!/^[^/]+\/.+/.test(h)) E(`hides "${h}" must be "<layer>/<node>"`);
    const nodes = new Map(); let bytes = 0, modelTris = 0;
    for (const f of spec.models ?? []) {
      const p = join(dir, f); if (!existsSync(p)) { E(`${f}: missing`); continue; }
      bytes += fileSize(p); let doc; try { doc = await io.read(p); } catch (e) { E(`${f}: ${e.message}`); continue; }
      const d = describe(doc, lib); d.errors.forEach((e) => E(`${f}: ${e}`)); d.warnings.forEach((w) => W(`${f}: ${w}`)); modelTris += d.tris;
      const used = doc.getRoot().listExtensionsUsed().map((x) => x.extensionName);
      if (d.tris > 2000 && !used.includes('EXT_meshopt_compression')) W(`${f} is not compressed (${kb(fileSize(p))}): run pack.mjs`);
      for (const n of doc.getRoot().listNodes()) if (n.getName()) nodes.set(n.getName(), { tris: meshesUnder(n).reduce((a, m) => a + meshTris(m.getMesh()), 0), loose: d.nodes.find((x) => x.name === n.getName())?.loose, node: n });
      const tex = doc.getRoot().listTextures(); for (const t of tex) if (t.getMimeType() !== 'image/ktx2') W(`${f}: texture "${t.getName() || t.getURI()}" is ${t.getMimeType()}, use KTX2`);
    }
    let copies = 0, drawn = 0; const heavy = []; const used = new Set();
    if (spec.instances) {
      const inst = json(spec.instances); if (inst) bytes += fileSize(join(dir, spec.instances));
      for (const [name, s] of Object.entries(inst ?? {})) {
        const n = nodes.get(name); used.add(name); if (!n) { E(`${spec.instances}: no node "${name}" in the GLB`); continue; }
        if (!Array.isArray(s.xf) || s.xf.length % 10 || !s.xf.length) { E(`"${name}": xf needs 10 numbers per copy, it has ${s.xf?.length}`); continue; }
        const c = s.xf.length / 10; copies += c; drawn += c * n.tris; heavy.push({ name, c, t: n.tris, l1: nodes.get(s.lod?.[0] ?? name + '_L1')?.tris, cast: s.shadow ?? spec.shadow ?? true, sun: sunTris(name, n, s, nodes) }); let out = 0, q = 0, flat = 0, nan = 0;
        for (let i = 0; i < s.xf.length; i += 10) {
          const v = s.xf.slice(i, i + 10); if (v.some((x) => !Number.isFinite(x))) { nan++; continue; }
          if (Math.abs(v[0]) > BOX.x || v[1] < BOX.y[0] || v[1] > BOX.y[1] || v[2] < BOX.z[0] || v[2] > BOX.z[1]) out++;
          if (Math.abs(Math.hypot(v[3], v[4], v[5], v[6]) - 1) > 0.01) q++; if (v[7] * v[8] * v[9] === 0) flat++;
        }
        if (nan) E(`"${name}": ${nan} copies contain something that is not a number`);
        if (q) E(`"${name}": ${q} copies have a rotation that is not a unit quaternion (order is x, y, z, w)`);
        if (flat) E(`"${name}": ${flat} copies have scale 0`); if (out) W(`"${name}": ${out} copies stand outside the district`);
        if (n.loose) W(`"${name}": the node has rotation or scale of its own, copies ignore it. Apply transforms (pack.mjs does it)`);
        if (s.tint) { if (s.tint.length !== c * 3) E(`"${name}": tint has ${s.tint.length} numbers, expected ${c * 3}`); else if (s.tint.some((t) => t < 0.4 || t > 1.8)) W(`"${name}": tints should stay near 1 (0.8 to 1.2)`); }
        for (const l of s.lod ?? []) { used.add(l); if (!nodes.has(l)) E(`"${name}": LOD node "${l}" is not in the GLB`); }
        if (s.lodDist && s.lodDist.some((d, i, a) => i && d <= a[i - 1])) E(`"${name}": lodDist must grow`);
        const hasLod = s.lod?.length || nodes.has(name + '_L1'); if (!hasLod && n.tris * c > 300000) W(`"${name}": ${c} copies of ${Math.round(n.tris)} triangles without LOD, use pack.mjs --lods 2`);
      }
    }
    const pats = spec.place ?? (spec.instances ? [] : ['*']); let placed = 0;
    for (const p of pats) {
      const re = new RegExp('^' + p.split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'), hit = [...nodes.keys()].filter((n) => re.test(n) && !/_L\d$/.test(n) && !n.startsWith('COL_'));
      if (!hit.length && nodes.size) E(`place "${p}" matches no node`); for (const h of hit) { used.add(h); placed++; drawn += nodes.get(h).tris; }
    }
    if (!spec.code && !(spec.place && !spec.place.length)) for (const n of nodes.keys()) if (!used.has(n) && !/_L\d$/.test(n) && !n.startsWith('COL_') && nodes.get(n).tris) W(`node "${n}" is in the GLB but never used`);
    let boxes = 0, prisms = 0, ramps = 0, meshes = 0;
    if (spec.colliders) {
      const c = json(spec.colliders);
      const meta = (o, w) => { if (o.s && !SURF.has(o.s)) E(`${w}: unknown surface "${o.s}"`); if (o.side && !SURF.has(o.side)) E(`${w}: unknown surface "${o.side}"`); for (const f of o.f ?? []) if (!FLAGS.has(f)) E(`${w}: unknown flag "${f}"`); };
      c?.boxes?.forEach((b, i) => {
        boxes++; const w = `collider box ${i}`; meta(b, w); if (b.c?.length !== 3 || b.h?.length !== 3 || [...b.c, ...b.h, b.ry ?? 0].some((x) => !Number.isFinite(x))) return E(`${w}: needs c [x,y,z] and h [hx,hy,hz]`);
        if (b.h.some((x) => x <= 0)) E(`${w}: h are half sizes and must be above 0`); else if (Math.min(...b.h) < 0.03) W(`${w} at ${b.c.map((x) => x.toFixed(1))} is thinner than 6 cm`);
      });
      c?.prisms?.forEach((p, i) => { prisms++; const w = `collider prism ${i}`; meta(p, w); if (!(p.p?.length >= 3)) E(`${w}: needs at least 3 points`); if (!(p.y1 > p.y0)) E(`${w}: y1 must be above y0`); });
      c?.ramps?.forEach((r, i) => { ramps++; const w = `collider ramp ${i}`; meta(r, w); if (r.a?.length !== 3 || r.b?.length !== 3 || !(r.w > 0)) E(`${w}: needs a [x,y,z], b [x,y,z] and w (width)`); });
      for (const m of c?.meshes ?? []) { meshes++; meta(m, `collider mesh ${m.node}`); if (!existsSync(join(dir, m.glb))) E(`collider mesh: ${m.glb} is missing`); else { const d = await io.read(join(dir, m.glb)); if (m.node && !d.getRoot().listNodes().some((n) => n.getName() === m.node)) E(`collider mesh: no node "${m.node}" in ${m.glb}`); } }
    }
    for (const f of readdirSync(dir)) if (/\.(png|jpe?g|blend|tif|exr)$/i.test(f)) W(`${f}: sources belong in work/ or downloads/, not in public/`);
    const cast = heavy.filter((h) => h.cast !== false).reduce((a, h) => a + h.c * h.sun, 0); heavy.sort((a, b) => b.c * b.t - a.c * a.t);
    info.push(`${kb(bytes)}, ${nodes.size} nodes, ${Math.round(modelTris)} triangles in the files`, `${placed} placed nodes, ${copies} copies, ${(drawn / 1e6).toFixed(2)} M triangles if all were drawn at full detail`);
    if (copies) info.push(`${(cast / 1e6).toFixed(2)} M triangles of the copies throw shadows, each at its shadow level ("shadowLod"; "shadow": false for flat, tiny or indoor pieces); most: ${heavy.filter((h) => h.cast !== false).sort((a, b) => b.c * b.sun - a.c * a.sun).slice(0, 4).map((h) => `${h.name} ${h.c} x ${Math.round(h.sun)}`).join(', ')}`, 'heaviest: ' + heavy.slice(0, 6).map((h) => `${h.name} ${h.c} x ${Math.round(h.t)}${h.l1 ? ' (L1 ' + Math.round(h.l1) + ')' : ' (no LOD)'}`).join(', '));
    if (boxes + prisms + ramps + meshes) info.push(`colliders: ${boxes} boxes, ${prisms} prisms, ${ramps} ramps, ${meshes} meshes`);
  }
  for (const i of info) console.log('  ' + i);
  // The same complaint about many pieces becomes one line.
  const group = (l) => { const m = new Map(); for (const s of l) { const k = s.replace(/"[^"]*"/, '""').replace(/[\d.]+$/, ''), g = m.get(k); if (g) g.push(s); else m.set(k, [s]); } return [...m.values()].flatMap((g) => g.length < 4 ? g : [`${g[0]}  (and ${g.length - 1} more like this: ${g.slice(1, 6).map((s) => s.match(/"([^"]*)"/)?.[1]).filter(Boolean).join(', ')}${g.length > 6 ? ', ...' : ''})`]); };
  const cap = (l, t) => { l = group(l); for (const s of l.slice(0, 25)) console.log(`  ${t}: ${s}`); if (l.length > 25) console.log(`  ... and ${l.length - 25} more`); };
  cap(warn, 'warning'); cap(err, 'ERROR'); if (!err.length) console.log('  OK'); else bad++;
}
process.exit(bad ? 1 : 0);
