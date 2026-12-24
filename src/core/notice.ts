// Full-screen messages that must work even when nothing else does. The look comes from the interface. Owner: engine.
import { notice } from '../ui/notice';
export { notice };

/** Phones and tablets without a mouse: a polite word, no download. Resolves when the player wants to go on anyway. */
export function phoneNotice(): Promise<void> | null {
  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if (!touchOnly || new URLSearchParams(location.search).has('phone')) return null;
  return new Promise((r) => {
    const close = notice('Glim needs a bigger stage', 'This game is made for a computer with a keyboard and mouse, or a gamepad. Please open this page there.', [{ label: 'Try it here anyway', run: () => { close(); r(); } }]);
  });
}
