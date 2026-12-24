import type { EventBus, EventMap } from './types';
export function createBus(onError: (where: string, e: unknown) => void): EventBus {
  const map = new Map<string, Set<(e: any) => void>>();
  return {
    on(type, fn) {
      let s = map.get(type); if (!s) map.set(type, (s = new Set()));
      s.add(fn); return () => { s!.delete(fn); };
    },
    emit<K extends keyof EventMap>(type: K, e: EventMap[K]) {
      const s = map.get(type); if (!s) return;
      for (const fn of s) { try { fn(e); } catch (err) { onError('event ' + type, err); } }
    },
  };
}
