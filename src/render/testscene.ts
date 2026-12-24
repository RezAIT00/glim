// ?rtest=1: a small scene to judge light and materials. Far from the district, z = -300 (its own shadow comes from castShadow). Owner: render.
import * as THREE from 'three';
import type { GameContext } from '../core/types';

export function buildTest(ctx: GameContext) {
  const g = new THREE.Group(); g.name = 'rtest';
  const R = ctx.render, box = (w: number, h: number, d: number, x: number, y: number, z: number, id: string, ry = 0) => {
    const geo = new THREE.BoxGeometry(w, h, d), p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) { const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)); uv.setXY(i, ax > .5 ? p.getZ(i) * -Math.sign(n.getX(i)) + z : p.getX(i) + x, 1 - (ay > .5 ? -p.getZ(i) : p.getY(i) + y)); }
    mask(geo); const m = new THREE.Mesh(geo, R.material(id)); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; g.add(m); return m;
  };
  const mask = (geo: THREE.BufferGeometry, r = 1, gg = .3, b = .5) => { const n = geo.attributes.position.count, a = new Float32Array(n * 4); for (let i = 0; i < n; i++) a.set([r, gg, b, 1], i * 4); geo.setAttribute('color', new THREE.BufferAttribute(a, 4)); return geo; };
  const ids = ctx.params.get('rtest') === '1' ? null : ctx.params.get('rtest');
  box(60, .3, 40, 0, -.15, 0, 'asphalt_road'); box(60, .15, 6, 0, .075, 5, 'concrete_sidewalk');
  box(9, 13, .5, -5, 6.5, 8.25, 'brownstone'); box(9, 11, .5, 4, 5.5, 8.25, 'brick_red'); box(3, .5, 1.1, -5, 13, 7.9, 'brownstone_carved');
  for (let i = 0; i < 7; i++) box(2, .2, .32 * (7 - i), -6, .25 + i * .2, 8 - .16 * (7 - i), 'brownstone_carved');
  box(.3, 1.2, 2.4, -7.2, .75, 6.8, 'brownstone_carved'); box(.3, 1.2, 2.4, -4.8, .75, 6.8, 'brownstone_carved');
  const car = new THREE.Mesh(mask(new THREE.BoxGeometry(4.4, 1.3, 1.8, 1, 1, 1)), R.material('car_paint@navy')); car.position.set(3, .95, .6); car.castShadow = true; g.add(car);
  for (let i = 0; i < 12; i++) box(.03, 1, .03, 0 + i * .14, .65, 5.6, 'iron_black'); box(1.7, .05, .05, .77, 1.15, 5.6, 'iron_black');
  const list = (ids ?? 'brownstone_carved,brick_red,limestone,concrete_sidewalk,iron_black,copper_patina,car_paint@dark_red,chrome').split(',');
  list.forEach((id, i) => { const geo = mask(new THREE.SphereGeometry(.42, 48, 32)); const uv = geo.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 2.64, 1 - uv.getY(k) * 1.32); const m = new THREE.Mesh(geo, R.material(id)); m.position.set(-4 + i * 1.05, .57, 3); m.castShadow = true; g.add(m); });
  // greys to read exposure from
  [.04, .18, .5, .8].forEach((a, i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(.3, 32, 24), new THREE.MeshStandardMaterial({ color: new THREE.Color(a, a, a), roughness: .9 })); m.position.set(6 + i * .7, .45, 3); m.castShadow = true; g.add(m); });
  // a tree card made of many leaves
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(.14, .2, 5, 10), new THREE.MeshStandardMaterial({ color: new THREE.Color(.13, .1, .075), roughness: .95 })); trunk.position.set(-10, 2.5, 3.4); trunk.castShadow = true; g.add(trunk);
  const leaf = new THREE.PlaneGeometry(.17, .17), N = 7000, im = new THREE.InstancedMesh(leaf, R.applyLighting(new THREE.MeshStandardMaterial({ color: new THREE.Color(.075, .14, .03), roughness: .55, side: THREE.DoubleSide })), N), M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < N; i++) { const a = rnd() * 6.283, h = rnd() * 2 - 1, k = Math.cbrt(rnd()) * (.8 + .4 * Math.sin(a * 5 + h * 4)); q.setFromEuler(e.set(rnd() * 3, rnd() * 6, rnd() * 3)); M.compose(new THREE.Vector3(-10 + Math.cos(a) * Math.sqrt(1 - h * h) * 2.6 * k, 6 + h * 2.2 * k, 3.4 + Math.sin(a) * Math.sqrt(1 - h * h) * 2.6 * k), q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, M); }
  im.castShadow = true; g.add(im);
  // windows: glass, curtain, room
  const quad = (w: number, h: number, x: number, y: number, z: number, id: string, b = .5) => { const geo = mask(new THREE.PlaneGeometry(w, h), 1, .3, b), uv = geo.attributes.uv; for (let i = 0; i < 4; i++) uv.setXY(i, uv.getX(i) * w, 1 - uv.getY(i) * h); const m = new THREE.Mesh(geo, R.material(id)); m.position.set(x, y, z); m.rotation.y = Math.PI; g.add(m); return m; };
  for (let f = 0; f < 3; f++) for (let k = 0; k < 6; k++) { const x = -8.4 + k * 2.3 + (k > 2 ? 1.6 : 0), y = 3.6 + f * 3.2; quad(1.1, 2, x, y, 7.99, 'window_room', (k * 7 + f * 3) % 10 / 10); if ((k + f) % 3 === 0) { quad(.34, 2, x + .38, y, 7.97, 'fabric_curtain'); quad(.34, 2, x - .38, y, 7.97, 'fabric_curtain'); } quad(1.1, 2, x, y, 7.95, 'glass_window'); box(1.2, .06, .1, x, y, 7.93, 'wood_painted'); box(1.5, .2, .3, x, y - 1.1, 7.95, 'brownstone_carved'); box(1.5, .28, .2, x, y + 1.14, 7.95, 'brownstone_carved'); for (const sx of [-.58, .58]) box(.07, 2, .1, x + sx, y, 7.94, 'wood_painted'); }
  const fl = new THREE.Mesh(new THREE.SphereGeometry(.12, 24, 16), R.material('flame')); fl.position.set(-2.4, 1.1, 5); g.add(fl);
  const dyn = new THREE.Mesh(new THREE.CapsuleGeometry(.3, 1.1, 8, 24), new THREE.MeshStandardMaterial({ color: new THREE.Color(.5, .42, .3), roughness: .5 })); dyn.position.set(1.2, 1.0, 4); g.add(dyn); R.addDynamicCaster(dyn);
  g.position.set(0, 0, -300); ctx.scene.add(g);
  ctx.player.pos.set(1.2, .1, -296); ctx.player.prevPos.copy(ctx.player.pos);
}
