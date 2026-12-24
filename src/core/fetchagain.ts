// One lost file must not leave the grey city or a stand-in for Glim. On a weak line a download that fails, breaks off half way or hangs is asked for again.
// Imported first by `main.ts` and by the workers: in a finished build it takes the place of the browser's `fetch`, so every module has it without
// knowing. A file that does not exist (404) is not asked for again. Owner: engine.
export type Tries = { n: number; offline: number };
/** Seconds before each new try; the browser's word that the line is back ends any wait. */
const WAITS = [0, 1, 3, 8, 15, 15, 15, 15], native = globalThis.fetch.bind(globalThis);
/** `quiet`: seconds without one new byte on the whole line while something is still awaited. */
export const downloads = { again: 0, lost: 0, quiet: 0 };

// Silence. On a slow line files stand in a queue, so one quiet file means nothing: a try is over when nothing at all arrived for 15 seconds, for
// no file, here or in a worker. A slow line that lives is never cut off. Counted in ticks, so a sleeping computer or a hidden tab adds nothing.
const SILENCE = 15;
type Try = { c: AbortController; age: number; hung: boolean };
const open = new Set<Try>(), air = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('glim-line'); let jobs = 0, ticking = false, told = 0, others = 0;
const fresh = () => { downloads.quiet = 0; for (const t of open) t.age = 0; };
/** Something arrived. The other threads hear of it at most twice a second. */
export function heard() { fresh(); const now = performance.now(); if (air && now - told > 500) { told = now; air.postMessage('bytes'); } }
if (air) { air.onmessage = (e) => { if (e.data === 'bytes') fresh(); else { others = 3; tick(); } }; (air as { unref?(): void }).unref?.(); }
function tick() {
  if (ticking) return; ticking = true;
  setTimeout(() => {
    ticking = false; if (others) others--;
    if (!jobs && !others) { downloads.quiet = 0; return; }
    downloads.quiet++; if (jobs) air?.postMessage('waiting');
    for (const t of [...open]) if (++t.age >= SILENCE) { t.hung = true; open.delete(t); t.c.abort(new DOMException('nothing arrived for 15 seconds', 'TimeoutError')); }
    tick();
  }, 1000);
}
/** Counts as awaited until it is done. */
async function job<T>(p: () => Promise<T>): Promise<T> { jobs++; tick(); try { return await p(); } finally { jobs--; } }

/** Waits before the next try. False: that was the last one. A try that hung has waited long enough, but counts twice. */
export async function another(s: Tries, signal?: AbortSignal | null, hung = false): Promise<boolean> {
  if (signal?.aborted) return false;
  const off = navigator.onLine === false && s.offline < 40, sec = off ? 15 : WAITS[s.n]; // without any line the tries are not used up, for ten minutes
  if (sec === undefined) { downloads.lost++; return false; }
  if (off) s.offline++; else s.n += hung ? 2 : 1;
  downloads.again++; if (hung && !off) return true;
  await new Promise<void>((ok) => { const go = () => { clearTimeout(t); removeEventListener('online', go); ok(); }, t = setTimeout(go, sec * 1000 * (1 + Math.random() * .2)); addEventListener('online', go); });
  return !signal?.aborted;
}
const busy = (status: number) => status >= 500 || status === 408 || status === 429;
async function ask(input: RequestInfo | URL, init: RequestInit | undefined, s: Tries): Promise<{ r: Response; t: Try }> {
  for (;;) {
    const t: Try = { c: new AbortController(), age: 0, hung: false }, own = init?.signal; if (own) { if (own.aborted) t.c.abort(own.reason); else own.addEventListener('abort', () => t.c.abort(own.reason), { once: true }); }
    let r: Response | undefined, err: unknown; open.add(t); try { r = await native(input, { ...init, signal: t.c.signal }); heard(); if (!busy(r.status)) return { r, t }; } catch (e) { err = e; } finally { open.delete(t); }
    if (!(await another(s, own, t.hung))) { if (r) return r && { r, t }; throw err; }
  }
}
/** Reads an answer to its end and listens whether it still comes. */
async function drain(r: Response, t: Try, onProgress?: (loaded: number) => void): Promise<ArrayBuffer> {
  if (!r.body) return r.arrayBuffer();
  t.age = 0; open.add(t);
  try {
    const rd = r.body.getReader(), parts: Uint8Array[] = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; heard(); parts.push(value); n += value.length; onProgress?.(n); }
    const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out.buffer;
  } finally { open.delete(t); }
}
/** The whole file, with progress: also starts again when it breaks off. `b` is null when the server says no (see `r.status`). */
export const fetchBytes = (url: string | URL, init?: RequestInit, onProgress?: (loaded: number, total: number) => void) => job(async (): Promise<{ r: Response; b: ArrayBuffer | null }> => {
  const s: Tries = { n: 0, offline: 0 }; let most = 0;
  for (;;) {
    const { r, t } = await ask(url, init, s); if (!r.ok) return { r, b: null };
    const total = Number(r.headers.get('content-length')) || 0;
    try { return { r, b: await drain(r, t, onProgress && ((n) => { most = Math.max(most, n); onProgress(most, Math.max(total, most)); })) }; } catch (e) { if (!(await another(s, init?.signal, t.hung))) throw e; }
  }
});
/** Reads a file as a stream with `read`, which is called again from the start when the file breaks off. Call `heard` for every piece. */
export const fetchStream = <T>(url: string, init: RequestInit | undefined, read: (r: Response) => Promise<T>) => job(async (): Promise<T> => {
  const s: Tries = { n: 0, offline: 0 };
  for (;;) { const { r, t } = await ask(url, init, s); t.age = 0; open.add(t); try { return await read(r); } catch (e) { if (!(await another(s, init?.signal, t.hung))) throw e; } finally { open.delete(t); } }
});

/** For parts of the program: when one gets lost it is fetched until it is here, then imported once more. Not every browser asks again after that; then `reopen` in main.ts helps. */
export const importAgain = <T>(load: () => Promise<T>) => job(async (): Promise<T> => {
  try { return await load(); } catch (e) {
    const url = import.meta.env.PROD ? /https?:[^\s'"]+\.js/.exec(String((e as Error)?.message))?.[0] : undefined; if (!url || !/imported module|module script/i.test(String((e as Error).message))) throw e;
    try { await fetchBytes(url, { cache: 'reload' }); } catch { throw Object.assign(e as Error, { usedUp: true }); } // opening the page again would not help either
    return load();
  }
});

const TEXT = (b: ArrayBuffer) => new TextDecoder().decode(b);
/** The answer notices by itself when its file breaks off or hangs while somebody reads it. */
function guarded(r: Response, t: Try, input: RequestInfo | URL, init: RequestInit | undefined, s: Tries): Response {
  if (!r.ok || !r.body) return r;
  const native = r.arrayBuffer.bind(r), bytes = () => job(async () => {
    if (r.bodyUsed) return native(); // read twice: the caller's mistake
    let now = { r, t }; for (;;) try { return await drain(now.r, now.t); } catch (e) { if (!(await another(s, init?.signal, now.t.hung))) throw e; now = await ask(input, init, s); if (!now.r.ok) throw new Error(`HTTP ${now.r.status}`); }
  });
  const reads: Record<string, () => Promise<unknown>> = { arrayBuffer: bytes, text: async () => TEXT(await bytes()), json: async () => JSON.parse(TEXT(await bytes())), blob: async () => new Blob([await bytes()], { type: r.headers.get('content-type') ?? '' }) };
  for (const k of Object.keys(reads)) Object.defineProperty(r, k, { configurable: true, value: reads[k] });
  return r;
}
if (import.meta.env.PROD) globalThis.fetch = async (input, init) => {
  const request = input instanceof Request ? input : null, url = new URL(request ? request.url : String(input), (globalThis as { document?: Document }).document?.baseURI ?? location.href);
  if (!/^https?:$/.test(url.protocol) || url.origin !== location.origin || (init?.method ?? request?.method ?? 'GET') !== 'GET') return native(input, init);
  if (!request) { const s: Tries = { n: 0, offline: 0 }, { r, t } = await job(() => ask(input, init, s)); return guarded(r, t, input, init, s); }
  // three.js' own loader reads the stream, so it gets the file when it is complete.
  const { r, b } = await fetchBytes(url, { ...init, headers: request.headers, credentials: request.credentials, cache: request.cache, signal: init?.signal ?? request.signal });
  return b ? new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers }) : r;
};
