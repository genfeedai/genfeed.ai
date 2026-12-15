import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/** One shared one-second clock for every countdown on the page. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const notify of listeners) notify();
  }, 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** Whole seconds, so the snapshot only changes on each tick. */
function readNow(): number {
  return Math.floor(Date.now() / 1000) * 1000;
}

/**
 * The time, ticking each second. Null on the server and during hydration:
 * landing pages are static, so a time read at build would be stale.
 */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, readNow, () => null);
}
