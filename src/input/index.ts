// Keyboard, mouse and gamepad -> ctx.input. Owner: camera. See docs/CONTROLS.md.
//
// Every action has a small queue of press and release edges. Before each 120 Hz step at most one edge per
// action is applied, so a tap shorter than a frame is still "press on step n, release on a later step" and
// nothing is lost at 20 fps or seen twice at 144 fps.
import type { CreateModule, GameContext, InputState } from '../core/types';
import { ACTIONS, ACTION_NAMES, DEFAULTS, allowed, clean, label, loadLayout, type Action, type Bindings } from './bindings';
import { INPUT } from './tuning';

const STEP_MS = 1000 / 120;
type Edge = { down: boolean; t: number };
type Track = {
  /** Codes currently holding this action down. */
  by: Set<string>;
  queue: Edge[]; pressTick: number; pressT: number; flagged: boolean;
  /** The simulation has seen the press and not yet the release. */
  down: boolean;
  /** Set on this rendered frame, for menus and other per-frame readers. */
  framePress: boolean; frameRelease: boolean; since: number;
};
/** Actions the simulation sees, with the names of their fields in InputState. */
const SIM: Partial<Record<Action, [held: keyof InputState | null, pressed: keyof InputState, released: keyof InputState | null]>> = {
  jump: ['jump', 'jumpPressed', 'jumpReleased'], charge: ['charge', 'chargePressed', 'chargeReleased'], slide: ['slide', 'slidePressed', null],
  dash: [null, 'dashPressed', null], interact: [null, 'interactPressed', null], restart: [null, 'restartPressed', null],
  pause: [null, 'pausePressed', null], recenter: [null, 'recenterPressed', null],
};
const PLAYING = new Set(['play', 'freeroam', 'boot']);

export interface InputApi {
  /** True only during the rendered frame in which the action went down. Use this in update(); ctx.input flags are for fixedUpdate(). */
  pressed(a: Action): boolean; released(a: Action): boolean; held(a: Action): boolean;
  /** 0..1 while restart is held; restartFull is true for one frame when it completes. */
  restartHold: number; restartFull: boolean;
  bindings: Bindings; actions: readonly Action[]; names: Record<Action, string>;
  /** Readable label of a code, or of the first binding of an action for the device in use. */
  label(code: string): string; labelFor(a: Action, device?: InputState['device']): string;
  setBinding(a: Action, codes: string[]): void; resetBindings(): void;
  /** Wait for the next key, button or trigger (Escape gives null) and return its code. */
  capture(): Promise<string | null>;
  /** Pointer lock. Called by itself when play starts and on a click in the view. */
  lock(): void; unlock(): void; readonly locked: boolean; readonly lockRefused: boolean;
  /** Switch game controls off (menus, text fields, photo camera). Each caller uses its own name. */
  suspend(who: string, on: boolean): void; readonly suspended: boolean;
  rumble(strong: number, weak: number, ms: number): void;
  /** ms from the last key event to the start of the step that saw it (for tests). */
  lastLatency: number; tuning: typeof INPUT;
}

const create: CreateModule = (ctx: GameContext) => {
  const inp = ctx.input as any;
  const view = ctx.renderer.domElement;
  const robotTest = !!navigator.webdriver && !ctx.params.has('lock');
  let binds = clean(ctx.store.get('bindings', DEFAULTS));
  const byCode = new Map<string, Action[]>();
  const index = () => { byCode.clear(); for (const a of ACTIONS) for (const c of binds[a]) byCode.set(c, [...(byCode.get(c) ?? []), a]); };
  index(); loadLayout();

  const tr = {} as Record<Action, Track>;
  for (const a of ACTIONS) tr[a] = { by: new Set(), queue: [], pressTick: -9, pressT: 0, flagged: false, down: false, framePress: false, frameRelease: false, since: 0 };
  let tick = 0, lookX = 0, lookY = 0, pendingPress = new Set<Action>(), pendingRelease = new Set<Action>();
  const suspenders = new Set<string>();
  let captureCb: ((c: string | null) => void) | null = null;
  let locked = false, lockRefused = false, wantLock = false, lockTries = 0, ourUnlock = false, lastPauseT = -1e9;
  let turbo = 0, restartT = 0, restartDone = false, padIndex = -1;
  const swallowed = new Set<string>();

  const playing = () => PLAYING.has(ctx.game.mode);
  /** Menus and photo mode stop moving and acting, but pause and restart still work. */
  const gated = () => suspenders.size > 0 || ctx.game.mode === 'paused' || ctx.game.mode === 'results' || ctx.game.mode === 'finish';
  const ALWAYS = new Set<Action>(['pause', 'interact', 'restart', 'photo']);

  function edge(a: Action, down: boolean, t: number) {
    const s = tr[a];
    if (a === 'pause' && down) lastPauseT = t;
    if (down) { pendingPress.add(a); s.since = t; } else pendingRelease.add(a);
    if (!SIM[a] || (gated() && !ALWAYS.has(a))) { if (!down) s.queue.length ? s.queue.push({ down, t }) : drop(a); return; }
    if (s.queue.length < 10) s.queue.push({ down, t });
  }
  /** Let go without a release edge: the simulation sees "no longer held", never "released on purpose". */
  function drop(a: Action) {
    tr[a].queue.length = 0; tr[a].down = false; const f = SIM[a]; if (f?.[0]) inp[f[0]] = false;
  }
  function codeDown(code: string, t: number, device: InputState['device']) {
    if (captureCb) { const cb = captureCb; captureCb = null; swallowed.add(code); cb(code === 'Escape' ? null : allowed(code) ? code : null); return; }
    inp.device = device;
    for (const a of byCode.get(code) ?? []) { const s = tr[a]; const was = s.by.size > 0; s.by.add(code); if (!was) edge(a, true, t); }
  }
  function codeUp(code: string, t: number) {
    swallowed.delete(code);
    for (const a of ACTIONS) { const s = tr[a]; if (s.by.delete(code) && s.by.size === 0) edge(a, false, t); }
  }
  /** Focus lost or mode changed: everything up, nothing fires. */
  function releaseAll() {
    for (const a of ACTIONS) { tr[a].by.clear(); drop(a); }
    lookX = lookY = 0; inp.move.set(0, 0);
  }

  // ---- keyboard
  const typing = (e: Event) => { const el = e.target as HTMLElement | null; return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable); };
  addEventListener('keydown', (e) => {
    if (typing(e) && !captureCb) return;
    // Leave browser shortcuts alone, but never let a held Ctrl move the robot by accident.
    if (e.ctrlKey || e.metaKey || e.altKey) { if (playing() && !e.repeat && byCode.has(e.code) && (e.code === 'KeyS' || e.code === 'KeyD' || e.code === 'KeyF' || e.code === 'KeyE')) e.preventDefault(); if (!captureCb) return; }
    const mine = byCode.has(e.code);
    if (captureCb || (mine && playing() && !suspenders.size) || (playing() && (e.code === 'Tab' || e.code === 'Quote' || e.code === 'Slash'))) e.preventDefault();
    if (e.repeat) return;
    codeDown(e.code, e.timeStamp, 'keyboard');
  }, { capture: true });
  addEventListener('keyup', (e) => {
    codeUp(e.code, e.timeStamp);
    // Windows sometimes swallows one Shift key-up when both were held.
    if (e.code === 'ShiftLeft') codeUp('ShiftRight', e.timeStamp); else if (e.code === 'ShiftRight') codeUp('ShiftLeft', e.timeStamp);
  }, { capture: true });

  // ---- mouse
  const onView = (e: Event) => { const el = e.target as Element | null; return locked || !el || !el.closest?.('button,a,input,select,textarea,[data-ui]'); };
  addEventListener('mousedown', (e) => {
    const code = 'Mouse' + e.button;
    if (e.button === 1) e.preventDefault(); // no autoscroll
    if (captureCb) { e.preventDefault(); codeDown(code, e.timeStamp, 'keyboard'); return; }
    if (!playing() || suspenders.size || !onView(e)) return;
    e.preventDefault();
    if (!locked && !robotTest) {
      const first = !lockRefused; lockTries = 0; lock();
      if (first) { swallowed.add(code); return; } // this click only grabs the mouse
    }
    codeDown(code, e.timeStamp, 'keyboard');
  });
  addEventListener('mouseup', (e) => { if (e.button >= 3 && playing()) e.preventDefault(); if (!swallowed.delete('Mouse' + e.button)) codeUp('Mouse' + e.button, e.timeStamp); });
  addEventListener('contextmenu', (e) => { if (playing() || locked) e.preventDefault(); });
  addEventListener('auxclick', (e) => { if (playing()) e.preventDefault(); });
  let edgeX = 0;
  addEventListener('mousemove', (e) => {
    edgeX = 0;
    if (!locked) {
      if (!(robotTest || lockRefused) || !playing()) return;
      // No pointer lock here: keep turning while the cursor rests at the side of the window.
      const m = innerWidth * 0.06; if (!robotTest) edgeX = e.clientX < m ? -1 : e.clientX > innerWidth - m ? 1 : 0;
    }
    const mx = e.movementX, my = e.movementY;
    // Chrome on Windows now and then reports one huge jump while locked.
    if (locked && (Math.abs(mx) > 600 || Math.abs(my) > 600)) return;
    lookX += mx; lookY += my;
  });

  // ---- pointer lock
  function lock() {
    wantLock = true; if (locked || robotTest || document.pointerLockElement) return;
    lockTries++;
    const fail = (err: any) => {
      // Raw mouse input is not available everywhere: ask again without it.
      if (err?.name === 'NotSupportedError') { try { (view.requestPointerLock as any)()?.catch?.(retry); } catch { retry(); } } else retry();
    };
    const retry = () => {
      if (!wantLock || locked || !playing()) return;
      // Chrome refuses for about 1.3 s after Esc. Two more tries, then play without it until the next click.
      if (lockTries < 3) setTimeout(() => { if (wantLock && !locked && playing()) lock(); }, 700);
      else { lockRefused = true; lockTries = 0; }
    };
    try { const p = (view.requestPointerLock as any)({ unadjustedMovement: true }); p?.catch?.(fail); } catch (err) { fail(err); }
  }
  function unlock() { wantLock = false; if (document.pointerLockElement) { ourUnlock = true; document.exitPointerLock(); } }
  document.addEventListener('pointerlockchange', () => {
    const now = document.pointerLockElement === view;
    if (now) { locked = true; lockRefused = false; lockTries = 0; ourUnlock = false; lookX = lookY = 0; return; }
    if (!locked) return;
    locked = false;
    // The browser eats the Esc key when it ends the lock, so the lock ending is the pause key.
    if (!ourUnlock && playing()) pauseTap(performance.now());
    ourUnlock = false;
  });
  function pauseTap(t: number) {
    if (t - lastPauseT < 350) return; // Esc arrived as a key as well
    edge('pause', true, t); edge('pause', false, t);
  }

  // ---- focus
  const lost = () => { const was = playing(); releaseAll(); if (was && !robotTest && ctx.game.mode !== 'boot') pauseTap(performance.now()); };
  addEventListener('blur', lost);
  document.addEventListener('visibilitychange', () => { if (document.hidden) lost(); });
  // Ctrl+W by accident in the middle of a run asks first. Never while paused or in menus.
  if (!import.meta.env?.DEV && !navigator.webdriver) addEventListener('beforeunload', (e) => { if (ctx.game.mode === 'play' && locked) e.preventDefault(); });

  // ---- gamepad
  const padDown = new Array<boolean>(17).fill(false), padPeak = new Array<number>(17).fill(0);
  const stick = { x: 0, y: 0 };
  /** Round deadzone: direction is kept exactly, the length is rescaled from the inner to the outer edge. */
  function radial(x: number, y: number, curve: number) {
    const l = Math.hypot(x, y), a = INPUT.stickInner.v, b = INPUT.stickOuter.v;
    if (l <= a) { stick.x = stick.y = 0; return 0; }
    const m = Math.min(1, (l - a) / (b - a)), k = Math.pow(m, curve) / l; stick.x = x * k; stick.y = y * k; return m;
  }
  let padMoveX = 0, padMoveY = 0, aimSlow = 1;
  function pollPad(dt: number) {
    padMoveX = padMoveY = 0;
    const pads = navigator.getGamepads?.(); if (!pads) return;
    let p: Gamepad | null = padIndex >= 0 ? pads[padIndex] ?? null : null;
    if (!p?.connected) { p = null; padIndex = -1; for (const g of pads) if (g?.connected && g.axes.length >= 4) { p = g; padIndex = g.index; break; } }
    if (!p) { if (padDown.includes(true)) { padDown.fill(false); releaseAll(); } return; } // pulled out or empty: like a lost window, nothing fires
    const now = performance.now();
    for (let i = 0; i < Math.min(17, p.buttons.length); i++) {
      const v = p.buttons[i].value, trig = i === 6 || i === 7;
      let d = padDown[i];
      if (trig) {
        padPeak[i] = d ? Math.max(padPeak[i], v) : v;
        d = d ? v > Math.max(INPUT.triggerPress.v * 0.6, padPeak[i] * INPUT.triggerRelease.v) : v > INPUT.triggerPress.v;
        // After an early release the finger may still rest on the trigger: wait for a real new pull.
        if (!padDown[i] && d && trigRest[i] > 0 && v < trigRest[i] + 0.15) d = false;
        if (padDown[i] && !d) trigRest[i] = v; else if (v < trigRest[i]) trigRest[i] = v < 0.05 ? 0 : v;
      } else d = p.buttons[i].pressed;
      if (d !== padDown[i]) { padDown[i] = d; if (d) codeDown('Pad' + i, now, 'gamepad'); else codeUp('Pad' + i, now); }
    }
    if (radial(p.axes[0], p.axes[1], INPUT.moveCurve.v) > 0) { padMoveX = stick.x; padMoveY = -stick.y; inp.device = 'gamepad'; }
    const m = radial(p.axes[2], p.axes[3], INPUT.padCurve.v);
    if (m > 0) {
      inp.device = 'gamepad';
      turbo = m > 0.96 && Math.abs(stick.x) > 0.8 ? Math.min(1, turbo + dt / INPUT.padTurboTime.v) : Math.max(0, turbo - dt * 6);
      aimSlow += (((ctx.player?.charge ?? 0) > 0.05 ? INPUT.padAim.v : 1) - aimSlow) * Math.min(1, dt * 10); const s = ctx.store.settings.padSensitivity * aimSlow;
      padLookX = stick.x * INPUT.padYaw.v * (1 + turbo * INPUT.padTurbo.v) * s * dt; padLookY = stick.y * INPUT.padPitch.v * s * dt;
    } else { turbo = 0; padLookX = padLookY = 0; }
  }
  const trigRest = new Array<number>(17).fill(0);
  let padLookX = 0, padLookY = 0;
  addEventListener('gamepaddisconnected', (e) => {
    if (e.gamepad.index !== padIndex) return; padIndex = -1; padLookX = padLookY = 0;
    if (inp.device === 'gamepad' && playing()) pauseTap(performance.now());
  });
  function rumble(strong: number, weak: number, ms: number) {
    if (inp.device !== 'gamepad' || padIndex < 0) return;
    const k = INPUT.rumble.v * Math.min(1, ctx.store.settings.shake); if (k <= 0) return;
    (navigator.getGamepads()[padIndex] as any)?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong * k), weakMagnitude: Math.min(1, weak * k) })?.catch?.(() => {});
  }

  // ---- edges -> one simulation step
  function apply() {
    for (const a in SIM) {
      const s = tr[a as Action]; if (s.flagged || !s.queue.length) continue;
      const f = SIM[a as Action]!, e = s.queue[0];
      if (e.down) {
        s.queue.shift(); s.down = true; if (f[0]) inp[f[0]] = true; inp[f[1]] = true; s.flagged = true; s.pressTick = tick; s.pressT = e.t;
        if (e.t > 0) api.lastLatency = performance.now() - e.t;
      } else if (!s.down) s.queue.shift(); // its press was dropped by a menu or lost focus
      else {
        // Keep the real length of the tap: a 40 ms tap is 5 steps, also when it fits inside one slow frame.
        // Only taps: whatever was held for 12 steps or more lets go at once, or a charged leap would come late after a hitch or a slow motion.
        if (tick - s.pressTick < Math.max(1, Math.min(12, Math.round((e.t - s.pressT) / STEP_MS)))) continue;
        s.queue.shift(); s.down = false; if (f[0]) inp[f[0]] = false; if (f[2]) { inp[f[2]] = true; s.flagged = true; }
      }
    }
  }
  function clearPressed() {
    tick++;
    for (const a in SIM) { const s = tr[a as Action]; if (!s.flagged) continue; const f = SIM[a as Action]!; inp[f[1]] = false; if (f[2]) inp[f[2]] = false; s.flagged = false; }
    apply();
  }

  function sampleInput(dt: number) {
    pollPad(dt);
    for (const a of ACTIONS) { tr[a].framePress = pendingPress.has(a); tr[a].frameRelease = pendingRelease.has(a); }
    if (pendingPress.size) pendingPress.clear(); if (pendingRelease.size) pendingRelease.clear();
    const stop = gated();
    // Movement: opposite keys cancel, diagonals are not faster.
    if (stop) inp.move.set(0, 0);
    else {
      let x = (tr.right.by.size ? 1 : 0) - (tr.left.by.size ? 1 : 0), y = (tr.forward.by.size ? 1 : 0) - (tr.back.by.size ? 1 : 0);
      if (!x && !y) { x = padMoveX; y = padMoveY; }
      const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      inp.move.set(x, y);
    }
    const set = ctx.store.settings, inv = set.invertY ? -1 : 1;
    if (edgeX && !locked) lookX += edgeX * 700 * dt;
    if (stop && !suspenders.has('photo')) inp.look.set(0, 0);
    else inp.look.set(lookX * INPUT.mouseSpeed.v * set.sensitivity + padLookX, -(lookY * INPUT.mouseSpeed.v * INPUT.mousePitch.v * set.sensitivity + padLookY) * inv);
    lookX = lookY = 0;
    // Restart: the tap acts at once, holding on goes further.
    api.restartFull = false;
    if (tr.restart.by.size && (playing() || ctx.game.mode === 'results')) {
      restartT += dt; if (!restartDone && restartT >= INPUT.restartHold.v) { restartDone = true; api.restartFull = true; }
    } else { restartT = 0; restartDone = false; }
    api.restartHold = restartDone ? 1 : Math.min(1, restartT / INPUT.restartHold.v);
    apply();
    // Turn the view now, so this frame's steps already steer relative to it.
    ctx.services.steerCamera?.(dt);
  }

  const api: InputApi = {
    pressed: (a) => tr[a].framePress, released: (a) => tr[a].frameRelease, held: (a) => tr[a].by.size > 0,
    restartHold: 0, restartFull: false,
    get bindings() { return binds; }, actions: ACTIONS, names: ACTION_NAMES, label,
    labelFor(a, device = inp.device) {
      const pad = device === 'gamepad'; const c = binds[a].find((x) => x.startsWith('Pad') === pad) ?? binds[a][0]; return label(c);
    },
    setBinding(a, codes) {
      const ok = codes.filter(allowed); if (!ok.length) return;
      // A key does one thing: take it away from any other action, unless that would leave it with none.
      for (const o of ACTIONS) if (o !== a) { const left = binds[o].filter((c) => !ok.includes(c)); if (left.length) binds[o] = left; }
      releaseAll(); binds[a] = ok; index(); ctx.store.set('bindings', binds);
    },
    resetBindings() { releaseAll(); binds = clean(DEFAULTS); index(); ctx.store.set('bindings', binds); },
    capture: () => new Promise((r) => { captureCb?.(null); captureCb = r; }),
    lock, unlock, get locked() { return locked; }, get lockRefused() { return lockRefused; },
    suspend(who, on) { const n = suspenders.size; if (on) suspenders.add(who); else suspenders.delete(who); if (n !== suspenders.size) for (const a in SIM) if (!ALWAYS.has(a as Action)) drop(a as Action); },
    get suspended() { return suspenders.size > 0; }, rumble, lastLatency: 0, tuning: INPUT,
  };
  ctx.services.sampleInput = sampleInput; ctx.services.clearPressed = clearPressed; ctx.services.input = api;

  ctx.bus.on('mode', ({ to }) => {
    // A Space that pressed "Start" must not also jump. Movement keys that are still held keep working.
    for (const a in SIM) drop(a as Action);
    if (to === 'play' || to === 'freeroam') { if ((navigator as any).userActivation?.isActive !== false) lock(); }
    else if (to !== 'boot') unlock();
  });
  ctx.bus.on('land', (e) => { const k = Math.min(1, e.impact / 25); if (k > 0.15) rumble(k * 0.9, k * 0.5, 60 + k * 160); });
  ctx.bus.on('jump', (e) => { if (e.kind === 'leap') rumble(0.5 * e.power + 0.2, 0.6, 180); });
  ctx.bus.on('bonk', () => rumble(0.6, 0.3, 90));
  return { name: 'input' };
};
export default create;
