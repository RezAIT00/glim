// A simple slow camera for the title, used only when nobody else sets one. Owner: ui.
import * as THREE from 'three';
import type { GameContext } from '../core/types';

export class TitleCam {
  private o: NonNullable<GameContext['cam']['override']> | null = null; private t = 0;
  constructor(private ctx: GameContext) {}
  start() { if (this.ctx.cam.override) return; this.t = 0; this.o = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 42, blendIn: 0, blendOut: 1.1 }; this.place(); this.ctx.cam.override = this.o; }
  stop() { if (this.o && this.ctx.cam.override === this.o) this.ctx.cam.override = null; this.o = null; }
  update(dt: number) { if (!this.o) return; if (this.ctx.cam.override !== this.o) { this.o = null; return; } this.t += dt; this.place(); }
  /** A slow drift over the roofs with the river and the skyline ahead. */
  private place() { const s = Math.sin(this.t * 0.035), c = this.o!; c.pos.set(46 + s * 16, 25 + Math.sin(this.t * 0.05) * 0.8, 124); c.target.set(6 + s * 7, 15.5, 20); }
}
