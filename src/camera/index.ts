// Camera module: gameplay camera, cutscene override with blending, photo camera. Owner: camera. Notes in docs/CAMERA.md.
import * as THREE from 'three';
import type { CreateModule } from '../core/types';
import { Photo } from './photo';
import { Rig } from './rig';
import { CAMERA as K } from './tuning';

export interface CameraApi {
  /** Robot visibility 0..1: below 1 the camera is so close that the robot should dither away. */
  readonly fade: number;
  /** Next frame starts at the ideal place without gliding there. Teleports do this by themselves. */
  snap(): void;
  photo(on?: boolean): void; readonly photoOn: boolean;
  /** 1 while a cutscene view is fully shown, 0 in play. */
  readonly blend: number; rig: Rig; tuning: typeof K;
  /** For see-through leaves: xyz = Glim's chest, w = strength 0..1. 0 in cutscenes and photo mode. Always the same object, so it can be a uniform. */
  readonly see: THREE.Vector4;
}
/** Optional extras on ctx.cam.override: seconds to blend in and out. 0 cuts. */
export interface OverrideExtras { blendIn?: number; blendOut?: number }

const create: CreateModule = (ctx) => {
  const { camera, cam, input } = ctx, rig = new Rig(ctx), photo = new Photo(ctx);
  cam.shake = (n) => rig.shake(n); cam.pitch = K.restPitch.v;

  const m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), oq = new THREE.Quaternion(), fromPos = new THREE.Vector3(), fromQ = new THREE.Quaternion(), outPos = new THREE.Vector3(), outQ = new THREE.Quaternion();
  let mix = 0, fromFov = 58, outFov = 58, oFov = 58, blendOut = K.blendOut.v, started = false, had = false, photoMix = 0, frame = 0;
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lastPos = new THREE.Vector3(), lastQ = new THREE.Quaternion(); let lastFov = 58;
  // Every blend starts with the speed the camera had and loses it softly, also when a blend is cancelled half way.
  const speed = new THREE.Vector3(), drift = new THREE.Vector3();
  const begin = () => { fromPos.copy(lastPos); fromQ.copy(lastQ); fromFov = lastFov; drift.copy(speed); if (drift.lengthSq() > 60 * 60) drift.set(0, 0, 0); /* that was a cut */ };
  const glide = (dt: number) => { fromPos.addScaledVector(drift, dt); drift.multiplyScalar(Math.exp(-dt / 0.15)); };

  ctx.services.steerCamera = (dt: number) => {
    if (photo.on) { photo.look(input.look.x, input.look.y); return; }
    if (!cam.override) rig.steer(input.look.x, input.look.y, dt * (ctx.time.scale || 1));
  };
  const api: CameraApi = {
    get fade() { return photo.on || mix > 0.02 ? 1 : rig.fade; }, snap: () => rig.snap(), photo: (on) => photo.toggle(on), get photoOn() { return photo.on; }, get blend() { return mix; }, rig, tuning: K, see: new THREE.Vector4(0, 0, 0, 0),
  };
  ctx.services.camera = api;

  const set = (pos: THREE.Vector3, q: THREE.Quaternion, fov: number) => {
    if (frame > 0) speed.subVectors(pos, lastPos).multiplyScalar(1 / frame);
    camera.position.copy(pos); camera.quaternion.copy(q);
    if (Math.abs(camera.fov - fov) > 1e-3) { camera.fov = fov; camera.updateProjectionMatrix(); }
    lastPos.copy(pos); lastQ.copy(q); lastFov = fov;
  };

  const chest = () => { const p = ctx.player, on = !photo.on && photoMix <= 0 && !cam.override && (ctx.game.mode === 'play' || ctx.game.mode === 'freeroam'); api.see.set(p.renderPos.x, p.renderPos.y + p.height * 0.6, p.renderPos.z, on ? 1 - ease(mix) : 0); };
  return {
    name: 'camera',
    update(dt) { move(dt); chest(); },
  };
  function move(dt: number) {
      frame = dt;
      const keys = ctx.services.input;
      if (keys?.pressed('photo') && (photo.on || ctx.game.mode === 'play' || ctx.game.mode === 'freeroam')) photo.toggle();
      if (photo.on && keys?.pressed('pause')) photo.toggle(false);
      if (keys?.pressed('recenter') && !photo.on) rig.recenter();
      const game = ctx.time.gameDt ?? dt * ctx.time.scale; rig.real = game > 0 ? Math.min(20, dt / game) : 1;
      rig.update(game);

      if (photo.on) { photo.update(dt); photoMix = 1; set(photo.pos, photo.quat, photo.fov); return; }
      if (photoMix > 0) { // glide back from where the photo camera was
        if (photoMix === 1) { begin(); }
        glide(dt); photoMix = Math.max(0, photoMix - dt / 0.4); const k = 1 - ease(photoMix);
        set(outPos.lerpVectors(fromPos, rig.pos, k), outQ.slerpQuaternions(fromQ, rig.quat, k), fromFov + (rig.fov - fromFov) * k); if (photoMix > 0) return;
      }

      const o = cam.override as (typeof cam.override & OverrideExtras) | null;
      if (o) {
        const time = o.blendIn ?? K.blendIn.v;
        if (!had) { begin(); mix = !started || time <= 0 ? 1 : 0; had = true; }
        if (mix < 1) { glide(dt); mix = Math.min(1, mix + dt / time); }
        m.lookAt(o.pos, o.target, up); oq.setFromRotationMatrix(m); oFov = o.fov ?? 50; blendOut = o.blendOut ?? K.blendOut.v;
        const k = ease(mix); set(outPos.lerpVectors(fromPos, o.pos, k), outQ.slerpQuaternions(fromQ, oq, k), fromFov + (oFov - fromFov) * k);
      } else {
        if (had) { had = false; begin(); mix = blendOut > 0 ? 1 : 0; }
        if (mix > 0) { glide(dt); mix = Math.max(0, mix - dt / blendOut); const k = 1 - ease(mix); set(outPos.lerpVectors(fromPos, rig.pos, k), outQ.slerpQuaternions(fromQ, rig.quat, k), fromFov + (rig.fov - fromFov) * k); }
        else set(rig.pos, rig.quat, rig.fov);
      }
      started = true;
  }
};
export default create;
