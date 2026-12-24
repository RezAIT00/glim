// Pictures of the surroundings for reflections, taken in the engine once the world is there. Owner: render.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { Sky } from './sky';
import { U, setData } from './uniforms';

/** p = where the picture is taken, a..b = the box its walls are assumed to stand in (box correction). */
export const PLACES: { p: number[]; a: number[]; b: number[] }[] = [
  { p: [-78, 3.2, 51], a: [-125, 0, 42], b: [-40, 16, 60] }, { p: [0, 3.2, 51], a: [-40, 0, 42], b: [40, 16, 60] }, { p: [80, 3.2, 51], a: [40, 0, 42], b: [125, 16, 60] },
  { p: [-75, 3.2, 127], a: [-125, 0, 118], b: [-38, 15, 136] }, { p: [0, 3.2, 127], a: [-38, 0, 118], b: [40, 15, 136] }, { p: [80, 3.2, 127], a: [40, 0, 118], b: [125, 15, 136] },
  { p: [-60, 3.2, 204], a: [-125, 0, 195], b: [0, 16, 213] }, { p: [60, 3.2, 204], a: [0, 0, 195], b: [125, 16, 213] },
  { p: [0, 24, 88], a: [-200, 13, -60], b: [200, 80, 118] }, { p: [0, 24, 165], a: [-200, 13, 136], b: [200, 80, 260] },
  { p: [0, 2.6, 4], a: [-220, 0, -400], b: [220, 60, 14] },
];

export class Probes {
  private cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  private cam = new THREE.CubeCamera(.3, 4000, this.cube); private queue: number[] = []; private face = 0; private busy = false; ms = 0;
  done = 0;
  constructor(private ctx: GameContext, private sky: Sky, private hide: () => THREE.Object3D[]) { this.cam.layers.set(0); for (const c of this.cam.children) c.layers.set(0); }
  /** While loading: the filter's program, and the cube itself. */
  warm() { const r = this.ctx.renderer, old = r.getRenderTarget(); r.setRenderTarget(this.cube, 0); r.clear(true, true, false); this.sky.warm(this.cube.texture); r.setRenderTarget(old); }
  /** Retake all pictures, one a frame. */
  request() { this.queue = PLACES.slice(0, this.sky.layers - 1).map((_, i) => i); this.done = 0; this.face = 0; }
  get pending() { return this.queue.length; }
  /** Call once a frame, outside of any other pass. One cube face or one prefilter level at a time. */
  step() {
    if (!this.queue.length || this.busy) return;
    this.busy = true; const t0 = performance.now(), i = this.queue[0], q = PLACES[i], r = this.ctx.renderer, k = i + 1, old = r.getRenderTarget();
    try {
      if (this.face < 6) {
        const view = this.ctx.services.worldView, hidden: THREE.Object3D[] = [], keep = U.gxEnvN.value, glow = U.gxGlowN.value, f = this.face, cam = this.cam.children[f] as THREE.PerspectiveCamera;
        for (const o of this.hide()) if (o.visible) { o.visible = false; hidden.push(o); }
        try {
          U.gxEnvN.value = 1; U.gxGlowN.value = 0;
          this.cam.position.set(q.p[0], q.p[1], q.p[2]); if ((this.cam as any).coordinateSystem !== r.coordinateSystem) { (this.cam as any).coordinateSystem = r.coordinateSystem; this.cam.updateCoordinateSystem(); } this.cam.updateMatrixWorld(true);
          // only what this face can see, at the detail its distance deserves (cube cameras carry fov -90, the culler wants a plain number)
          if (view) { const fov = cam.fov; cam.fov = 90; try { view.cull(cam, 0); } finally { cam.fov = fov; } }
          this.cube.texture.generateMipmaps = f === 5; r.setRenderTarget(this.cube, f); r.clear(true, true, false); r.render(this.ctx.scene, cam);
        } finally { U.gxEnvN.value = keep; U.gxGlowN.value = glow; view?.cull(this.ctx.camera, 0); for (const o of hidden) o.visible = true; }
        this.face++;
      } else {
        this.sky.filterCube(this.cube.texture, k, this.face - 6); this.face++;
        if (this.face === 12) {
          this.face = 0; this.queue.shift(); this.done++;
          setData(4 + k * 3, q.p[0], q.p[1], q.p[2], 1); setData(5 + k * 3, q.a[0], q.a[1], q.a[2]); setData(6 + k * 3, q.b[0], q.b[1], q.b[2]);
          if (!this.queue.length) U.gxEnvN.value = this.sky.layers;
        }
      }
    } catch (e) { this.queue = []; this.face = 0; throw e; } finally { this.busy = false; r.setRenderTarget(old); }
    this.ms = Math.max(this.ms, performance.now() - t0);
  }
}
