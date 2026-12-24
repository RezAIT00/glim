// The list of modules. Each folder's index.ts has a default export: create(ctx) => GameModule.
// Loaded with dynamic imports so one broken module cannot stop the others.
import type { CreateModule } from './types';
type Loader = () => Promise<{ default: CreateModule }>;
// import.meta.glob only includes files that exist, so a module appears as soon as its owner adds index.ts
const found = import.meta.glob<{ default: CreateModule }>('../{physics,render,input,player,camera,robot,world,fx,audio,game,ui}/index.ts');
/** Order = init order and update order. physics and render first, player before robot, robot before camera. */
export const ORDER = ['physics', 'render', 'input', 'player', 'game', 'robot', 'camera', 'world', 'fx', 'audio', 'ui'] as const;
export const loaders: Record<string, Loader | undefined> = Object.fromEntries(
  ORDER.map((n) => [n, found[`../${n}/index.ts`] as Loader | undefined]),
);
