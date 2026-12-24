// Spreads loading work over frames. Long jobs call `await slicer.tick()` between small pieces of work.
// Owner: engine.
export class Slicer {
  /** Milliseconds of loading work allowed per frame. Large behind the loading screen, small during play. */
  budget = 24;
  private start = performance.now();
  private waiting: (() => void)[] = [];
  private timer = 0;

  /** Returns at once while this frame still has room, otherwise continues on a later frame. */
  tick(): Promise<void> | void {
    if (performance.now() - this.start < this.budget) return;
    return this.next();
  }
  /** Always continues on the next frame. */
  next(): Promise<void> {
    return new Promise((r) => {
      this.waiting.push(r);
      // Frames stop in a hidden tab; loading should not.
      if (!this.timer) this.timer = window.setTimeout(() => { this.timer = 0; this.release(); }, 300);
    });
  }
  /** Called by the engine once per frame, after drawing. */
  release() {
    this.start = performance.now();
    if (!this.waiting.length) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
    const w = this.waiting; this.waiting = [];
    for (const r of w) r();
  }
}
