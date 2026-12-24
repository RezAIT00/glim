// One draw call per material, however many different pieces it covers. Owner: engine.
// All pieces of a layer that share a material sit in one vertex buffer; every copy has its matrix and tint in a texture
// that never changes. Per frame only a list of numbers goes to the card: which copies, and how far their crossfade is.
//
// three.js draws a Batch as a BatchedMesh (WEBGL_multi_draw). Two shader chunks are replaced so that each part of the
// draw may cover many copies; after them every shader simply sees normal instancing (USE_INSTANCING, instanceMatrix, aTint).
// THREE.BatchedMesh itself can therefore not be used in this game.
import * as THREE from 'three';
import type { Slicer } from '../slicer';

THREE.ShaderChunk.batching_pars_vertex = /* glsl */`
#ifdef USE_BATCHING
  #if ! defined( GL_ANGLE_multi_draw )
    #define gl_DrawID _gl_DrawID
    uniform int _gl_DrawID;
  #endif
  attribute float gxHead;
  uniform highp sampler2D batchingTexture;
  uniform highp usampler2D batchingIdTexture;
  uint gxListAt( const in int i ) { int w = textureSize( batchingIdTexture, 0 ).x; return texelFetch( batchingIdTexture, ivec2( i % w, i / w ), 0 ).r; }
  // low 24 bits: number of the copy; high 8 bits: 0 solid, 1..127 fading in, 129..255 fading out
  uint gxEntry() { return gxListAt( int( gxListAt( int( gxHead + .5 ) + gl_DrawID ) ) + gl_InstanceID ); }
  vec4 gxCopy( const in uint e, const in int c ) { int w = textureSize( batchingTexture, 0 ).x, j = int( e & 0xffffffu ) * 4 + c; return texelFetch( batchingTexture, ivec2( j % w, j / w ), 0 ); }
  mat4 gxBatchMatrix( const in uint e ) { return mat4( vec4( gxCopy( e, 0 ).xyz, 0. ), vec4( gxCopy( e, 1 ).xyz, 0. ), vec4( gxCopy( e, 2 ).xyz, 0. ), vec4( gxCopy( e, 3 ).xyz, 1. ) ); }
  vec4 gxBatchTint() { uint e = gxEntry(); float f = float( e >> 24 ); return vec4( gxCopy( e, 0 ).w, gxCopy( e, 1 ).w, gxCopy( e, 2 ).w, f < .5 ? 1. : f < 128. ? f / 127. : ( 128. - f ) / 127. ); }
  #undef USE_BATCHING
  #define USE_INSTANCING
  #define GX_BATCH
  #define instanceMatrix gxInst
  #define aTint gxBatchTint()
#endif
`;
(THREE.ShaderChunk as Record<string, string>).batching_vertex = /* glsl */`
#ifdef GX_BATCH
  mat4 gxInst = gxBatchMatrix( gxEntry() );
#endif
`;

const NONE = new Int32Array(0);
type Counts = Int32Array & { copies?: Int32Array };

export class Batch extends THREE.Mesh<THREE.BufferGeometry, THREE.Material> {
  readonly isBatchedMesh = true;
  // Names three.js looks for.
  _matricesTexture: THREE.DataTexture; _indirectTexture: THREE.DataTexture | null = null; readonly _colorsTexture = null;
  _multiDrawStarts = NONE; _multiDrawCounts: Counts = NONE; _multiDrawCount = 0;
  /** Where this batch keeps the list positions of its parts. */
  head = 0; room = 0;
  private headAttr = new THREE.InstancedBufferAttribute(new Float32Array(1), 1, false, 1 << 24);
  /** The same buffers with the crossfade shader. */
  fade: Batch | null = null;
  /** The same buffers as the sun sees them: depth only (see SunView in instancer.ts). */
  sun: Batch | null = null;
  /** false: throws no shadow. */ casts = true;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, copies: THREE.DataTexture) {
    super(shareGeometry(geo), mat); this.geometry.setAttribute('gxHead', this.headAttr); this._matricesTexture = copies;
    this.frustumCulled = false; this.matrixAutoUpdate = false; this.matrixWorldAutoUpdate = false; this.receiveShadow = true; this.visible = false;
  }
  reserve(room: number, head: number) {
    this.room = room; this.head = head; this.headAttr.setX(0, head); this.headAttr.needsUpdate = true;
    this._multiDrawStarts = new Int32Array(room); this._multiDrawCounts = new Int32Array(room); this._multiDrawCounts.copies = new Int32Array(room);
  }
  push(list: Uint32Array, r: Range, copies: number, at: number) {
    const n = this._multiDrawCount++; this._multiDrawStarts[n] = r.start * 4; this._multiDrawCounts[n] = r.count; this._multiDrawCounts.copies![n] = copies; list[this.head + n] = at;
  }
  // One draw per part, for browsers without multi-draw.
  onBeforeRender = () => { pending = this._multiDrawCounts; parts = this._multiDrawCount; part = 0; }; // see-through double-sided pieces come round twice
  onAfterRender = () => { pending = null; };
}
let pending: Counts | null = null, part = 0, parts = 0;

/** A piece of a batch's index buffer: one mesh of one LOD level. */
export interface Range { batch: Batch; start: number; count: number }

/** Lets three.js draw a different number of copies for each part. */
export function enableBatches(renderer: THREE.WebGLRenderer, off = false): { parts: number } {
  const gl = renderer.getContext() as WebGL2RenderingContext, info = renderer.info.render, stats = { parts: 0 };
  if (off) { const get = gl.getExtension.bind(gl); (gl as any).getExtension = (n: string) => (n === 'WEBGL_multi_draw' ? null : get(n as 'OES_texture_float_linear')); }
  const ext = off ? null : (gl.getExtension('WEBGL_multi_draw') as any);
  if (ext) {
    const plain = ext.multiDrawElementsWEBGL.bind(ext), many = ext.multiDrawElementsInstancedWEBGL.bind(ext);
    ext.multiDrawElementsWEBGL = (mode: number, counts: Counts, co: number, type: number, starts: Int32Array, so: number, n: number) => {
      const c = counts.copies; if (!c) return plain(mode, counts, co, type, starts, so, n);
      many(mode, counts, 0, type, starts, 0, c, 0, n); stats.parts += n;
      let t = 0; for (let i = 0; i < n; i++) t += counts[i] * (c[i] - 1); info.triangles += t / 3;
    };
    keep = ext;
  } else {
    const draw = gl.drawElements.bind(gl);
    gl.drawElements = (mode, count, type, offset) => { if (!pending) return draw(mode, count, type, offset); const c = pending.copies![part]; part = (part + 1) % parts; gl.drawElementsInstanced(mode, count, type, offset, c); stats.parts++; info.triangles += (count * (c - 1)) / 3; };
  }
  return stats;
}
let keep: unknown; // the browser may forget our changes to the extension when nobody holds it
void keep;

/** Same vertex buffers, own identity (extra attributes, draw range). */
export function shareGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
  g.setIndex(geo.index); g.boundingBox = geo.boundingBox; g.boundingSphere = geo.boundingSphere; return g;
}

const MAX_VERTS = 150_000;   // one buffer is one upload: about 6 MB, no visible stall while playing
/** Where a mesh ended up: number of the batch, first index, count. */
export type PackedRange = [batch: number, start: number, count: number];
/** Plain numbers only, so a worker can hand it over. */
export type PackedVerts = Record<'position' | 'normal' | 'uv' | 'color', TypedArray> & { uv1?: TypedArray };
export interface PackedBatch { mat: string; fades: boolean; verts: PackedVerts; index: Uint32Array }
type TypedArray = Float32Array | Int8Array | Uint8Array;
interface Bin { mat: string; uv1: boolean; geos: THREE.BufferGeometry[]; verts: number; index: number; fades: boolean; no: number }
/** One mesh and the key of its material. */
export interface Part { geo: THREE.BufferGeometry; mat: string }

/** Collects geometry by material and joins it. Works in a worker too. */
export class BatchPacker {
  private open = new Map<string, Bin>(); private bins: Bin[] = [];
  private known = new Map<string, PackedRange>();
  /** Meshes that share a material become one range. They must stay together, so they go in with one call. */
  add(parts: Part[], fades: boolean): PackedRange {
    const p = parts[0], one = parts.length === 1 ? `${p.mat}|${p.geo.uuid}` : '', old = one && this.known.get(one);
    if (old) { this.bins[old[0]].fades ||= fades; return old; }
    const uv1 = !!p.geo.attributes.uv1, key = p.mat + (uv1 ? '|uv1' : ''); let verts = 0; for (const q of parts) verts += q.geo.attributes.position.count;
    let b = this.open.get(key); if (b && b.verts + verts > MAX_VERTS) b = undefined;
    if (!b) { this.open.set(key, (b = { mat: p.mat, uv1, geos: [], verts: 0, index: 0, fades: false, no: this.bins.length })); this.bins.push(b); }
    const start = b.index; for (const q of parts) { b.geos.push(q.geo); b.verts += q.geo.attributes.position.count; b.index += q.geo.index!.count; }
    b.fades ||= fades; const r: PackedRange = [b.no, start, b.index - start]; if (one) this.known.set(one, r); return r;
  }
  async join(slicer: Pick<Slicer, 'tick'>): Promise<PackedBatch[]> {
    const out: PackedBatch[] = [];
    for (const b of this.bins) {
      const nv = b.verts, position = new Float32Array(nv * 3), normal = new Int8Array(nv * 4), uv = new Float32Array(nv * 2), color = new Uint8Array(nv * 4), uv1 = b.uv1 ? new Float32Array(nv * 2) : undefined, index = new Uint32Array(b.index); let v = 0, k = 0;
      for (const g of b.geos) {
        const a = g.attributes, ix = g.index!.array;
        position.set(a.position.array, v * 3); normal.set(a.normal.array, v * 4); uv.set(a.uv.array, v * 2); color.set(a.color.array, v * 4); if (uv1 && a.uv1) uv1.set(a.uv1.array, v * 2);
        for (let i = 0; i < ix.length; i++) index[k++] = ix[i] + v;
        v += a.position.count; await slicer.tick();
      }
      b.geos = []; out.push({ mat: b.mat, fades: b.fades, verts: { position, normal, uv, color, ...(uv1 ? { uv1 } : {}) }, index });
    }
    return out;
  }
}

export function packedGeometry(p: { verts: PackedVerts; index: Uint32Array }, keep = false): THREE.BufferGeometry {
  const on = <T extends THREE.BufferAttribute>(a: T) => (keep ? a : drop(a)), g = new THREE.BufferGeometry(), put = (k: string, a: TypedArray, n: number, norm = false) => g.setAttribute(k, on(new THREE.BufferAttribute(a, n, norm)));
  put('position', p.verts.position, 3); put('normal', p.verts.normal, 4, true); put('uv', p.verts.uv, 2); put('color', p.verts.color, 4, true); if (p.verts.uv1) put('uv1', p.verts.uv1, 2);
  g.setIndex(on(new THREE.BufferAttribute(p.index, 1))); if (keep) { g.computeBoundingBox(); g.computeBoundingSphere(); return g; }
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e4, -1e4, -1e4), new THREE.Vector3(1e4, 1e4, 1e4));
  return g;
}
/** Main memory is freed once the graphics card has the data. A lost context asks for a reload anyway. */
function drop<T extends THREE.BufferAttribute>(a: T): T { a.onUpload(function (this: THREE.BufferAttribute) { (this as any).array = new (this.array.constructor as any)(0); }); return a; }

/** Matrix columns with the tint in the unused fourth row: 4 texels per copy. */
export function copiesTexture(count: number): THREE.DataTexture {
  const w = 1024, h = Math.max(1, Math.ceil((count * 4) / w));
  return new THREE.DataTexture(new Float32Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.FloatType);
}
export const LIST_W = 2048;
export function listTexture(size: number): THREE.DataTexture {
  const h = Math.max(1, Math.ceil(size / LIST_W)), t = new THREE.DataTexture(new Uint32Array(LIST_W * h), LIST_W, h, THREE.RedIntegerFormat, THREE.UnsignedIntType);
  return t;
}
