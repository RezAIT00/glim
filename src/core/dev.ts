// ?dev=1: frame graph, counters, errors and sliders for every tuning file. Owner: engine.
// ` (the key left of 1) opens the sliders and frees the mouse; press it again to play on.
import type { GameContext } from './types';
import { changed, saveTunes, tuneSets, type TuneSet } from './tuning';

const CSS = `
#dev{position:fixed;inset:0;pointer-events:none;z-index:900;font:12px/1.45 ui-monospace,Consolas,monospace;color:#e9e4da}
#dev .box{position:absolute;left:10px;top:10px;width:300px;background:rgba(12,14,17,.78);border-radius:6px;padding:8px 10px;white-space:pre;overflow:hidden}
#dev canvas{display:block;width:280px;height:56px;margin-bottom:6px;background:rgba(255,255,255,.04)}
#dev .err{color:#ff9b8a;white-space:pre-wrap;max-height:180px;overflow:auto;pointer-events:auto}
#dev .tip{position:absolute;left:10px;bottom:10px;background:rgba(12,14,17,.6);border-radius:6px;padding:4px 9px;color:#b9b2a5}
#dev .panel{position:absolute;right:10px;top:10px;bottom:10px;width:400px;display:none;flex-direction:column;background:rgba(12,14,17,.92);border-radius:8px;pointer-events:auto;font:13px/1.4 system-ui,"Segoe UI",sans-serif}
#dev.open .panel{display:flex}
#dev .bar{display:flex;gap:6px;padding:10px;border-bottom:1px solid #2a2e33;align-items:center;flex-wrap:wrap}
#dev button{font:inherit;color:#14110c;background:#FFB454;border:0;border-radius:4px;padding:4px 10px;cursor:pointer}
#dev button.q{background:#30353b;color:#e9e4da}
#dev button:focus-visible,#dev input:focus-visible,#dev summary:focus-visible{outline:2px solid #FFB454;outline-offset:1px}
#dev input[type=search]{flex:1;min-width:110px;font:inherit;background:#1c2024;color:inherit;border:1px solid #30353b;border-radius:4px;padding:4px 8px}
#dev .list{overflow:auto;padding:0 10px 14px}
#dev summary{cursor:pointer;padding:9px 0 5px;color:#FFB454;font-weight:600}
#dev .row{padding:5px 0 7px;border-bottom:1px solid #1d2125}
#dev .head{display:flex;align-items:center;gap:8px}
#dev .head b{flex:1;font-weight:500}
#dev .row.on b{color:#FFB454}
#dev input[type=number]{width:74px;font:inherit;background:#1c2024;color:inherit;border:1px solid #30353b;border-radius:4px;padding:2px 5px;text-align:right}
#dev .unit{width:44px;color:#8f897d}
#dev input[type=range]{width:100%;accent-color:#FFB454;margin:4px 0 1px}
#dev .what{color:#a8a194}
`;
const el = <K extends keyof HTMLElementTagNameMap>(t: K, cls = '', text = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(t); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
/** runSpeed -> Run speed */
const words = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/ [A-Z]/g, (c) => c.toLowerCase());

export default function dev(ctx: GameContext, errors: string[]) {
  const style = el('style'); style.textContent = CSS; document.head.append(style);
  const root = el('div'); root.id = 'dev'; root.dataset.ui = '1'; document.body.append(root);
  const box = el('div', 'box'), cv = el('canvas'), txt = el('div'), err = el('div', 'err'); cv.width = 280; cv.height = 56; box.append(cv, txt, err); root.append(box);
  const tip = el('div', 'tip', '`  sliders and mouse'); root.append(tip);

  // ---- counters, drawn 5 times a second; the graph every frame
  const g = cv.getContext('2d')!, hist = new Float32Array(280), cpu = new Float32Array(280); let at = 0, shown = 0, count = 0, worst = 0, sum = 0;
  const f1 = (x: number) => x.toFixed(1), S = ctx.services;
  const tickFrame = (now: number) => {
    requestAnimationFrame(tickFrame);
    const p = S.perf; if (!p) return;
    hist[at] = p.frame; cpu[at] = p.cpu; at = (at + 1) % 280; count++; sum += p.frame; worst = Math.max(worst, p.frame);
    if (now - shown < 200) return;
    g.clearRect(0, 0, 280, 56);
    for (let i = 0; i < 280; i++) { const k = (at + i) % 280, h = Math.min(56, hist[k] * 1.68); g.fillStyle = hist[k] > 25 ? '#ff6b57' : hist[k] > 17.5 ? '#ffb454' : '#6fae7a'; g.fillRect(i, 56 - h, 1, h); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(i, 56 - Math.min(56, cpu[k] * 1.68), 1, 1); }
    g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(0, 56 - 16.67 * 1.68, 280, 1); g.fillRect(0, 56 - 8 * 1.68, 280, 1);
    const s = ctx.render.stats as any, w = S.worldView?.stats, m = ctx.renderer.info.memory, heap = (performance as any).memory?.usedJSHeapSize, pl = ctx.player, avg = sum / count;
    txt.textContent = [
      `${(1000 / avg).toFixed(0)} fps   ${f1(avg)} ms   worst ${f1(worst)}`,
      `script ${f1(s.cpuMs)} ms   sim ${f1(p.sim)}  update ${f1(p.update)}  draw ${f1(p.draw)}`,
      `gpu    ${f1(s.gpuMs)} ms   scale ${S.renderScale ?? 1}`,
      ...(s.passes ? wrap(Object.entries(s.passes as Record<string, number>).filter(([, v]) => v > 0.02).map(([k, v]) => `${k} ${v.toFixed(2)}`)) : []),
      `calls  ${s.calls}   triangles ${(s.triangles / 1e6).toFixed(2)} M`,
      w ? `pieces ${w.drawn} of ${w.instances}${w.batches ? ` in ${w.batches} batches` : ""}   cull ${w.cullMs.toFixed(2)} ms` : '',
      `memory ${heap ? (heap / 1e6).toFixed(0) + ' MB  ' : ''}${m.geometries} geometries  ${m.textures} textures`,
      `${ctx.game.mode}  ${pl.state}  ${f1(pl.speed)} m/s  up ${f1(pl.vel.y)}  flow ${pl.flow.toFixed(2)}`,
      `at ${pl.pos.x.toFixed(1)}, ${pl.pos.y.toFixed(2)}, ${pl.pos.z.toFixed(1)}  yaw ${pl.yaw.toFixed(2)}`,
    ].filter(Boolean).join('\n');
    err.textContent = errors.length ? `${errors.length} error${errors.length > 1 ? 's' : ''}\n` + errors.slice(-6).join('\n') : '';
    shown = now; count = 0; sum = 0; worst = 0;
  };
  const wrap = (a: string[]) => { const out: string[] = []; for (const s of a) { if (out.length && out[out.length - 1].length + s.length < 38) out[out.length - 1] += '  ' + s; else out.push('  ' + s); } return out; };
  requestAnimationFrame(tickFrame);

  // ---- sliders
  const panel = el('div', 'panel'), bar = el('div', 'bar'), find = el('input'), list = el('div', 'list'); find.type = 'search'; find.placeholder = 'Find a setting'; find.setAttribute('aria-label', 'Find a setting');
  const copy = el('button', '', 'Copy as JSON'), reset = el('button', 'q', 'Reset all'); copy.title = 'Copies every changed value'; bar.append(find, copy, reset); panel.append(bar, list); root.append(panel);
  let sets: TuneSet[] = []; const refresh: (() => void)[] = [];
  const all = () => refresh.forEach((r) => r());
  tuneSets(ctx.store).then((s) => { sets = s; build(); }).catch((e) => ctx.warn('tuning panel', e));
  function build() {
    const rows: { e: HTMLElement; text: string; group: HTMLDetailsElement }[] = [];
    for (const set of sets) {
      const groups = new Map<string, HTMLDetailsElement>();
      for (const [key, t] of Object.entries(set.items)) {
        const gname = `${words(set.id)}: ${t.group ?? 'General'}`; let d = groups.get(gname);
        if (!d) { d = el('details'); d.open = set.id === 'player' && groups.size < 3; d.append(el('summary', '', gname)); groups.set(gname, d); list.append(d); }
        const row = el('div', 'row'), head = el('div', 'head'), num = el('input'), sl = el('input'), back = el('button', 'q', 'Reset'), name = words(key);
        num.type = 'number'; sl.type = 'range'; for (const i of [num, sl]) { i.min = String(t.min); i.max = String(t.max); i.step = String(t.step ?? (t.max - t.min) / 200); i.setAttribute('aria-label', name); }
        const show = () => { sl.value = String(t.v); if (document.activeElement !== num) num.value = String(+t.v.toFixed(4)); const on = Math.abs(t.v - set.defaults[key]) > 1e-9; row.classList.toggle('on', on); back.style.visibility = on ? 'visible' : 'hidden'; };
        const put = (v: number) => { if (!Number.isFinite(v)) return; t.v = Math.min(t.max, Math.max(t.min, v)); show(); saveTunes(ctx.store, sets); };
        sl.oninput = () => put(+sl.value); num.onchange = () => { put(+num.value); num.value = String(+t.v.toFixed(4)); }; back.onclick = () => put(set.defaults[key]);
        head.append(el('b', '', name), back, num, el('span', 'unit', t.unit ?? '')); row.append(head, sl, el('div', 'what', t.what ?? t.about ?? '')); d.append(row); refresh.push(show); show();
        rows.push({ e: row, text: `${name} ${key} ${t.what ?? t.about ?? ''}`.toLowerCase(), group: d });
      }
    }
    find.oninput = () => {
      const q = find.value.trim().toLowerCase(), hit = new Set<HTMLDetailsElement>();
      for (const r of rows) { const ok = !q || r.text.includes(q); r.e.style.display = ok ? '' : 'none'; if (ok) hit.add(r.group); }
      for (const r of rows) { r.group.style.display = hit.has(r.group) ? '' : 'none'; if (q && hit.has(r.group)) r.group.open = true; }
    };
  }
  reset.onclick = () => { for (const s of sets) for (const k in s.items) s.items[k].v = s.defaults[k]; saveTunes(ctx.store, sets); all(); };
  const changes = () => Object.fromEntries(sets.map((s) => [s.id, changed(s)]).filter(([, c]) => Object.keys(c as object).length));
  copy.onclick = async () => {
    const text = JSON.stringify(changes(), null, 2); let ok = true;
    try { await navigator.clipboard.writeText(text); } catch { ok = false; console.log(text); }
    copy.textContent = ok ? 'Copied' : 'In the console'; setTimeout(() => (copy.textContent = 'Copy as JSON'), 1400);
  };
  S.dev = { get sets() { return sets; }, changes, refresh: all };

  let open = false;
  const toggle = () => { open = !open; root.classList.toggle('open', open); tip.textContent = open ? '`  back to the game' : '`  sliders and mouse'; S.input?.suspend?.('dev', open); if (open) { S.input?.unlock?.(); all(); } else { (document.activeElement as HTMLElement | null)?.blur?.(); if (ctx.game.mode === 'play' || ctx.game.mode === 'freeroam') S.input?.lock?.(); } };
  addEventListener('keydown', (e) => { if (e.code === 'Backquote' && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); toggle(); } }, { capture: true });
}
