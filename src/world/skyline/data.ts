// Reads public/world/skyline/skyline.json + skyline.bin (made by pipeline/skyline). Owner: skyline.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Assets } from '../../core/assets';
import type { Slicer } from '../../core/slicer';

interface Stream { off: number; len: number; count: number; stride: number }
export interface Chunk { min: number[]; max: number[]; scale: number[]; verts: number; tris: number; /** x0, z0, x1, z1, top of the squares that hold something */ cells?: number[]; s: { pos: Stream; nrm: Stream; uv: Stream; index: Stream } }
export interface Index {
  params: { rows: number; texels: number }; open: { size: number[]; min: number[]; cell: number[] }; water: { min: number[]; size: number[] }; park: { min: number[]; size: number[] };
  trees: number[][]; walks?: number[][][]; /** people on the lawn: x, y, z, yaw, 0 sits / 1 lies / 2 stands, 1 = brought the blanket */ sits?: number[][]; chunks: Record<string, Chunk>; streams: { params: Stream; open: Stream; lines: Stream };
}
export interface CityData { idx: Index; params: Float32Array; open: Uint8Array; lines: Float32Array; geo: Record<string, THREE.BufferGeometry> }

export async function loadCity(assets: Assets, slicer: Slicer): Promise<CityData> {
  const [idx, buf] = await Promise.all([assets.json<Index>('world/skyline/skyline.json'), assets.bytes('world/skyline/skyline.bin')]);
  if (!idx) throw new Error('skyline.json is missing');
  const bytes = new Uint8Array(buf), D = MeshoptDecoder as any; await D.ready;
  const vert = async (s: Stream) => { const o = new Uint8Array(s.count * s.stride); D.decodeVertexBuffer(o, s.count, s.stride, bytes.subarray(s.off, s.off + s.len)); await slicer.tick(); return o; };
  const geo: CityData['geo'] = {};
  for (const [name, c] of Object.entries(idx.chunks)) {
    const pos = await vert(c.s.pos), nrm = await vert(c.s.nrm), uv = await vert(c.s.uv), ix = new Uint8Array(c.s.index.count * 4); D.decodeIndexBuffer(ix, c.s.index.count, 4, bytes.subarray(c.s.index.off, c.s.index.off + c.s.index.len)); await slicer.tick();
    const g = new THREE.BufferGeometry(), p = new THREE.BufferAttribute(new Uint16Array(pos.buffer), 4);
    g.setAttribute('position', p); g.setAttribute('aPos', p); g.setAttribute('aNrm', new THREE.BufferAttribute(new Int8Array(nrm.buffer), 4, true)); g.setAttribute('aUv', new THREE.BufferAttribute(new Int16Array(uv.buffer), 4)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(ix.buffer), 1));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(...(c.min as [number, number, number])), new THREE.Vector3(...(c.max as [number, number, number]))); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere()); geo[name] = g;
  }
  return { idx, params: new Float32Array((await vert(idx.streams.params)).buffer), open: await vert(idx.streams.open), lines: new Float32Array((await vert(idx.streams.lines)).buffer), geo };
}

export async function image(assets: Assets, r: THREE.WebGLRenderer, file: string, repeat: boolean, aniso = 1): Promise<THREE.Texture> {
  const res = await fetch(assets.url('world/skyline/' + file)); if (!res.ok) throw new Error(file + ': HTTP ' + res.status);
  const t = new THREE.Texture(await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
  t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = aniso; t.needsUpdate = true; r.initTexture(t); return t;
}
