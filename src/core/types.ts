// Shared types: the interface between every module. Owner: engine.
// Ask in docs/requests/engine.md before changing anything other modules rely on. Adding is fine.
import type * as THREE from 'three';

/** three.js layers used by the renderer. */
export const RL = {
  /** Normal view (world, robot, effects). */
  main: 0,
  /** Every static shadow caster of the whole area, never culled by the main camera. For the big static sun shadow map. */
  staticCaster: 1,
} as const;

export type Surface =
  | 'brick' | 'brownstone' | 'stone' | 'concrete' | 'asphalt' | 'tar' | 'gravel'
  | 'metal' | 'wood' | 'glass' | 'foliage' | 'grass' | 'water' | 'fabric';

export type ColliderFlag = 'nowall' | 'noledge' | 'bounce' | 'soft' | 'oneway' | 'kill' | 'nocam';

export type GameMode = 'boot' | 'title' | 'play' | 'paused' | 'finish' | 'results' | 'freeroam';

export type MoveState =
  | 'idle' | 'run' | 'air' | 'charge' | 'leap' | 'wallrun' | 'wallslide'
  | 'vault' | 'mantle' | 'ledge' | 'slide' | 'roll' | 'dash' | 'stumble' | 'scripted';

/** Actions after key/pad mapping. Written by input once per frame, read by the simulation. */
export interface InputState {
  /** Stick or WASD, length 0..1, x = right, y = forward (camera space). */
  move: THREE.Vector2;
  /** Look delta in radians for this frame, x = yaw right, y = pitch up. */
  look: THREE.Vector2;
  jump: boolean; jumpPressed: boolean; jumpReleased: boolean;
  /** Charge the super leap. */
  charge: boolean; chargePressed: boolean; chargeReleased: boolean;
  /** Slide on the ground, fast fall / roll timing in the air. */
  slide: boolean; slidePressed: boolean;
  /** Mid-air move. */
  dashPressed: boolean;
  interactPressed: boolean; restartPressed: boolean; pausePressed: boolean; recenterPressed: boolean;
  device: 'keyboard' | 'gamepad' | 'touch';
}

/** Written by the player controller each fixed step. Everybody else only reads it. */
export interface PlayerState {
  /** Feet position at the last fixed step, and the one before. */
  pos: THREE.Vector3; prevPos: THREE.Vector3;
  /** Interpolated feet position for rendering this frame. */
  renderPos: THREE.Vector3;
  vel: THREE.Vector3;
  /** Horizontal speed, m/s. */
  speed: number;
  /** Facing, radians, 0 = -Z, positive turns left (three.js rotation.y). */
  yaw: number; renderYaw: number;
  state: MoveState; stateTime: number; prevState: MoveState;
  grounded: boolean; airTime: number;
  groundNormal: THREE.Vector3; surface: Surface;
  /** Wall being used, if any. side: -1 wall on the left, 1 on the right, 0 in front. */
  wallNormal: THREE.Vector3; wallSide: -1 | 0 | 1;
  /** Hand target for vault, mantle and ledge moves, world space. */
  ledge: THREE.Vector3; ledgeNormal: THREE.Vector3;
  /** 0..1 progress through a scripted move (vault, mantle, roll). */
  moveT: number;
  /** Super leap charge 0..1. */
  charge: number;
  /** 0..1 momentum meter: how "in flow" the player is. */
  flow: number;
  /** Turn rate rad/s, for body lean. */
  turnRate: number;
  /** Air dash / double jump still available. */
  airMoves: number;
  /** Best predicted landing point, for camera, aim help and marker. null on the ground. */
  landing: THREE.Vector3 | null; landingTime: number;
  height: number; radius: number;
  /** Set by game code to stop control (cutscenes). */
  locked: boolean;
}

export interface CameraState {
  /** Camera yaw/pitch the player steers relative to. */
  yaw: number; pitch: number;
  fov: number;
  /** Set to take over the camera (photo shots, intro, finish). */
  /** blendIn and blendOut in seconds, 0 = cut. */
  override: { pos: THREE.Vector3; target: THREE.Vector3; fov?: number; blendIn?: number; blendOut?: number } | null;
  shake(amount: number): void;
}

export interface Hit { point: THREE.Vector3; normal: THREE.Vector3; distance: number; surface: Surface; flags: number; }

export interface CollisionWorld {
  ready: boolean;
  /** Bits of ColliderFlag in Hit.flags. */
  flagBit(f: ColliderFlag): number;
  raycast(from: THREE.Vector3, dir: THREE.Vector3, maxDist: number, ignoreFlags?: number): Hit | null;
  /** Sweep a sphere. Returns the first contact. */
  spherecast(from: THREE.Vector3, dir: THREE.Vector3, radius: number, maxDist: number, ignoreFlags?: number): Hit | null;
  /** Push a capsule (feet position) out of the world. Returns true if it moved. */
  resolveCapsule(feet: THREE.Vector3, radius: number, height: number, onContact?: (h: Hit) => void): boolean;
  overlapCapsule(feet: THREE.Vector3, radius: number, height: number): boolean;
  /** Add colliders in the colliders.json format. Returns an id for removal. */
  add(data: ColliderData, origin?: string): Promise<number> | number;
  remove(id: number): void;
  /** Call after adding: builds the search tree. */
  build(): void;
}

export interface ColliderData {
  boxes?: { c: number[]; h: number[]; ry?: number; s?: Surface; f?: ColliderFlag[] }[];
  prisms?: { p: number[][]; y0: number; y1: number; s?: Surface; side?: Surface; f?: ColliderFlag[] }[];
  meshes?: { glb: string; node?: string; s?: Surface; f?: ColliderFlag[] }[];
  /** Sloped plank: its walking surface runs from a to b (middle line), w wide, t thick (0.3). Stairs, stoops, ramps. */
  ramps?: { a: number[]; b: number[]; w: number; t?: number; s?: Surface; f?: ColliderFlag[] }[];
  /** Base URL for meshes. */
  base?: string;
}

export interface EventMap {
  // player (from the controller, on the exact simulation step)
  'jump': { kind: 'tap' | 'leap' | 'wall' | 'air' | 'ledge'; power: number; pos: THREE.Vector3; surface: Surface };
  'land': { impact: number; speed: number; surface: Surface; roll: boolean; perfect: boolean; pos: THREE.Vector3; normal: THREE.Vector3 };
  'state': { from: MoveState; to: MoveState };
  'chargeStart': {}; 'chargeCancel': {}; 'chargeFull': {};
  'dash': { dir: THREE.Vector3 };
  'wallrunStart': { side: -1 | 1; surface: Surface }; 'wallrunEnd': {};
  'slideStart': { surface: Surface }; 'slideEnd': {};
  'vault': { height: number; pos: THREE.Vector3 }; 'mantle': { height: number; pos: THREE.Vector3 };
  'bonk': { impact: number; pos: THREE.Vector3; normal: THREE.Vector3; surface: Surface };
  'bounce': { pos: THREE.Vector3; power: number };
  'respawn': { reason: 'fell' | 'restart' | 'teleport'; pos: THREE.Vector3 };
  // robot animation (at the frame of real contact)
  'footstep': { foot: 0 | 1; pos: THREE.Vector3; normal: THREE.Vector3; surface: Surface; speed: number; wall: boolean };
  'handplant': { hand: 0 | 1; pos: THREE.Vector3; surface: Surface };
  // game
  'mode': { from: GameMode; to: GameMode };
  'runStart': {}; 'runTick': { time: number; flame: number };
  'beaconNext': { index: number; pos: THREE.Vector3 };
  'beaconLit': { index: number; total: number; pos: THREE.Vector3; split: number; delta: number | null };
  /** The lamp catches fire, about 0.25 s after beaconLit. */
  beaconFire: { index: number; pos: THREE.Vector3; great: boolean };
  'collect': { id: string; found: number; total: number; pos: THREE.Vector3 };
  'flameLow': { flame: number }; 'flameOut': {};
  'runFinish': { time: number; medal: 'none' | 'bronze' | 'silver' | 'gold' | 'glim'; best: number | null; newBest: boolean };
  'hint': { id: string | null };
  // ui and settings
  'uiClick': {}; 'uiHover': {}; 'settings': { key: string };
  'layerLoaded': { name: string }; 'loadProgress': { loaded: number; total: number; playable: boolean; /** 0..1, only what is needed until playable. */ ready: number };
}

export interface EventBus {
  on<K extends keyof EventMap>(type: K, fn: (e: EventMap[K]) => void): () => void;
  emit<K extends keyof EventMap>(type: K, e: EventMap[K]): void;
}

export interface Settings {
  quality: 'low' | 'high' | 'ultra';
  sensitivity: number; padSensitivity: number; invertY: boolean;
  fov: number; shake: number; motionBlur: boolean;
  volMaster: number; volMusic: number; volSfx: number;
  ghost: boolean; hints: boolean;
  /** Share of the full resolution, or let the game decide. */ resolution?: 'auto' | number;
}

export interface Store {
  settings: Settings;
  /** Small JSON values kept in localStorage under "glim.". */
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
  /** Call after changing settings: saves and emits 'settings'. */
  saveSettings(key: string): void;
}

/** What rendering offers to other modules. */
export interface RenderApi {
  /** Shared library material by id (see public/materials/library.json). */
  material(id: string, opts?: Record<string, unknown>): THREE.Material;
  /** Patch any standard material so it receives the shared sun shadows and baked light. */
  applyLighting(mat: THREE.Material): THREE.Material;
  /** Mark an object as moving: it casts into the sharp moving shadow, not the static one. */
  addDynamicCaster(obj: THREE.Object3D): void;
  removeDynamicCaster(obj: THREE.Object3D): void;
  /** Redraw the static sun shadow map (after a layer arrives). `added` holds only the new casters: drawing just those on top is enough. */
  refreshStaticShadow(added?: THREE.Object3D | THREE.Object3D[]): void;
  /** Direction to the sun, linear colours. */
  sunDir: THREE.Vector3; sunColor: THREE.Color; skyColor: THREE.Color;
  /** Small extra lights with real falloff (beacons, chest flame). Few at a time. */
  addGlow(pos: THREE.Vector3, color: THREE.Color, intensity: number, radius: number): { pos: THREE.Vector3; intensity: number; remove(): void };
  /** Screen effects, 0..1, eased by the renderer. */
  post: { speed: number; vignette: number; flash: number; blur: number; exposure: number };
  stats: { fps: number; cpuMs: number; gpuMs: number; calls: number; triangles: number };
}

/** What the game rules offer to UI, fx and audio. */
export interface GameApi {
  mode: GameMode;
  setMode(m: GameMode): void;
  startRun(): void; retry(): void; retryFromBeacon(): void; startFreeRoam(): void; toTitle(): void;
  time: number;
  /** Flame left 0..1. */
  flame: number;
  beacons: { pos: THREE.Vector3; lit: boolean; name: string }[]; nextBeacon: number;
  collected: number; collectTotal: number;
}

export interface GameContext {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  bus: EventBus; input: InputState; world: CollisionWorld; player: PlayerState; cam: CameraState;
  render: RenderApi; game: GameApi; store: Store;
  /** now: simulation seconds. dt: real seconds since the last frame. gameDt: the same in game time (slow motion applied, 0 while paused); use it for anything that should stand still in the pause menu. */
  time: { now: number; dt: number; gameDt: number; alpha: number; tick: number; scale: number };
  rng: () => number;
  params: URLSearchParams;
  /** Free-form services for optional links between modules. Check for undefined. */
  services: Record<string, any>;
  /** Report a problem without stopping the game. */
  warn(where: string, err: unknown): void;
}

export interface GameModule {
  name: string;
  init?(): Promise<void> | void;
  /** Fixed 120 Hz step. */
  fixedUpdate?(dt: number): void;
  /** Once per rendered frame. */
  update?(dt: number, alpha: number): void;
  resize?(w: number, h: number): void;
  dispose?(): void;
}
export type CreateModule = (ctx: GameContext) => GameModule | Promise<GameModule>;

/** public/world/<layer>/layer.json, see CONTRACT section 4 and docs/PIPELINE.md. */
export interface LayerSpec {
  name: string;
  models?: string[];
  instances?: string;
  colliders?: string;
  /** Nodes drawn once where they stand in the GLB. `*` is a wildcard. Without `place` and `instances`, everything is placed. */
  place?: string[];
  /** Also load src/world/<name>.ts. */
  code?: boolean;
  /** Default for shadow casting of this layer (true). */
  shadow?: boolean;
  /** Stand-ins this layer replaces: "<layer>/<node>", `*` is a wildcard, e.g. "greybox/gb_b_W105". They are drawn until this layer is in, then removed. Colliders stay. */
  hides?: string[];
  /** Written by the build (pipeline/lib/lite.mjs): smaller models for the start. `cut`: pieces without their finest level and the levels they have. */
  lite?: { models: string[]; cut: Record<string, string[]>; mb: number; /** Shared materials in them, `|uv1` when they have a second set of coordinates. */ mats: string[] };
}
export interface InstanceSpec {
  /** px,py,pz, qx,qy,qz,qw, sx,sy,sz per copy. */
  xf: ArrayLike<number>;
  tint?: ArrayLike<number>;
  /** Coarser versions of the node. Found by themselves when the GLB has <node>_L1, <node>_L2. */
  lod?: string[];
  /** Metres. One more number than `lod` = distance where the piece disappears. */
  lodDist?: number[];
  shadow?: boolean;
  /** Which LOD level throws the static shadow. Default 0, the finest. */
  shadowLod?: number;
  /** The same copies as column-major 4x4 matrices, filled in by the loader. */
  matrices?: Float32Array;
}
/** Second argument of a layer's own code: `create(ctx, layer)` in src/world/<layer>.ts. */
export interface LoadedLayer {
  name: string; spec: LayerSpec;
  /** URL of public/world/<name>/ */
  base: string;
  /** Everything the loader drew for this layer. Add your own objects here. */
  root: THREE.Group;
  /** A fresh copy of a GLB node with shared materials applied (for things you animate yourself), or null. */
  node(name: string): THREE.Object3D | null;
  /** Names of all nodes in the layer's GLBs. */
  nodeNames: string[];
  instances: Record<string, InstanceSpec>;
  colliders: ColliderData | null;
}
export type CreateLayerModule = (ctx: GameContext, layer: LoadedLayer) => GameModule | Promise<GameModule>;

/** window.__GLIM__, for tools and tests. */
export interface TestHandle {
  ctx: GameContext;
  /** Resolves when the first playable layers are in. */
  ready: Promise<void>;
  /** Resolves when everything has loaded. */
  loaded: Promise<void>;
  errors: string[];
  teleport(x: number, y: number, z: number, yaw?: number): void;
  /** Fix the camera for a screenshot. null gives it back. */
  view(pos: number[] | null, target?: number[], fov?: number): void;
  /** Stop time, then advance by exact steps. */
  freeze(on: boolean): void; step(ticks: number): void;
  snapshot(): Record<string, unknown>;
}
