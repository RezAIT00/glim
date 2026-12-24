// Uniform objects shared by every lit material. Changing a value here changes it everywhere. Owner: render.
import { BLUE } from './bluenoise';
import * as THREE from 'three';
import light from './light.json';
import skyInfo from './sky.json';

const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
export const LIGHT = light;
export const SKY = skyInfo;
export const MAX_GLOWS = 8;

const px = (r: number, g: number, b: number, a = 255) => {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1); t.needsUpdate = true; return t;
};
const one3 = new THREE.Data3DTexture(new Uint8Array([90, 90, 90, 255]), 1, 1, 1); one3.needsUpdate = true;
const oneArr = new THREE.DataArrayTexture(new Uint8Array([90, 90, 90, 255]), 1, 1, 1); oneArr.needsUpdate = true;
export const WHITE = px(255, 255, 255), FLAT_N = px(128, 128, 255), GREY = px(128, 128, 128);

const data = new Float32Array(68 * 4);
export const DATA = new THREE.DataTexture(data, 68, 1, THREE.RGBAFormat, THREE.FloatType); DATA.minFilter = DATA.magFilter = THREE.NearestFilter; DATA.needsUpdate = true;
/** Write one entry; uploads only when something changed. */
export function setData(i: number, x: number, y: number, z: number, w = 0) {
  const k = i * 4; x = Math.fround(x); y = Math.fround(y); z = Math.fround(z); w = Math.fround(w);
  if (data[k] === x && data[k + 1] === y && data[k + 2] === z && data[k + 3] === w) return; data[k] = x; data[k + 1] = y; data[k + 2] = z; data[k + 3] = w; DATA.needsUpdate = true;
}
[skyInfo.R0, ...skyInfo.R1].forEach((c, i) => setData(i, c[0], c[1], c[2]));

const blue = new THREE.DataTexture(Uint8Array.from(atob(BLUE), (c) => c.charCodeAt(0)), 64, 64, THREE.RedFormat); blue.needsUpdate = true;

export const U = {
  gxBlueT: { value: blue as THREE.Texture },
  gxTime: { value: 0 },
  /** moves the noise from frame to frame, so that the average over a few frames is smooth (0, 0 = noise stands still) */
  gxTick: { value: new THREE.Vector2() },
  gxSunDir: { value: v3(light.sunDir).normalize() },
  gxSunCol: { value: new THREE.Color(...(light.sunIrradiance as [number, number, number])) },
  // static shadow
  gxShS: { value: null as THREE.Texture | null }, gxShB: { value: null as THREE.Texture | null },
  gxShSM: { value: new THREE.Matrix4() },
  /** uv per metre x, y; depth range in metres; texel size in metres (0 = no map yet) */
  gxShSP: { value: new THREE.Vector4(0, 0, 1, 0) },
  gxShX: { value: new THREE.Vector3(1, 0, 0) }, gxShY: { value: new THREE.Vector3(0, 1, 0) },
  // sharp static shadow around the view
  gxShN: { value: null as THREE.Texture | null }, gxShNM: { value: new THREE.Matrix4() }, gxShNP: { value: new THREE.Vector4(0, 0, 1, 0) },
  // moving shadow
  gxShD: { value: null as THREE.Texture | null }, gxShDM: { value: new THREE.Matrix4() },
  gxShDP: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** x = depth 0..1 of the middle of the casters, y = penumbra per metre */
  gxShDQ: { value: new THREE.Vector4(0.5, 0.016, 0, 0) },
  /** Glim's chest and how strongly things between him and the camera open up (0 = not at all) */
  gxSee: { value: new THREE.Vector4(0, 0, 0, 0) },
  gxMe: { value: 1 },   // visibility of the robot, from the camera
  gxStill: { value: 0 },   // 1 = he stands or walks slowly, 0 = he runs; softly
  /** small numbers that change rarely: 0..3 sky light, 4..51 reflection places (position, box min, box max), 52..67 small lights (position + radius, colour) */
  gxData: { value: DATA },
  // irradiance volume
  gxVol: { value: one3 as THREE.Data3DTexture }, gxVolO: { value: new THREE.Vector4(0, 0, 0, 0) }, // origin, w = on
  gxVolS: { value: new THREE.Vector4(1, 1, 1, 1) }, // 1/spacing, w = scale
  gxVolN: { value: new THREE.Vector4(1, 1, 1, 0) }, // size
  // ground map
  gxGnd: { value: WHITE as THREE.Texture }, gxGndR: { value: new THREE.Vector4(0, 0, 1, 1) }, gxGndP: { value: new THREE.Vector4(0, 1, 0, 0) }, // on, scale
  // reflections: octahedral array, one layer per place, layer 0 = open sky
  gxEnv: { value: oneArr as THREE.Texture }, gxEnvN: { value: 0 },
  // small lights
  gxGlowN: { value: 0 },
  /** x: 0 normal, 1 ambient only, 2 shadow only, 3 no direct, 4 albedo; y: indirect strength; z: shadow samples in soft edges */
  gxDbg: { value: new THREE.Vector4(0, 1, 12, 0) },
  /** the camera's eye for shade: baked light is raised by x * (y / its mean) ^ z, at most 5 times; w = how far its colour goes to neutral. From light.json `shade`. */
  gxFill: { value: new THREE.Vector4(...(light.shade as [number, number, number, number])) },
  /** how much of the painted mask counts: x on baked light, y on dirt; z = texture joints on baked light */
  gxOcc: { value: new THREE.Vector4(.65, .45, .85, 1) },
  gxWind: { value: new THREE.Vector4(0.8, 0.25, 0.5, 0.9) }, // dir x, z, strength, speed
  gxDetail: { value: GREY as THREE.Texture }, gxDetailS: { value: 1 / 3 },
};
export type SharedUniforms = typeof U;
export function bindUniforms(u: Record<string, THREE.IUniform>) { for (const k in U) u[k] = (U as any)[k]; }
