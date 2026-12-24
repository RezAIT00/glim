// Turns whatever arrives in a GLB into the one vertex layout every world mesh has:
// position f32x3, normal i8x4 (normalized), uv f32x2 in metres, color u8x4 (masks). Owner: engine.
import * as THREE from 'three';

type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
/** Raw access to an attribute: reading through getX() costs several times more, and a layer has millions of vertices. */
function raw(a: Attr): { a: ArrayLike<number>; s: number; o: number; k: number } {
  const i = a as THREE.InterleavedBufferAttribute, il = i.isInterleavedBufferAttribute, arr = il ? i.data.array : (a as THREE.BufferAttribute).array;
  const k = !a.normalized ? 1 : arr instanceof Int8Array ? 1 / 127 : arr instanceof Uint8Array ? 1 / 255 : arr instanceof Int16Array ? 1 / 32767 : arr instanceof Uint16Array ? 1 / 65535 : 1;
  return { a: arr, s: il ? i.data.stride : a.itemSize, o: il ? i.offset : 0, k };
}

/** Normalised copy of a geometry with `m` applied. `keepUv1` for X_ materials that use a second UV set. */
export function bakeGeometry(src: THREE.BufferGeometry, m: THREE.Matrix4 | null, keepUv1 = false): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry(), sp = src.attributes.position as Attr, n = sp.count, pos = new Float32Array(n * 3), identity = !m || isIdentity(m);
  const { a: pa, s: ps, o: po, k: pk } = raw(sp), e = identity ? null : m!.elements;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0, p = po, q = 0; i < n; i++, p += ps, q += 3) {
    let x = pa[p] * pk, y = pa[p + 1] * pk, z = pa[p + 2] * pk;
    if (e) { const a = x, b = y, c = z; x = e[0] * a + e[4] * b + e[8] * c + e[12]; y = e[1] * a + e[5] * b + e[9] * c + e[13]; z = e[2] * a + e[6] * b + e[10] * c + e[14]; }
    pos[q] = x; pos[q + 1] = y; pos[q + 2] = z;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));

  let index = src.index ? (src.index.array as Uint16Array | Uint32Array).slice() : null;
  if (!index) { index = n > 65535 ? new Uint32Array(n) : new Uint16Array(n); for (let i = 0; i < n; i++) index[i] = i; }
  const mirrored = !identity && m!.determinant() < 0;
  if (mirrored) for (let i = 0; i < index.length; i += 3) { const t = index[i]; index[i] = index[i + 1]; index[i + 1] = t; }
  out.setIndex(new THREE.BufferAttribute(index, 1));

  let sn = src.attributes.normal as Attr | undefined;
  if (!sn) { const g = new THREE.BufferGeometry(); g.setAttribute('position', out.attributes.position); g.setIndex(out.index); g.computeVertexNormals(); sn = g.attributes.normal as THREE.BufferAttribute; out.userData.madeNormals = true; }
  const nor = new Int8Array(n * 4), turn = !identity && !out.userData.madeNormals ? new THREE.Matrix3().getNormalMatrix(m!).elements : null, { a: na, s: ns, o: no } = raw(sn);
  for (let i = 0, p = no, q = 0; i < n; i++, p += ns, q += 4) {
    let x = na[p], y = na[p + 1], z = na[p + 2];
    if (turn) { const a = x, b = y, c = z; x = turn[0] * a + turn[3] * b + turn[6] * c; y = turn[1] * a + turn[4] * b + turn[7] * c; z = turn[2] * a + turn[5] * b + turn[8] * c; }
    const l = 127 / (Math.sqrt(x * x + y * y + z * z) || 1); nor[q] = Math.round(x * l); nor[q + 1] = Math.round(y * l); nor[q + 2] = Math.round(z * l);
  }
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));

  const uv = new Float32Array(n * 2), su = src.attributes.uv as Attr | undefined;
  const pack = src.userData.glimUv as number[] | undefined; // 16-bit UVs written by pipeline/lib/pack.mjs
  if (su) { const { a, s, o, k } = raw(su), f = (pack?.[0] ?? 1) * k, u = pack?.[1] ?? 0, v = pack?.[2] ?? 0; for (let i = 0, p = o; i < n; i++, p += s) { uv[i * 2] = a[p] * f + u; uv[i * 2 + 1] = a[p + 1] * f + v; } }
  else { boxUv(pos, nor, uv); out.userData.madeUv = true; }
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (keepUv1 && src.attributes.uv1) {
    const { a, s, o, k } = raw(src.attributes.uv1 as Attr), u1 = new Float32Array(n * 2);
    for (let i = 0, p = o; i < n; i++, p += s) { u1[i * 2] = a[p] * k; u1[i * 2 + 1] = a[p + 1] * k; }
    out.setAttribute('uv1', new THREE.BufferAttribute(u1, 2));
  }

  const col = new Uint8Array(n * 4), sc = src.attributes.color as Attr | undefined;
  if (sc) {
    const { a, s, o, k } = raw(sc), f = k * 255;
    for (let i = 0, p = o, q = 0; i < n; i++, p += s, q += 4) { col[q] = byte(a[p] * f); col[q + 1] = byte(a[p + 1] * f); col[q + 2] = byte(a[p + 2] * f); col[q + 3] = 255; }
  } else { for (let i = 0; i < n; i++) { col[i * 4] = 255; col[i * 4 + 1] = 64; col[i * 4 + 2] = 128; col[i * 4 + 3] = 255; } out.userData.madeColor = true; }
  out.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
  const box = (out.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1))), c = box.getCenter(new THREE.Vector3()); let r = 0;
  for (let q = 0; q < pos.length; q += 3) { const x = pos[q] - c.x, y = pos[q + 1] - c.y, z = pos[q + 2] - c.z, d = x * x + y * y + z * z; if (d > r) r = d; }
  out.boundingSphere = new THREE.Sphere(c, Math.sqrt(r));
  return out;
}
const byte = (x: number) => (x <= 0 ? 0 : x >= 255 ? 255 : Math.round(x));

export function isIdentity(m: THREE.Matrix4): boolean {
  const e = m.elements;
  for (let i = 0; i < 16; i++) if (Math.abs(e[i] - (i % 5 === 0 ? 1 : 0)) > 1e-7) return false;
  return true;
}

/** Metre UVs by projecting along the strongest axis of the normal. V is up on walls. */
export function boxUv(pos: Float32Array, nor: Int8Array, uv: Float32Array) {
  for (let i = 0, n = uv.length / 2; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const ax = Math.abs(nor[i * 4]), ay = Math.abs(nor[i * 4 + 1]), az = Math.abs(nor[i * 4 + 2]);
    if (ay >= ax && ay >= az) { uv[i * 2] = x; uv[i * 2 + 1] = -z; }
    else if (ax >= az) { uv[i * 2] = nor[i * 4] > 0 ? -z : z; uv[i * 2 + 1] = y; }
    else { uv[i * 2] = nor[i * 4 + 2] > 0 ? x : -x; uv[i * 2 + 1] = y; }
  }
}
