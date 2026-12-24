// Sorts the copies of a piece into 20 m ground cells, ready for the graphics card. Runs in the loader's worker. Owner: engine.
export const CELL = 20;
export interface SortedCopies {
  /** A 4x4 matrix per copy; its unused fourth row holds the tint. */ data: Float32Array;
  /** Bounding sphere per copy, world space. */ sph: Float32Array;
  /** Per cell: x, z (in cells), 1 = roof level, number of copies. The copies of a cell stand together. */ cells: Int32Array;
  /** Per cell: min x y z, max x y z. */ boxes: Float32Array;
}
export function sortCopies(src: Float32Array, tint: ArrayLike<number> | null, c: { x: number; y: number; z: number }, radius: number): SortedCopies {
  const n = src.length / 16, at = new Float32Array(n * 4), key = new Int32Array(n), order = new Uint32Array(n), data = new Float32Array(n * 16), sph = new Float32Array(n * 4), cells: number[] = [], boxes: number[] = [];
  for (let i = 0; i < n; i++) {
    const o = i * 16, x = src[o] * c.x + src[o + 4] * c.y + src[o + 8] * c.z + src[o + 12], y = src[o + 1] * c.x + src[o + 5] * c.y + src[o + 9] * c.z + src[o + 13], z = src[o + 2] * c.x + src[o + 6] * c.y + src[o + 10] * c.z + src[o + 14];
    at[i * 4] = x; at[i * 4 + 1] = y; at[i * 4 + 2] = z;
    at[i * 4 + 3] = radius * Math.sqrt(Math.max(src[o] ** 2 + src[o + 1] ** 2 + src[o + 2] ** 2, src[o + 4] ** 2 + src[o + 5] ** 2 + src[o + 6] ** 2, src[o + 8] ** 2 + src[o + 9] ** 2 + src[o + 10] ** 2));
    // Street level and roof level are separate cells.
    key[i] = ((Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512)) * 2 + (y > 7 ? 1 : 0); order[i] = i;
  }
  order.sort((a, b) => key[a] - key[b] || a - b);
  for (let k = 0, last = -1, m = -1; k < n; k++) {
    const i = order[k], q = k * 16; for (let j = 0; j < 16; j++) data[q + j] = src[i * 16 + j];
    for (let j = 0; j < 3; j++) data[q + j * 4 + 3] = tint ? tint[i * 3 + j] : 1; data[q + 15] = 1;
    for (let j = 0; j < 4; j++) sph[k * 4 + j] = at[i * 4 + j];
    if (key[i] !== last) { last = key[i]; m++; cells.push((last >> 11) - 512, ((last >> 1) & 1023) - 512, last & 1, 0); boxes.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity); }
    cells[m * 4 + 3]++; const r = at[i * 4 + 3];
    for (let j = 0; j < 3; j++) { const v = at[i * 4 + j]; boxes[m * 6 + j] = Math.min(boxes[m * 6 + j], v - r); boxes[m * 6 + 3 + j] = Math.max(boxes[m * 6 + 3 + j], v + r); }
  }
  return { data, sph, cells: Int32Array.from(cells), boxes: Float32Array.from(boxes) };
}
