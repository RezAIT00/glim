import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
// @ts-ignore: a plain script, also used from the command line
import { dropUnused, firstVersions } from './pipeline/lib/lite.mjs';

/** What happens to the world after a build, one step after the other. */
const finishWorld = (): Plugin => {
  let out = 'dist', root = '.'; const zip = promisify(gzip);
  /** Ships only the layers of layers.json, folders they borrow models from, and `gym` (tests run on it). Test data and samples stay at home. */
  const dropTestLayers = () => {
    const W = `${out}/world`, json = (f: string) => JSON.parse(readFileSync(f, 'utf8')), names: string[] = json(`${W}/layers.json`).layers.map((l: { name: string }) => l.name), keep = new Set(['gym', ...names.map((n) => n.split('/')[0])]);
    for (const n of names) if (existsSync(`${W}/${n}/layer.json`)) for (const m of json(`${W}/${n}/layer.json`).models ?? []) if (m.startsWith('../')) keep.add(m.split('/').filter((x: string) => x !== '..')[0]);
    for (const d of readdirSync(W, { withFileTypes: true })) if (d.isDirectory() && !keep.has(d.name)) { rmSync(`${W}/${d.name}`, { recursive: true, force: true }); console.log(`not shipped: world/${d.name}`); }
  };
  /** Zips the big files the world loader reads (src/core/unzip.ts opens them), about half the download on hosts that do not zip models. */
  const zipWorld = async (dir: string): Promise<void> => {
    const jobs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => zipWorld(`${dir}/${d.name}`));
    if (existsSync(`${dir}/layer.json`)) try {
      const L = JSON.parse(readFileSync(`${dir}/layer.json`, 'utf8')), col = L.colliders && existsSync(`${dir}/${L.colliders}`) ? readFileSync(`${dir}/${L.colliders}`, 'utf8') : '';
      // Models that physics opens by itself stay as they are.
      for (const f of new Set<string>([...(L.models ?? []), L.instances, L.colliders, ...readdirSync(dir).filter((f) => f.endsWith('.bin'))])) if (f && !f.includes('..') && !(f.endsWith('.glb') && col.includes(f)) && existsSync(`${dir}/${f}`) && statSync(`${dir}/${f}`).size > 50_000) jobs.push((async () => {
        const a = readFileSync(`${dir}/${f}`); if (a[0] === 0x1f && a[1] === 0x8b) return; const b = await zip(a, { level: 7 }); if (b.length < a.length * 0.9) writeFileSync(`${dir}/${f}`, b);
      })());
    } catch (e) { console.warn(`zip ${dir}: ${(e as Error).message}`); }
    await Promise.all(jobs);
  };
  return {
    name: 'glim-finish-world', apply: 'build', configResolved(c) { out = c.build.outDir; root = c.root; },
    async closeBundle() {
      if (!existsSync(`${out}/world/layers.json`)) return; dropTestLayers();
      // Small versions of the heavy layers and of all pictures, so play can start before everything is here.
      try { dropUnused(out); } catch (e) { console.warn(`unused pictures: ${(e as Error).message}`); }
      try { await firstVersions(out, `${root}/src/world`); } catch (e) { console.warn(`first versions: ${(e as Error).message}. The game waits for the full files instead.`); }
      await zipWorld(`${out}/world`);
      // Files outside the world that are read with ctx.services.assets, too.
      for (const [d, re] of [['robot', /\.glb$/], ['game', /^ghost-.*\.json$/]] as const) if (existsSync(`${out}/${d}`)) for (const f of readdirSync(`${out}/${d}`)) if (re.test(f)) { const a = readFileSync(`${out}/${d}/${f}`), b = await zip(a, { level: 9 }); if (a[0] !== 0x1f && b.length < a.length * 0.95) writeFileSync(`${out}/${d}/${f}`, b); }
    },
  };
};
export default defineConfig({
  base: './',
  plugins: [finishWorld()],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  server: { watch: { ignored: ['**/work/**', '**/downloads/**', '**/release/**', '**/release-prev/**', '**/dist/**', '**/docs/**', '**/pipeline/**', '**/data/**', '**/tools/**', '**/updates/**', '**/media/**'] } },
});
