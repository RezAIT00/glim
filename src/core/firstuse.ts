// No frame waits for the shader compiler. On a first visit one program takes the browser 100 to 350 ms, and three.js
// waits for it in the frame that first draws it. So a new object stays out of the picture until its program is ready,
// a few tenths of a second, and the game never becomes playable while something is still being prepared. Owner: engine.
import * as THREE from 'three';

type Drawn = THREE.Object3D & { material?: THREE.Material | THREE.Material[]; isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
type Program = { isReady(): boolean; getUniforms(): unknown };
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class FirstUse {
  /** Which objects were prepared with which material. */
  private known = new WeakMap<object, WeakSet<THREE.Object3D>>();
  /** Hidden until their program is ready, with the layers they had; `queue` are those not handed to the compiler yet. */
  private held = new Map<Drawn, number>(); private queue: Drawn[] = [];
  /** The programs that the held objects need: nobody waits for others that are being made, such as those for crossfades. */
  private needed = new Set<Program>(); private used = new WeakSet<object>(); private stack: THREE.Object3D[] = []; private since = 0;
  readonly stats = { held: 0, objects: 0, longest: 0 };
  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.Camera, private target: () => THREE.WebGLRenderTarget | null) {}

  private mark(o: Drawn) { const m = o.material!; let s = this.known.get(m); if (!s) this.known.set(m, (s = new WeakSet())); s.add(o); }
  /** All programs of an object's materials; a glass pane has two. */
  private programs(o: Drawn, into: Set<Program>) {
    const m = o.material; if (!m) return; const P = (this.renderer as unknown as { properties: { get(m: object): { programs?: Map<string, Program> } } }).properties;
    for (const x of Array.isArray(m) ? m : [m]) P.get(x).programs?.forEach((p) => { if (!this.used.has(p)) into.add(p); });
  }
  private linked(of: Set<Program>): boolean { for (const p of of) if (!p.isReady()) return false; return true; }
  /** Reads the uniform lists of new programs, `most` a call: that takes a millisecond or so for each. True when all are done. */
  private read(most: number): boolean {
    for (const p of this.needed) { if (!this.used.has(p)) { if (most-- <= 0) return false; p.getUniforms(); this.used.add(p); } this.needed.delete(p); }
    return true;
  }
  /** For loaders that compile by themselves: resolves when all programs are ready (three only waits for one of the two that a glass pane needs). */
  async prepared(o: THREE.Object3D) {
    const own = new Set<Program>(), all: Drawn[] = []; o.traverse((x) => { if ((x as Drawn).material) { all.push(x as Drawn); this.programs(x as Drawn, own); } }); // now, because loaders empty their group again
    for (let i = 0; i < 800 && !this.linked(own); i++) await pause(10);
    let n = 0; for (const p of own) if (!this.used.has(p)) { this.used.add(p); p.getUniforms(); if (++n % 3 === 0) await pause(0); }
    for (const x of all) this.mark(x);
  }

  /** Before every frame. `all`: nobody is playing yet, take everything at once. */
  check(all = false) {
    const { stack, held, queue } = this; stack.push(this.scene);
    while (stack.length) {
      const o = stack.pop() as Drawn; if (o.userData.noWarm) continue;
      for (let i = 0; i < o.children.length; i++) stack.push(o.children[i]);
      const m = o.material; if (!m || !(o.isMesh || o.isPoints || o.isLine || o.isSprite) || this.known.get(m)?.has(o) || held.has(o)) continue;
      if (!held.size) this.since = performance.now();
      held.set(o, o.layers.mask); queue.push(o);
    }
    if (!held.size) return;
    if (queue.length) {
      // Anything with these two functions will do as a scene for three.
      const now = queue.splice(0, all ? queue.length : 6), list = { traverse: (f: (o: THREE.Object3D) => void) => now.forEach(f), traverseVisible() {} }, r = this.renderer, old = r.getRenderTarget();
      r.setRenderTarget(this.target()); try { r.compile(list as unknown as THREE.Object3D, this.camera, this.scene); } finally { r.setRenderTarget(old); for (const o of now) { this.mark(o); this.programs(o, this.needed); } }
      this.stats.objects += now.length;
    }
    if (!queue.length && this.linked(this.needed) && this.read(all ? 1e9 : 3)) {
      for (const [o, mask] of held) if (o.layers.mask === 0) o.layers.mask = mask;
      held.clear(); this.stats.longest = Math.max(this.stats.longest, performance.now() - this.since);
    } else for (const [o, mask] of held) if (o.layers.mask) { held.set(o, mask | o.layers.mask); o.layers.mask = 0; }
    this.stats.held = held.size;
  }
  /** Resolves when everything that is there now can be drawn. For the end of the loading screen. */
  async settle(limit = 5000) { const end = performance.now() + limit; for (;;) { this.check(true); if ((!this.held.size && this.linked(this.needed) && this.read(1e9)) || performance.now() > end) return; await pause(16); } }
}
