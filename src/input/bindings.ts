// Names of actions, default keys and readable labels. Owner: camera.
export type Action =
  | 'forward' | 'back' | 'left' | 'right'
  | 'jump' | 'charge' | 'slide' | 'dash' | 'interact' | 'restart' | 'pause' | 'recenter' | 'photo';

export type Bindings = Record<Action, string[]>;

/**
 * A code is a KeyboardEvent.code ("KeyW", "Space"), "Mouse0..4" (0 left, 1 middle, 2 right) or
 * "Pad0..15" (standard gamepad button numbers; 6 and 7 are the triggers).
 * No Ctrl, Alt or Meta anywhere: Ctrl+W closes the tab and Alt opens the browser menu.
 */
export const DEFAULTS: Bindings = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  jump: ['Space', 'Pad0', 'Pad5'],
  charge: ['Mouse2', 'ShiftLeft', 'ShiftRight', 'Pad7'],
  slide: ['KeyC', 'KeyV', 'Pad1', 'Pad6'],
  dash: ['Mouse0', 'KeyE', 'Pad2', 'Pad4'],
  interact: ['KeyF', 'Pad12'],
  restart: ['KeyR', 'Pad8'],
  pause: ['Escape', 'Pad9'],
  recenter: ['KeyQ', 'Mouse1', 'Pad3', 'Pad11'],
  photo: ['KeyP'],
};
export const ACTIONS = Object.keys(DEFAULTS) as Action[];

/** Plain names for menus and hints. */
export const ACTION_NAMES: Record<Action, string> = {
  forward: 'Forward', back: 'Back', left: 'Left', right: 'Right', jump: 'Jump', charge: 'Charge and leap', slide: 'Slide and roll',
  dash: 'Air dash', interact: 'Interact', restart: 'Restart from beacon', pause: 'Pause', recenter: 'Centre the view', photo: 'Photo camera',
};

const FORBIDDEN = /^(Control|Alt|Meta|OS|F\d|ContextMenu|PrintScreen|CapsLock|NumLock|ScrollLock)/;
export const allowed = (code: string) => !FORBIDDEN.test(code);

const PAD = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'Left stick', 'Right stick', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right'];
const KEYS: Record<string, string> = {
  Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
};
let layout: Map<string, string> | null = null;
/** Letters as printed on this keyboard (AZERTY shows Z for KeyW). */
export function loadLayout() {
  (navigator as any).keyboard?.getLayoutMap?.().then((m: any) => { layout = new Map(m.entries()); }).catch(() => {});
}
export function label(code: string): string {
  if (code.startsWith('Pad')) return PAD[+code.slice(3)] ?? code;
  if (KEYS[code]) return KEYS[code];
  const l = layout?.get(code); if (l) return l.toUpperCase();
  return code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
}

/** Keeps only known actions and sane codes, so an old or broken save can never remove a control. */
export function clean(saved: unknown): Bindings {
  const out = {} as Bindings;
  for (const a of ACTIONS) {
    const s = (saved as any)?.[a];
    const ok = Array.isArray(s) ? s.filter((c: unknown): c is string => typeof c === 'string' && allowed(c)) : [];
    out[a] = ok.length ? ok : [...DEFAULTS[a]];
  }
  return out;
}
