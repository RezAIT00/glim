// Time the graphics card spends on a frame, without waiting for it. Owner: engine.
export class GpuTimer {
  ms = 0; supported: boolean;
  private ext: any; private free: WebGLQuery[] = []; private pending: WebGLQuery[] = []; private open: WebGLQuery | null = null;
  constructor(private gl: WebGL2RenderingContext) { this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.supported = !!this.ext; }
  begin() {
    if (!this.ext || this.open || this.pending.length > 5) return;
    const q = this.free.pop() ?? this.gl.createQuery(); if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q); this.open = q;
  }
  end() {
    const gl = this.gl;
    if (this.open) { gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.pending.push(this.open); this.open = null; }
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift()!, bad = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
      if (!bad) { const v = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; this.ms = this.ms ? this.ms + (v - this.ms) * 0.15 : v; }
      this.free.push(q);
    }
  }
  /** After a lost context every query is gone. */
  reset() { this.free = []; this.pending = []; this.open = null; }
}
