// GPU time per pass with timer queries. One query may run at a time, so passes are timed one after another. Owner: render.
import type * as THREE from 'three';
export class PassTimer {
  ms: Record<string, number> = {}; total = 0;
  private gl: WebGL2RenderingContext; private ext: any; private free: WebGLQuery[] = []; private pend: { q: WebGLQuery; n: string; f: number }[] = []; private open = false; private n = 0; private sums = new Map<number, number>();
  constructor(r: THREE.WebGLRenderer) { this.gl = r.getContext() as WebGL2RenderingContext; this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2'); }
  frame() {
    this.n++; if (!this.ext) return; const gl = this.gl;
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) { for (const p of this.pend) this.free.push(p.q); this.pend = []; this.sums.clear(); return; }
    while (this.pend.length && gl.getQueryParameter(this.pend[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const p = this.pend.shift()!, v = gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6; this.free.push(p.q);
      this.ms[p.n] = (this.ms[p.n] ?? v) * .9 + v * .1; this.sums.set(p.f, (this.sums.get(p.f) ?? 0) + v);
      if (!this.pend.some((x) => x.f === p.f)) { this.total = (this.total || this.sums.get(p.f)!) * .9 + this.sums.get(p.f)! * .1; this.sums.delete(p.f); }
    }
  }
  mark(n: string) { if (!this.ext) return; this.end(); if (this.pend.length > 60) return; const q = this.free.pop() ?? this.gl.createQuery()!; this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q); this.pend.push({ q, n, f: this.n }); this.open = true; }
  end() { if (this.open) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.open = false; } }
}
