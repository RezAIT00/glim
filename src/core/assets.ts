// Loaders shared by every module: GLB with meshopt and KTX2, decoders served from public/lib. Owner: engine.
// Use through ctx.services.assets, so workers and transcoders exist once.
import * as THREE from 'three';
import { another, fetchBytes, fetchStream, heard } from './fetchagain';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Slicer } from './slicer';
import { unzip, unzipText } from './unzip';

// three.js loads plain pictures with an <img>, which does not say why it failed: four more tries, 12 seconds.
if (import.meta.env.PROD) {
  const load = THREE.ImageLoader.prototype.load;
  THREE.ImageLoader.prototype.load = function (url, onLoad, onProgress, onError) {
    const s = { n: 0, offline: 0 }, go = (): HTMLImageElement => load.call(this, url, onLoad, onProgress, (e) => { if (/^(blob|data):/.test(url) || s.n > 3) onError?.(e); else void another(s).then((ok) => { if (ok) go(); else onError?.(e); }); });
    return go();
  };
}

const EMPTY = new Uint8Array(0);
/** Gives a picture that is in use the content of another one, in place: every material that has it shows the sharp one. */
export function swapPicture(renderer: THREE.WebGLRenderer, t: THREE.Texture, full: THREE.Texture) {
  const own = (full as THREE.CompressedTexture).isCompressedTexture ? (full.mipmaps as THREE.CompressedTextureMipmap[]).map((m) => ({ ...m })) : [];
  t.dispose(); t.source = full.source; t.mipmaps = own; t.format = full.format; t.type = full.type; t.needsUpdate = true; renderer.initTexture(t);
  for (const m of own) m.data = EMPTY; // the graphics card has it now; a lost context asks for a reload anyway
}

const SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'] as const;
/** Pairs of pictures that materials of the same name have in the same place: [in use, sharp]. */
export function samePictures(old: Iterable<THREE.Material>, fresh: Iterable<THREE.Material>): Map<THREE.Texture, THREE.Texture> {
  const names = new Map([...old].map((m) => [m.name, m])), out = new Map<THREE.Texture, THREE.Texture>();
  for (const m of fresh) { const o = names.get(m.name) as any; if (o) for (const s of SLOTS) if (o[s] && (m as any)[s]) out.set(o[s], (m as any)[s]); }
  return out;
}

/** The full file of a picture comes without the bytes that its small version has already brought ("GLFR", a list of [offset in the small
 *  version or -1 = from here, length], then the new bytes; written by pipeline/lib/lite.mjs). This puts it together again. */
export function wholePicture(b: ArrayBuffer, small: ArrayBuffer | undefined): ArrayBuffer {
  const v = new DataView(b); if (b.byteLength < 8 || v.getUint32(0, true) !== 0x52464c47) return b; if (!small) throw new Error('its small version is missing');
  const n = v.getUint32(4, true); let at = 8 + n * 8, size = 0; for (let i = 0; i < n; i++) size += v.getUint32(12 + i * 8, true);
  const out = new Uint8Array(size); let to = 0;
  for (let i = 0; i < n; i++) { const from = v.getInt32(8 + i * 8, true), len = v.getUint32(12 + i * 8, true); out.set(from < 0 ? new Uint8Array(b, at, len) : new Uint8Array(small, from, len), to); if (from < 0) at += len; to += len; }
  return out.buffer;
}

/** KTX2 pictures. A finished build has all loose ones in a small size too, in one file (materials/first.bin, pipeline/lib/lite.mjs).
 *  Those come first, so the game can start; `sharpen` fetches the full ones later. Without that file everything loads in full. */
class Pictures extends KTX2Loader {
  private first: Promise<Map<string, ArrayBuffer> | null> = Promise.resolve(null); private list: Promise<Record<string, [number, number]> | null> = Promise.resolve(null); private later: { t: THREE.Texture; url: string; key: string }[] = []; private go: (() => void) | null = null;
  readonly stats = { small: 0, sharp: 0 };
  /** Whole models that came with small pictures; `sharpen` gives them the ones of the full file. */
  readonly models: { gltf: GLTF; url: string }[] = [];
  /** Address of the version of a model with small pictures, if this build has one. */
  async smallGlb(path: string): Promise<string | null> { return !this.full && (await this.list)?.[path] ? path.replace(/\.glb$/, '~lite.glb') : null; }
  /** Loads the full pictures at once, as before (?lite=0). */
  full = false;
  private async bytes(url: string, key: string, low: boolean): Promise<ArrayBuffer> {
    const { r, b } = await fetchBytes(url, { cache: 'no-cache', priority: low ? 'low' : 'auto' }); if (!b) throw new Error(`${url}: HTTP ${r.status}`); return wholePicture(b, (await this.first)?.get(key));
  }
  open(url: string) {
    // The list stands at the head of the file, so what it names is known long before the pictures are here.
    let told = (_: Record<string, [number, number]> | null) => {}; this.list = new Promise((ok) => { told = ok; });
    this.first = fetchStream(url, { cache: 'no-cache', priority: 'high' }, async (r) => {
      if (!r.ok || !r.body) return null;
      const rd = r.body.getReader(), parts: Uint8Array<ArrayBuffer>[] = []; let size = 0, n = -1, list: Record<string, [number, number]> | null = null;
      const all = () => { const b = new Uint8Array(size); let at = 0; for (const x of parts) { b.set(x, at); at += x.length; } parts.length = 0; parts.push(b); return b; };
      for (;;) {
        const { done, value } = await rd.read(); if (value) { heard(); parts.push(value); size += value.length; }
        if (n < 0 && size >= 8) { const v = new DataView(all().buffer); if (v.getUint32(0, true) !== 0x31464c47) { void rd.cancel(); return null; } n = v.getUint32(4, true); } // "GLF1"
        if (!list && n >= 0 && size >= 8 + n) { list = JSON.parse(new TextDecoder().decode(all().subarray(8, 8 + n))); told(list); }
        if (done) break;
      }
      if (!list) return null; const b = all().buffer;
      return new Map(Object.entries(list).map(([k, [at, size]]) => [k, b.slice(8 + n + at, 8 + n + at + size)]));
    }).catch(() => null).finally(() => told(null));
  }
  override load(url: string, onLoad: (t: THREE.CompressedTexture) => void, onProgress?: (e: ProgressEvent) => void, onError?: (e: unknown) => void) {
    if (/^(blob|data):/.test(url)) { super.load(url, onLoad, onProgress, onError); return; } // a picture inside a model waits for nothing
    const u = new URL(url, document.baseURI), key = u.href.slice(new URL('.', document.baseURI).href.length).split('?')[0], more = u.search !== '?small';
    void this.first.then((pack) => {
      const b = pack?.get(key); if (!b) { super.load(url, onLoad, onProgress, onError); return; }
      if (this.full) { this.bytes(url, key, false).then((f) => this.parse(f, onLoad, onError)).catch((e) => onError?.(e)); return; }
      // The transcoder takes the bytes with it, and the same picture can be asked for twice.
      this.parse(b.slice(0), (t) => { this.stats.small++; onLoad(t); if (more) { this.later.push({ t, url: u.href, key }); this.go?.(); } }, onError);
    });
  }
  /** Fetches the full pictures, a few at a time, and puts one into place per frame; also those that are asked for from now on.
   *  `skip`: this one stays small for now. Call it again when that answer changes. Resolves when the present ones are done. */
  sharpen(renderer: THREE.WebGLRenderer, slicer: Slicer, warn: (e: unknown) => void, skip: (url: string) => boolean, lanes = 3): Promise<void> {
    const small = /_(n|orm|x)\.ktx2$/, next = () => { let k = -1; for (let i = 0; i < this.later.length; i++) if (!skip(this.later[i].url) && (k < 0 || (small.test(this.later[k].url) && !small.test(this.later[i].url)))) k = i; return k < 0 ? null : this.later.splice(k, 1)[0]; }; // colours show most, so they come first
    let running = 0;
    const lane = async () => { running++; for (let x = next(); x; x = next()) try {
      const { t, url, key } = x, b = await this.bytes(url, key, true);
      const full = await new Promise<THREE.CompressedTexture>((ok, no) => this.parse(b, ok, no)); await slicer.next(); swapPicture(renderer, t, full); this.stats.sharp++;
    } catch (e) { warn(e); } running--; };
    const whole = async () => { for (let x = this.models.shift(); x; x = this.models.shift()) try {
      const { gltf, url } = x, { r, b } = await fetchBytes(url, { cache: 'no-cache', priority: 'low' }); if (!b) throw new Error(`${url}: HTTP ${r.status}`);
      const full = await new GLTFLoader().setKTX2Loader(this).setMeshoptDecoder(MeshoptDecoder).parseAsync(await unzip(b, new URL(url, document.baseURI).href), url.replace(/[^/]*$/, '')), mats = (g: GLTF) => g.parser.getDependencies('material') as Promise<THREE.Material[]>;
      for (const [t, f] of samePictures(await mats(gltf), await mats(full))) { await slicer.next(); swapPicture(renderer, t, f); }
    } catch (e) { warn(e); } };
    this.go = () => { if (running < lanes) void lane(); }; return Promise.all([whole(), ...Array.from({ length: lanes }, lane)]).then(() => {});
  }
}
export class Assets {
  readonly ktx2: Pictures;
  readonly gltf: GLTFLoader;
  constructor(renderer: THREE.WebGLRenderer) {
    this.ktx2 = new Pictures().setTranscoderPath(this.url('lib/basis/')).setWorkerLimit(4).detectSupport(renderer);
    if (import.meta.env.PROD) { this.ktx2.full = new URLSearchParams(location.search).get('lite') === '0'; this.ktx2.open(this.url('materials/first.bin')); }
    const dec = MeshoptDecoder as unknown as { useWorkers?(n: number): void };
    try { dec.useWorkers?.(3); } catch { /* the decoder also works on the main thread */ }
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
  }
  /** Path inside public/ to a full URL that also works from a sub folder. */
  url(path: string): string { return new URL(path, document.baseURI).href; }

  /** JSON, or null when the file does not exist (the dev server answers missing files with index.html). */
  async json<T>(path: string): Promise<T | null> {
    const { r, b } = await fetchBytes(this.url(path), { cache: 'no-cache' });
    if (!b) { if (r.status === 404) return null; throw new Error(`${path}: HTTP ${r.status}`); }
    const text = await unzipText(b);
    if (/^\s*</.test(text)) return null;
    try { return JSON.parse(text) as T; } catch (e) { throw new Error(`${path}: ${(e as Error).message}`); }
  }
  private open = 0; private idle: (() => void)[] = [];
  /** Resolves when no file of `bytes()` or `glb()` is on its way. On a slow line the city waits for the files that are needed to play. */
  quiet(): Promise<void> { return this.open ? new Promise((r) => this.idle.push(r)) : Promise.resolve(); }
  /** Bytes with progress. */
  async bytes(path: string, onProgress?: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
    this.open++; try { return await this.read(path, onProgress); } finally { if (!--this.open) for (const f of this.idle.splice(0)) f(); }
  }
  private async read(path: string, onProgress?: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
    const url = this.url(path), { r, b } = await fetchBytes(url, { cache: 'no-cache' }, onProgress);
    if (!b || (r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`${path}: ${r.ok ? 'missing' : 'HTTP ' + r.status}`);
    return unzip(b, url);
  }
  private shared = new Map<string, Promise<GLTF>>();
  /** First versions of models (pipeline/lib/lite.mjs): full path -> small path. Filled by the world loader. */
  readonly small = new Map<string, string>();
  /** For kits used by several layers: fetched and parsed once. Do not change what you get. `small`: enough for whoever never shows a finest
   *  level: the finished build then takes the small file, in which those nodes are empty (<name>_L1, _L2 ... are all there). */
  sharedGlb(path: string, onProgress?: (loaded: number, total: number) => void, small = false): Promise<GLTF> {
    if (small) path = this.small.get(path) ?? path; const key = this.url(path); let p = this.shared.get(key);
    if (!p) { this.shared.set(key, (p = this.glb(path, onProgress))); p.catch(() => this.shared.delete(key)); }
    return p;
  }
  async glb(path: string, onProgress?: (loaded: number, total: number) => void): Promise<GLTF> {
    const small = await this.ktx2.smallGlb(path), buf = await this.bytes(small ?? path, onProgress), g = await this.gltf.parseAsync(buf, this.url(path).replace(/[^/]*$/, ''));
    if (small) this.ktx2.models.push({ gltf: g, url: this.url(path) }); return g;
  }
}
