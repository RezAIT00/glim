// Stand-ins, shown only while the real modules do not exist: a capsule for the robot, a line for the leap arc. Owner: movement.
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { Controller } from './controller';

const has = { robot: Object.keys(import.meta.glob('../robot/index.ts')).length > 0, fx: Object.keys(import.meta.glob('../fx/index.ts')).length > 0 };

export function createStandin(ctx: GameContext, c: Controller): (() => void) | null {
  const body = new THREE.Group(), p = ctx.player; let line: THREE.Line | null = null, ring: THREE.Mesh | null = null;
  if (!has.robot) {
    const m = new THREE.MeshStandardMaterial({ color: 0xd8b07a, roughness: 0.6 }), k = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 6, 16), m), nose = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.25), new THREE.MeshStandardMaterial({ color: 0xffb454, emissive: 0xff8a20, emissiveIntensity: 1.5 }));
    k.position.y = 0.85; nose.position.set(0, 1.1, -0.32); body.add(k, nose); body.traverse((o) => { o.castShadow = true; }); ctx.scene.add(body); ctx.render.addDynamicCaster(body);
  }
  if (!has.fx) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(c.aim.points, 3)); line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffb454 })); line.frustumCulled = false;
    ring = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.05, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffb454 })); ctx.scene.add(line, ring);
  }
  if (has.robot && has.fx) return null;
  return () => {
    body.position.copy(p.renderPos); body.rotation.y = p.renderYaw; body.scale.y = p.height / 1.7;
    if (line && ring) {
      line.visible = c.aim.valid; if (c.aim.valid) { line.geometry.setDrawRange(0, c.aim.count); line.geometry.attributes.position.needsUpdate = true; }
      const at = c.aim.valid ? c.aim.point : p.landing; ring.visible = !!at; if (at) ring.position.copy(at).setY(at.y + 0.05);
    }
  };
}
