// Free photo camera: P. The world stands still, the interface hides, and you fly. Owner: camera.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { CAMERA as K } from './tuning';
import { forward } from './rig';

const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'KeyC', 'KeyZ', 'KeyX', 'KeyT', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export class Photo {
  on = false; readonly pos = new THREE.Vector3(); readonly quat = new THREE.Quaternion(); fov = 55;
  private yaw = 0; private pitch = 0; private roll = 0; private v = new THREE.Vector3(); private down = new Set<string>(); private runs = false;
  private f = new THREE.Vector3(); private w = new THREE.Vector3(); private e = new THREE.Euler();
  private ctx: GameContext;
  constructor(ctx: GameContext) {
    this.ctx = ctx;
    addEventListener('keydown', (ev) => {
      if (!this.on || ev.ctrlKey || ev.altKey || ev.metaKey || !KEYS.has(ev.code)) return; ev.preventDefault(); ev.stopImmediatePropagation(); // these keys fly now, they may not start a new run behind the picture
      if (!ev.repeat && ev.code === 'KeyT') this.runs = !this.runs;
      this.down.add(ev.code);
    }, true);
    addEventListener('keyup', (ev) => this.down.delete(ev.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('wheel', (ev) => { if (this.on) this.fov = Math.min(110, Math.max(8, this.fov * Math.exp(ev.deltaY * 0.0012))); }, { passive: true });
    // Leaving to a menu always gives the game back first.
    ctx.bus.on('mode', ({ to }) => { if (this.on && to !== 'play' && to !== 'freeroam') this.toggle(false); });
  }
  toggle(on = !this.on) {
    if (on === this.on) return; this.on = on;
    const { ctx } = this, ui = document.getElementById('ui');
    ctx.services.input?.suspend('photo', on);
    if (ui) ui.style.visibility = on ? 'hidden' : '';
    if (on) {
      this.e.setFromQuaternion(ctx.camera.quaternion, 'YXZ'); this.pitch = this.e.x; this.yaw = this.e.y; this.roll = 0;
      this.pos.copy(ctx.camera.position); this.fov = ctx.camera.fov; this.v.set(0, 0, 0); this.down.clear(); this.runs = false; ctx.time.scale = 0;
    } else ctx.time.scale = 1; // not the number found at the start: that could be the middle of a slow motion
  }
  look(yaw: number, pitch: number) { const k = this.fov / 58; this.yaw -= yaw * k; this.pitch = Math.min(1.55, Math.max(-1.55, this.pitch + pitch * k)); }
  update(dt: number) {
    this.ctx.time.scale = this.runs ? 1 : 0; // every frame: a slow motion of the game may be writing here too
    const d = this.down, ax = (p: string, p2: string, n: string, n2: string) => (d.has(p) || d.has(p2) ? 1 : 0) - (d.has(n) || d.has(n2) ? 1 : 0), pad = this.ctx.input.move;
    const z = ax('KeyW', 'ArrowUp', 'KeyS', 'ArrowDown') || pad.y, x = ax('KeyD', 'ArrowRight', 'KeyA', 'ArrowLeft') || pad.x, y = ax('Space', 'KeyE', 'KeyC', 'KeyQ');
    const s = K.photoSpeed.v * (d.has('ShiftLeft') || d.has('ShiftRight') ? 4 : 1);
    forward(this.yaw, this.pitch, this.f); this.w.set(0, 0, 0).addScaledVector(this.f, z * s); this.w.x += Math.cos(this.yaw) * x * s; this.w.z -= Math.sin(this.yaw) * x * s; this.w.y += y * s;
    this.v.lerp(this.w, 1 - Math.exp(-dt * 7)); this.pos.addScaledVector(this.v, dt);
    this.roll += ((d.has('KeyZ') ? 1 : 0) - (d.has('KeyX') ? 1 : 0)) * dt * 0.6;
    this.quat.setFromEuler(this.e.set(this.pitch, this.yaw, this.roll, 'YXZ'));
  }
}
