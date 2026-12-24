// Robot module: loads Glim, animates him every frame, lights his flame, sends footsteps, offers the ghost. Owner: animation.
import * as THREE from 'three';
import type { CreateModule, PlayerState } from '../core/types';
import { Animator, type GroundHit, type Motion } from './animator';
import { Stroll } from './finale';
import { Ghost, GhostSource, STRIDE } from './ghost';
import { Rig, wire } from './rig';
import { NAMES } from './skeleton';
import { RIG } from './rigdata';
import { clamp, damp, lerp, ss } from './math';
import { T } from './tuning';

const WARM = new THREE.Color('#FFB454'), WHITE = new THREE.Color('#FFF3DC');

/** Plain stand-in from simple shapes, only used when the model file cannot be loaded. */
function fallback(): THREE.Object3D {
  const by = new Map<string, THREE.Object3D>(), root = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: 0x1f5f60, roughness: 0.6, metalness: 0.2, name: 'X_robot_body' }), glow = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: WARM, emissiveIntensity: 2, name: 'X_robot_flame' });
  for (const n of NAMES) { const o = new THREE.Object3D(); o.name = n; by.set(n, o); const p = RIG.bones[n].parent; (p ? by.get(p)! : root).add(o); const q = p ? RIG.bones[p].pos : [0, 0, 0]; o.position.set(RIG.bones[n].pos[0] - q[0], RIG.bones[n].pos[1] - q[1], RIG.bones[n].pos[2] - q[2]); }
  for (const n of NAMES) { const p = RIG.bones[n].parent; if (!p || p === 'root') continue; const o = by.get(n)!, l = o.position.length(); if (l < 0.03) continue; const m = new THREE.Mesh(new THREE.CapsuleGeometry(/arm|hand/.test(n) ? 0.045 : /shin|foot/.test(n) ? 0.055 : 0.07, l, 4, 12), mat); m.position.copy(o.position).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), o.position.clone().normalize()); by.get(p)!.add(m); }
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 0.24), mat); chest.position.y = 0.12; by.get('chest')!.add(chest); const f = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), glow); f.position.set(0, 0.12, -0.1); by.get('chest')!.add(f);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), mat); head.position.y = 0.12; by.get('head')!.add(head); return root;
}

const create: CreateModule = async (ctx) => {
  const { player: p, bus } = ctx, holder = new THREE.Group(); holder.name = 'glim'; ctx.scene.add(holder);
  const mask = () => ctx.world.flagBit('soft') | ctx.world.flagBit('kill'); const down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3();
  const stats = { steps: 0, hands: 0, ms: 0 };
  const see = mask() | ctx.world.flagBit('nocam');
  const an = new Animator({
    ground(x, y, z, d, out: GroundHit) { const h = ctx.world.raycast(from.set(x, y, z), down, d, mask()); if (!h || h.normal.y < 0.5) return false; out.y = h.point.y; out.n.copy(h.normal); out.s = h.surface; return true; },
    wall(pt, dir, max, n) { const h = ctx.world.raycast(pt, dir, max, mask()); if (!h) return -1; n?.copy(h.normal); return h.distance; },
    footstep(foot, pos, normal, surface, speed, wall) { stats.steps++; bus.emit('footstep', { foot, pos: pos.clone(), normal: normal.clone(), surface, speed, wall }); },
    handplant(hand, pos, surface) { stats.hands++; bus.emit('handplant', { hand, pos: pos.clone(), surface }); },
    open(pt, dir, max) { return !ctx.world.raycast(pt, dir, max, see); },
    interest() { const g = ctx.game, b = g.beacons[g.nextBeacon]; return b && !b.lit ? b.pos : null; },
    curious(sees) {
      const f = ctx.services.game?.fireflyNear as { pos: THREE.Vector3; distance: number } | null | undefined; if (f && f.distance < 9 && sees(f.pos)) return f.pos;
      const L = (ctx.services.fx?.birds as unknown as { list?: { x: number; y: number; z: number }[] } | undefined)?.list; if (!Array.isArray(L)) return null; let best = 64, hit = null; for (const b of L) { const d = (b.x - p.pos.x) ** 2 + (b.z - p.pos.z) ** 2; if (d < best && Math.abs(b.y - p.pos.y - 1) < 4 && sees(b)) { best = d; hit = b; } } return hit;
    },
    view: () => p.pos.z < 9 && p.pos.z > -6 && Math.cos(p.yaw) > 0.3,
  });
  // ---- model
  let model: THREE.Object3D, assets = ctx.services.assets;
  try {
    if (assets) model = (await assets.glb('robot/glim.glb')).scene; else { const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'); model = (await new GLTFLoader().loadAsync(new URL('robot/glim.glb', document.baseURI).href)).scene; }
  } catch (e) { ctx.warn('robot model', e); model = fallback(); }
  const ghost = new Ghost(); try { ghost.setModel(model); } catch (e) { ctx.warn('robot ghost', e); }
  const flames: THREE.MeshStandardMaterial[] = [], eyes: THREE.MeshStandardMaterial[] = [], levels: THREE.Object3D[][] = [[], [], []], seen = new Set<THREE.Material>();
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh; const lv = /_L(\d)/.exec(o.name) ?? /_L(\d)/.exec(o.parent?.name ?? ''); if (!m.isMesh) return; if (lv) (levels[+lv[1]] ??= []).push(o); else levels[0].push(o);
    m.frustumCulled = false; m.receiveShadow = true; const list = Array.isArray(m.material) ? m.material : [m.material]; m.castShadow = !list.every((x) => /flame|eye|glass/.test(x.name));
    for (const x of list as THREE.MeshStandardMaterial[]) {
      if (seen.has(x)) continue; seen.add(x);
      if (/flame/.test(x.name)) { flames.push(x); x.emissive ??= WARM.clone(); } else if (/eye/.test(x.name)) eyes.push(x);
      if (/scarf/.test(x.name)) x.side = THREE.DoubleSide;
    }
  });
  if (levels[1].length) for (const l of [1, 2]) for (const o of levels[l] ?? []) o.visible = false;
  holder.add(model); const rig = new Rig(model, an); if (rig.missing.length) ctx.warn('robot', 'missing bones: ' + rig.missing.join(', '));
  ctx.scene.add(ghost.group);
  wire(bus, an, rig);
  const src = new GhostSource(); bus.on('jump', (e) => { src.jumps = (src.jumps + 1) & 255; src.kind = ['tap', 'leap', 'wall', 'air', 'ledge'].indexOf(e.kind); }); bus.on('bounce', () => { src.jumps = (src.jumps + 1) & 255; src.kind = 6; }); bus.on('land', (e) => { src.lands = (src.lands + 1) & 255; src.impact = e.impact; src.rolled = e.roll ? 1 : 0; });

  // ---- the end: a stroll to the railing. Only drawn, the player stays locked where he is
  const stroll = new Stroll(), foot = new THREE.Vector3(); bus.on('runFinish', () => stroll.begin()); const over = () => { stroll.end(); an.stay = false; }; bus.on('respawn', (e) => { over(); if (e.reason === 'teleport' && ctx.services.game?.phase === 'done') stroll.begin(true); }); bus.on('runStart', over); bus.on('mode', (e) => { if (e.to !== 'finish' && e.to !== 'results' && e.to !== 'paused') over(); });

  // ---- light
  bus.on('chargeFull', () => { if (p.state === 'roll') an.flameKick = 2.6; }); // a clean roll filled the leap at once: the flame flares up as he comes out of it
  let glow: ReturnType<typeof ctx.render.addGlow> | null = null, bright = 1, eyeB = 1, ahead = 0.5, soft = 1; const at = new THREE.Vector3(), to = new THREE.Vector3(), col = new THREE.Color();
  let flameNode: THREE.Object3D | undefined, level = 0;
  const lights = (dt: number) => {
    const playing = ctx.game.mode === 'play' || ctx.game.mode === 'finish', fl = playing ? clamp(ctx.game.flame, 0, 1) : 1, low = fl < 0.2 && fl > 0 ? 0.75 + 0.25 * Math.sin(ctx.time.now * 11) : 1, ch = p.charge;
    bright = damp(bright, (fl <= 0.001 ? 0.04 : 0.3 + 0.7 * fl) * low * (1 + (T.chargeGlow - 1) * ch * ch) + an.flameKick, 0.04, dt); eyeB = damp(eyeB, (an.dead ? 0.1 : 0.55 + 0.45 * fl) * (1 + (T.chargeGlow - 1) * 0.6 * ch) * (1 - 0.85 * an.blink), 0.015, dt);
    const warm = (ctx.services.flameColor as THREE.Color | undefined) ?? WARM; col.copy(warm).lerp(WHITE, clamp(ch * ch, 0, 1)); for (const m of flames) { m.emissive.copy(col); m.emissiveIntensity = T.flameGlow * bright; } for (const m of eyes) { m.emissive.copy(col); m.emissiveIntensity = T.eyeGlow * eyeB; }
    if (!glow) glow = ctx.render.addGlow(p.renderPos, WARM, 0, T.flameRadius);
    flameNode ??= model.getObjectByName('flame'); if (flameNode) { flameNode.updateWorldMatrix(true, false); at.setFromMatrixPosition(flameNode.matrixWorld); } else at.copy(p.renderPos).setY(p.renderPos.y + 1.2);
    // well in front of the glass, a little lower: it lights the ground and the walls, not his own body
    const hit = ctx.world.raycast(from.copy(at), to.set(-Math.sin(an.yaw), 0, -Math.cos(an.yaw)), 1.5, mask()), room = hit ? hit.distance : 1.5; // close to a wall: nearer to him and softer, else it burns a hot streak
    ahead = damp(ahead, clamp(room - 0.3, 0.1, T.flameAhead), 0.05, dt); soft = damp(soft, lerp(0.3, 1, ss(0.2, 1.3, room)), 0.05, dt);
    at.x += -Math.sin(an.yaw) * ahead; at.z += -Math.cos(an.yaw) * ahead; at.y -= 0.15; glow.pos.copy(at); (glow as any).color?.copy(col); glow.intensity = holder.visible ? T.flameLight * bright * soft : 0;
  };

  const camV = new THREE.Vector3();
  ctx.services.robot = { an, rig, model: holder, stats, /** World position of a named point of the skeleton (bone name). */ bone(name: string, out: THREE.Vector3) { const o = model.getObjectByName(name); if (!o) return null; o.updateWorldMatrix(true, false); return out.setFromMatrixPosition(o.matrixWorld); }, gesture: (n: string, d?: number) => an.gesture(n, d) };
  ctx.services.robotGhost = {
    stride: STRIDE,
    /** Append (or write at `at`) one sample of the player now. Call at a fixed rate, 20 to 30 times a second. */
    capture: (out?: number[], at?: number) => src.capture(p, an, out, at),
    /** Draw the ghost between two samples. Every frame while it should be seen. */
    show(a: ArrayLike<number>, b: ArrayLike<number>, k: number, dt: number, ai = 0, bi = 0) { ghost.show(a, b, k, dt, ai, bi, Math.hypot(a[ai] - p.renderPos.x, a[ai + 1] - p.renderPos.y, a[ai + 2] - p.renderPos.z)); },
    /** Same, from one long array of samples taken `rate` times a second. Returns false after the end. */
    showAt(track: ArrayLike<number>, time: number, rate: number, dt: number) { const n = Math.floor(track.length / STRIDE), f = time * rate, i = Math.floor(f); if (i < 0 || i + 1 >= n) { ghost.hide(); return false; } this.show(track, track, f - i, dt, i * STRIDE, (i + 1) * STRIDE); return true; },
    hide: () => ghost.hide(), material: ghost.mat,
  };
  return {
    name: 'robot',
    init() {
      model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) for (const x of Array.isArray(m.material) ? m.material : [m.material]) ctx.render.applyLighting(x); });
      ctx.render.addDynamicCaster(holder);
    },
    update(dt) {
      const g = ctx.time as typeof ctx.time & { gameDt?: number }, gd = g.gameDt ?? dt * g.scale, t0 = performance.now();
      const live = ctx.game.mode === 'play' && ctx.game.flame > 0; an.worry = live ? ss(0.2, 0.1, ctx.game.flame) : 0;
      let who: Motion = p as PlayerState;
      if (stroll.on && gd > 0) { const B = ctx.game.beacons, L = B[B.length - 1]; if (L) { foot.copy(L.pos); const h = ctx.world.raycast(from.set(L.pos.x + 1.6, L.pos.y + 0.6, L.pos.z), down, 9, mask()); if (h) foot.y = h.point.y; const m = stroll.update(Math.min(gd, 0.1), p as PlayerState, foot, an.env); if (m) { who = m; an.stay = stroll.arrived; p.renderPos.copy(m.renderPos); p.renderYaw = m.renderYaw; } } } // renderPos is only for drawing: shadow and light follow him
      if (gd > 0) { an.update(gd, who); rig.update(an, Math.min(gd, 0.1), ctx.game.mode === 'play' || ctx.game.mode === 'finish' ? ctx.game.flame : 1, p.charge); }
      lights(Math.max(gd, 0.0001));
      if (levels[1].length) { const d = ctx.camera.getWorldPosition(camV).distanceTo(p.renderPos), l = d > 34 && levels[2].length ? 2 : d > 14 ? 1 : 0; if (l !== level) { level = l; levels.forEach((a, i) => { for (const o of a) o.visible = i === l; }); } }
      stats.ms = stats.ms * 0.95 + (performance.now() - t0) * 0.05;
    },
  };
};
export default create;
