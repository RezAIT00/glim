// Starts the renderer. `?rnext=1` (development only) loads the untested copy in work/render/next instead, so a shader
// under test never reaches the shared game. Copy it over with pipeline/render/golive.mjs once its pictures are right. Owner: render.
import type { GameContext, GameModule } from '../core/types';

export default async function create(ctx: GameContext): Promise<GameModule> {
  const next = '/work/render/next/module.ts';
  const m = import.meta.env.DEV && ctx.params.has('rnext') ? await import(/* @vite-ignore */ next) : await import('./module');
  return m.default(ctx);
}
